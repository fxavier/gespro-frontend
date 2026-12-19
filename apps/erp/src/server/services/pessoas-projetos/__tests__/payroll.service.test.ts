/**
 * Testes do serviço de payroll (Spec 06) — Prisma mockado (sem DB).
 *
 * Inclui o property test OBRIGATÓRIO: o lançamento contabilístico gerado
 * (massa salarial e pagamento) tem sempre débito == crédito.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';

// ── Mocks dos contratos WS D (antes de importar o serviço) ───────────────────
vi.mock('@/server/services/financas/contabilidade.service', () => ({
  registarLancamentoContabilistico: vi.fn().mockResolvedValue({ id: 'lan-001' }),
  estornarLancamentoEmTx: vi.fn().mockResolvedValue({ id: 'lan-estorno-001' }),
}));
vi.mock('@/server/services/financas/caixa.service', () => ({
  registarMovimentoCaixa: vi.fn().mockResolvedValue({ id: 'mov-001' }),
}));
// #96 — o meio de pagamento da folha resolve-se pelo contrato de finanças
vi.mock('@/server/services/financas/meio-pagamento.service', () => ({
  resolverContaMeioPagamento: vi.fn(),
}));

// ── Mock do Prisma (transacção devolve o próprio mock) ───────────────────────
const txMock = vi.hoisted(() => ({
  // #555: a tranca FOR UPDATE da folha
  $queryRaw: vi.fn().mockResolvedValue([]),
  lancamento: { findFirst: vi.fn() },
  folhaPagamento: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn() },
  payroll: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
    aggregate: vi.fn(),
  },
  linhaPayroll: { findMany: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn() },
  tabelaINSS: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  escalaoIRPS: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  colaborador: { findMany: vi.fn() },
  registoAssiduidade: { groupBy: vi.fn() },
  ausencia: { groupBy: vi.fn() },
  // #708: `findFirst` resolve o autor do trilho; `auditLog.createMany` grava-o na mesma tx.
  user: { findMany: vi.fn(), findFirst: vi.fn() },
  auditLog: { createMany: vi.fn() },
  // #751: processar liga as comissões ao recibo, pagar põe-nas PAGA, cancelar solta-as
  comissao: { findMany: vi.fn(), updateMany: vi.fn() },
  tenant: { findUnique: vi.fn() },
  // #95 — o processamento carrega os benefícios do mês em lote (beneficiosDoMes)
  beneficioColaborador: { findMany: vi.fn(), groupBy: vi.fn() },
  beneficio: { findMany: vi.fn() },
}));

vi.mock('@/server/db/client', () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(txMock)),
    ...txMock,
  } as never,
  prismaBase: {} as never,
}));

import {
  PayrollService,
  montarLancamentoFolha,
  montarLancamentoPagamentoFolha,
  dataReferencia,
  PGC_PAYROLL,
  type TotaisFolha,
} from '../payroll.service';
import { TRANSICOES_PAYROLL } from '../payroll.interface';
import { transitar } from '../rh.service';
import {
  registarLancamentoContabilistico,
  estornarLancamentoEmTx,
} from '@/server/services/financas/contabilidade.service';
import { registarMovimentoCaixa } from '@/server/services/financas/caixa.service';
import { resolverContaMeioPagamento } from '@/server/services/financas/meio-pagamento.service';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const ctx = { tenantId: 'tenant-test', userId: 'user-test' };

const arbValor = (max: number) => fc.integer({ min: 0, max }).map((c) => D(c).div(100));

/** Soma débitos e créditos de um input de lançamento em Decimal exacto. */
function somas(partidas: { tipo: string; valor: Prisma.Decimal | string }[]) {
  let debito = D(0);
  let credito = D(0);
  for (const p of partidas) {
    const v = D(String(p.valor));
    if (p.tipo === 'DEBITO') debito = debito.plus(v);
    else credito = credito.plus(v);
  }
  return { debito, credito };
}

beforeEach(() => {
  vi.clearAllMocks();
  // #95 — por omissão, nenhum colaborador tem benefícios (os casos abaixo não os exercitam;
  // o contrato dos benefícios é provado em test/integration/payroll-beneficios.test.ts)
  txMock.beneficioColaborador.findMany.mockResolvedValue([]);
  txMock.beneficioColaborador.groupBy.mockResolvedValue([]);
  txMock.beneficio.findMany.mockResolvedValue([]);
  // o lançamento da massa salarial, lido na tx pelo cancelar (#555)
  txMock.lancamento.findFirst.mockResolvedValue({ status: 'LANCADO' });
  // #751 — por omissão sem payrolls nem comissões; os casos abaixo que os exercitam semeiam-nos
  // (o ciclo completo é provado em test/integration/comissao-folha-751.test.ts)
  txMock.payroll.findMany.mockResolvedValue([]);
  txMock.comissao.findMany.mockResolvedValue([]);
  txMock.comissao.updateMany.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => ({
    count: where.id.in.length,
  }));
});

