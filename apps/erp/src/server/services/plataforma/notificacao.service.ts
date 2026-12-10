import 'server-only';
import { prismaBase } from '@/server/db/client';
import { NotFoundError } from '@/lib/errors';
import { emailProvider } from '@/server/email';
import { alertaTemplate } from '@/server/email/templates/alerta';
import { estadoDoTenant } from '@/server/modulos/estado';
import { logger } from '@/server/observability/logger';
import type { CodigoModulo } from '@/lib/modulos';
import type { Ctx } from '@/server/services/types';
import type {
  EmitirNotificacaoDto,
  FiltroNotificacoes,
  INotificacaoService,
  NotificacaoListItem,
  PreferenciaNotificacaoItem,
  ResultadoEmissaoEmLote,
} from './notificacao.interface';
import type { CanalNotificacao, Prisma, TipoNotificacao } from '@prisma/client';

// ---------------------------------------------------------------------------
// Canais por defeito para cada tipo de notificação
// (quando o utilizador não tem preferências explícitas — "sem registo" ≠ "lista vazia")
// ---------------------------------------------------------------------------

const CANAIS_DEFAULT: Record<TipoNotificacao, CanalNotificacao[]> = {
  DOCUMENTO_EXPIRADO: ['IN_APP', 'EMAIL'],
  DOCUMENTO_PROXIMO_EXPIRAR: ['IN_APP', 'EMAIL'],
  MANUTENCAO_PENDENTE: ['IN_APP', 'EMAIL'],
  RESET_PASSWORD: ['EMAIL'],
  CONVITE_UTILIZADOR: ['EMAIL'],
  ALERTA_SISTEMA: ['IN_APP'],
};

/**
 * Mapa tipo → módulo (ADR-0051 §4). Exaustivo: um tipo novo no enum sem módulo não compila.
 * TRANSPORTE → requer módulo TRANSPORTE ACTIVO; NUCLEO → sempre activo, nunca bloqueado.
 */
const MODULO_POR_TIPO: Record<TipoNotificacao, CodigoModulo> = {
  DOCUMENTO_EXPIRADO: 'TRANSPORTE',
  DOCUMENTO_PROXIMO_EXPIRAR: 'TRANSPORTE',
  MANUTENCAO_PENDENTE: 'TRANSPORTE',
  RESET_PASSWORD: 'NUCLEO',
  CONVITE_UTILIZADOR: 'NUCLEO',
  ALERTA_SISTEMA: 'NUCLEO',
};

// ---------------------------------------------------------------------------
// Implementação
// ---------------------------------------------------------------------------

/**
 * Serviço de notificações — WS 13.
 *
 * PADRÃO "PERSISTIR DEPOIS ENVIAR":
 *   1. Valida o destinatário no tenant (cross-tenant → NotFoundError em `emitir`).
 *   2. Persiste a Notificacao com EstadoEnvio=PENDENTE (antes de qualquer I/O externo).
 *   3. FORA da $transaction, `despacharNotificacoes` envia os e-mails.
 *   4. Actualiza EstadoEnvio → ENVIADO ou FALHA.
 *
 * Multi-tenant: tenantId e userId vêm sempre do Ctx (nunca do cliente).
 * Isolamento: TODAS as queries filtram por { tenantId, userId }; o destinatário
 *   é validado como pertencente ao mesmo tenant antes de qualquer escrita.
 */

/**
 * O único dono das regras de emissão (#755): módulo do tipo, destinatário, deduplicação e canais.
 * `emitir` é um lote de um.
 *
 * O número de consultas não depende do número de notificações. Só persiste: os ids de
 * `porDespachar` vão para `despacharNotificacoes()`, fora de qualquer transacção.
 * Tudo ou nada: se a escrita falhar, o lote inteiro falha e pode repetir-se.
 */
