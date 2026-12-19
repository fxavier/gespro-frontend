/**
 * Oráculo #589 — criação do exercício pela rede de segurança (`resolverPeriodo`) sob concorrência.
 *
 * O primeiro lançamento de um par tenant-ano sem exercício cria o `ExercicioContabil` e os 13
 * `PeriodoContabil` (`criarExercicioComPeriodos`, ADR-0033 §3). Os `upsert` do Prisma não são
 * atómicos aqui (SELECT e depois INSERT): dois lançamentos concorrentes liam ambos «não existe» e
 * o segundo INSERT rebentava com P2002 em `(tenantId, codigo)` — «Erro interno» ao utilizador.
 *
 * Contrato: dois `registarLancamentoContabilistico` concorrentes num ano sem exercício passam os
 * dois, e ficam exactamente 1 `ExercicioContabil` e 13 `PeriodoContabil` desse ano.
 *
 * A corrida é determinista (molde `caixa-fecho-tranca-558.test.ts`): cada transacção concorrente
 * começa por pedir `FOR SHARE` sobre o `User` que o árbitro segura `FOR UPDATE` (linha que o
 * lançamento não volta a trancar: um portão no diário daria deadlock com a numeração); o árbitro espera
 * em `pg_stat_activity` até as ver bloqueadas e liberta-as juntas — as duas chegam ao
 * `resolverPeriodo` com o exercício ainda por criar.
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { comLinhaSegura, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

type Ctx = { tenantId: string; userId: string };

// Anos longe do relógio: o bootstrap não os cria e nenhum cron corre aqui.
const ANOS = [2031, 2032];

describe.skipIf(skip)('#589 — criação concorrente do exercício no primeiro lançamento (DB efémera)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let contab: typeof import('@/server/services/financas/contabilidade.service');

  const TS = Date.now();
  const TENANT = `tenant-ex-589-${TS}`;
  const USER = `user-ex-589-${TS}`;
  const ctx: Ctx = { tenantId: TENANT, userId: USER };
  let doc = 0;

  /** Um lançamento que primeiro espera pelo utilizador seguro pelo árbitro. */
  const lancar = (data: string) =>
    runCtx(ctx, () =>
      db.$transaction(async (tx: any) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${USER} FOR SHARE`;
        return contab.registarLancamentoContabilistico(
          tx,
          {
            data: new Date(data),
            diarioTipo: 'OPERACOES',
            origem: 'AJUSTE',
            documentoOrigemId: `doc-ex-589-${++doc}`,
            documentoOrigemTipo: 'TesteExercicioConcorrente589',
            historico: 'Oráculo 589',
            partidas: [
              { contaCodigo: '111', tipo: 'DEBITO', valor: '10' },
              { contaCodigo: '711', tipo: 'CREDITO', valor: '10' },
            ],
          },
          ctx,
        );
      }),
    );

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    contab = await import('@/server/services/financas/contabilidade.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant exercício 589', slug: `ex-589-${TS}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `ex-589-${TS}@test.mz`, nome: 'Contabilista', keycloakSub: `kc-ex-589-${TS}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });
  }, 120_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('dois lançamentos concorrentes num ano sem exercício → os dois passam, 1 exercício e 13 períodos', async () => {
    for (const ano of ANOS) {
      const antes = await db.exercicioContabil.count({ where: { tenantId: TENANT, codigo: String(ano) } });
      expect(antes, `${ano}: pré-condição — o exercício ainda não existe`).toBe(0);

      const { resultados: rs, bloqueados } = await comLinhaSegura(arbitro, 'User', USER, 2, () => [
        lancar(`${ano}-03-15T10:00:00Z`),
        lancar(`${ano}-03-16T10:00:00Z`),
      ]);
      expect(bloqueados, `${ano}: os dois lançamentos esperaram pelo árbitro`).toBeGreaterThanOrEqual(2);

      const falhas = rs
        .filter((r): r is PromiseRejectedResult => r.status === 'rejected')
        .map((r) => `${r.reason?.code ?? ''} ${r.reason?.message ?? r.reason}`);
      expect(falhas, `${ano}: lançamentos recusados`).toEqual([]);

      const exercicios = await db.exercicioContabil.findMany({ where: { tenantId: TENANT, codigo: String(ano) } });
      expect(exercicios, `${ano}: exercícios`).toHaveLength(1);
      const periodos = await db.periodoContabil.count({ where: { tenantId: TENANT, exercicioId: exercicios[0].id } });
      expect(periodos, `${ano}: períodos`).toBe(13);
      const lancamentos = await db.lancamento.count({
        where: { tenantId: TENANT, documentoOrigemTipo: 'TesteExercicioConcorrente589', periodo: { exercicioId: exercicios[0].id } },
      });
      expect(lancamentos, `${ano}: lançamentos gravados`).toBe(2);
    }
  }, 120_000);
});
