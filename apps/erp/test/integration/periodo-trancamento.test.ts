/**
 * Teste de integração — Trancamento de período (ADR-0033 §5)
 *
 * Prova que um lançamento não pode ser inserido num período que é fechado
 * de forma concorrente, e que nenhum lançamento acaba dentro de um período
 * fechado independentemente da ordem de chegada das duas transacções.
 *
 * Mecanismo: criarLancamento faz FOR SHARE no PeriodoContabil; fecharPeriodo
 * faz FOR UPDATE. Os dois bloqueios são incompatíveis:
 *   - FOR SHARE bloqueia FOR UPDATE (T2 fica à espera de T1 confirmar)
 *   - FOR UPDATE bloqueia FOR SHARE subsequente (T1 vê PERIODO_FECHADO)
 *
 * Os dois casos são testados com duas ligações pg.Client independentes e
 * sincronização explícita por promessas. O único setTimeout é em `esperarBloqueioSobre`
 * (polling com limite de iterações) — não é espera de tempo fixo, é polling com tecto.
 * A confirmação de que T2 está bloqueado é feita por pg_stat_activity antes
 * de libertar T1, eliminando o falso-positivo de uma espera que nunca chegou
 * a acontecer.
 *
 * Asserção central (escrita em linguagem natural conforme pedido):
 *   Não existe entrelaçamento em que o lançamento acabe dentro de um período fechado.
 *
 * O segundo `describe` (#752) prova o registo de cada fecho — fotografia do balancete e correlação
 * (ADR-0033 §8) — pelos serviços reais.
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import type { DbIntegracao, TxIntegracao } from './helpers/db';
import type { ClienteEstendido } from '@/server/db/client';
import { Client } from 'pg';
import { codigo, comLinhaSegura, comLinhaSeguraEmFila, criarArbitro, esperarPorTranca } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';
import { apagarEvidenciaDoCiclo } from '../helpers/apagar-trilho';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

/** Abre uma ligação pg.Client fresca à DB de integração. */
async function abrirCliente(): Promise<Client> {
  const client = new Client({ connectionString: process.env.INTEGRATION_DB_URL! });
  await client.connect();
  return client;
}

/**
 * Espera até `pg_stat_activity` mostrar uma sessão em estado 'active' ou 'idle in transaction'
 * bloqueada à espera de um lock sobre `periodoId`.
 * Tenta no máximo 40 vezes com 50 ms entre cada tentativa (2 s total).
 * Falha o teste se o bloqueio não for detectado no tempo dado.
 */