/** Comissão aprovada de 500,00 do vendedor `user-col-1`. */
const comissao500 = (payrollId: string | null) => ({
  id: 'com-1', tenantId: ctx.tenantId, vendedorId: 'user-col-1', valorComissao: D(500),
  status: 'APROVADA', acertoDeId: null, payrollId,
});
/** Posição da 1.ª chamada na ordem global do vitest: prova «antes do lançamento». */
const ordem = (f: unknown) => vi.mocked(f as (...a: unknown[]) => unknown).mock.invocationCallOrder[0];

// ─────────────────────────────────────────────────────────────────────────────
// TRANSICOES_PAYROLL — máquina de estados
// ─────────────────────────────────────────────────────────────────────────────

describe('TRANSICOES_PAYROLL', () => {
  it('todos os destinos são estados conhecidos', () => {
    const estados = new Set(Object.keys(TRANSICOES_PAYROLL));
    for (const destinos of Object.values(TRANSICOES_PAYROLL)) {
      for (const d of destinos) expect(estados.has(d)).toBe(true);
    }
  });

  it('ciclo feliz: PENDENTE → PROCESSADO → PAGO', () => {
    expect(() => transitar(TRANSICOES_PAYROLL, 'PENDENTE', 'PROCESSADO')).not.toThrow();
    expect(() => transitar(TRANSICOES_PAYROLL, 'PROCESSADO', 'PAGO')).not.toThrow();
  });

  it('CANCELADO possível a partir de PENDENTE e PROCESSADO, não de PAGO', () => {
    expect(() => transitar(TRANSICOES_PAYROLL, 'PENDENTE', 'CANCELADO')).not.toThrow();
    expect(() => transitar(TRANSICOES_PAYROLL, 'PROCESSADO', 'CANCELADO')).not.toThrow();
    expect(() => transitar(TRANSICOES_PAYROLL, 'PAGO', 'CANCELADO')).toThrow(BusinessRuleError);
  });

  it('PAGO e CANCELADO são terminais; saltos inválidos rejeitados', () => {
    expect(TRANSICOES_PAYROLL.PAGO).toHaveLength(0);
    expect(TRANSICOES_PAYROLL.CANCELADO).toHaveLength(0);
    expect(() => transitar(TRANSICOES_PAYROLL, 'PENDENTE', 'PAGO')).toThrow(BusinessRuleError);
    expect(() => transitar(TRANSICOES_PAYROLL, 'CANCELADO', 'PENDENTE')).toThrow(BusinessRuleError);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// montarLancamentoFolha — débito == crédito (property test obrigatório)
// ─────────────────────────────────────────────────────────────────────────────

const folhaRef = { id: 'folha-001', mesReferencia: 6, anoReferencia: 2026 };

const arbTotais: fc.Arbitrary<TotaisFolha> = fc
  .record({
    inssTrab: arbValor(10_000_000),
    inssEnt: arbValor(10_000_000),
    irps: arbValor(50_000_000),
    outros: arbValor(10_000_000),
    margem: arbValor(100_000_000),
  })
  .map((v) => ({
    // bruto ≥ descontos para líquido não-negativo (como garante o motor)
    totalBruto: v.inssTrab.plus(v.irps).plus(v.outros).plus(v.margem),
    totalInssTrabalhador: v.inssTrab,
    totalInssEntidade: v.inssEnt,
    totalIrps: v.irps,
    totalOutrosDescontos: v.outros,
  }));

describe('montarLancamentoFolha', () => {
  it('[property] débito == crédito, sempre', () => {
    fc.assert(
      fc.property(arbTotais, (t) => {
        const input = montarLancamentoFolha(folhaRef, t, new Date('2026-06-30'));
        const { debito, credito } = somas(input.partidas);
        expect(debito.eq(credito)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it('[property] débito total = bruto + INSS entidade', () => {
    fc.assert(
      fc.property(arbTotais, (t) => {
        const input = montarLancamentoFolha(folhaRef, t, new Date('2026-06-30'));
        const { debito } = somas(input.partidas);
        expect(debito.eq(t.totalBruto.plus(t.totalInssEntidade))).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('usa o diário SALARIOS e as contas PGC da folha', () => {
    const input = montarLancamentoFolha(
      folhaRef,
      {
        totalBruto: D(100000),
        totalInssTrabalhador: D(3000),
        totalInssEntidade: D(4000),
        totalIrps: D(15000),
        totalOutrosDescontos: D(2000),
      },
      new Date('2026-06-30'),
    );
    expect(input.diarioTipo).toBe('SALARIOS');
    expect(input.documentoOrigemTipo).toBe('FolhaPagamento');
    const contas = input.partidas.map((p) => p.contaCodigo);
    expect(contas).toContain(PGC_PAYROLL.GASTOS_REMUNERACOES);
    expect(contas).toContain(PGC_PAYROLL.GASTOS_ENCARGOS);
    expect(contas).toContain(PGC_PAYROLL.INSS_A_PAGAR);
    expect(contas).toContain(PGC_PAYROLL.IRPS_RETIDO_A_PAGAR);
    expect(contas).toContain(PGC_PAYROLL.OUTRAS_RETENCOES);
    expect(contas).toContain(PGC_PAYROLL.REMUNERACOES_A_PAGAR);
    // Crédito de INSS = trabalhador + entidade (7%)
    const inss = input.partidas.find((p) => p.contaCodigo === PGC_PAYROLL.INSS_A_PAGAR);
    expect(String(inss?.valor)).toBe('7000.00');
    // Líquido derivado: 100.000 − 3.000 − 15.000 − 2.000 = 80.000
    const liquido = input.partidas.find((p) => p.contaCodigo === PGC_PAYROLL.REMUNERACOES_A_PAGAR);
    expect(String(liquido?.valor)).toBe('80000.00');
  });

  it('omite partidas de valor zero (excepto bruto e líquido)', () => {
    const input = montarLancamentoFolha(
      folhaRef,
      {
        totalBruto: D(50000),
        totalInssTrabalhador: D(0),
        totalInssEntidade: D(0),
        totalIrps: D(0),
        totalOutrosDescontos: D(0),
      },
      new Date('2026-06-30'),
    );
    const { debito, credito } = somas(input.partidas);
    expect(debito.eq(credito)).toBe(true);
    expect(input.partidas).toHaveLength(2); // 622 débito + 4622 crédito
  });
});

describe('montarLancamentoPagamentoFolha', () => {
  // #96 — a conta a crédito é a do meio de pagamento (4.º argumento), nunca 121 fixo.
  const montar = montarLancamentoPagamentoFolha as unknown as (
    folha: typeof folhaRef,
    liquido: Prisma.Decimal,
    data: Date,
    contaCredito: string,
  ) => ReturnType<typeof montarLancamentoPagamentoFolha>;

  it('[property] débito == crédito, sempre', () => {
    fc.assert(
      fc.property(arbValor(100_000_000), fc.constantFrom('111', '123', '1211'), (liquido, conta) => {
        const input = montar(folhaRef, liquido, new Date(), conta);
        const { debito, credito } = somas(input.partidas);
        expect(debito.eq(credito)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('débito 4622 (remunerações a pagar) e crédito na conta do meio indicada', () => {
    for (const conta of ['111', '123']) {
      const input = montar(folhaRef, D(80000), new Date(), conta);
      expect(input.partidas).toEqual([
        expect.objectContaining({ contaCodigo: PGC_PAYROLL.REMUNERACOES_A_PAGAR, tipo: 'DEBITO' }),
        expect.objectContaining({ contaCodigo: conta, tipo: 'CREDITO' }),
      ]);
      expect(input.partidas.some((p) => p.contaCodigo === '121'), `com ${conta} não pode creditar 121`).toBe(false);
    }
  });

  it('diário SALARIOS e data = a data de pagamento recebida', () => {
    const data = new Date('2026-06-28T08:00:00Z');
    const input = montar(folhaRef, D(80000), data, '111');
    expect(input.diarioTipo).toBe('SALARIOS');
    expect(input.data).toBe(data);
    expect(input.documentoOrigemTipo).toBe('FolhaPagamento');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// dataReferencia
// ─────────────────────────────────────────────────────────────────────────────

describe('dataReferencia', () => {
  it('devolve o dia 1 do mês em UTC', () => {
    const d = dataReferencia(2026, 6);
    expect(d.toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// processarFolhaMes — regras de negócio (Prisma mockado)
// ─────────────────────────────────────────────────────────────────────────────

const TABELA_INSS_ROW = {
  id: 'inss-1',
  taxaTrabalhador: D('0.03'),
  taxaEntidade: D('0.04'),
  tetoIncidencia: null,
};

const ESCALOES_ROWS = [
  { ordem: 1, limiteInferior: D(0), limiteSuperior: D(3500), taxa: D('0.10'), parcelaAbater: D(0), numeroDependentes: 0, vigenciaInicio: new Date('2024-01-01') },
  { ordem: 2, limiteInferior: D(3500), limiteSuperior: D(14000), taxa: D('0.15'), parcelaAbater: D(175), numeroDependentes: 0, vigenciaInicio: new Date('2024-01-01') },
  { ordem: 3, limiteInferior: D(14000), limiteSuperior: null, taxa: D('0.20'), parcelaAbater: D(875), numeroDependentes: 0, vigenciaInicio: new Date('2024-01-01') },
];

describe('PayrollService.processarFolhaMes', () => {
  it('lança FOLHA_JA_PROCESSADA se a folha do mês está PROCESSADO', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue({ id: 'f1', status: 'PROCESSADO' });
    await expect(PayrollService.processarFolhaMes({ mes: 6, ano: 2026 }, ctx)).rejects.toMatchObject({
      code: 'FOLHA_JA_PROCESSADA',
    });
  });

  it('lança TABELA_INSS_EM_FALTA sem tabela vigente', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(null);
    txMock.folhaPagamento.create.mockResolvedValue({ id: 'f1', status: 'PENDENTE' });
    txMock.tabelaINSS.findFirst.mockResolvedValue(null);
    await expect(PayrollService.processarFolhaMes({ mes: 6, ano: 2026 }, ctx)).rejects.toMatchObject({
      code: 'TABELA_INSS_EM_FALTA',
    });
  });

  it('lança SEM_COLABORADORES_ACTIVOS quando não há colaboradores', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(null);
    txMock.folhaPagamento.create.mockResolvedValue({ id: 'f1', status: 'PENDENTE' });
    txMock.tabelaINSS.findFirst.mockResolvedValue(TABELA_INSS_ROW);
    txMock.escalaoIRPS.findMany.mockResolvedValue(ESCALOES_ROWS);
    txMock.colaborador.findMany.mockResolvedValue([]);
    await expect(PayrollService.processarFolhaMes({ mes: 6, ano: 2026 }, ctx)).rejects.toMatchObject({
      code: 'SEM_COLABORADORES_ACTIVOS',
    });
  });

  it('processa colaborador activo: cria Payroll + linhas com valores estatutários', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(null);
    txMock.folhaPagamento.create.mockResolvedValue({ id: 'f1', status: 'PENDENTE' });
    txMock.folhaPagamento.update.mockResolvedValue({});
    txMock.tabelaINSS.findFirst.mockResolvedValue(TABELA_INSS_ROW);
    txMock.escalaoIRPS.findMany.mockResolvedValue(ESCALOES_ROWS);
    txMock.colaborador.findMany.mockResolvedValue([
      {
        id: 'col-1',
        salarioBase: D(20000),
        subsidioAlimentacao: null,
        subsidioTransporte: null,
        subsidioHabitacao: null,
        subsidiosOutros: null,
        numeroDependentes: 0, // #710 — o Prisma devolve-o sempre (NOT NULL DEFAULT 0)
        email: 'a@demo.mz',
      },
    ]);
    txMock.user.findMany.mockResolvedValue([]);
    txMock.payroll.findMany.mockResolvedValue([]); // sem payrolls existentes
    txMock.registoAssiduidade.groupBy.mockResolvedValue([]);
    txMock.ausencia.groupBy.mockResolvedValue([]);
    txMock.payroll.create.mockResolvedValue({ id: 'pay-1' });
    txMock.linhaPayroll.createMany.mockResolvedValue({ count: 3 });
    txMock.payroll.aggregate.mockResolvedValue({
      _sum: {
        salarioBruto: D(20000),
        descontoInss: D(600),
        encargoInssEntidade: D(800),
        descontoIrps: D(3125),
        descontoOutros: D(0),
        salarioLiquido: D(16275),
        custoTotalEntidade: D(20800),
      },
    });

    const r = await PayrollService.processarFolhaMes({ mes: 6, ano: 2026 }, ctx);
    expect(r).toEqual({ folhaId: 'f1', totalColaboradores: 1 });

    const criado = txMock.payroll.create.mock.calls[0][0].data;
    expect(criado.tenantId).toBe(ctx.tenantId);
    expect(criado.salarioBruto.toString()).toBe('20000');
    expect(criado.descontoInss.toString()).toBe('600'); // 3%
    expect(criado.encargoInssEntidade.toString()).toBe('800'); // 4% — encargo
    // baseIrps = bruto 20.000 (#710) → 3.º escalão: 20.000×0.20 − 875 = 3.125
    expect(criado.descontoIrps.toString()).toBe('3125');
    expect(criado.salarioLiquido.toString()).toBe('16275'); // 20.000 − 600 − 3.125
    expect(criado.custoTotalEntidade.toString()).toBe('20800');
    expect(criado.status).toBe('PENDENTE');
  });

  it('não toca em payrolls PROCESSADO/PAGO (imutáveis) ao reprocessar', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue({ id: 'f1', status: 'PENDENTE' });
    txMock.folhaPagamento.update.mockResolvedValue({ id: 'f1', status: 'PENDENTE' });
    txMock.tabelaINSS.findFirst.mockResolvedValue(TABELA_INSS_ROW);
    txMock.escalaoIRPS.findMany.mockResolvedValue(ESCALOES_ROWS);
    txMock.colaborador.findMany.mockResolvedValue([
      {
        id: 'col-1',
        salarioBase: D(20000),
        subsidioAlimentacao: null,
        subsidioTransporte: null,
        subsidioHabitacao: null,
        subsidiosOutros: null,
        numeroDependentes: 0, // #710 — o Prisma devolve-o sempre (NOT NULL DEFAULT 0)
        email: 'a@demo.mz',
      },
    ]);
    txMock.user.findMany.mockResolvedValue([]);
    txMock.registoAssiduidade.groupBy.mockResolvedValue([]);
    txMock.ausencia.groupBy.mockResolvedValue([]);
    txMock.payroll.findMany.mockResolvedValue([
      { id: 'pay-1', status: 'PROCESSADO', colaboradorId: 'col-1' },
    ]);
    txMock.payroll.aggregate.mockResolvedValue({ _sum: {} });

    const r = await PayrollService.processarFolhaMes({ mes: 6, ano: 2026 }, ctx);
    expect(r.totalColaboradores).toBe(0);
    expect(txMock.payroll.create).not.toHaveBeenCalled();
    expect(txMock.payroll.update).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// marcarProcessada / marcarPaga / cancelar
// ─────────────────────────────────────────────────────────────────────────────

const FOLHA_PENDENTE = {
  id: 'f1',
  tenantId: ctx.tenantId,
  mesReferencia: 6,
  anoReferencia: 2026,
  status: 'PENDENTE',
  totalBruto: D(100000),
  totalInssTrabalhador: D(3000),
  totalInssEntidade: D(4000),
  totalIrps: D(15000),
  totalOutrosDescontos: D(0),
  totalLiquido: D(82000),
  lancamentoId: null,
};

describe('PayrollService.marcarProcessada', () => {
  it('NotFound para folha inexistente (ou cross-tenant)', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(null);
    await expect(PayrollService.marcarProcessada('f-x', ctx)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejeita transição inválida (já PROCESSADO)', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue({ ...FOLHA_PENDENTE, status: 'PROCESSADO' });
    await expect(PayrollService.marcarProcessada('f1', ctx)).rejects.toBeInstanceOf(BusinessRuleError);
    expect(registarLancamentoContabilistico).not.toHaveBeenCalled();
  });

  it('gera lançamento SALARIOS equilibrado e congela os payrolls', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PENDENTE);
    // 1.ª chamada: payrolls pendentes; 2.ª: payrolls com líquido negativo
    txMock.payroll.count.mockResolvedValueOnce(3).mockResolvedValueOnce(0);
    txMock.payroll.updateMany.mockResolvedValue({ count: 3 });
    txMock.folhaPagamento.update.mockResolvedValue({});
    // #751: o recibo calculado com 500,00 de comissões, que continuam a ser o devido
    txMock.payroll.findMany.mockResolvedValue([
      { id: 'pay-1', proventoComissoes: D(500), colaborador: { codigo: 'COL-1', email: 'a@demo.mz' } },
    ]);
    txMock.user.findMany.mockResolvedValue([{ id: 'user-col-1', email: 'a@demo.mz' }]);
    txMock.comissao.findMany.mockResolvedValue([comissao500(null)]);

    const r = await PayrollService.marcarProcessada('f1', ctx);
    expect(r.lancamentoId).toBe('lan-001');
    expect(txMock.comissao.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { payrollId: 'pay-1' } }),
    );
    expect(ordem(txMock.comissao.updateMany)).toBeLessThan(ordem(registarLancamentoContabilistico));

    const input = vi.mocked(registarLancamentoContabilistico).mock.calls[0][1];
    expect(input.diarioTipo).toBe('SALARIOS');
    const { debito, credito } = somas(input.partidas);
    expect(debito.eq(credito)).toBe(true);
    expect(debito.toString()).toBe('104000'); // bruto + INSS entidade

    expect(txMock.payroll.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'PROCESSADO' } }),
    );
  });

  it('comissões diferentes das calculadas ⇒ COMISSOES_ALTERADAS, sem lançar nem congelar (#751)', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PENDENTE);
    txMock.payroll.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    txMock.payroll.findMany.mockResolvedValue([
      { id: 'pay-1', proventoComissoes: D(500), colaborador: { codigo: 'COL-1', email: 'a@demo.mz' } },
    ]);
    txMock.user.findMany.mockResolvedValue([{ id: 'user-col-1', email: 'a@demo.mz' }]);
    txMock.comissao.findMany.mockResolvedValue([]); // a comissão foi entretanto cancelada

    await expect(PayrollService.marcarProcessada('f1', ctx)).rejects.toMatchObject({
      code: 'COMISSOES_ALTERADAS',
      message: expect.stringContaining('COL-1'),
      details: { payrollIds: ['pay-1'] },
    });
    expect(registarLancamentoContabilistico).not.toHaveBeenCalled();
    expect(txMock.payroll.updateMany).not.toHaveBeenCalled();
    expect(txMock.folhaPagamento.update).not.toHaveBeenCalled();
  });

  it('rejeita folha sem payrolls pendentes (FOLHA_VAZIA)', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PENDENTE);
    txMock.payroll.count.mockResolvedValue(0);
    await expect(PayrollService.marcarProcessada('f1', ctx)).rejects.toMatchObject({ code: 'FOLHA_VAZIA' });
  });

  it('rejeita folha com payroll de líquido negativo (LIQUIDO_NEGATIVO)', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PENDENTE);
    // 3 pendentes, 1 com salarioLiquido < 0
    txMock.payroll.count.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
    await expect(PayrollService.marcarProcessada('f1', ctx)).rejects.toMatchObject({
      code: 'LIQUIDO_NEGATIVO',
    });
    expect(registarLancamentoContabilistico).not.toHaveBeenCalled();
  });
});

describe('PayrollService.marcarPaga', () => {
  // #96 — input com meio/conta/data e permissões do meio no ctx (como no pagamento de factura)
  const FOLHA_PROCESSADA = {
    ...FOLHA_PENDENTE,
    status: 'PROCESSADO',
    lancamentoId: 'lan-001',
    dataProcessamento: new Date('2026-07-05T08:00:00Z'),
  };
  const ctxPag = { ...ctx, permissions: new Set(['rh:payroll:pagar', 'caixa:operar', 'financas:banca:escrita']) };
  const marcarPaga = (input: Record<string, unknown>, c: object = ctxPag) =>
    (PayrollService as any).marcarPaga(input, c) as Promise<void>;
  const umMinutoAtras = () => new Date(Date.now() - 60_000);
  const porBanco = () => ({
    folhaId: 'f1',
    formaPagamento: 'TRANSFERENCIA_BANCARIA',
    contaBancariaId: 'ckqcontabancaria00000000w',
    dataPagamento: umMinutoAtras(),
  });
  const emNumerario = () => ({ folhaId: 'f1', formaPagamento: 'NUMERARIO', dataPagamento: umMinutoAtras() });

  beforeEach(() => {
    vi.mocked(resolverContaMeioPagamento).mockResolvedValue({ contaCodigo: '123', diarioTipo: 'BANCO' });
    txMock.payroll.updateMany.mockResolvedValue({ count: 3 });
    txMock.folhaPagamento.update.mockResolvedValue({});
  });

  it('rejeita pagar folha ainda PENDENTE', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PENDENTE);
    await expect(marcarPaga(porBanco())).rejects.toBeInstanceOf(BusinessRuleError);
    expect(registarLancamentoContabilistico).not.toHaveBeenCalled();
  });

  it('sem a permissão do meio recusa antes de ler a folha (MEIO_PAGAMENTO_SEM_PERMISSAO)', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PROCESSADA);
    const semCaixa = { ...ctx, permissions: new Set(['rh:payroll:pagar', 'financas:banca:escrita']) };
    await expect(marcarPaga(emNumerario(), semCaixa)).rejects.toMatchObject({ code: 'MEIO_PAGAMENTO_SEM_PERMISSAO' });
    const semBanca = { ...ctx, permissions: new Set(['rh:payroll:pagar', 'caixa:operar']) };
    await expect(marcarPaga(porBanco(), semBanca)).rejects.toMatchObject({ code: 'MEIO_PAGAMENTO_SEM_PERMISSAO' });
    expect(txMock.folhaPagamento.findFirst).not.toHaveBeenCalled();
    expect(registarLancamentoContabilistico).not.toHaveBeenCalled();
  });

  it('por banco: lançamento equilibrado D 4622 / C conta do meio, SALARIOS, na data escolhida; payrolls PAGO', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PROCESSADA);
    txMock.payroll.findMany.mockResolvedValue([{ id: 'pay-1' }]);
    txMock.comissao.findMany.mockResolvedValue([comissao500('pay-1')]);
    const input = porBanco();

    await marcarPaga(input);

    // #751: as comissões do recibo ficam PAGA na data da folha, antes do diário (ordem das trancas)
    expect(txMock.comissao.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'PAGA', pagoEm: input.dataPagamento } }),
    );
    expect(ordem(txMock.comissao.updateMany)).toBeLessThan(ordem(registarLancamentoContabilistico));

    expect(resolverContaMeioPagamento).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ forma: 'TRANSFERENCIA_BANCARIA', contaBancariaId: 'ckqcontabancaria00000000w' }),
      expect.objectContaining({ tenantId: ctx.tenantId, userId: ctx.userId }),
    );
    const lanc = vi.mocked(registarLancamentoContabilistico).mock.calls[0][1];
    const { debito, credito } = somas(lanc.partidas);
    expect(debito.eq(credito)).toBe(true);
    expect(debito.toString()).toBe('82000'); // líquido
    expect(lanc.diarioTipo).toBe('SALARIOS');
    expect((lanc.data as Date).getTime()).toBe(input.dataPagamento.getTime());
    expect(lanc.partidas).toEqual([
      expect.objectContaining({ contaCodigo: PGC_PAYROLL.REMUNERACOES_A_PAGAR, tipo: 'DEBITO' }),
      expect.objectContaining({ contaCodigo: '123', tipo: 'CREDITO' }),
    ]);
    expect(registarMovimentoCaixa).not.toHaveBeenCalled(); // fora do numerário

    expect(txMock.payroll.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'PAGO', dataPagamento: input.dataPagamento }) }),
    );
  });

  it('em numerário regista movimento de caixa PAGAMENTO (não SANGRIA) na sessão do meio, contra 111', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PROCESSADA);
    vi.mocked(resolverContaMeioPagamento).mockResolvedValue({
      contaCodigo: '111',
      diarioTipo: 'CAIXA',
      sessaoCaixaId: 'ckqsessao000000000000000w',
    });

    await marcarPaga(emNumerario());

    const lanc = vi.mocked(registarLancamentoContabilistico).mock.calls[0][1];
    expect(lanc.partidas.find((p) => p.tipo === 'CREDITO')?.contaCodigo).toBe('111');
    expect(lanc.diarioTipo).toBe('SALARIOS');
    expect(registarMovimentoCaixa).toHaveBeenCalledTimes(1);
    expect(registarMovimentoCaixa).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        sessaoCaixaId: 'ckqsessao000000000000000w',
        tipo: 'PAGAMENTO',
        valor: '82000.00',
        documentoOrigemTipo: 'FolhaPagamento',
        documentoOrigemId: 'f1',
      }),
      expect.objectContaining({ tenantId: ctx.tenantId }),
    );
  });

  it('data anterior ao processamento ou futura é recusada sem lançar', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PROCESSADA);
    await expect(
      marcarPaga({ ...porBanco(), dataPagamento: new Date('2026-07-01T08:00:00Z') }),
    ).rejects.toBeInstanceOf(BusinessRuleError);
    await expect(
      marcarPaga({ ...porBanco(), dataPagamento: new Date(Date.now() + 3 * 86_400_000) }),
    ).rejects.toBeInstanceOf(BusinessRuleError);
    expect(registarLancamentoContabilistico).not.toHaveBeenCalled();
    expect(registarMovimentoCaixa).not.toHaveBeenCalled();
  });
});