async function emitirEmLote(
  dtos: EmitirNotificacaoDto[],
  { tenantId }: Pick<Ctx, 'tenantId'>,
): Promise<ResultadoEmissaoEmLote> {
  const resultado: ResultadoEmissaoEmLote = {
    criadas: [],
    existentes: [],
    semDestinatario: [],
    porDespachar: [],
  };

  // ADR-0051 §4: só se emitem tipos cujo módulo está ACTIVO no tenant. O NUCLEO está sempre
  // activo — não se lê o estado por causa dele. Os recusados saem em silêncio; erros propagam.
  let aceites = dtos;
  if (dtos.some((d) => MODULO_POR_TIPO[d.tipo] !== 'NUCLEO')) {
    const estados = await estadoDoTenant(tenantId);
    aceites = dtos.filter((d) => {
      const modulo = MODULO_POR_TIPO[d.tipo];
      return modulo === 'NUCLEO' || estados[modulo] === 'ACTIVO';
    });
  }
  if (aceites.length === 0) return resultado;

  const userIds = [...new Set(aceites.map((d) => d.userId))];
  const tipos = [...new Set(aceites.map((d) => d.tipo))];

  const [destinatarios, preferencias] = await Promise.all([
    // O destinatário tem de existir, estar activo e ser DESTE tenant (nunca se emite cross-tenant).
    prismaBase.user.findMany({
      where: { id: { in: userIds }, tenantId, ativo: true },
      select: { id: true },
    }),
    prismaBase.preferenciaNotificacao.findMany({
      where: { tenantId, userId: { in: userIds }, tipo: { in: tipos } },
      select: { userId: true, tipo: true, canais: true },
    }),
  ]);
  const validos = new Set(destinatarios.map((u) => u.id));
  const canaisPreferidos = new Map(preferencias.map((p) => [`${p.userId}|${p.tipo}`, p.canais]));

  resultado.semDestinatario = userIds.filter((id) => !validos.has(id));
  const aEmitir = aceites.filter((d) => validos.has(d.userId));
  if (aEmitir.length === 0) return resultado;

  const entidadeIds = [...new Set(aEmitir.flatMap((d) => (d.entidadeId ? [d.entidadeId] : [])))];

  await prismaBase.$transaction(
    async (tx) => {
      // Ler «já existe hoje?» e criar é uma corrida entre duas emissões: serializam-se por tenant.
      // Esta tx só toca em `Notificacao` — não espera por linhas de negócio com a tranca tomada.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`notificacoes:${tenantId}`}::text))`;

      // Idempotência: o mesmo tipo + entidade + utilizador, uma vez por dia. Sem entidade não há.
      const hoje = new Date();
      hoje.setHours(0, 0, 0, 0);
      const amanha = new Date(hoje);
      amanha.setDate(amanha.getDate() + 1);

      const deHoje = entidadeIds.length
        ? await tx.notificacao.findMany({
            where: {
              tenantId,
              userId: { in: userIds },
              tipo: { in: tipos },
              entidadeId: { in: entidadeIds },
              createdAt: { gte: hoje, lt: amanha },
            },
            select: { id: true, userId: true, tipo: true, entidadeId: true },
          })
        : [];
      const idDeHoje = new Map(deHoje.map((n) => [`${n.userId}|${n.tipo}|${n.entidadeId}`, n.id]));
      const vistas = new Set<string>();

      const data: Prisma.NotificacaoCreateManyInput[] = [];
      for (const dto of aEmitir) {
        if (dto.entidadeId) {
          const chave = `${dto.userId}|${dto.tipo}|${dto.entidadeId}`;
          // Repetida dentro do próprio lote (dois documentos da mesma viatura): fica a primeira.
          if (vistas.has(chave)) continue;
          vistas.add(chave);
          const existente = idDeHoje.get(chave);
          if (existente) {
            resultado.existentes.push(existente);
            continue;
          }
        }

        // «Sem registo» usa as omissões; `canais = []` é recusa explícita de todos os canais.
        // `dto.canal` (ex.: EMAIL para reset/convite) substitui os dois. Canal gravado, estado e
        // despacho saem do mesmo conjunto.
        const canais: CanalNotificacao[] = dto.canal
          ? [dto.canal]
          : (canaisPreferidos.get(`${dto.userId}|${dto.tipo}`) ?? CANAIS_DEFAULT[dto.tipo]);

        data.push({
          tenantId,
          userId: dto.userId,
          tipo: dto.tipo,
          titulo: dto.titulo,
          mensagem: dto.mensagem,
          canal: canais[0] ?? 'IN_APP',
          entidadeTipo: dto.entidadeTipo,
          entidadeId: dto.entidadeId,
          estadoEnvio: canais.includes('EMAIL') ? 'PENDENTE' : 'ENVIADO',
        });
      }
      if (data.length === 0) return;

      const criadas = await tx.notificacao.createManyAndReturn({
        data,
        select: { id: true, estadoEnvio: true },
      });
      resultado.criadas = criadas.map((n) => n.id);
      resultado.porDespachar = criadas.filter((n) => n.estadoEnvio === 'PENDENTE').map((n) => n.id);
    },
    { maxWait: 5_000, timeout: 30_000 },
  );

  return resultado;
}

