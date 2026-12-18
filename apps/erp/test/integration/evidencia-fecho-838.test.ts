/**
 * Oráculo — issue #838: o fecho e a reabertura de um período vão ao trilho, e a evidência do ciclo
 * contabilístico é append-only NA BASE (migração `*_evidencia_fecho_append_only`).
 *
 *   T1 `fecharPeriodo` e `reabrirPeriodo` deixam, cada um, UMA linha de `AuditLog` (PeriodoContabil,
 *      FECHAR/REABRIR, com o id do `FechoPeriodo`/`ReaberturaPeriodo`), sem a fotografia do balancete.
 *   T2 na mesma transacção: um fecho que falha a meio (antes ou depois do trilho) não deixa nada.
 *   T3 `FechoPeriodo` e `ReaberturaPeriodo`: UPDATE, DELETE e TRUNCATE recusados.
 *   T4 `EncerramentoExercicio`: as colunas do encerramento são imutáveis; `anuladoEm`, as três keys do
 *      arquivo e `arquivadoEm` passam de NULL a um valor, uma vez, e depois também não mudam.
 *   T5 o expurgo real (`apagarTenantEmTx`) leva as três tabelas do tenant; a passagem de A não apaga B.
 *
 * Os fechos e reaberturas passam pelos serviços reais (mesmo cenário que o #752 em
 * `periodo-trancamento.test.ts`): Janeiro de 2026 apurado e fechado.
 * Requer Docker. Com `SKIP_INTEGRATION=true` tudo salta.
 * Escrito pelo VERIFICADOR; um agente de implementação que o altere é BLOCKER.
 */
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DbIntegracao } from './helpers/db';
import type { ClienteEstendido } from '@/server/db/client';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

type Ctx = { tenantId: string; userId: string };

const PASSAGEM = `SELECT set_config('gespro.apagar_trilho_do_tenant', $1, true)`;
const APPEND_ONLY = /é append-only/;
const JA_PREENCHIDA = /já está preenchida/;
const JAN = '2026-01-15T10:00:00Z';
const MOTIVO = 'Correcção pedida pela revisão de contas';

/** O `data` (Json) de uma linha do `AuditLog` de fecho/arquivo. */
type DadosTrilho = { operacao: string; before: Record<string, unknown>; after: Record<string, unknown> };

