/**
 * Oráculo #722 — aplicação do resultado (ADR-0035 §5) sob concorrência, determinista.
 *
 * `aplicarResultado` decide «uma aplicação activa por exercício» na leitura feita com o exercício N
 * trancado (`FOR UPDATE`, e a seguir N+1): o Prisma não exprime o índice único parcial. Sem as
 * trancas, duas aplicações simultâneas leem «nenhuma activa» e gravam ambas — o resultado de N
 * transportado duas vezes de 88 para 59.
 *
 * Contrato: duas `aplicarResultado` concorrentes do mesmo exercício → uma aplicação activa e UM
 * lançamento de aplicação; a outra recusa com `RESULTADO_JA_APLICADO`.
 *
 * A corrida é determinista (molde `caixa-fecho-tranca-558.test.ts`): o árbitro segura a linha do
 * exercício N, lança as duas aplicações, espera em `pg_stat_activity` até as ver bloqueadas e só
 * então liberta. Sem as trancas do serviço, as duas leem «nenhuma activa» e o saldo de 88 antes de
 * bloquear (na numeração do diário e na FK da `AplicacaoResultado` para N).
 *
 * Cenário: o lucro do oráculo `aplicacao-resultado.test.ts` (2026 encerrado com AB de 2027 com
 * C 88 600; aplicação em 2027-04-15).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { comLinhaSegura, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

type Ctx = { tenantId: string; userId: string };

const MESES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const DELIBERACAO = new Date('2027-04-15T10:00:00Z');

describe.skipIf(skip)('#722 — aplicação do resultado com tranca (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let contab: typeof import('@/server/services/financas/contabilidade.service');
  let enc: typeof import('@/server/services/financas/encerramento-exercicio.service');
  let apr: typeof import('@/server/services/financas/aplicacao-resultado.service');

  const TS = Date.now();
  const TENANT = `tenant-apr-722-${TS}`;
  const USER = `user-apr-722-${TS}`;
  const ctx: Ctx = { tenantId: TENANT, userId: USER };
  let ex26Id: string;

  let doc = 0;
  const lancar = (data: string, debito: string, credito: string, valor: string) =>
    runCtx(ctx, () =>
      db.$transaction((tx: any) =>
        contab.registarLancamentoContabilistico(
          tx,
          {
            data: new Date(data),
            diarioTipo: 'OPERACOES',
            origem: 'AJUSTE',
            documentoOrigemId: `doc-apr-722-${++doc}`,
            documentoOrigemTipo: 'TesteAplicacaoResultado722',
            historico: `Oráculo 722 ${debito}/${credito} ${valor}`,
            partidas: [
              { contaCodigo: debito, tipo: 'DEBITO', valor },
              { contaCodigo: credito, tipo: 'CREDITO', valor },
            ],
          },
          ctx,
        ),
      ),
    );

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    contab = await import('@/server/services/financas/contabilidade.service');
    enc = await import('@/server/services/financas/encerramento-exercicio.service');
    apr = await import('@/server/services/financas/aplicacao-resultado.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant aplicação 722', slug: `apr-722-${TS}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `apr-722-${TS}@test.mz`, nome: 'Contabilista', keycloakSub: `kc-apr-722-${TS}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    await runCtx(ctx, () => contab.abrirExercicio({ ano: 2026 }, ctx));
    const ex26 = await db.exercicioContabil.findFirst({ where: { tenantId: TENANT, codigo: '2026' } });
    ex26Id = ex26.id;

    // Lucro de 600 depois da estimativa de 100 (cenário do oráculo #364).
    await lancar('2026-03-15T10:00:00Z', '111', '711', '1000');
    await lancar('2026-04-15T10:00:00Z', '622', '111', '300');
    await lancar('2026-05-15T10:00:00Z', '121', '521', '2000');
    await db.periodoContabil.updateMany({
      where: { tenantId: TENANT, exercicioId: ex26Id, ordem: { in: MESES } },
      data: { estado: 'FECHADO', fechadoEm: new Date(), fechadoPorId: USER },
    });
    await runCtx(ctx, () => contab.abrirExercicio({ ano: 2027 }, ctx));
    const r: any = await enc.encerrarExercicio({ exercicioId: ex26Id, estimativaImposto: '100' }, ctx);
    expect(r.impedimentos ?? [], 'pré-condição: 2026 encerra').toEqual([]);
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('duas aplicações concorrentes do mesmo exercício → uma activa, um lançamento; a outra RESULTADO_JA_APLICADO', async () => {
    const aplicar = (acta: string) =>
      runCtx(ctx, () => apr.aplicarResultado({ exercicioId: ex26Id, dataDeliberacao: DELIBERACAO, referenciaActa: acta }, ctx));

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'ExercicioContabil', ex26Id, 2, () => [
      aplicar('Acta n.º 3/2027'),
      aplicar('Acta n.º 4/2027'),
    ]);

    const activas = await db.aplicacaoResultado.findMany({ where: { tenantId: TENANT, exercicioId: ex26Id, anuladaEm: null } });
    expect(activas, 'aplicações activas do exercício').toHaveLength(1);
    const lancamentos = await db.lancamento.count({
      where: { tenantId: TENANT, documentoOrigemTipo: 'AplicacaoResultado', status: 'LANCADO' },
    });
    expect(lancamentos, 'lançamentos de aplicação').toBe(1);

    const ko = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(ko.map((r) => r.reason?.code ?? r.reason?.message)).toEqual(['RESULTADO_JA_APLICADO']);
    expect(bloqueados, 'aplicações bloqueadas pelo árbitro').toBeGreaterThanOrEqual(2);
  });
});
