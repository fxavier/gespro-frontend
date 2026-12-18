/**
 * Teste de integração — `saldoContabilAte` com estornos (#66)
 *
 * `estornarLancamento` cria um lançamento NOVO (LANCADO, partidas invertidas) e marca o original
 * `ESTORNADO`. Um leitor que só conte `LANCADO` exclui o original e inclui o estorno: o par não se
 * anula e a conta lê o simétrico do valor estornado (−100 000,00 em vez de 0,00). O filtro certo é
 * o dos mapas (`FILTRO_LANCAMENTO_MAPA`, LANCADO ∪ ESTORNADO), o mesmo do balancete, do razão e da DRE.
 *
 * Dados (período 2026-03, conta bancária 12-EST, contrapartida 52-EST):
 *   L1 03-10 12 D 100 000 / 52 C 100 000 → estornado em 03-12
 *   L2 03-15 12 D 300     / 52 C 300
 *   ⇒ 12-EST até 03-11 = 100 000 · antes de 03-12 (exclusivo) = 100 000 · até 03-31 = 300
 *
 * Requer: Docker em execução + @testcontainers/postgresql
 * Degrada graciosamente: SKIP_INTEGRATION=true ou sem INTEGRATION_DB_URL → saltado.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { DbIntegracao } from './helpers/db';
import { lancarManualConfirmado } from './helpers/lancamento-real';
import { nuitUnico } from './helpers/nuit';

const skip = process.env.SKIP_INTEGRATION === 'true' || !process.env.INTEGRATION_DB_URL;

/** Meio-dia de Maputo de um dia de Março de 2026. */
const marco = (dia: number) => new Date(Date.UTC(2026, 2, dia, 10, 0, 0));
/** Fim do dia civil de Maputo (23:59:59.999 +02:00). */
const fimDia = (dia: number) => new Date(Date.UTC(2026, 2, dia, 21, 59, 59, 999));