describe.skipIf(skip)('#838 — fecho de período no trilho e evidência append-only na base', () => {
  let db: DbIntegracao;
  let prismaEstendido: ClienteEstendido;
  let c: Client;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let contab: typeof import('@/server/services/financas/contabilidade.service');
  let iva: typeof import('@/server/services/financas/apuramento-iva.service');
  let apagarTenantEmTx: (typeof import('@/server/provisioning/apagar-tenant'))['apagarTenantEmTx'];
  let bootstrapContabilidade: (typeof import('@/server/provisioning/tenant-bootstrap'))['bootstrapContabilidade'];

  const TS = Date.now();
  const tenants: string[] = [];
  let doc = 0;

  beforeAll(async () => {
    ({ prismaBase: db, prisma: prismaEstendido } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    contab = await import('@/server/services/financas/contabilidade.service');
    iva = await import('@/server/services/financas/apuramento-iva.service');
    ({ apagarTenantEmTx } = await import('@/server/provisioning/apagar-tenant'));
    ({ bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap'));
    c = new Client({ connectionString: process.env.INTEGRATION_DB_URL! });
    await c.connect();
  });

  afterAll(async () => {
    if (!db) return;
    for (const id of tenants) {
      const resta = await db.tenant.findUnique({ where: { id } });
      if (resta) await db.$transaction((tx) => apagarTenantEmTx(tx, id), { timeout: 60_000 });
    }
    await c?.end();
  });

  // ── Cenário ────────────────────────────────────────────────────────────────

  async function novoTenant(): Promise<Ctx> {
    const slug = `evid-838-${TS}-${tenants.length + 1}`;
    const ctx: Ctx = { tenantId: `tenant-${slug}`, userId: `user-${slug}` };
    await db.tenant.create({ data: { id: ctx.tenantId, nome: slug, slug, nuit: await nuitUnico(db) } });
    tenants.push(ctx.tenantId);
    await db.user.create({
      data: { id: ctx.userId, tenantId: ctx.tenantId, email: `${slug}@test.mz`, nome: 'Contabilista', keycloakSub: `kc-${slug}` },
    });
    await db.$transaction((tx) => bootstrapContabilidade(tx, ctx.tenantId), { timeout: 60_000 });
    return ctx;
  }

  const lancar = (ctx: Ctx, data: string, debito: string, credito: string, valor: string) =>
    runCtx(ctx, () =>
      db.$transaction((tx) =>
        contab.registarLancamentoContabilistico(
          tx,
          {
            data: new Date(data),
            diarioTipo: 'OPERACOES',
            origem: 'AJUSTE',
            documentoOrigemId: `doc-838-${++doc}`,
            documentoOrigemTipo: 'Teste838',
            historico: `Teste 838 ${debito}/${credito} ${valor}`,
            partidas: [
              { contaCodigo: debito, tipo: 'DEBITO', valor },
              { contaCodigo: credito, tipo: 'CREDITO', valor },
            ],
          },
          ctx,
        ),
      ),
    );

  /** Tenant com Janeiro de 2026 movimentado, apurado e pronto a fechar. */
  async function janeiroPronto(): Promise<{ ctx: Ctx; periodoId: string; exercicioId: string }> {
    const ctx = await novoTenant();
    await lancar(ctx, JAN, '111', '711', '1234.56');
    const p = await db.periodoContabil.findFirstOrThrow({
      where: { tenantId: ctx.tenantId, ordem: 1, exercicio: { codigo: '2026' } },
    });
    await runCtx(ctx, () => iva.apurarIva({ periodoId: p.id }, ctx));
    return { ctx, periodoId: p.id, exercicioId: p.exercicioId };
  }

  const fechar = (ctx: Ctx, id: string) => runCtx(ctx, () => contab.fecharPeriodo({ id }, ctx));
  const reabrir = (ctx: Ctx, id: string) => runCtx(ctx, () => contab.reabrirPeriodo({ id, motivo: MOTIVO }, ctx));

  async function fecharOk(ctx: Ctx, id: string) {
    const r = await fechar(ctx, id);
    expect('impedimentos' in r ? r.impedimentos : []).toEqual([]);
    expect(r.ok).toBe(true);
  }

  const trilhoDoPeriodo = (ctx: Ctx, periodoId: string) =>
    db.auditLog.findMany({
      where: { tenantId: ctx.tenantId, entity: 'PeriodoContabil', entityId: periodoId },
      orderBy: { createdAt: 'asc' },
    });

  async function encerramento(ctx: Ctx, exercicioId: string) {
    return db.encerramentoExercicio.create({
      data: {
        tenantId: ctx.tenantId,
        exercicioId,
        versao: 1,
        estimativaImposto: '0.00',
        fotografia: [{ contaId: 'x', codigo: '111', nome: 'Caixa', totalDebito: '10.00', totalCredito: '0.00', saldoDevedor: '10.00', saldoCredor: '0.00' }],
        totalDebito: '10.00',
        totalCredito: '10.00',
        encerradoPorId: ctx.userId,
        keycloakSub: 'kc-838',
      },
    });
  }

  /** Corre na ligação `c`, dentro de uma tx, e devolve o erro (ou o número de linhas). Desfaz sempre. */
  async function tentar(passos: Array<[string, unknown[]?]>): Promise<string | number> {
    await c.query('BEGIN');
    try {
      let n = 0;
      for (const [sql, v] of passos) n = (await c.query(sql, v)).rowCount ?? 0;
      return n;
    } catch (e) {
      return (e as Error).message;
    } finally {
      await c.query('ROLLBACK');
    }
  }

  /** Faz falhar o INSERT em `tabela` para este tenant enquanto `fn` corre. */
  async function comFalhaNoInsert(tabela: string, tenantId: string, fn: () => Promise<void>) {
    await db.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION falha_838() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."tenantId" = '${tenantId}' THEN RAISE EXCEPTION 'falha injectada 838'; END IF;
        RETURN NEW;
      END $$`);
    await db.$executeRawUnsafe(`CREATE TRIGGER falha_838 BEFORE INSERT ON "${tabela}" FOR EACH ROW EXECUTE FUNCTION falha_838()`);
    try {
      await fn();
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER falha_838 ON "${tabela}"`);
      await db.$executeRawUnsafe(`DROP FUNCTION falha_838()`);
    }
  }

  // ── T1 fecho e reabertura no trilho ───────────────────────────────────────

  it('T1 fechar deixa UMA linha PeriodoContabil/FECHAR, com o id do FechoPeriodo, autor e sem a fotografia', async () => {
    const { ctx, periodoId } = await janeiroPronto();
    expect(await trilhoDoPeriodo(ctx, periodoId), 'pré-condição: nada no trilho do período').toEqual([]);

    await fecharOk(ctx, periodoId);

    const [fecho, ...outrosFechos] = await db.fechoPeriodo.findMany({ where: { tenantId: ctx.tenantId, periodoId } });
    expect(outrosFechos).toEqual([]);
    const linhas = await trilhoDoPeriodo(ctx, periodoId);
    expect(linhas).toHaveLength(1);
    const [l] = linhas;
    expect(l).toMatchObject({
      tenantId: ctx.tenantId,
      entity: 'PeriodoContabil',
      entityId: periodoId,
      action: 'UPDATE',
      userId: ctx.userId,
      keycloakSub: `kc-${ctx.tenantId.replace('tenant-', '')}`,
    });
    expect((l.data as DadosTrilho).operacao).toBe('FECHAR');
    expect((l.data as DadosTrilho).before).toEqual({ estado: 'ABERTO' });
    expect((l.data as DadosTrilho).after).toEqual({
      estado: 'FECHADO',
      fechadoEm: fecho.fechadoEm.toISOString(),
      fechoPeriodoId: fecho.id,
    });

    // A fotografia (contas, códigos, valores) fica só no FechoPeriodo.
    expect((fecho.fotografia as unknown[]).length, 'pré-condição: a fotografia tem contas').toBeGreaterThan(0);
    const texto = JSON.stringify(l.data);
    expect(texto).not.toContain('fotografia');
    expect(texto).not.toContain('1234.56');
    for (const linha of fecho.fotografia as Array<{ contaId: string }>) expect(texto).not.toContain(linha.contaId);
  }, 120_000);

  it('T1 reabrir deixa UMA linha PeriodoContabil/REABRIR, com o id da ReaberturaPeriodo; fechar de novo, outra FECHAR', async () => {
    const { ctx, periodoId } = await janeiroPronto();
    await fecharOk(ctx, periodoId);
    await reabrir(ctx, periodoId);

    const [reabertura, ...outras] = await db.reaberturaPeriodo.findMany({ where: { tenantId: ctx.tenantId, periodoId } });
    expect(outras).toEqual([]);
    let linhas = await trilhoDoPeriodo(ctx, periodoId);
    expect(linhas.map((l) => (l.data as DadosTrilho).operacao)).toEqual(['FECHAR', 'REABRIR']);
    const r = linhas[1];
    expect(r).toMatchObject({ entity: 'PeriodoContabil', entityId: periodoId, action: 'UPDATE', userId: ctx.userId });
    expect(r.data).toEqual({
      before: { estado: 'FECHADO' },
      after: { estado: 'ABERTO', reaberturaPeriodoId: reabertura.id },
      operacao: 'REABRIR',
    });

    await fecharOk(ctx, periodoId);
    linhas = await trilhoDoPeriodo(ctx, periodoId);
    expect(linhas.map((l) => (l.data as DadosTrilho).operacao)).toEqual(['FECHAR', 'REABRIR', 'FECHAR']);
    const fechos = await db.fechoPeriodo.findMany({ where: { tenantId: ctx.tenantId, periodoId }, orderBy: { fechadoEm: 'asc' } });
    expect(linhas.filter((l) => (l.data as DadosTrilho).operacao === 'FECHAR').map((l) => (l.data as DadosTrilho).after.fechoPeriodoId)).toEqual(
      fechos.map((f) => f.id),
    );
  }, 120_000);

  it('T1 um fecho recusado (impedimentos) não vai ao trilho', async () => {
    const ctx = await novoTenant();
    await lancar(ctx, JAN, '111', '711', '10.00');
    const p = await db.periodoContabil.findFirstOrThrow({ where: { tenantId: ctx.tenantId, ordem: 1, exercicio: { codigo: '2026' } } });
    const r = await fechar(ctx, p.id); // sem apuramento do IVA
    expect(r.ok).toBe(false);
    expect(await trilhoDoPeriodo(ctx, p.id)).toEqual([]);
  }, 120_000);

  // ── T2 mesma transacção ───────────────────────────────────────────────────

  it('T2 se o FechoPeriodo falha, o fecho desfaz-se e o trilho fica vazio', async () => {
    const { ctx, periodoId } = await janeiroPronto();
    await comFalhaNoInsert('FechoPeriodo', ctx.tenantId, async () => {
      await expect(fechar(ctx, periodoId)).rejects.toThrow(/falha injectada 838/);
    });
    expect((await db.periodoContabil.findUniqueOrThrow({ where: { id: periodoId } })).estado).toBe('ABERTO');
    expect(await trilhoDoPeriodo(ctx, periodoId)).toEqual([]);
  }, 120_000);

  it('T2 se o trilho falha, o fecho desfaz-se: período ABERTO e nenhum FechoPeriodo', async () => {
    const { ctx, periodoId } = await janeiroPronto();
    await comFalhaNoInsert('AuditLog', ctx.tenantId, async () => {
      await expect(fechar(ctx, periodoId)).rejects.toThrow(/falha injectada 838/);
    });
    expect((await db.periodoContabil.findUniqueOrThrow({ where: { id: periodoId } })).estado).toBe('ABERTO');
    expect(await db.fechoPeriodo.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect(await trilhoDoPeriodo(ctx, periodoId)).toEqual([]);
  }, 120_000);

  it('T2 se o trilho falha na reabertura, ela desfaz-se: período FECHADO e nenhuma ReaberturaPeriodo', async () => {
    const { ctx, periodoId } = await janeiroPronto();
    await fecharOk(ctx, periodoId);
    await comFalhaNoInsert('AuditLog', ctx.tenantId, async () => {
      await expect(reabrir(ctx, periodoId)).rejects.toThrow(/falha injectada 838/);
    });
    expect((await db.periodoContabil.findUniqueOrThrow({ where: { id: periodoId } })).estado).toBe('FECHADO');
    expect(await db.reaberturaPeriodo.count({ where: { tenantId: ctx.tenantId } })).toBe(0);
    expect((await trilhoDoPeriodo(ctx, periodoId)).map((l) => (l.data as DadosTrilho).operacao)).toEqual(['FECHAR']);
  }, 120_000);

  // ── T3 FechoPeriodo e ReaberturaPeriodo ───────────────────────────────────

  it('T3 FechoPeriodo e ReaberturaPeriodo: UPDATE, DELETE e TRUNCATE recusados — por SQL e pelo Prisma', async () => {
    const { ctx, periodoId } = await janeiroPronto();
    await fecharOk(ctx, periodoId);
    await reabrir(ctx, periodoId);
    const fecho = await db.fechoPeriodo.findFirstOrThrow({ where: { tenantId: ctx.tenantId } });
    const reab = await db.reaberturaPeriodo.findFirstOrThrow({ where: { tenantId: ctx.tenantId } });

    for (const [sql, v] of [
      [`UPDATE "FechoPeriodo" SET fotografia = '[]'::jsonb WHERE id = $1`, [fecho.id]],
      [`UPDATE "FechoPeriodo" SET "requestId" = 'outro' WHERE id = $1`, [fecho.id]],
      [`DELETE FROM "FechoPeriodo" WHERE id = $1`, [fecho.id]],
      ['TRUNCATE "FechoPeriodo"'],
      [`UPDATE "ReaberturaPeriodo" SET motivo = 'outro motivo' WHERE id = $1`, [reab.id]],
      [`DELETE FROM "ReaberturaPeriodo" WHERE id = $1`, [reab.id]],
      ['TRUNCATE "ReaberturaPeriodo"'],
    ] as Array<[string, unknown[]?]>) {
      expect(await tentar([[sql, v]]), sql).toMatch(APPEND_ONLY);
    }
    await expect(db.fechoPeriodo.update({ where: { id: fecho.id }, data: { fotografia: [] } })).rejects.toThrow(APPEND_ONLY);
    await expect(db.fechoPeriodo.deleteMany({ where: { tenantId: ctx.tenantId } })).rejects.toThrow(APPEND_ONLY);
    await expect(db.reaberturaPeriodo.update({ where: { id: reab.id }, data: { motivo: 'x' } })).rejects.toThrow(APPEND_ONLY);
    await expect(db.reaberturaPeriodo.deleteMany({ where: { tenantId: ctx.tenantId } })).rejects.toThrow(APPEND_ONLY);

    // Nem com a passagem aberta: ela só vale para DELETE.
    expect(await tentar([[PASSAGEM, [ctx.tenantId]], [`UPDATE "FechoPeriodo" SET fotografia = '[]'::jsonb WHERE id = $1`, [fecho.id]]])).toMatch(APPEND_ONLY);
    expect(await tentar([[PASSAGEM, [ctx.tenantId]], ['TRUNCATE "ReaberturaPeriodo"']])).toMatch(APPEND_ONLY);

    expect(await db.fechoPeriodo.findUniqueOrThrow({ where: { id: fecho.id } })).toEqual(fecho);
    expect(await db.reaberturaPeriodo.findUniqueOrThrow({ where: { id: reab.id } })).toEqual(reab);
  }, 120_000);

  // ── T4 EncerramentoExercicio ──────────────────────────────────────────────

  it('T4 EncerramentoExercicio: as colunas do encerramento não mudam (nem com a passagem aberta)', async () => {
    const { ctx, exercicioId } = await janeiroPronto();
    const e = await encerramento(ctx, exercicioId);

    for (const set of [
      `"totalDebito" = 99`,
      `"totalCredito" = 99`,
      `"estimativaImposto" = 1`,
      `fotografia = '[]'::jsonb`,
      `versao = 2`,
      `"encerradoPorId" = 'outro'`,
      `"keycloakSub" = 'outro'`,
      `"requestId" = 'outro'`,
      `"lancamentoResultadosId" = 'outro'`,
      `"createdAt" = now() - interval '1 day'`,
      // misturada com uma preenchível: o pedido inteiro é recusado
      `"anuladoEm" = now(), "totalDebito" = 99`,
    ]) {
      const sql = `UPDATE "EncerramentoExercicio" SET ${set} WHERE id = $1`;
      expect(await tentar([[sql, [e.id]]]), set).toMatch(APPEND_ONLY);
    }
    expect(await tentar([[PASSAGEM, [ctx.tenantId]], [`UPDATE "EncerramentoExercicio" SET "totalDebito" = 99 WHERE id = $1`, [e.id]]])).toMatch(
      APPEND_ONLY,
    );
    expect(await tentar([[`DELETE FROM "EncerramentoExercicio" WHERE id = $1`, [e.id]]])).toMatch(APPEND_ONLY);
    expect(await tentar([['TRUNCATE "EncerramentoExercicio" CASCADE']])).toMatch(APPEND_ONLY);
    await expect(db.encerramentoExercicio.update({ where: { id: e.id }, data: { totalDebito: '99' } })).rejects.toThrow(APPEND_ONLY);
    expect(await db.encerramentoExercicio.findUniqueOrThrow({ where: { id: e.id } })).toEqual(e);
  }, 120_000);

  it('T4 EncerramentoExercicio: anuladoEm, as três keys e arquivadoEm passam de NULL a um valor; depois não mudam', async () => {
    const { ctx, exercicioId } = await janeiroPronto();
    const e = await encerramento(ctx, exercicioId);
    const PREENCHIVEIS = {
      balancoStorageKey: `tenant/${ctx.tenantId}/encerramento/${e.id}/balanco.pdf`,
      dreStorageKey: `tenant/${ctx.tenantId}/encerramento/${e.id}/dre.pdf`,
      balanceteStorageKey: `tenant/${ctx.tenantId}/encerramento/${e.id}/balancete.pdf`,
      arquivadoEm: new Date('2027-01-10T09:00:00Z'),
      anuladoEm: new Date('2027-02-01T09:00:00Z'),
    } as const;

    // De NULL para um valor: passa (pelo Prisma, como o serviço escreve), uma coluna de cada vez.
    for (const [coluna, valor] of Object.entries(PREENCHIVEIS)) {
      await db.encerramentoExercicio.update({ where: { id: e.id }, data: { [coluna]: valor } });
    }
    const preenchido = await db.encerramentoExercicio.findUniqueOrThrow({ where: { id: e.id } });
    expect(preenchido).toMatchObject(PREENCHIVEIS);

    // Reescrever o mesmo valor não é mudança.
    await expect(
      db.encerramentoExercicio.update({ where: { id: e.id }, data: { dreStorageKey: PREENCHIVEIS.dreStorageKey } }),
    ).resolves.toMatchObject({ id: e.id });

    // Já preenchidas: nem outro valor nem de volta a NULL.
    for (const set of [
      `"balancoStorageKey" = 'outra'`,
      `"dreStorageKey" = NULL`,
      `"balanceteStorageKey" = 'outra'`,
      `"arquivadoEm" = now()`,
      `"anuladoEm" = NULL`,
      `"anuladoEm" = now()`,
    ]) {
      const sql = `UPDATE "EncerramentoExercicio" SET ${set} WHERE id = $1`;
      expect(await tentar([[sql, [e.id]]]), set).toMatch(JA_PREENCHIDA);
    }
    await expect(db.encerramentoExercicio.update({ where: { id: e.id }, data: { anuladoEm: null } })).rejects.toThrow(JA_PREENCHIDA);
    expect(await db.encerramentoExercicio.findUniqueOrThrow({ where: { id: e.id } })).toEqual(preenchido);
  }, 120_000);

  it('T4 EncerramentoExercicio: várias preenchíveis de uma vez, de NULL, passam', async () => {
    const { ctx, exercicioId } = await janeiroPronto();
    const e = await encerramento(ctx, exercicioId);
    expect(
      await tentar([
        [
          `UPDATE "EncerramentoExercicio" SET "balancoStorageKey" = 'a', "dreStorageKey" = 'b', "balanceteStorageKey" = 'c', "arquivadoEm" = now() WHERE id = $1`,
          [e.id],
        ],
      ]),
    ).toBe(1);
  }, 120_000);

  it('T4 EncerramentoExercicio pela audit-extension: o trilho da escrita legítima vai na tx dela (rollback ⇒ nada; commit ⇒ 1)', async () => {
    // Substitui, para este modelo, o ciclo genérico de `trilho-na-tx-749` (update livre e delete, agora recusados).
    const { ctx, exercicioId } = await janeiroPronto();
    const e = await encerramento(ctx, exercicioId);
    const trilhoDe = () => db.auditLog.findMany({ where: { tenantId: ctx.tenantId, entity: 'EncerramentoExercicio', entityId: e.id } });
    expect(await trilhoDe(), 'pré-condição: criado pelo cliente cru, sem trilho').toEqual([]);
    const FALHA = new Error('rollback pedido pelo teste');
    const ARQUIVADO = new Date('2027-01-10T09:00:00Z');

    await expect(
      runCtx(ctx, () =>
        prismaEstendido.$transaction(async (tx) => {
          await tx.encerramentoExercicio.update({ where: { id: e.id }, data: { arquivadoEm: ARQUIVADO } });
          throw FALHA;
        }),
      ),
    ).rejects.toBe(FALHA);
    expect(await trilhoDe()).toEqual([]);
    expect((await db.encerramentoExercicio.findUniqueOrThrow({ where: { id: e.id } })).arquivadoEm).toBeNull();

    await runCtx(ctx, () =>
      prismaEstendido.$transaction((tx) =>
        tx.encerramentoExercicio.update({ where: { id: e.id }, data: { arquivadoEm: ARQUIVADO } }),
      ),
    );
    const t = await trilhoDe();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ action: 'UPDATE', userId: ctx.userId });
    expect([(t[0].data as DadosTrilho).before.arquivadoEm, (t[0].data as DadosTrilho).after.arquivadoEm]).toEqual([null, ARQUIVADO.toISOString()]);

    // A recusa da base também não deixa trilho.
    await expect(
      runCtx(ctx, () => prismaEstendido.encerramentoExercicio.update({ where: { id: e.id }, data: { arquivadoEm: new Date() } })),
    ).rejects.toThrow(JA_PREENCHIDA);
    expect(await trilhoDe()).toHaveLength(1);
  }, 120_000);

  // ── T5 expurgo e passagem por tenant ──────────────────────────────────────

  it('T5 a passagem de A não apaga a evidência de B; o expurgo real leva a de A inteira e deixa a de B', async () => {
    async function tenantComEvidencia() {
      const t = await janeiroPronto();
      await fecharOk(t.ctx, t.periodoId);
      await reabrir(t.ctx, t.periodoId);
      await encerramento(t.ctx, t.exercicioId);
      return t;
    }
    const A = await tenantComEvidencia();
    const B = await tenantComEvidencia();
    const evidencia = async (tenantId: string) => ({
      fechos: await db.fechoPeriodo.findMany({ where: { tenantId } }),
      reaberturas: await db.reaberturaPeriodo.findMany({ where: { tenantId } }),
      encerramentos: await db.encerramentoExercicio.findMany({ where: { tenantId } }),
    });
    const deB = await evidencia(B.ctx.tenantId);
    expect([deB.fechos.length, deB.reaberturas.length, deB.encerramentos.length]).toEqual([1, 1, 1]);

    for (const tabela of ['FechoPeriodo', 'ReaberturaPeriodo', 'EncerramentoExercicio']) {
      const doTenant = `DELETE FROM "${tabela}" WHERE "tenantId" = $1`;
      expect(await tentar([[PASSAGEM, [A.ctx.tenantId]], [doTenant, [A.ctx.tenantId]]]), `${tabela}: o controlo`).toBe(1);
      expect(await tentar([[PASSAGEM, [A.ctx.tenantId]], [doTenant, [B.ctx.tenantId]]]), `${tabela}: o vizinho`).toMatch(APPEND_ONLY);
      expect(
        await tentar([[PASSAGEM, [A.ctx.tenantId]], [`DELETE FROM "${tabela}" WHERE "tenantId" = ANY($1)`, [[A.ctx.tenantId, B.ctx.tenantId]]]]),
        `${tabela}: os dois`,
      ).toMatch(APPEND_ONLY);
      for (const vazio of ['', '%']) {
        expect(await tentar([[PASSAGEM, [vazio]], [doTenant, [A.ctx.tenantId]]]), `${tabela}: passagem «${vazio}»`).toMatch(APPEND_ONLY);
      }
    }

    const apagadas = await db.$transaction((tx) => apagarTenantEmTx(tx, A.ctx.tenantId), { timeout: 60_000 });
    expect(apagadas).toMatchObject({ FechoPeriodo: 1, ReaberturaPeriodo: 1, EncerramentoExercicio: 1, Tenant: 1 });
    expect(apagadas.AuditLog, 'o trilho do fecho e da reabertura também sai').toBeGreaterThanOrEqual(2);
    expect(await evidencia(A.ctx.tenantId)).toEqual({ fechos: [], reaberturas: [], encerramentos: [] });
    expect(await db.tenant.findUnique({ where: { id: A.ctx.tenantId } })).toBeNull();
    expect(await evidencia(B.ctx.tenantId)).toEqual(deB);

    // Depois do expurgo a passagem está fechada: B continua protegido na mesma base.
    await expect(db.fechoPeriodo.deleteMany({ where: { tenantId: B.ctx.tenantId } })).rejects.toThrow(APPEND_ONLY);
  }, 240_000);
});
