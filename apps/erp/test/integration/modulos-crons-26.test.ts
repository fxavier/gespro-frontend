/**
 * Spec 26 / ADR-0051 §4 («Crons e trabalho sem sessão») e requisito 3.6 — ORÁCULO do nó 1.9-v,
 * escrito pelo verificador; quem implementa o nó 1.9 não pode alterar este ficheiro — alterá-lo é
 * BLOCKER.
 *
 * Contrato (fixado pelo orquestrador):
 *   - Cada `src/app/api/cron/<nome>/route.ts` exporta `export const MODULO: CodigoModulo`:
 *     transporte-alertas → 'TRANSPORTE'; abrir-exercicio, expirar-registos-nao-verificados,
 *     expirar-trials, reconciliar-identidades, despachar-notificacoes (#758) → 'NUCLEO'. Um cron novo sem entrada aqui faz falhar o
 *     teste de inventário (a lista de pastas tem de ser exactamente a deste ficheiro).
 *   - `transporte-alertas` só processa Tenants com TRANSPORTE `ACTIVO` (`estadoDoTenant`). Com
 *     TRANSPORTE DESLIGADO, em LEITURA ou INDISPONIVEL: sem recálculo (o documento fica `VALIDO`),
 *     fora de `data.resultados`, nenhuma notificação.
 *   - Notificações: `notificacaoService.emitir` não gera notificação cujo tipo pertença a um módulo
 *     não ACTIVO no Tenant. Mapa assumido (proposta do verificador, a confirmar pelo orquestrador):
 *       DOCUMENTO_EXPIRADO, DOCUMENTO_PROXIMO_EXPIRAR, MANUTENCAO_PENDENTE → TRANSPORTE;
 *       RESET_PASSWORD, CONVITE_UTILIZADOR, ALERTA_SISTEMA → NUCLEO (nunca bloqueados).
 *     O caminho `createManyAndReturn` (`notificarAdministradores`, assinatura.service) só escreve
 *     ALERTA_SISTEMA (Núcleo): aqui prova-se apenas que continua a escrever com TRANSPORTE desligado.
 *     Não se fixa se `emitir` recusado resolve ou lança — fixa-se que nenhuma linha nasce.
 *
 * Estado-com-escritor: TRANSPORTE desliga-se só pelo serviço real (`desligarModulo`); LEITURA por
 * perda de direito de um módulo usado (`marcarModuloUsado` + plano sem o módulo); INDISPONIVEL por
 * plano sem o módulo e nunca usado. A preparação confirma-se por `estadoDoTenant` antes do GET.
 * Escritas directas só de preparação com escritor fora deste nó: Plano/PlanoModulo, Assinatura,
 * utilizador/papel/permissão, viatura e documento (gravado `VALIDO` já expirado, como no #198).
 *
 * Duplos: só o envio de e-mail (`@/server/email`, o `require('./noop')` não resolve no vitest ESM).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { nuitUnico } from './helpers/nuit';

vi.hoisted(() => {
  process.env.RATE_LIMIT_DRIVER = 'memory';
  process.env.KEYCLOAK_ISSUER = process.env.KEYCLOAK_ISSUER ?? 'http://kc-26.exemplo.mz/realms/gespro';
  process.env.KEYCLOAK_CLIENT_ID = process.env.KEYCLOAK_CLIENT_ID ?? 'gespro-erp';
  process.env.KEYCLOAK_CLIENT_SECRET = process.env.KEYCLOAK_CLIENT_SECRET ?? 'segredo-de-teste-26';
});

vi.mock('@/server/email', () => ({ emailProvider: { enviar: async () => {} } }));

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

if (process.env.INTEGRATION_DB_URL) {
  process.env.DATABASE_URL = process.env.INTEGRATION_DB_URL;
  process.env.DIRECT_URL = process.env.INTEGRATION_DB_URL;
}

type Codigo = import('@/lib/modulos').CodigoModulo;
type Estado = import('@/lib/modulos').EstadoModulo;
type Ctx = { tenantId: string; userId: string };

const ERP = path.resolve(__dirname, '../..'); // apps/erp
const DIR_CRON = path.join(ERP, 'src', 'app', 'api', 'cron');

/** O módulo declarado de cada cron (contrato do orquestrador) e o import estático da rota. */
const CRONS: Record<string, { modulo: Codigo; carregar: () => Promise<Record<string, unknown>> }> = {
  'transporte-alertas': {
    modulo: 'TRANSPORTE',
    carregar: () => import('@/app/api/cron/transporte-alertas/route'),
  },
  'abrir-exercicio': {
    modulo: 'NUCLEO',
    carregar: () => import('@/app/api/cron/abrir-exercicio/route'),
  },
  'expirar-registos-nao-verificados': {
    modulo: 'NUCLEO',
    carregar: () => import('@/app/api/cron/expirar-registos-nao-verificados/route'),
  },
  'expirar-trials': {
    modulo: 'NUCLEO',
    carregar: () => import('@/app/api/cron/expirar-trials/route'),
  },
  'reconciliar-identidades': {
    modulo: 'NUCLEO',
    carregar: () => import('@/app/api/cron/reconciliar-identidades/route'),
  },
  // #758 — o reenvio de e-mails é de todos os tipos e de todos os tenants.
  'despachar-notificacoes': {
    modulo: 'NUCLEO',
    carregar: () => import('@/app/api/cron/despachar-notificacoes/route'),
  },
  // #571 — a integridade do que já foi emitido não depende de a facturação estar ligada hoje.
  'verificar-integridade-fiscal': {
    modulo: 'NUCLEO',
    carregar: () => import('@/app/api/cron/verificar-integridade-fiscal/route'),
  },
};