async function emitir(dto: EmitirNotificacaoDto, ctx: Ctx): Promise<{ id: string } | null> {
  const r = await emitirEmLote([dto], ctx);
  if (r.semDestinatario.length > 0) {
    throw new NotFoundError('Destinatário não encontrado');
  }
  // O e-mail é efeito colateral: não atrasa nem falha quem emite.
  void despacharNotificacoes(r.porDespachar);

  const id = r.criadas[0] ?? r.existentes[0];
  return id ? { id } : null; // null: módulo do tipo não ACTIVO
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

/**
 * E-mails de notificação em simultâneo, por processo (#755). Cada envio abre a sua ligação SMTP:
 * sem tecto, um cron abria centenas. 5 é o `maxConnections` por omissão do pool do nodemailer e
 * metade das ligações à base por réplica.
 */
export const MAX_ENVIOS_SIMULTANEOS = 5;

/**
 * Notificações lidas, enviadas e registadas de cada vez. Os estados gravam-se no fim de cada leva
 * — é o máximo de e-mails já enviados que ficam PENDENTE se o processo morrer a meio.
 */
const TAMANHO_LEVA = 50;

// Um só semáforo por PROCESSO (o Turbopack pode duplicar o módulo entre chunks, #714).
const _g = globalThis as typeof globalThis & {
  __gespro_envios?: { ocupadas: number; espera: Array<() => void> };
};
const envios = (_g.__gespro_envios ??= { ocupadas: 0, espera: [] });

async function comVagaDeEnvio<T>(fn: () => Promise<T>): Promise<T> {
  if (envios.ocupadas < MAX_ENVIOS_SIMULTANEOS) envios.ocupadas++;
  else await new Promise<void>((seguir) => envios.espera.push(seguir));
  try {
    return await fn();
  } finally {
    // A vaga passa directamente a quem espera; só se liberta se não houver ninguém.
    const seguinte = envios.espera.shift();
    if (seguinte) seguinte();
    else envios.ocupadas--;
  }
}

/**
 * Envia as notificações já persistidas (ADR-0032 §«O que isto custa»).
 *
 * Quem escreve notificações DENTRO de uma transacção de negócio — o ciclo de vida da
 * subscrição — ou em lote não pode fazer I/O externo lá dentro: persiste e chama isto **depois
 * do commit**, que é o «depois enviar» do padrão da casa.
 *
 * Só envia as que ainda estão PENDENTE. O `canal` não se filtra: é o canal PRIMÁRIO, e uma
 * notificação IN_APP + EMAIL fica gravada como IN_APP. Quem chama passa ids que são para enviar.
 *
 * Nunca lança: uma falha de envio regista-se na própria notificação e não afecta as outras.
 */
export async function despacharNotificacoes(ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += TAMANHO_LEVA) {
    try {
      await despacharLeva(ids.slice(i, i + TAMANHO_LEVA));
    } catch (err) {
      // Só a base falha aqui. As notificações da leva ficam PENDENTE.
      logger.error(
        { err: { message: (err as Error)?.message } },
        '[notificacao:email] leva por despachar ou por registar',
      );
    }
  }
}

async function despacharLeva(ids: string[]): Promise<void> {
  const pendentes = await prismaBase.notificacao.findMany({
    where: { id: { in: ids }, estadoEnvio: 'PENDENTE' },
    select: { id: true, tenantId: true, userId: true, titulo: true, mensagem: true },
  });
  if (pendentes.length === 0) return;

  // `Notificacao.userId` é FK escalar (sem @relation, como manda o CLAUDE.md
  // para fronteiras entre domínios), daí a segunda consulta — com `tenantId`
  // no filtro, que é o que impede um id de outro tenant de trazer um e-mail.
  const utilizadores = await prismaBase.user.findMany({
    where: {
      id: { in: [...new Set(pendentes.map((n) => n.userId))] },
      tenantId: { in: [...new Set(pendentes.map((n) => n.tenantId))] },
    },
    select: { id: true, tenantId: true, email: true },
  });
  const emailDe = new Map(utilizadores.map((u) => [`${u.tenantId}:${u.id}`, u.email]));

  const enviadas: string[] = [];
  const falhas = new Map<string, string[]>(); // erro → ids (um SMTP em baixo dá o mesmo a todas)

  // Cada trabalhador pede UMA vaga de cada vez: uma leva grande nunca enche a fila de espera, e o
  // e-mail de um webhook a meio de um cron espera por um punhado de envios, não pela leva inteira.
  const fila = pendentes.values();
  await Promise.all(
    Array.from({ length: MAX_ENVIOS_SIMULTANEOS }, async () => {
      for (const n of fila) {
        const erro = await comVagaDeEnvio(() =>
          enviarEmail(n, emailDe.get(`${n.tenantId}:${n.userId}`)),
        );
        if (erro === null) enviadas.push(n.id);
        else falhas.set(erro, [...(falhas.get(erro) ?? []), n.id]);
      }
    }),
  );

  if (enviadas.length > 0) {
    await prismaBase.notificacao.updateMany({
      where: { id: { in: enviadas } },
      data: { estadoEnvio: 'ENVIADO', enviadoEm: new Date() },
    });
  }
  for (const [erroEnvio, idsFalhados] of falhas) {
    await prismaBase.notificacao.updateMany({
      where: { id: { in: idsFalhados } },
      data: { estadoEnvio: 'FALHA', erroEnvio },
    });
  }
}