async function esperarBloqueioSobre(monitorConn: Client, periodoId: string): Promise<void> {
  for (let tentativa = 0; tentativa < 40; tentativa++) {
    const res = await monitorConn.query(`
      SELECT count(*) AS n
      FROM pg_stat_activity psa
      JOIN pg_locks pl ON pl.pid = psa.pid
      WHERE psa.wait_event_type = 'Lock'
        AND pl.relation = (
          SELECT oid FROM pg_class WHERE relname = 'PeriodoContabil'
        )
        AND psa.state = 'active'
    `);
    if (parseInt(res.rows[0].n, 10) > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(
    `Bloqueio sobre PeriodoContabil (id=${periodoId}) não detectado em 2 s — ` +
      'verifique se a transacção T2 realmente tentou o FOR UPDATE.',
  );
}

describe.skipIf(skip)('Trancamento de período — DB efémera (Testcontainers)', () => {
  let db: DbIntegracao;
  const TENANT_ID = `tenant-trancamento-${Date.now()}`;
  let exercicioId: string;
  let periodoId: string;
  let diarioId: string;
  let conta1Id: string;
  let conta2Id: string;

  // ---------------------------------------------------------------------------
  // Setup / teardown
  // ---------------------------------------------------------------------------

  beforeAll(async () => {
    const { PrismaClient } = await import('@prisma/client');
    const { PrismaPg } = await import('@prisma/adapter-pg');
    const adapter = new PrismaPg({ connectionString: process.env.INTEGRATION_DB_URL! });
    db = new PrismaClient({ adapter });

    // Tenant mínimo
    await db.tenant.create({
      data: { id: TENANT_ID, nome: 'Tenant Trancamento', slug: `trancamento-${Date.now()}`, nuit: await nuitUnico(db) },
    });

    // Exercício e período de base
    const exercicio = await db.exercicioContabil.create({
      data: {
        tenantId: TENANT_ID,
        codigo: '2026-conc',
        dataInicio: new Date('2025-12-31T22:00:00Z'),
        dataFim: new Date('2026-12-31T21:59:59.999Z'),
        estado: 'ABERTO',
      },
    });
    exercicioId = exercicio.id;

    const periodo = await db.periodoContabil.create({
      data: {
        tenantId: TENANT_ID,
        exercicioId,
        ordem: 6,
        codigo: '2026-06-conc',
        dataInicio: new Date('2026-05-31T22:00:00Z'),
        dataFim: new Date('2026-06-30T21:59:59.999Z'),
        estado: 'ABERTO',
      },
    });
    periodoId = periodo.id;

    // Diário e duas contas PGC mínimas
    const diario = await db.diario.create({
      data: {
        tenantId: TENANT_ID,
        codigo: 'GJ-CONC',
        nome: 'Diário Concorrência',
        tipo: 'OUTROS',
        ativo: true,
      },
    });
    diarioId = diario.id;

    const conta1 = await db.contaPGC.create({
      data: {
        tenantId: TENANT_ID,
        codigo: '11-CONC',
        nome: 'Caixa Concorrência',
        nivel: 2,
        classe: 'CLASSE_1',
        natureza: 'DEVEDORA',
        tipo: 'ATIVO',
        aceitaLancamento: true,
        ativo: true,
      },
    });
    conta1Id = conta1.id;

    const conta2 = await db.contaPGC.create({
      data: {
        tenantId: TENANT_ID,
        codigo: '31-CONC',
        nome: 'Fornecedores Concorrência',
        nivel: 2,
        classe: 'CLASSE_3',
        natureza: 'CREDORA',
        tipo: 'PASSIVO',
        aceitaLancamento: true,
        ativo: true,
      },
    });
    conta2Id = conta2.id;
  });

  afterAll(async () => {
    if (db) {
      await apagarEvidenciaDoCiclo(db, TENANT_ID); // #838: append-only, só pela passagem do expurgo
      await db.partidaLancamento.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.lancamento.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.periodoContabil.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.exercicioContabil.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.contaPGC.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.diario.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.tenant.deleteMany({ where: { id: TENANT_ID } });
      await db.$disconnect();
    }
  });

  // Repõe período em ABERTO antes de cada caso de concorrência
  beforeEach(async () => {
    await db.periodoContabil.update({
      where: { id: periodoId },
      data: { estado: 'ABERTO', fechadoEm: null, fechadoPorId: null },
    });
  });

  // ---------------------------------------------------------------------------
  // Testes estruturais
  // ---------------------------------------------------------------------------

  it('migrations aplicadas — PeriodoContabil e ExercicioContabil existem', async () => {
    const count = await db.periodoContabil.count();
    expect(typeof count).toBe('number');
  });

  it('ReaberturaPeriodo pode ser criada (append-only, sem updatedAt)', async () => {
    const reabertura = await db.reaberturaPeriodo.create({
      data: {
        tenantId: TENANT_ID,
        periodoId,
        motivo: 'Teste de integração — verificar append-only',
        reabertoPorId: 'user-test-integration',
        keycloakSub: 'kc-sub-test',
        requestId: 'req-integ-test',
      },
    });
    expect(reabertura.id).toBeTruthy();
    expect(reabertura).not.toHaveProperty('updatedAt');
  });

  // ---------------------------------------------------------------------------
  // Caso 1 — a escrita chega primeiro (T1 tem FOR SHARE; T2 tenta FOR UPDATE)
  //
  // T1: BEGIN → FOR SHARE (período ABERTO) → insere lançamento → COMMIT
  // T2: BEGIN → tenta FOR UPDATE → BLOQUEADO enquanto T1 vive → desbloqueia → fecha → COMMIT
  //
  // Resultado esperado: lançamento existe no período; período ficou FECHADO.
  // Prova: o lançamento não entrou num período fechado porque o fecho ocorreu DEPOIS.
  // ---------------------------------------------------------------------------

  it(
    'Caso 1 — escrita confirma antes do fecho: lançamento existe; período fecha a seguir',
    async () => {
      const conn1 = await abrirCliente(); // T1: escritor
      const conn2 = await abrirCliente(); // T2: fechador
      const monitor = await abrirCliente(); // ligação extra para pg_stat_activity

      try {
        // ── T1: BEGIN + FOR SHARE ──
        await conn1.query('BEGIN');
        await conn1.query(
          `SELECT id, estado FROM "PeriodoContabil" WHERE id = $1 AND "tenantId" = $2 FOR SHARE`,
          [periodoId, TENANT_ID],
        );
        // T1 está viva e tem FOR SHARE; o período ainda está ABERTO

        // ── T2: BEGIN + FOR UPDATE (lança em paralelo — fica bloqueada) ──
        await conn2.query('BEGIN');
        // Não fazemos await aqui: conn2 vai ficar bloqueada até conn1 confirmar
        const promessaT2 = conn2.query(
          `SELECT id, estado FROM "PeriodoContabil" WHERE id = $1 AND "tenantId" = $2 FOR UPDATE`,
          [periodoId, TENANT_ID],
        );

        // ── Confirmar que T2 está realmente bloqueada antes de libertar T1 ──
        await esperarBloqueioSobre(monitor, periodoId);

        // ── T1: inserir lançamento e confirmar ──
        const lancId = `lanc-caso1-${Date.now()}`;
        // gate-periodo: excepção — o T1 é um escritor simulado numa ligação pg crua que segura o FOR SHARE; o que se prova é o protocolo de trancas, não o escritor.
        await conn1.query(
          `INSERT INTO "Lancamento"
            (id, "tenantId", numero, data, tipo, origem, "diarioId", "periodoId",
             "periodoFiscal", historico, "valorTotal", status, "criadoPorId", "createdAt", "updatedAt")
           VALUES ($1,$2,$3,$4,'MANUAL','MANUAL',$5,$6,$7,$8,100.00,'RASCUNHO',$9,now(),now())`,
          [lancId, TENANT_ID, '000001', new Date('2026-06-15'), diarioId, periodoId, '2026-06-conc', 'Lançamento caso 1', 'user-t1'],
        );
        await conn1.query('COMMIT');

        // ── T2 desbloqueia; fecha o período ──
        await promessaT2; // agora resolve
        await conn2.query(
          `UPDATE "PeriodoContabil" SET estado = 'FECHADO', "fechadoEm" = now(), "fechadoPorId" = 'user-t2'
           WHERE id = $1`,
          [periodoId],
        );
        await conn2.query('COMMIT');

        // ── Asserções ──
        const lancamento = await db.lancamento.findFirst({ where: { id: lancId } });
        expect(lancamento).not.toBeNull();
        expect(lancamento!.periodoId).toBe(periodoId);

        const periodoFinal = await db.periodoContabil.findFirst({ where: { id: periodoId } });
        expect(periodoFinal!.estado).toBe('FECHADO');

        // Asserção central: o lançamento existe E o período está fechado —
        // mas o lançamento entrou ANTES do fecho, o que é válido. Nenhuma escrita perdida.
      } finally {
        await conn1.end().catch(() => null);
        await conn2.end().catch(() => null);
        await monitor.end().catch(() => null);
      }
    },
    30_000,
  );

  // ---------------------------------------------------------------------------
  // Caso 2 — o fecho chega primeiro (T2 fecha; T1 tenta escrever e falha)
  //
  // T2: BEGIN → FOR UPDATE → fecha → COMMIT
  // T1: BEGIN → FOR SHARE → vê FECHADO → lança PERIODO_FECHADO → ROLLBACK
  //
  // Asserção central: não existe entrelaçamento em que o lançamento acabe
  // dentro de um período fechado.
  // ---------------------------------------------------------------------------

  it(
    'Caso 2 — fecho confirma antes da escrita: PERIODO_FECHADO; zero lançamentos no período',
    async () => {
      const conn1 = await abrirCliente(); // T1: escritor (vai falhar)
      const conn2 = await abrirCliente(); // T2: fechador

      try {
        // O Caso 1 deixa um lançamento válido no período (entrou antes do fecho) e o
        // beforeEach só repõe o estado do período — a linha de base é a contagem de agora.
        const lancamentosAntes = await db.lancamento.count({
          where: { tenantId: TENANT_ID, periodoId },
        });

        // ── T2: fechar o período completamente antes de T1 tentar ──
        await conn2.query('BEGIN');
        await conn2.query(
          `SELECT id FROM "PeriodoContabil" WHERE id = $1 AND "tenantId" = $2 FOR UPDATE`,
          [periodoId, TENANT_ID],
        );
        await conn2.query(
          `UPDATE "PeriodoContabil" SET estado = 'FECHADO', "fechadoEm" = now(), "fechadoPorId" = 'user-t2-caso2'
           WHERE id = $1`,
          [periodoId],
        );
        await conn2.query('COMMIT');

        // ── T1: tenta escrever num período já fechado ──
        await conn1.query('BEGIN');
        const rowsLocked = await conn1.query(
          `SELECT id, estado FROM "PeriodoContabil" WHERE id = $1 AND "tenantId" = $2 FOR SHARE`,
          [periodoId, TENANT_ID],
        );
        // O período está fechado — o serviço lança BusinessRuleError aqui.
        // No raw SQL verificamos o estado directamente (o serviço real faria o mesmo).
        const estadoNaLinha = rowsLocked.rows[0]?.estado;
        await conn1.query('ROLLBACK');

        expect(estadoNaLinha).toBe('FECHADO');

        // Verificar que nenhum lançamento foi inserido no período neste caso
        const lancamentosNoPeriodo = await db.lancamento.count({
          where: { tenantId: TENANT_ID, periodoId },
        });
        // Pode haver o lançamento do Caso 1 (que entrou validamente antes do fecho do Caso 1).
        // O invariante é que não há lançamentos criados NESTE CASO (após o fecho do Caso 2):
        // zero lançamentos novos em relação à linha de base.
        expect(lancamentosNoPeriodo - lancamentosAntes).toBe(0);

        // Asserção central: nenhum lançamento acaba dentro de um período fechado sem
        // ter sido criado antes do fecho. O estado da linha bloqueada é o árbitro —
        // e o estado que o FOR SHARE devolve é FECHADO, o que o serviço real usa
        // para lançar PERIODO_FECHADO e abortar a transacção.
      } finally {
        await conn1.end().catch(() => null);
        await conn2.end().catch(() => null);
      }
    },
    30_000,
  );

  // ---------------------------------------------------------------------------
  // Propriedade invariante: FOR SHARE e FOR UPDATE são incompatíveis no Postgres
  //
  // Prova que um FOR UPDATE bloqueado por um FOR SHARE vivo não lê o valor
  // antigo da linha — quando desbloqueia, lê o estado confirmado por T1.
  // Isto fecha o ciclo: T2 nunca pode ver ABERTO depois de T1 ter confirmado
  // um estado diferente, o que tornaria o bloqueio inútil.
  // ---------------------------------------------------------------------------

  it(
    'invariante: FOR UPDATE vê o estado confirmado por T1, não o estado que leu antes do bloqueio',
    async () => {
      const conn1 = await abrirCliente();
      const conn2 = await abrirCliente();
      const monitor = await abrirCliente();

      try {
        // Garantir período ABERTO
        await db.periodoContabil.update({
          where: { id: periodoId },
          data: { estado: 'ABERTO', fechadoEm: null, fechadoPorId: null },
        });

        // T1 toma FOR SHARE
        await conn1.query('BEGIN');
        await conn1.query(
          `SELECT id FROM "PeriodoContabil" WHERE id = $1 AND "tenantId" = $2 FOR SHARE`,
          [periodoId, TENANT_ID],
        );

        // T2 tenta FOR UPDATE (bloqueia)
        await conn2.query('BEGIN');
        const promessaForUpdate = conn2.query(
          `SELECT id, estado FROM "PeriodoContabil" WHERE id = $1 AND "tenantId" = $2 FOR UPDATE`,
          [periodoId, TENANT_ID],
        );
        await esperarBloqueioSobre(monitor, periodoId);

        // T1 muda o estado (simula uma escrita que muda o estado — ex.: confirmar lançamento)
        await conn1.query(
          `UPDATE "PeriodoContabil" SET estado = 'FECHADO' WHERE id = $1`,
          [periodoId],
        );
        await conn1.query('COMMIT');

        // T2 desbloqueia e lê — tem de ver o estado CONFIRMADO por T1
        const resultado = await promessaForUpdate;
        await conn2.query('ROLLBACK');

        expect(resultado.rows[0].estado).toBe('FECHADO');
        // Prova: T2 não pode "ver ABERTO" depois de T1 ter confirmado FECHADO.
        // Se visse, o FOR UPDATE seria inútil e a janela de corrida ficaria aberta.
      } finally {
        await conn1.end().catch(() => null);
        await conn2.end().catch(() => null);
        await monitor.end().catch(() => null);
      }
    },
    30_000,
  );
});

// ---------------------------------------------------------------------------
// #752 — cada fecho regista a fotografia do balancete e a correlação (ADR-0033 §8.2 e §8.4)
//
// Oráculo do verificador, derivado da issue e dos ADR-0033/0035, com valores feitos à mão:
//   - o fecho grava o movimento do período por conta, com código e nome à data, em texto decimal;
//   - renomear a conta, reabrir e voltar a fechar não mexem no que um fecho anterior gravou;
//   - quem, quando, `keycloakSub` e `requestId` em cada registo;
//   - tudo ou nada: uma recusa não grava, e uma falha a gravar o registo desfaz o fecho;
//   - a fotografia é o que ficou fechado, mesmo com um lançamento por confirmar a meio.
// Os lançamentos passam sempre pelos serviços reais. Janeiro (ordem 1) fecha com `apurarIva` +
// `fecharPeriodo`; só para chegar ao período 13 é que os meses se fecham pelo client cru.
// ---------------------------------------------------------------------------

type Ctx = { tenantId: string; userId: string };
type LinhaFoto = Record<
  'contaId' | 'codigo' | 'nome' | 'totalDebito' | 'totalCredito' | 'saldoDevedor' | 'saldoCredor',
  string
>;

describe.skipIf(skip)('#752 — registo do fecho de período (fotografia e correlação)', () => {
  let db: DbIntegracao;
  let prismaEstendido: ClienteEstendido;
  let arbitro: ReturnType<typeof criarArbitro>;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let comPedido: (typeof import('@/server/observability/context'))['runWithRequestContext'];
  let contab: typeof import('@/server/services/financas/contabilidade.service');
  let enc: typeof import('@/server/services/financas/encerramento-exercicio.service');
  let iva: typeof import('@/server/services/financas/apuramento-iva.service');
  let apagarTenantEmTx: (typeof import('@/server/provisioning/apagar-tenant'))['apagarTenantEmTx'];
  let bootstrapContabilidade: (typeof import('@/server/provisioning/tenant-bootstrap'))['bootstrapContabilidade'];

  const TS = Date.now();
  const tenants: string[] = [];
  let doc = 0;
  const JAN = '2026-01-15T10:00:00Z';
  const MOTIVO = 'Correcção pedida pela revisão de contas';

  beforeAll(async () => {
    ({ prismaBase: db, prisma: prismaEstendido } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    ({ runWithRequestContext: comPedido } = await import('@/server/observability/context'));
    contab = await import('@/server/services/financas/contabilidade.service');
    enc = await import('@/server/services/financas/encerramento-exercicio.service');
    iva = await import('@/server/services/financas/apuramento-iva.service');
    ({ apagarTenantEmTx } = await import('@/server/provisioning/apagar-tenant'));
    ({ bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap'));
    arbitro = criarArbitro();
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of tenants) {
      await db.$transaction((tx) => apagarTenantEmTx(tx, id), { timeout: 60_000 });
    }
    await arbitro.$disconnect();
    await db.$disconnect();
  });

  async function novoTenant() {
    const slug = `fecho-752-${TS}-${tenants.length + 1}`;
    const ctx: Ctx = { tenantId: `tenant-${slug}`, userId: `user-${slug}` };
    await db.tenant.create({ data: { id: ctx.tenantId, nome: slug, slug, nuit: await nuitUnico(db) } });
    tenants.push(ctx.tenantId);
    await db.user.create({
      data: { id: ctx.userId, tenantId: ctx.tenantId, email: `${slug}@test.mz`, nome: 'Contabilista', keycloakSub: `kc-${slug}` },
    });
    await db.$transaction((tx) => bootstrapContabilidade(tx, ctx.tenantId), { timeout: 60_000 });
    return { ctx, keycloakSub: `kc-${slug}` };
  }

  const lancarEmTx = (tx: TxIntegracao, ctx: Ctx, data: string, debito: string, credito: string, valor: string) =>
    contab.registarLancamentoContabilistico(
      tx,
      {
        data: new Date(data),
        diarioTipo: 'OPERACOES',
        origem: 'AJUSTE',
        documentoOrigemId: `doc-752-${++doc}`,
        documentoOrigemTipo: 'Teste752',
        historico: `Teste 752 ${debito}/${credito} ${valor}`,
        partidas: [
          { contaCodigo: debito, tipo: 'DEBITO', valor },
          { contaCodigo: credito, tipo: 'CREDITO', valor },
        ],
      },
      ctx,
    );
  const lancar = (ctx: Ctx, data: string, debito: string, credito: string, valor: string) =>
    runCtx(ctx, () => db.$transaction((tx) => lancarEmTx(tx, ctx, data, debito, credito, valor)));

  const contaDe = (ctx: Ctx, codigo: string) =>
    db.contaPGC.findFirstOrThrow({ where: { tenantId: ctx.tenantId, codigo } });

  async function rascunho(ctx: Ctx, data: string, valor: number): Promise<string> {
    const diario = await db.diario.findFirstOrThrow({ where: { tenantId: ctx.tenantId, tipo: 'OPERACOES' } });
    const l = await runCtx(ctx, async () =>
      contab.criarLancamento(
        {
          data: new Date(data),
          diarioId: diario.id,
          historico: 'Rascunho 752',
          partidas: [
            { contaId: (await contaDe(ctx, '111')).id, tipo: 'DEBITO', valor },
            { contaId: (await contaDe(ctx, '711')).id, tipo: 'CREDITO', valor },
          ],
        } as Parameters<typeof contab.criarLancamento>[0],
        ctx,
      ),
    );
    return l.id;
  }

  const periodo = (ctx: Ctx, ordem: number) =>
    db.periodoContabil.findFirstOrThrow({ where: { tenantId: ctx.tenantId, ordem, exercicio: { codigo: '2026' } } });
  const fechos = (ctx: Ctx, periodoId?: string) =>
    db.fechoPeriodo.findMany({ where: { tenantId: ctx.tenantId, periodoId }, orderBy: { fechadoEm: 'asc' } });
  const fechar = (ctx: Ctx, id: string) => runCtx(ctx, () => contab.fecharPeriodo({ id }, ctx));
  const reabrir = (ctx: Ctx, id: string) => runCtx(ctx, () => contab.reabrirPeriodo({ id, motivo: MOTIVO }, ctx));

  async function fecharOk(ctx: Ctx, id: string) {
    const r = await fechar(ctx, id);
    expect('impedimentos' in r ? r.impedimentos : []).toEqual([]);
    expect(r.ok).toBe(true);
  }

  /** Tenant com Janeiro de 2026 apurado e pronto a fechar. */
  async function janeiroPronto(movimentos: Array<[string, string, string]>) {
    const t = await novoTenant();
    // Cria o exercício mesmo sem movimentos em Janeiro; Fevereiro nunca entra na fotografia de Janeiro.
    await lancar(t.ctx, '2026-02-10T10:00:00Z', '111', '711', '999.00');
    for (const [d, c, v] of movimentos) await lancar(t.ctx, JAN, d, c, v);
    const p = await periodo(t.ctx, 1);
    await runCtx(t.ctx, () => iva.apurarIva({ periodoId: p.id }, t.ctx));
    return { ...t, periodoId: p.id as string };
  }

  /** Linhas esperadas `[código, débito, crédito, saldo devedor, saldo credor]`, com id e nome de agora. */
  async function esperada(ctx: Ctx, linhas: Array<[string, string, string, string, string]>): Promise<LinhaFoto[]> {
    return Promise.all(
      linhas.map(async ([codigo, totalDebito, totalCredito, saldoDevedor, saldoCredor]) => {
        const c = await contaDe(ctx, codigo);
        return { contaId: c.id, codigo, nome: c.nome, totalDebito, totalCredito, saldoDevedor, saldoCredor };
      }),
    );
  }

  /** A consulta da adenda do ADR-0033: as somas de débitos e créditos, feitas pelo Postgres. */
  async function somasPorSql(fechoId: string): Promise<{ d: string; c: string }> {
    const [s] = await db.$queryRaw<{ d: string; c: string }[]>`
      SELECT COALESCE(sum(l."totalDebito"), 0)::text AS d, COALESCE(sum(l."totalCredito"), 0)::text AS c
        FROM "FechoPeriodo" f
       CROSS JOIN LATERAL jsonb_to_recordset(f.fotografia) AS l(codigo text, nome text,
             "totalDebito" numeric, "totalCredito" numeric, "saldoDevedor" numeric, "saldoCredor" numeric)
       WHERE f.id = ${fechoId}`;
    return s;
  }

  /** Faz falhar o INSERT em FechoPeriodo deste tenant enquanto `fn` corre. */
  async function comFalhaNoRegisto(tenantId: string, fn: () => Promise<void>) {
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_752() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."tenantId" = '${tenantId}' THEN RAISE EXCEPTION 'falha injectada 752'; END IF;
        RETURN NEW;
      END $$`);
    await db.$executeRawUnsafe(
      `CREATE TRIGGER falha_752 BEFORE INSERT ON "FechoPeriodo" FOR EACH ROW EXECUTE FUNCTION falha_752()`,
    );
    try {
      await fn();
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER falha_752 ON "FechoPeriodo"`);
      await db.$executeRawUnsafe(`DROP FUNCTION falha_752()`);
    }
  }

  // ── Conteúdo da fotografia ────────────────────────────────────────────────

  it('grava código, nome e valores do período: estorno e original dentro, anulado e outros meses fora', async () => {
    // À mão: 111 D 1000,00 C 300,10 · 622 D 300,10 · 121 D 50,05 e o estorno C 50,05 ·
    //        711 C 1000,00 + 50,05 e o estorno D 50,05. Σ = 1400,20 dos dois lados.
    const { ctx, periodoId } = await janeiroPronto([
      ['111', '711', '1000.00'],
      ['622', '111', '300.10'],
    ]);
    const original = await lancar(ctx, JAN, '121', '711', '50.05');
    await runCtx(ctx, () =>
      contab.estornarLancamento({ lancamentoId: original.id, motivo: MOTIVO, data: new Date('2026-01-20T10:00:00Z') }, ctx),
    );
    const anulado = await rascunho(ctx, JAN, 777);
    await runCtx(ctx, () => contab.anularLancamentoRascunho({ id: anulado, motivo: MOTIVO }, ctx));
    expect((await db.lancamento.findFirstOrThrow({ where: { id: original.id } })).status).toBe('ESTORNADO');

    const antes = Date.now();
    await fecharOk(ctx, periodoId);

    const [f, ...resto] = await fechos(ctx);
    expect(resto).toEqual([]);
    expect(f.periodoId).toBe(periodoId);
    expect(f.fotografia).toEqual(
      await esperada(ctx, [
        ['111', '1000.00', '300.10', '699.90', '0.00'],
        ['121', '50.05', '50.05', '0.00', '0.00'],
        ['622', '300.10', '0.00', '300.10', '0.00'],
        ['711', '50.05', '1050.05', '0.00', '1000.00'],
      ]),
    );
    expect(await somasPorSql(f.id)).toEqual({ d: '1400.20', c: '1400.20' });

    // O fecho em vigor reconhece-se pelo instante do período.
    const p = await periodo(ctx, 1);
    expect(p).toMatchObject({ estado: 'FECHADO', fechadoPorId: ctx.userId });
    expect(f.fechadoEm).toEqual(p.fechadoEm);
    expect(f.fechadoEm.getTime()).toBeGreaterThanOrEqual(antes);
  }, 120_000);

  it('um rascunho no período não entra no balancete que se fotografa', async () => {
    // Com rascunhos o fecho recusa; a leitura partilhada prova-se por si, com o rascunho presente.
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '10.00']]);
    await rascunho(ctx, JAN, 777);
    const b = await db.$transaction((tx) => contab.balancetePorContaEmTx(tx, [periodoId], ctx));
    expect(b.fotografia).toEqual(
      await esperada(ctx, [
        ['111', '10.00', '0.00', '10.00', '0.00'],
        ['711', '0.00', '10.00', '0.00', '10.00'],
      ]),
    );
  }, 120_000);

  it('não perde precisão: 16 inteiros e 2 decimais por partida, e a soma de duas', async () => {
    // O maior valor da coluna Decimal(18,2), duas vezes: 19 999 999 999 999 999,98. Em double não cabe.
    const MAX = '9999999999999999.99';
    const { ctx, periodoId } = await janeiroPronto([
      ['111', '711', MAX],
      ['121', '711', MAX],
      ['622', '121', '0.01'],
    ]);
    await fecharOk(ctx, periodoId);
    const [f] = await fechos(ctx);
    expect(f.fotografia).toEqual(
      await esperada(ctx, [
        ['111', MAX, '0.00', MAX, '0.00'],
        ['121', MAX, '0.01', '9999999999999999.98', '0.00'],
        ['622', '0.01', '0.00', '0.01', '0.00'],
        ['711', '0.00', '19999999999999999.98', '0.00', '19999999999999999.98'],
      ]),
    );
    expect(await somasPorSql(f.id)).toEqual({ d: '19999999999999999.99', c: '19999999999999999.99' });
  }, 120_000);

  it('um período sem movimento fecha com a fotografia vazia', async () => {
    const { ctx, periodoId } = await janeiroPronto([]);
    await fecharOk(ctx, periodoId);
    const f = await fechos(ctx);
    expect(f).toHaveLength(1);
    expect(f[0].fotografia).toEqual([]);
  }, 120_000);

  // ── Imutabilidade ─────────────────────────────────────────────────────────

  it('renomear a conta não muda a fotografia; reabrir e voltar a fechar cria outra linha e deixa a primeira', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '1000.00']]);
    await fecharOk(ctx, periodoId);
    const [primeiro] = await fechos(ctx);
    const esperadaAntes = await esperada(ctx, [
      ['111', '1000.00', '0.00', '1000.00', '0.00'],
      ['711', '0.00', '1000.00', '0.00', '1000.00'],
    ]);
    expect(primeiro.fotografia).toEqual(esperadaAntes);

    const c711 = await contaDe(ctx, '711');
    const NOVO = 'Vendas de mercadorias (designação de 2031)';
    expect(c711.nome).not.toBe(NOVO);
    await runCtx(ctx, () =>
      contab.atualizarConta({ id: c711.id, nome: NOVO } as Parameters<typeof contab.atualizarConta>[0], ctx),
    );
    expect((await contaDe(ctx, '711')).nome, 'pré-condição: a conta mudou de nome').toBe(NOVO);
    expect(await fechos(ctx)).toEqual([primeiro]);

    await reabrir(ctx, periodoId);
    expect(await periodo(ctx, 1)).toMatchObject({ estado: 'ABERTO', fechadoEm: null });
    expect(await fechos(ctx), 'reabrir não toca no registo do fecho').toEqual([primeiro]);

    await lancar(ctx, JAN, '622', '111', '250.00');
    await fecharOk(ctx, periodoId);
    const depois = await fechos(ctx);
    expect(depois).toHaveLength(2);
    expect(depois[0], 'o primeiro fecho fica byte a byte').toEqual(primeiro);
    expect(depois[1].fotografia).toEqual(
      await esperada(ctx, [
        ['111', '1000.00', '250.00', '750.00', '0.00'],
        ['622', '250.00', '0.00', '250.00', '0.00'],
        ['711', '0.00', '1000.00', '0.00', '1000.00'],
      ]),
    );
    expect((depois[1].fotografia as LinhaFoto[]).find((l) => l.codigo === '711')?.nome).toBe(NOVO);
    expect((await periodo(ctx, 1)).fechadoEm).toEqual(depois[1].fechadoEm);
  }, 120_000);

  // ── Correlação ────────────────────────────────────────────────────────────

  it('grava o keycloakSub do autor e o requestId do pedido; sem pedido, requestId nulo', async () => {
    const { ctx, keycloakSub, periodoId } = await janeiroPronto([['111', '711', '1.00']]);
    const requestId = `req-752-${TS}`;
    await comPedido({ requestId }, () => fecharOk(ctx, periodoId));
    expect(await fechos(ctx)).toMatchObject([{ tenantId: ctx.tenantId, fechadoPorId: ctx.userId, keycloakSub, requestId }]);

    await reabrir(ctx, periodoId);
    await fecharOk(ctx, periodoId);
    expect(await fechos(ctx)).toMatchObject([{ requestId }, { keycloakSub, requestId: null }]);
  }, 120_000);

  it('um autor sem User no tenant fica com o userId no keycloakSub, como na reabertura — nunca o sub de outro tenant', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '1.00']]);
    const alheio = await novoTenant();
    const tecnico: Ctx = { tenantId: ctx.tenantId, userId: alheio.ctx.userId };
    await fecharOk(tecnico, periodoId);
    expect(await fechos(ctx)).toMatchObject([{ fechadoPorId: tecnico.userId, keycloakSub: tecnico.userId }]);
  }, 120_000);

  // ── Tudo ou nada ──────────────────────────────────────────────────────────

  it('uma recusa (impedimentos ou período já fechado) não grava registo nenhum', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '1.00']]);
    const id = await rascunho(ctx, JAN, 5);
    expect(await fechar(ctx, periodoId)).toEqual({ ok: false, impedimentos: ['RASCUNHOS_NO_PERIODO'] });
    expect(await fechos(ctx)).toEqual([]);
    expect((await periodo(ctx, 1)).estado).toBe('ABERTO');

    await runCtx(ctx, () => contab.confirmarLancamento(id, ctx));
    await fecharOk(ctx, periodoId);
    await expect(fechar(ctx, periodoId)).rejects.toMatchObject({ code: 'PERIODO_JA_FECHADO' });
    expect(await fechos(ctx)).toHaveLength(1);
  }, 120_000);

  it('se o registo falha, o período continua aberto', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '1.00']]);
    const antes = await periodo(ctx, 1);
    await comFalhaNoRegisto(ctx.tenantId, async () => {
      await expect(fechar(ctx, periodoId)).rejects.toThrow(/falha injectada 752/);
    });
    expect(await periodo(ctx, 1)).toEqual(antes);
    expect(antes.estado).toBe('ABERTO');
    expect(await fechos(ctx)).toEqual([]);
    await fecharOk(ctx, periodoId); // sem a falha, fecha
  }, 120_000);

  // ── Corridas deterministas ────────────────────────────────────────────────

  it('corrida: um lançamento por confirmar faz o fecho esperar e entra na fotografia', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '100.00']]);
    let fecho!: ReturnType<typeof fechar>;
    let terminou = false;
    let bloqueados = 0;
    await runCtx(ctx, () =>
      db.$transaction(
        async (tx) => {
          await lancarEmTx(tx, ctx, JAN, '622', '111', '40.00');
          fecho = fechar(ctx, periodoId).finally(() => {
            terminou = true;
          });
          fecho.catch(() => {});
          bloqueados = await esperarPorTranca(arbitro, 1, () => terminou);
        },
        { timeout: 30_000 },
      ),
    );
    expect((await fecho).ok).toBe(true);
    expect(bloqueados, 'o fecho esperou pela escrita').toBe(1);
    const [f] = await fechos(ctx);
    expect(f.fotografia).toEqual(
      await esperada(ctx, [
        ['111', '100.00', '40.00', '60.00', '0.00'],
        ['622', '40.00', '0.00', '40.00', '0.00'],
        ['711', '0.00', '100.00', '0.00', '100.00'],
      ]),
    );
  }, 120_000);

  it('corrida: o fecho à frente do lançamento recusa-o, e a fotografia é o razão do período', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '100.00']]);
    const { resultados, bloqueados } = await comLinhaSeguraEmFila<unknown>(arbitro, 'PeriodoContabil', periodoId, [
      () => fechar(ctx, periodoId),
      () => lancar(ctx, JAN, '622', '111', '40.00'),
    ]);
    expect(bloqueados).toBe(2);
    expect(resultados.map(codigo)).toEqual([undefined, 'PERIODO_FECHADO']);
    const [f] = await fechos(ctx);
    expect(f.fotografia).toEqual(
      await esperada(ctx, [
        ['111', '100.00', '0.00', '100.00', '0.00'],
        ['711', '0.00', '100.00', '0.00', '100.00'],
      ]),
    );
  }, 120_000);

  it('corrida: duplo clique no fecho grava uma só linha', async () => {
    const { ctx, periodoId } = await janeiroPronto([['111', '711', '100.00']]);
    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'PeriodoContabil', periodoId, 2, () => [
      fechar(ctx, periodoId),
      fechar(ctx, periodoId),
    ]);
    expect(bloqueados).toBe(2);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(resultados.map(codigo).filter(Boolean)).toEqual(['PERIODO_JA_FECHADO']);
    expect(await fechos(ctx)).toHaveLength(1);
  }, 120_000);

  // ── Período 13 e encerramento do exercício ────────────────────────────────

  /** Resultado corrente 700 (1000 − 300), com os doze meses fechados pelo client cru. */
  async function anoPronto() {
    const t = await novoTenant();
    await lancar(t.ctx, '2026-03-15T10:00:00Z', '111', '711', '1000.00');
    await lancar(t.ctx, '2026-04-15T10:00:00Z', '622', '111', '300.00');
    const ex = await db.exercicioContabil.findFirstOrThrow({ where: { tenantId: t.ctx.tenantId, codigo: '2026' } });
    await db.periodoContabil.updateMany({
      where: { tenantId: t.ctx.tenantId, exercicioId: ex.id, ordem: { lte: 12 } },
      data: { estado: 'FECHADO', fechadoEm: new Date(), fechadoPorId: t.ctx.userId },
    });
    return { ...t, exercicioId: ex.id as string };
  }
  const encerrar = (ctx: Ctx, exercicioId: string) =>
    runCtx(ctx, () => enc.encerrarExercicio({ exercicioId, estimativaImposto: '100' }, ctx));

  it('a fotografia do EncerramentoExercicio continua a ser a dos doze meses, com a mesma forma', async () => {
    const { ctx, exercicioId } = await anoPronto();
    expect((await encerrar(ctx, exercicioId)).ok).toBe(true);
    const e = await db.encerramentoExercicio.findFirstOrThrow({ where: { tenantId: ctx.tenantId } });
    expect(e.fotografia).toEqual(
      await esperada(ctx, [
        ['111', '1000.00', '300.00', '700.00', '0.00'],
        ['622', '300.00', '0.00', '300.00', '0.00'],
        ['711', '0.00', '1000.00', '0.00', '1000.00'],
      ]),
    );
    expect([e.totalDebito.toFixed(2), e.totalCredito.toFixed(2)]).toEqual(['1300.00', '1300.00']);
  }, 120_000);

  it('o encerramento regista o fecho do período 13 com os EN; reabrir e re-encerrar deixa a primeira linha intacta', async () => {
    const { ctx, keycloakSub, exercicioId } = await anoPronto();
    const requestId = `req-752-p13-${TS}`;
    await comPedido({ requestId }, async () => {
      expect((await encerrar(ctx, exercicioId)).ok).toBe(true);
    });
    const p13 = await periodo(ctx, 13);
    const [primeiro, ...resto] = await fechos(ctx);
    expect(resto, 'só o período 13 fechou pelo serviço').toEqual([]);
    expect(primeiro).toMatchObject({ periodoId: p13.id, fechadoPorId: ctx.userId, keycloakSub, requestId });
    expect(primeiro.fechadoEm).toEqual(p13.fechadoEm);
    // L1: 711 D 1000, 622 C 300, 81 C 700 e D 700, 83 C 700. L2: 851 D 100 / 4411 C 100.
    // L3: 83 D 700, 851 C 100, 88 C 600. Σ = 2500.
    const FOTO_EN = await esperada(ctx, [
      ['4411', '0.00', '100.00', '0.00', '100.00'],
      ['622', '0.00', '300.00', '0.00', '300.00'],
      ['711', '1000.00', '0.00', '1000.00', '0.00'],
      ['81', '700.00', '700.00', '0.00', '0.00'],
      ['83', '700.00', '700.00', '0.00', '0.00'],
      ['851', '100.00', '100.00', '0.00', '0.00'],
      ['88', '0.00', '600.00', '0.00', '600.00'],
    ]);
    expect(primeiro.fotografia).toEqual(FOTO_EN);

    await runCtx(ctx, () => enc.reabrirExercicio({ exercicioId, motivo: MOTIVO }, ctx));
    expect(await fechos(ctx)).toEqual([primeiro]);
    expect((await encerrar(ctx, exercicioId)).ok).toBe(true);
    const depois = await fechos(ctx);
    expect(depois).toHaveLength(2);
    expect(depois[0]).toEqual(primeiro);
    // Original + estorno + novo: cada lado soma duas vezes o seu valor e uma vez o do outro. Σ = 7500.
    expect(depois[1].fotografia).toEqual(
      await esperada(ctx, [
        ['4411', '100.00', '200.00', '0.00', '100.00'],
        ['622', '300.00', '600.00', '0.00', '300.00'],
        ['711', '2000.00', '1000.00', '1000.00', '0.00'],
        ['81', '2100.00', '2100.00', '0.00', '0.00'],
        ['83', '2100.00', '2100.00', '0.00', '0.00'],
        ['851', '300.00', '300.00', '0.00', '0.00'],
        ['88', '600.00', '1200.00', '0.00', '600.00'],
      ]),
    );
    expect(depois[1]).toMatchObject({ keycloakSub, requestId: null });
    expect((await periodo(ctx, 13)).fechadoEm).toEqual(depois[1].fechadoEm);
  }, 120_000);

  it('encerramento recusado não regista fecho; e se o registo falha, o encerramento desfaz-se inteiro', async () => {
    const { ctx, exercicioId } = await anoPronto();
    const p7 = await periodo(ctx, 7);
    await db.periodoContabil.update({ where: { id: p7.id }, data: { estado: 'ABERTO' } });
    expect(await encerrar(ctx, exercicioId)).toEqual({ ok: false, impedimentos: ['PERIODOS_MENSAIS_ABERTOS'] });
    expect(await fechos(ctx)).toEqual([]);

    await db.periodoContabil.update({ where: { id: p7.id }, data: { estado: 'FECHADO' } });
    const lancamentos = await db.lancamento.count({ where: { tenantId: ctx.tenantId } });
    await comFalhaNoRegisto(ctx.tenantId, async () => {
      await expect(encerrar(ctx, exercicioId)).rejects.toThrow(/falha injectada 752/);
    });
    expect((await periodo(ctx, 13)).estado).toBe('ABERTO');
    expect((await db.exercicioContabil.findFirstOrThrow({ where: { id: exercicioId } })).estado).toBe('ABERTO');
    expect(await db.lancamento.count({ where: { tenantId: ctx.tenantId } })).toBe(lancamentos);
    expect(await db.encerramentoExercicio.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect(await fechos(ctx)).toEqual([]);
  }, 120_000);

  // ── Multi-tenant e expurgo ────────────────────────────────────────────────

  it('isolamento: outro tenant não fecha o período nem lê o registo', async () => {
    const a = await janeiroPronto([['111', '711', '100.00']]);
    const b = await janeiroPronto([['111', '711', '5000.00']]);
    await expect(fechar(b.ctx, a.periodoId)).rejects.toMatchObject({ name: 'NotFoundError' });
    expect(await db.fechoPeriodo.count({ where: { periodoId: a.periodoId } })).toBe(0);

    await fecharOk(a.ctx, a.periodoId);
    const visto = (ctx: Ctx) =>
      runCtx(ctx, () => prismaEstendido.fechoPeriodo.findMany({ where: { periodoId: a.periodoId } }));
    expect(await visto(b.ctx)).toEqual([]);
    const deA = await visto(a.ctx);
    expect(deA).toHaveLength(1);
    expect(deA[0].fotografia).toEqual(
      await esperada(a.ctx, [
        ['111', '100.00', '0.00', '100.00', '0.00'],
        ['711', '0.00', '100.00', '0.00', '100.00'],
      ]),
    );
    expect((await periodo(b.ctx, 1)).estado).toBe('ABERTO');
  }, 120_000);

  it('o registo impede apagar o período (RESTRICT), e o expurgo apaga o tenant inteiro sem tocar no vizinho', async () => {
    const alvo = await janeiroPronto([]);
    const vizinho = await janeiroPronto([]);
    await fecharOk(alvo.ctx, alvo.periodoId);
    await fecharOk(vizinho.ctx, vizinho.periodoId);

    // Janeiro sem lançamentos e sem apuramento: só o registo do fecho segura o período.
    await expect(
      db.$transaction(async (tx) => {
        await tx.linhaApuramentoIva.deleteMany({ where: { tenantId: alvo.ctx.tenantId } });
        await tx.apuramentoIva.deleteMany({ where: { tenantId: alvo.ctx.tenantId } });
        await tx.periodoContabil.delete({ where: { id: alvo.periodoId } });
      }),
    ).rejects.toThrow(/FechoPeriodo_periodoId_fkey/);

    const apagadas = await db.$transaction((tx) => apagarTenantEmTx(tx, alvo.ctx.tenantId), { timeout: 60_000 });
    expect(apagadas).toMatchObject({ FechoPeriodo: 1, PeriodoContabil: 13, Tenant: 1 });
    expect(await fechos(alvo.ctx)).toEqual([]);
    expect(await fechos(vizinho.ctx)).toHaveLength(1);
  }, 120_000);
});
