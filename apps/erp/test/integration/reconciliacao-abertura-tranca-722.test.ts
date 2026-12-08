/**
 * Oráculo #722 — abertura de período de reconciliação bancária sob concorrência, determinista.
 *
 * `abrirPeriodo` verifica «um só período activo por conta» e «nenhum período sobreposto» com a
 * `ContaBancaria` trancada (`FOR UPDATE`): o esquema não exprime nenhum dos dois. Sem a tranca,
 * duas aberturas simultâneas leem ambas «nenhum período» e gravam dois períodos ABERTOS
 * sobrepostos na mesma conta.
 *
 * Contrato: duas `abrirPeriodo` concorrentes na mesma conta → um período; a outra recusa com
 * `PERIODO_RECONCILIACAO_EM_ABERTO`.
 *
 * A corrida é determinista (molde `caixa-fecho-tranca-558.test.ts`): o árbitro segura a conta
 * bancária, lança as duas aberturas, espera em `pg_stat_activity` até as ver bloqueadas e só
 * então liberta. Sem a tranca do serviço, as duas leem os períodos existentes antes de bloquear
 * (na FK do `PeriodoReconciliacao` para a conta).
 *
 * Requer: Docker + @testcontainers/postgresql. SKIP_INTEGRATION=true → saltado.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Prisma } from '@prisma/client';
import { comLinhaSegura, criarArbitro } from './helpers/corrida';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

describe.skipIf(skip)('#722 — abertura de reconciliação com tranca (DB efémera, Testcontainers)', () => {
  let db: any;
  let arbitro: any;
  let runCtx: (typeof import('@/server/db/tenant-extension'))['runWithTenantContext'];
  let rec: typeof import('@/server/services/reconciliacao/reconciliacao.service');

  const TS = Date.now();
  const TENANT = `tenant-rec-722-${TS}`;
  const USER = `user-rec-722-${TS}`;
  const ctx = { tenantId: TENANT, userId: USER };
  let contaBancariaId: string;

  beforeAll(async () => {
    ({ prismaBase: db } = await import('@/server/db/client'));
    ({ runWithTenantContext: runCtx } = await import('@/server/db/tenant-extension'));
    rec = await import('@/server/services/reconciliacao/reconciliacao.service');
    const { bootstrapContabilidade } = await import('@/server/provisioning/tenant-bootstrap');
    arbitro = criarArbitro();

    await db.tenant.create({ data: { id: TENANT, nome: 'Tenant reconciliação 722', slug: `rec-722-${TS}`, nuit: await nuitUnico(db) } });
    await db.user.create({
      data: { id: USER, tenantId: TENANT, email: `rec-722-${TS}@test.mz`, nome: 'Tesoureiro', keycloakSub: `kc-rec-722-${TS}` },
    });
    await db.$transaction((tx: any) => bootstrapContabilidade(tx, TENANT), { timeout: 60_000 });

    const pgc123 = await db.contaPGC.findFirst({ where: { tenantId: TENANT, codigo: '123' } });
    expect(pgc123, 'ContaPGC 123 no bootstrap').not.toBeNull();
    const cb = await db.contaBancaria.create({
      data: {
        tenantId: TENANT, banco: 'Banco 722', agencia: '0001', numeroConta: `REC-722-${TS}`,
        tipoConta: 'CORRENTE', contaContabilId: pgc123.id, ativo: true,
      },
    });
    contaBancariaId = cb.id;
  }, 180_000);

  afterAll(async () => {
    if (arbitro) await arbitro.$disconnect();
  });

  it('duas aberturas concorrentes na mesma conta → um período; a outra PERIODO_RECONCILIACAO_EM_ABERTO', async () => {
    const abrir = (dia: number) =>
      runCtx(ctx, () =>
        rec.abrirPeriodo(
          {
            contaBancariaId,
            dataInicio: new Date(2026, 9, dia, 12),
            dataFim: new Date(2026, 9, 28, 12),
            saldoInicialBanco: new Prisma.Decimal('0'),
            saldoFinalBanco: new Prisma.Decimal('0'),
          },
          ctx,
        ),
      );

    const { resultados, bloqueados } = await comLinhaSegura(arbitro, 'ContaBancaria', contaBancariaId, 2, () => [
      abrir(1),
      abrir(2),
    ]);

    const periodos = await db.periodoReconciliacao.findMany({ where: { tenantId: TENANT, contaBancariaId } });
    expect(periodos, 'períodos de reconciliação da conta').toHaveLength(1);
    const ko = resultados.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(ko.map((r) => r.reason?.code ?? r.reason?.message)).toEqual(['PERIODO_RECONCILIACAO_EM_ABERTO']);
    expect(bloqueados, 'aberturas bloqueadas pelo árbitro').toBeGreaterThanOrEqual(2);
  });
});