const NAO_NUCLEO: Codigo[] = [
  'FATURACAO', 'INVENTARIO', 'ATIVOS', 'CAIXA', 'VENDAS_POS', 'COMPRAS', 'SERVICOS',
  'TESOURARIA', 'RH', 'PROJETOS', 'PRODUCAO', 'TRANSPORTE', 'TICKETS', 'ANALYTICS',
];

const TIPOS_TRANSPORTE = ['DOCUMENTO_EXPIRADO', 'DOCUMENTO_PROXIMO_EXPIRAR', 'MANUTENCAO_PENDENTE'] as const;

describe('Spec 26 — os seis crons declaram o seu módulo', () => {
  it('as pastas de src/app/api/cron são exactamente as deste oráculo (cron novo ⇒ declarar MODULO aqui)', () => {
    const pastas = readdirSync(DIR_CRON)
      .filter((n) => !n.startsWith('_') && statSync(path.join(DIR_CRON, n)).isDirectory())
      .sort();
    expect(pastas).toEqual(Object.keys(CRONS).sort());
  });
});

describe.skipIf(skip)('Spec 26 — crons e notificações por módulo (DB efémera, Testcontainers)', () => {
  let db: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let est: typeof import('@/server/modulos/estado');
  let svc: typeof import('@/server/services/plataforma/modulos.service');
  let notificacaoService: (typeof import('@/server/services/plataforma/notificacao.service'))['notificacaoService'];
  let notificarAdministradores: (typeof import('@/server/services/plataforma/assinatura.service'))['notificarAdministradores'];

  const sufixo = Date.now();
  const s6 = String(sufixo).slice(-6);
  const SEGREDO = `segredo-modulos-crons-26-${sufixo}`;
  let seq = 0;
  let PLENO: string;
  let SEM_TRANSPORTE: string;

  type Preparado = Ctx & { docId: string; viaturaId: string };
  const t: Record<'activo' | 'desligado' | 'leitura' | 'indisponivel', Preparado> = {} as any;
  let resposta: { status: number; body: any };

  // ─── preparação ────────────────────────────────────────────────────────────────────────────

  async function novoPlano(rotulo: string, modulos: readonly string[]): Promise<string> {
    seq += 1;
    const codigo = `P26C_${rotulo}_${s6}${seq}`;
    await db.plano.create({
      data: {
        codigo,
        nome: `Plano crons ${rotulo} ${s6}${seq}`,
        descricao: `Plano de teste 1.9-v ${rotulo}`,
        precoMensalUsd: '10.00',
        precoAnualUsd: '100.00',
        limiteUtilizadores: -1,
        limiteArmazens: -1,
        suporte: 'Email',
        funcionalidades: [],
        ordem: 92,
      },
    });
    await db.planoModulo.createMany({ data: modulos.map((modulo) => ({ planoCodigo: codigo, modulo })) });
    return codigo;
  }

  /** Tenant ATIVA com um utilizador que recebe alertas de frota e gere a assinatura, e um documento expirado gravado VALIDO. */
  async function novoTenant(rotulo: string, plano: string): Promise<Preparado> {
    seq += 1;
    const tenantId = `tenant-c26-${rotulo}-${sufixo}-${seq}`;
    const userId = `user-c26-${rotulo}-${sufixo}-${seq}`;
    await db.tenant.create({
      data: {
        id: tenantId,
        nome: `C26 ${rotulo} ${seq}`,
        slug: `c26-${rotulo}-${sufixo}-${seq}`.toLowerCase(),
        nuit: await nuitUnico(db),
      },
    });
    await db.user.create({
      data: {
        id: userId,
        tenantId,
        email: `c26-${rotulo}-${sufixo}-${seq}@test.mz`.toLowerCase(),
        nome: `Utilizador C26 ${rotulo}`,
        keycloakSub: `kc-c26-${rotulo}-${sufixo}-${seq}`,
        ativo: true,
      },
    });
    const role = await db.role.create({ data: { tenantId, nome: `FROTA-${seq}` } });
    for (const code of ['transporte:viatura:listar', 'assinatura:gerir']) {
      const p = await db.permission.upsert({ where: { code }, create: { code }, update: {} });
      await db.rolePermission.create({ data: { roleId: role.id, permissionId: p.id } });
    }
    await db.userRole.create({ data: { userId, roleId: role.id } });
    await db.assinatura.create({
      data: {
        tenantId,
        planoAssinatura: plano,
        estado: 'ATIVA',
        trialFim: new Date(Date.now() - 60 * 86_400_000),
      },
    });
    const viatura = await db.viatura.create({
      data: {
        tenantId,
        matricula: `C26-${seq}`,
        marca: 'Toyota',
        modelo: 'Hilux',
        tipoViatura: 'LIGEIRO_MERCADORIAS',
        capacidade: '1000',
        unidadeCapacidade: 'KG',
        localActividade: 'Maputo',
        dataInicioActividade: new Date('2025-01-01T10:00:00Z'),
      },
    });
    const doc = await db.documentoViatura.create({
      data: {
        tenantId,
        viaturaId: viatura.id,
        tipo: 'SEGURO',
        numero: `SEG-C26-${seq}`,
        dataEmissao: new Date('2024-01-01T10:00:00Z'),
        dataValidade: new Date('2025-01-01T10:00:00Z'), // já expirado
        entidadeEmissora: 'Seguradora',
        estado: 'VALIDO', // desactualizado de propósito: é o cron que o recalcula
      },
    });
    return { tenantId, userId, docId: doc.id, viaturaId: viatura.id };
  }

  const estadoTransporte = async (ctx: Ctx): Promise<Estado> => (await est.estadoDoTenant(ctx.tenantId)).TRANSPORTE;

  async function estadoDoc(p: Preparado): Promise<string> {
    return (await db.documentoViatura.findUnique({ where: { id: p.docId } })).estado;
  }

  function idsProcessados(): string[] {
    const resultados: Array<{ tenantId: string }> = resposta.body?.data?.resultados ?? [];
    return resultados.map((r) => r.tenantId);
  }

  /** `emitir` recusado pode resolver ou lançar: o contrato é que nenhuma linha nasce. */
  async function tentarEmitir(p: Preparado, tipo: string, entidadeId: string): Promise<void> {
    await notificacaoService
      .emitir(
        {
          userId: p.userId,
          tipo: tipo as any,
          titulo: `Teste ${tipo}`,
          mensagem: `Mensagem ${tipo}`,
          entidadeTipo: 'TESTE_C26',
          entidadeId,
        },
        { tenantId: p.tenantId, userId: p.userId },
      )
      .catch(() => undefined);
  }

  const contarPorEntidade = (p: Preparado, entidadeId: string, tipo?: string): Promise<number> =>
    db.notificacao.count({ where: { tenantId: p.tenantId, entidadeId, ...(tipo ? { tipo } : {}) } });

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    est = await import('@/server/modulos/estado');
    svc = await import('@/server/services/plataforma/modulos.service');
    ({ notificacaoService } = await import('@/server/services/plataforma/notificacao.service'));
    ({ notificarAdministradores } = await import('@/server/services/plataforma/assinatura.service'));

    PLENO = await novoPlano('PLENO', NAO_NUCLEO);
    SEM_TRANSPORTE = await novoPlano('SEM_TRANSP', NAO_NUCLEO.filter((m) => m !== 'TRANSPORTE'));

    t.activo = await novoTenant('activo', PLENO);
    t.desligado = await novoTenant('desligado', PLENO);
    await runCtx(t.desligado, () => svc.desligarModulo(t.desligado, 'TRANSPORTE'));
    t.leitura = await novoTenant('leitura', SEM_TRANSPORTE);
    await svc.marcarModuloUsado(t.leitura.tenantId, 'TRANSPORTE');
    t.indisponivel = await novoTenant('indisponivel', SEM_TRANSPORTE);

    expect(await estadoTransporte(t.activo), 'preparação: activo').toBe('ACTIVO');
    expect(await estadoTransporte(t.desligado), 'preparação: desligado').toBe('DESLIGADO');
    expect(await estadoTransporte(t.leitura), 'preparação: leitura').toBe('LEITURA');
    expect(await estadoTransporte(t.indisponivel), 'preparação: indisponivel').toBe('INDISPONIVEL');

    process.env.CRON_SECRET = SEGREDO;
    const mod: any = await import('@/app/api/cron/transporte-alertas/route');
    const req: any = {
      method: 'GET',
      headers: new Headers({ authorization: `Bearer ${SEGREDO}` }),
      nextUrl: new URL('http://localhost/api/cron/transporte-alertas'),
      url: 'http://localhost/api/cron/transporte-alertas',
    };
    const res = await mod.GET(req);
    resposta = { status: res.status, body: await res.json() };
  }, 120_000);

  // ─── 1. MODULO declarado ───────────────────────────────────────────────────────────────────

  it.each(Object.entries(CRONS).map(([nome, c]) => [nome, c.modulo] as const))(
    'o cron %s exporta MODULO = %s',
    async (nome, modulo) => {
      const mod = await CRONS[nome].carregar();
      expect(mod.MODULO, `src/app/api/cron/${nome}/route.ts não exporta MODULO`).toBe(modulo);
    },
  );

  // ─── 2. transporte-alertas só processa TRANSPORTE ACTIVO ──────────────────────────────────

  it('o cron responde 200', () => {
    expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
  });

  it('tenant com TRANSPORTE ACTIVO é processado: documento EXPIRADO, nos resultados e com alerta notificado', async () => {
    expect(await estadoDoc(t.activo)).toBe('EXPIRADO');
    expect(idsProcessados()).toContain(t.activo.tenantId);
    const notificacoes = await db.notificacao.count({
      where: { tenantId: t.activo.tenantId, userId: t.activo.userId, tipo: 'DOCUMENTO_EXPIRADO' },
    });
    expect(notificacoes, 'o utilizador da frota tem de receber o alerta').toBeGreaterThan(0);
  });

  it.each([
    ['desligado', 'DESLIGADO (desligarModulo)'],
    ['leitura', 'LEITURA (fora do plano, já usado)'],
    ['indisponivel', 'INDISPONIVEL (fora do plano, nunca usado)'],
  ] as Array<[keyof typeof t, string]>)(
    'tenant com TRANSPORTE %s — %s — não é processado: documento VALIDO, fora dos resultados, sem notificações',
    async (chave) => {
      // Guarda contra a passagem vazia: só conta se o cron correu e processou o activo.
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(200);
      expect(idsProcessados(), 'o tenant ACTIVO tem de ter sido processado').toContain(t.activo.tenantId);

      expect(idsProcessados()).not.toContain(t[chave].tenantId);
      expect(await estadoDoc(t[chave])).toBe('VALIDO');
      expect(
        await db.notificacao.count({ where: { tenantId: t[chave].tenantId, tipo: { in: [...TIPOS_TRANSPORTE] } } }),
      ).toBe(0);
    },
  );

  // ─── 3. Notificações de módulo não ACTIVO não se geram ────────────────────────────────────

  it.each([...TIPOS_TRANSPORTE])('com TRANSPORTE ACTIVO, emitir %s cria a notificação', async (tipo) => {
    const entidadeId = `ent-c26-activo-${tipo}-${sufixo}`;
    await tentarEmitir(t.activo, tipo, entidadeId);
    expect(await contarPorEntidade(t.activo, entidadeId, tipo)).toBe(1);
  });

  it.each(
    (['desligado', 'leitura', 'indisponivel'] as const).flatMap((chave) =>
      TIPOS_TRANSPORTE.map((tipo) => [chave, tipo] as const),
    ),
  )('com TRANSPORTE %s, emitir %s não cria notificação nenhuma', async (chave, tipo) => {
    const entidadeId = `ent-c26-${chave}-${tipo}-${sufixo}`;
    await tentarEmitir(t[chave], tipo, entidadeId);
    expect(await contarPorEntidade(t[chave], entidadeId)).toBe(0);
  });

  it('tipos do Núcleo não são afectados: com TRANSPORTE desligado, emitir ALERTA_SISTEMA cria a notificação', async () => {
    const entidadeId = `ent-c26-desligado-ALERTA_SISTEMA-${sufixo}`;
    await tentarEmitir(t.desligado, 'ALERTA_SISTEMA', entidadeId);
    expect(await contarPorEntidade(t.desligado, entidadeId, 'ALERTA_SISTEMA')).toBe(1);
  });

  it('caminho createManyAndReturn (notificarAdministradores, ALERTA_SISTEMA) continua a escrever com TRANSPORTE desligado', async () => {
    const ids = await notificarAdministradores(db, t.desligado.tenantId, {
      titulo: 'Aviso de subscrição C26',
      mensagem: 'Teste do caminho em lote.',
    });
    expect(ids.length).toBeGreaterThan(0);
    const linhas = await db.notificacao.findMany({ where: { id: { in: ids } }, select: { tipo: true, userId: true } });
    expect(linhas.map((l: { userId: string }) => l.userId)).toContain(t.desligado.userId);
    expect(new Set(linhas.map((l: { tipo: string }) => l.tipo))).toEqual(new Set(['ALERTA_SISTEMA']));
  });
});