/** Envia um e-mail. Não lança: devolve `null` ou o erro a registar na notificação. */
async function enviarEmail(
  n: { id: string; titulo: string; mensagem: string },
  para: string | undefined,
): Promise<string | null> {
  if (!para) return 'Utilizador sem email configurado';
  try {
    const { html, texto } = alertaTemplate({ titulo: n.titulo, mensagem: n.mensagem });
    await emailProvider.enviar({ para, assunto: n.titulo, html, texto });
    return null;
  } catch (err) {
    const mensagem = err instanceof Error ? err.message : String(err);
    logger.error(
      { notificacaoId: n.id, err: { message: mensagem } },
      '[notificacao:email] falha ao enviar',
    );
    return mensagem.slice(0, 500);
  }
}

async function listar(
  filtro: FiltroNotificacoes,
  ctx: Ctx,
): Promise<{ items: NotificacaoListItem[]; nextCursor: string | null }> {
  const { tenantId, userId } = ctx;
  const take = filtro.take ?? 20;

  const items = await prismaBase.notificacao.findMany({
    where: {
      tenantId,
      userId,
      ...(filtro.apenasNaoLidas ? { lida: false } : {}),
      ...(filtro.tipo ? { tipo: filtro.tipo } : {}),
      ...(filtro.q
        ? {
            OR: [
              { titulo: { contains: filtro.q, mode: 'insensitive' as const } },
              { mensagem: { contains: filtro.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    },
    // Um lote nasce todo com o mesmo `createdAt`: sem o desempate, o cursor salta ou repete linhas.
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    ...(filtro.cursor ? { cursor: { id: filtro.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      tipo: true,
      titulo: true,
      mensagem: true,
      canal: true,
      entidadeTipo: true,
      entidadeId: true,
      lida: true,
      lidaEm: true,
      estadoEnvio: true,
      enviadoEm: true,
      createdAt: true,
    },
  });

  const hasMore = items.length > take;
  const result = hasMore ? items.slice(0, take) : items;
  const nextCursor = hasMore ? (result[result.length - 1]?.id ?? null) : null;

  return { items: result as NotificacaoListItem[], nextCursor };
}

async function marcarLida(id: string, ctx: Ctx): Promise<void> {
  const { tenantId, userId } = ctx;

  const notif = await prismaBase.notificacao.findUnique({
    where: { id },
    select: { tenantId: true, userId: true },
  });

  // Isolamento multi-tenant: verifica tenantId + userId (cross-tenant → 404)
  if (!notif || notif.tenantId !== tenantId || notif.userId !== userId) {
    throw new NotFoundError('Notificação não encontrada');
  }

  await prismaBase.notificacao.update({
    where: { id },
    data: { lida: true, lidaEm: new Date() },
  });
}

async function marcarTodasLidas(ctx: Ctx): Promise<{ count: number }> {
  const { tenantId, userId } = ctx;

  const result = await prismaBase.notificacao.updateMany({
    where: { tenantId, userId, lida: false },
    data: { lida: true, lidaEm: new Date() },
  });

  return { count: result.count };
}

async function naoLidasCount(ctx: Ctx): Promise<number> {
  const { tenantId, userId } = ctx;

  return prismaBase.notificacao.count({
    where: { tenantId, userId, lida: false },
  });
}

async function obterPreferencias(ctx: Ctx): Promise<PreferenciaNotificacaoItem[]> {
  const { tenantId, userId } = ctx;

  const prefs = await prismaBase.preferenciaNotificacao.findMany({
    where: { tenantId, userId },
    select: { id: true, tipo: true, canais: true },
    orderBy: { tipo: 'asc' },
  });

  return prefs;
}

async function actualizarPreferencia(
  tipo: TipoNotificacao,
  canais: CanalNotificacao[],
  ctx: Ctx,
): Promise<void> {
  const { tenantId, userId } = ctx;

  await prismaBase.preferenciaNotificacao.upsert({
    where: { userId_tipo: { userId, tipo } },
    create: { tenantId, userId, tipo, canais },
    update: { canais },
  });
}

export const notificacaoService: INotificacaoService = {
  emitir,
  emitirEmLote,
  listar,
  marcarLida,
  marcarTodasLidas,
  naoLidasCount,
  obterPreferencias,
  actualizarPreferencia,
};