describe('PayrollService.cancelar', () => {
  it('folha PENDENTE cancela sem estorno', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(FOLHA_PENDENTE);
    txMock.payroll.updateMany.mockResolvedValue({ count: 3 });
    txMock.folhaPagamento.update.mockResolvedValue({});

    await PayrollService.cancelar('f1', 'erro de processamento', ctx);
    expect(estornarLancamentoEmTx).not.toHaveBeenCalled();
    expect(txMock.folhaPagamento.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'CANCELADO' }) }),
    );
  });

  it('folha PROCESSADO estorna o lançamento (append-only) antes de cancelar', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue({
      ...FOLHA_PENDENTE,
      status: 'PROCESSADO',
      lancamentoId: 'lan-001',
    });
    txMock.payroll.updateMany.mockResolvedValue({ count: 3 });
    txMock.folhaPagamento.update.mockResolvedValue({});
    txMock.payroll.findMany.mockResolvedValue([{ id: 'pay-1', status: 'PROCESSADO' }]);
    txMock.comissao.findMany.mockResolvedValue([comissao500('pay-1')]);

    await PayrollService.cancelar('f1', 'valores errados', ctx);
    // #751: a comissão solta-se do recibo e continua APROVADA
    expect(txMock.comissao.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { payrollId: null } }));
    // #555: o estado do lançamento lê-se na tx, scoped ao tenant
    expect(txMock.lancamento.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'lan-001', tenantId: ctx.tenantId } }),
    );
    // #555: o estorno corre na mesma transacção dos estados
    expect(estornarLancamentoEmTx).toHaveBeenCalledWith(
      txMock,
      expect.objectContaining({ lancamentoId: 'lan-001' }),
      ctx,
    );
  });

  it('lançamento já ESTORNADO (à mão, na contabilidade) não é estornado de novo', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue({
      ...FOLHA_PENDENTE,
      status: 'PROCESSADO',
      lancamentoId: 'lan-001',
    });
    txMock.lancamento.findFirst.mockResolvedValueOnce({ status: 'ESTORNADO' });
    txMock.payroll.updateMany.mockResolvedValue({ count: 3 });
    txMock.folhaPagamento.update.mockResolvedValue({});

    await PayrollService.cancelar('f1', 'retry', ctx);
    expect(estornarLancamentoEmTx).not.toHaveBeenCalled();
    expect(txMock.folhaPagamento.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'CANCELADO' }) }),
    );
  });

  it('folha PAGO não pode ser cancelada', async () => {
    txMock.folhaPagamento.findFirst.mockResolvedValue({ ...FOLHA_PENDENTE, status: 'PAGO' });
    await expect(PayrollService.cancelar('f1', 'x', ctx)).rejects.toBeInstanceOf(BusinessRuleError);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ajustarLinhaManual / recalcularPayroll — imutabilidade após PROCESSADO
// ─────────────────────────────────────────────────────────────────────────────

describe('imutabilidade após PROCESSADO', () => {
  it('ajustarLinhaManual rejeita payroll não-PENDENTE', async () => {
    txMock.payroll.findFirst.mockResolvedValue({ id: 'pay-1', status: 'PROCESSADO' });
    await expect(
      PayrollService.ajustarLinhaManual(
        {
          payrollId: 'ckqpayroll00000000000000w',
          tipo: 'DESCONTO',
          natureza: 'ADIANTAMENTO',
          descricao: 'Adiantamento',
          valor: 1000,
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'PAYROLL_IMUTAVEL' });
    expect(txMock.linhaPayroll.create).not.toHaveBeenCalled();
  });

  it('recalcularPayroll rejeita payroll não-PENDENTE', async () => {
    txMock.payroll.findFirst.mockResolvedValue({
      id: 'pay-1',
      status: 'PAGO',
      folhaId: 'f1',
      colaborador: {},
    });
    await expect(PayrollService.recalcularPayroll('pay-1', ctx)).rejects.toMatchObject({
      code: 'PAYROLL_IMUTAVEL',
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// LIQUIDO_NEGATIVO — descontos manuais nunca podem tornar o líquido negativo
// ─────────────────────────────────────────────────────────────────────────────

describe('ajustarLinhaManual — LIQUIDO_NEGATIVO', () => {
  it('rejeita desconto manual que excede os proventos (na mesma tx → linha não persiste)', async () => {
    // 1.ª findFirst: verificação de estado; 2.ª (no recálculo): payroll completo
    txMock.payroll.findFirst
      .mockResolvedValueOnce({ id: 'pay-1', status: 'PENDENTE' })
      .mockResolvedValueOnce({
        id: 'pay-1',
        status: 'PENDENTE',
        folhaId: 'f1',
        colaboradorId: 'col-1',
        mesReferencia: 6,
        anoReferencia: 2026,
        colaborador: {
          id: 'col-1',
          salarioBase: D(1000),
          subsidioAlimentacao: null,
          subsidioTransporte: null,
          subsidioHabitacao: null,
          subsidiosOutros: null,
          numeroDependentes: 0, // #710 — o Prisma devolve-o sempre (NOT NULL DEFAULT 0)
          email: 'a@demo.mz',
        },
      });
    txMock.linhaPayroll.create.mockResolvedValue({ id: 'lin-1' });
    txMock.tabelaINSS.findFirst.mockResolvedValue(TABELA_INSS_ROW);
    txMock.escalaoIRPS.findMany.mockResolvedValue(ESCALOES_ROWS);
    txMock.user.findMany.mockResolvedValue([]);
    txMock.registoAssiduidade.groupBy.mockResolvedValue([]);
    txMock.ausencia.groupBy.mockResolvedValue([]);
    // Linhas manuais persistidas (inclui a acabada de criar): desconto 5.000 > bruto 1.000
    txMock.linhaPayroll.findMany.mockResolvedValue([
      { tipo: 'DESCONTO', natureza: 'ADIANTAMENTO', descricao: 'Adiantamento', valor: D(5000) },
    ]);

    await expect(
      PayrollService.ajustarLinhaManual(
        {
          payrollId: 'ckqpayroll00000000000000w',
          tipo: 'DESCONTO',
          natureza: 'ADIANTAMENTO',
          descricao: 'Adiantamento',
          valor: 5000,
        },
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'LIQUIDO_NEGATIVO' });
    // O recálculo abortou antes de gravar valores negativos
    expect(txMock.payroll.update).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Tabelas paramétricas — versionamento por vigência
// ─────────────────────────────────────────────────────────────────────────────

describe('PayrollService.criarTabelaINSS', () => {
  // #158 — a nova vigência é corrente/futura e não pode cobrir folhas processadas: os casos
  // abaixo simulam um tenant sem folhas (a regra é provada em
  // test/integration/payroll-tabelas-vigencia-158.test.ts).
  beforeEach(() => {
    txMock.folhaPagamento.findFirst.mockResolvedValue(null);
    txMock.folhaPagamento.findMany.mockResolvedValue([]);
    txMock.folhaPagamento.count.mockResolvedValue(0);
  });
  afterEach(() => {
    txMock.folhaPagamento.findFirst.mockReset();
    txMock.folhaPagamento.findMany.mockReset();
    txMock.folhaPagamento.count.mockReset();
  });

  it('fecha a vigência anterior ao criar nova tabela', async () => {
    txMock.tabelaINSS.findFirst.mockResolvedValue({
      id: 'inss-old',
      vigenciaInicio: new Date('2018-01-01'),
      vigenciaFim: null,
    });
    txMock.tabelaINSS.update.mockResolvedValue({});
    txMock.tabelaINSS.create.mockResolvedValue({ id: 'inss-new' });

    const r = await PayrollService.criarTabelaINSS(
      // #158: a data tem de ser do mês corrente ou futura — 2099 é sempre futura
      { vigenciaInicio: new Date('2099-01-01'), taxaTrabalhador: 0.03, taxaEntidade: 0.04 },
      ctx,
    );
    expect(r.id).toBe('inss-new');
    expect(txMock.tabelaINSS.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'inss-old' } }),
    );
  });

  it('rejeita vigência que não seja posterior à actual', async () => {
    txMock.tabelaINSS.findFirst.mockResolvedValue({
      id: 'inss-old',
      vigenciaInicio: new Date('2026-01-01'),
      vigenciaFim: null,
    });
    await expect(
      PayrollService.criarTabelaINSS(
        { vigenciaInicio: new Date('2025-01-01'), taxaTrabalhador: 0.03, taxaEntidade: 0.04 },
        ctx,
      ),
    ).rejects.toMatchObject({ code: 'VIGENCIA_INVALIDA' });
  });
});