describe.skipIf(skip)('saldoContabilAte conta o par original+estorno como zero (#66)', () => {
  let db: DbIntegracao;
  const TS = Date.now();
  const TENANT_ID = `tenant-saldo-estorno-66-${TS}`;
  const USER_ID = `user-saldo-estorno-66-${TS}`;
  const CTX = { tenantId: TENANT_ID, userId: USER_ID };
  const contas: Record<string, string> = {};
  let diarioId: string;

  beforeAll(async () => {
    const { PrismaClient } = await import('@prisma/client');
    const { PrismaPg } = await import('@prisma/adapter-pg');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.INTEGRATION_DB_URL! }) });

    await db.tenant.create({
      data: { id: TENANT_ID, nome: 'Tenant Saldo Estorno', slug: `saldo-estorno-66-${TS}`, nuit: await nuitUnico(db) },
    });
    await db.user.create({
      data: {
        id: USER_ID,
        tenantId: TENANT_ID,
        email: `saldo-estorno-66-${TS}@test.mz`,
        nome: 'Contabilista',
        keycloakSub: `kc-saldo-estorno-66-${TS}`,
      },
    });
    const exercicio = await db.exercicioContabil.create({
      data: {
        tenantId: TENANT_ID,
        codigo: '2026-saldo-estorno',
        dataInicio: new Date('2025-12-31T22:00:00Z'),
        dataFim: new Date('2026-12-31T21:59:59.999Z'),
        estado: 'ABERTO',
      },
    });
    await db.periodoContabil.create({
      data: {
        tenantId: TENANT_ID,
        exercicioId: exercicio.id,
        ordem: 3,
        codigo: '2026-03',
        dataInicio: new Date('2026-02-28T22:00:00Z'),
        dataFim: new Date('2026-03-31T21:59:59.999Z'),
        estado: 'ABERTO',
      },
    });
    const diario = await db.diario.create({
      data: { tenantId: TENANT_ID, codigo: 'OP-S66', nome: 'Operações #66', tipo: 'OPERACOES', ativo: true },
    });
    diarioId = diario.id;
    for (const c of [
      { codigo: '12-EST', nome: 'Depósitos à ordem', classe: 'CLASSE_1', natureza: 'DEVEDORA', tipo: 'ATIVO' },
      { codigo: '52-EST', nome: 'Capital', classe: 'CLASSE_5', natureza: 'CREDORA', tipo: 'CAPITAL_PROPRIO' },
    ] as const) {
      const conta = await db.contaPGC.create({
        data: { tenantId: TENANT_ID, ...c, nivel: c.codigo.length, aceitaLancamento: true, ativo: true },
      });
      contas[c.codigo] = conta.id;
    }

    const { estornarLancamento } = await import('@/server/services/financas/contabilidade.service');
    const deposito = await lancarManualConfirmado(CTX, {
      data: marco(10),
      diarioId,
      historico: 'Depósito a estornar #66',
      partidas: [
        { contaId: contas['12-EST'], tipo: 'DEBITO', valor: 100_000 },
        { contaId: contas['52-EST'], tipo: 'CREDITO', valor: 100_000 },
      ],
    });
    await estornarLancamento({ lancamentoId: deposito.id, motivo: 'Depósito em duplicado #66', data: marco(12) }, CTX);
    await lancarManualConfirmado(CTX, {
      data: marco(15),
      diarioId,
      historico: 'Depósito que fica #66',
      partidas: [
        { contaId: contas['12-EST'], tipo: 'DEBITO', valor: 300 },
        { contaId: contas['52-EST'], tipo: 'CREDITO', valor: 300 },
      ],
    });
    const original = (await db.lancamento.findFirst({ where: { id: deposito.id, tenantId: TENANT_ID } }))!;
    expect(original.status, 'pré-condição: o original ficou ESTORNADO').toBe('ESTORNADO');
  });

  afterAll(async () => {
    if (!db) return;
    try {
      await db.partidaLancamento.deleteMany({ where: { tenantId: TENANT_ID } });
      // gate-periodo: excepção — limpeza do tenant de teste: desliga os estornos antes do deleteMany.
      await db.lancamento.updateMany({ where: { tenantId: TENANT_ID }, data: { lancamentoEstornoId: null } });
      await db.lancamento.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.periodoContabil.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.exercicioContabil.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.contaPGC.deleteMany({ where: { tenantId: TENANT_ID } });
      await db.diario.deleteMany({ where: { tenantId: TENANT_ID } });
      // Utilizador e tenant ficam: o AuditLog é append-only (molde #762). A base é efémera.
    } finally {
      await db.$disconnect();
    }
  });

  it('depois do estorno, o depósito estornado soma zero: o saldo é só o que ficou (300,00)', async () => {
    const { saldoContabilAte } = await import('@/server/services/financas/contabilidade.service');
    const saldo = await saldoContabilAte(contas['12-EST'], fimDia(31), CTX);
    expect(saldo.toFixed(2)).toBe('300.00');
  });

  it('entre o depósito e o estorno, a conta lê o depósito (100 000,00)', async () => {
    const { saldoContabilAte } = await import('@/server/services/financas/contabilidade.service');
    expect((await saldoContabilAte(contas['12-EST'], fimDia(11), CTX)).toFixed(2)).toBe('100000.00');
    expect((await saldoContabilAte(contas['12-EST'], marco(12), CTX, { exclusivo: true })).toFixed(2)).toBe('100000.00');
  });

  it('bate com o balancete por datas (o mesmo filtro dos mapas)', async () => {
    const { saldoContabilAte, gerarBalancete } = await import('@/server/services/financas/contabilidade.service');
    const { runWithTenantContext } = await import('@/server/db/tenant-extension');
    const balancete = await runWithTenantContext(CTX, () =>
      gerarBalancete({ dataInicio: new Date('2025-12-31T22:00:00Z'), dataFim: fimDia(31) } as never, CTX),
    );
    const linha = balancete.contas.find((l) => l.conta.id === contas['12-EST']);
    expect(linha, 'o balancete tem a linha do banco').toBeDefined();
    const saldo = await saldoContabilAte(contas['12-EST'], fimDia(31), CTX);
    expect(saldo.toFixed(2)).toBe(linha!.saldoAtual.toFixed(2));
  });
});
