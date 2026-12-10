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
import { Prisma } from '@prisma/client';
import type { CanalNotificacao, TipoNotificacao } from '@prisma/client';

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
 *   5. O que não saiu — processo morto a meio, SMTP em baixo — retoma-o o varredor
 *      `/api/cron/despachar-notificacoes` (`reprocessarNotificacoes`, #758), com espera
 *      crescente e no máximo MAX_TENTATIVAS envios por notificação.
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

// ---------------------------------------------------------------------------
// Reserva e reenvio (#758)
//
// Cada envio começa por RESERVAR a notificação numa só instrução (`UPDATE … RETURNING`):
// `tentativas + 1` e `proximaTentativaEm = agora + RESERVA_MIN`. Só se reserva uma PENDENTE sem
// reserva viva, por isso o despacho normal e o varredor nunca enviam a mesma ao mesmo tempo — o
// segundo `UPDATE` espera pela tranca da linha, reavalia o WHERE e já não a apanha. Um processo
// que morra a meio (SIGTERM, deploy) deixa a reserva expirar, e o varredor retoma-a.
//
// Estados (sem valor novo no enum):
//   PENDENTE, proximaTentativaEm NULL   → criada, ninguém a reservou ainda
//   PENDENTE, proximaTentativaEm futura → a enviar agora (reserva viva)
//   PENDENTE, proximaTentativaEm passada→ envio perdido; o varredor retoma
//   FALHA,    proximaTentativaEm data   → falhou; o varredor tenta de novo a partir dessa hora
//   FALHA,    proximaTentativaEm NULL   → definitiva (MAX_TENTATIVAS, ou sem e-mail)
//   ENVIADO                              → fim
// ---------------------------------------------------------------------------

/** Idade a partir da qual uma PENDENTE nunca reservada se dá por abandonada (o processo morreu
 * entre o commit e o despacho). O despacho normal corre logo a seguir ao commit. */
export const LIMIAR_PENDENTE_MIN = 10;
/**
 * Duração da reserva de um envio. Uma leva de 50 com todos os envios a esgotar os tectos SMTP
 * (#733: ~50 s cada, 5 em simultâneo) leva ~8 min; 30 dá folga à espera por vaga. Passado isto,
 * o envio dá-se por perdido e o varredor retoma-o (pode sair repetido: entrega «pelo menos uma vez»).
 */
export const RESERVA_MIN = 30;
/** Tentativas de envio, a primeira incluída. À última falha, a FALHA é definitiva. */
export const MAX_TENTATIVAS = 5;
/** Espera depois da k.ª falha: ESPERA_BASE_MIN × 4^(k−1) — 5 min, 20 min, 80 min, 5 h 20. */
export const ESPERA_BASE_MIN = 5;
/** O varredor não ressuscita avisos com mais de 7 dias: chegavam fora de tempo. */
export const JANELA_REENVIO_DIAS = 7;
/** Tecto de notificações reservadas por corrida do varredor. */
export const MAX_POR_CORRIDA = 500;

/** Erro de envio que repetir não resolve: falha definitiva logo à primeira. */
const SEM_EMAIL = 'Utilizador sem email configurado';

/**
 * Instante corrente em UTC, sem fuso: as colunas `DateTime` são `timestamp(3)` e o Prisma grava-as
 * em UTC. `now()` sozinho é `timestamptz` e a comparação dependeria do `TimeZone` da sessão.
 */
const AGORA = Prisma.sql`(now() AT TIME ZONE 'UTC')`;
// Constantes do módulo, nunca entrada de utilizador: seguras como SQL literal.
const RESERVA = Prisma.raw(`interval '${RESERVA_MIN} minutes'`);
const LIMIAR = Prisma.raw(`interval '${LIMIAR_PENDENTE_MIN} minutes'`);
const JANELA = Prisma.raw(`interval '${JANELA_REENVIO_DIAS} days'`);
const ESPERA_BASE = Prisma.raw(`interval '${ESPERA_BASE_MIN} minutes'`);

type PorEnviar = { id: string; tenantId: string; userId: string; titulo: string; mensagem: string };

/** Reserva, de entre `ids`, as PENDENTE sem reserva viva. As outras já são de alguém. */
async function reservar(ids: string[]): Promise<PorEnviar[]> {
  return prismaBase.$queryRaw<PorEnviar[]>`
    UPDATE "Notificacao"
       SET "tentativas" = "tentativas" + 1,
           "proximaTentativaEm" = ${AGORA} + ${RESERVA},
           "updatedAt" = ${AGORA}
     WHERE "id" IN (${Prisma.join(ids)})
       AND "estadoEnvio" = 'PENDENTE'
       AND ("proximaTentativaEm" IS NULL OR "proximaTentativaEm" <= ${AGORA})
    RETURNING "id", "tenantId", "userId", "titulo", "mensagem"`;
}

/**
 * Reserva até `limite` notificações por reenviar, de todos os tenants: PENDENTE nunca reservadas
 * há mais de LIMIAR_PENDENTE_MIN, PENDENTE com a reserva expirada e FALHA com nova tentativa
 * vencida. `SKIP LOCKED`: o que outro processo está a reservar agora fica para ele.
 */
async function reservarParaReenvio(limite: number): Promise<PorEnviar[]> {
  return prismaBase.$queryRaw<PorEnviar[]>`
    UPDATE "Notificacao"
       SET "estadoEnvio" = 'PENDENTE',
           "tentativas" = "tentativas" + 1,
           "proximaTentativaEm" = ${AGORA} + ${RESERVA},
           "updatedAt" = ${AGORA}
     WHERE "id" IN (
       SELECT "id" FROM "Notificacao"
        WHERE "estadoEnvio" IN ('PENDENTE', 'FALHA')
          AND "createdAt" >= ${AGORA} - ${JANELA}
          AND (
                ("estadoEnvio" = 'PENDENTE'
                  AND (("proximaTentativaEm" IS NULL AND "createdAt" <= ${AGORA} - ${LIMIAR})
                       OR "proximaTentativaEm" <= ${AGORA}))
             OR ("estadoEnvio" = 'FALHA'
                  AND "tentativas" < ${MAX_TENTATIVAS}
                  AND "proximaTentativaEm" <= ${AGORA})
              )
        ORDER BY "createdAt", "id"
        LIMIT ${limite}
        FOR UPDATE SKIP LOCKED
     )
    RETURNING "id", "tenantId", "userId", "titulo", "mensagem"`;
}

/**
 * Envia as notificações já persistidas (ADR-0032 §«O que isto custa»).
 *
 * Quem escreve notificações DENTRO de uma transacção de negócio — o ciclo de vida da
 * subscrição — ou em lote não pode fazer I/O externo lá dentro: persiste e chama isto **depois
 * do commit**, que é o «depois enviar» do padrão da casa.
 *
 * Só envia as que ainda estão PENDENTE e sem reserva viva (#758): uma FALHA não se reenvia por
 * aqui — é o varredor (`reprocessarNotificacoes`) que a retoma, com espera. O `canal` não se
 * filtra: é o canal PRIMÁRIO, e uma notificação IN_APP + EMAIL fica gravada como IN_APP. Quem
 * chama passa ids que são para enviar.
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
  let pendentes: PorEnviar[];
  try {
    pendentes = await reservar(ids);
  } catch (err) {
    // Sem reserva, envia-se como antes do #758: o e-mail não espera por uma escrita que falhou.
    // Pode sair repetido se o varredor a retomar depois — «pelo menos uma vez».
    logger.error(
      { err: { message: (err as Error)?.message } },
      '[notificacao:email] reserva falhou; a enviar sem reserva',
    );
    pendentes = await prismaBase.notificacao.findMany({
      where: {
        id: { in: ids },
        estadoEnvio: 'PENDENTE',
        OR: [{ proximaTentativaEm: null }, { proximaTentativaEm: { lte: new Date() } }],
      },
      select: { id: true, tenantId: true, userId: true, titulo: true, mensagem: true },
    });
  }
  if (pendentes.length === 0) return;
  await enviarERegistar(pendentes);
}

/**
 * Varredor (#758, `/api/cron/despachar-notificacoes`): retoma os e-mails que o despacho normal
 * não entregou — PENDENTE abandonadas (processo morto antes ou a meio do envio) e FALHA com
 * tentativas por gastar. Reserva por levas e envia com o mesmo tecto de concorrência; para quando
 * não há mais nada vencido ou chega a MAX_POR_CORRIDA.
 *
 * Lança só se a reserva falhar (a base); uma leva cujo registo falhe conta em `porRegistar` e
 * fica PENDENTE com a reserva, para a corrida seguinte.
 */
export async function reprocessarNotificacoes(): Promise<{
  reservadas: number;
  enviadas: number;
  falhadas: number;
  porRegistar: number;
}> {
  const r = { reservadas: 0, enviadas: 0, falhadas: 0, porRegistar: 0 };
  while (r.reservadas < MAX_POR_CORRIDA) {
    const leva = await reservarParaReenvio(Math.min(TAMANHO_LEVA, MAX_POR_CORRIDA - r.reservadas));
    if (leva.length === 0) break;
    r.reservadas += leva.length;
    try {
      const { enviadas, falhadas } = await enviarERegistar(leva);
      r.enviadas += enviadas;
      r.falhadas += falhadas;
    } catch (err) {
      r.porRegistar += leva.length;
      logger.error(
        { err: { message: (err as Error)?.message } },
        '[notificacao:email] reenvio: leva por registar',
      );
    }
  }
  return r;
}

/** Envia notificações JÁ reservadas e grava o desfecho. Lança só se a escrita falhar. */
async function enviarERegistar(
  pendentes: PorEnviar[],
): Promise<{ enviadas: number; falhadas: number }> {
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
      data: { estadoEnvio: 'ENVIADO', enviadoEm: new Date(), erroEnvio: null, proximaTentativaEm: null },
    });
  }
  let falhadas = 0;
  for (const [erroEnvio, idsFalhados] of falhas) {
    falhadas += idsFalhados.length;
    // Nova tentativa a ESPERA_BASE × 4^(tentativas−1); NULL (definitiva) sem e-mail ou à última.
    // Não desfaz um ENVIADO de quem a retomou depois de esta reserva expirar.
    await prismaBase.$executeRaw`
      UPDATE "Notificacao"
         SET "estadoEnvio" = 'FALHA',
             "erroEnvio" = ${erroEnvio},
             "updatedAt" = ${AGORA},
             "proximaTentativaEm" = CASE
               WHEN ${erroEnvio === SEM_EMAIL}::boolean OR "tentativas" >= ${MAX_TENTATIVAS} THEN NULL
               ELSE ${AGORA} + ${ESPERA_BASE} * power(4, GREATEST("tentativas", 1) - 1)
             END
       WHERE "id" IN (${Prisma.join(idsFalhados)})
         AND "estadoEnvio" <> 'ENVIADO'`;
  }
  return { enviadas: enviadas.length, falhadas };
}

/** Envia um e-mail. Não lança: devolve `null` ou o erro a registar na notificação. */
async function enviarEmail(
  n: { id: string; titulo: string; mensagem: string },
  para: string | undefined,
): Promise<string | null> {
  if (!para) return SEM_EMAIL;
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
