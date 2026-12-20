/**
 * Testes unitários para o ciclo de períodos (ADR-0033 §5, §6, §7).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

// ---------------------------------------------------------------------------
// Mocks hoisted (vi.hoisted é seguro em vi.mock factories)
// ---------------------------------------------------------------------------
const mocks = vi.hoisted(() => ({
  periodoFindFirst: vi.fn(),
  periodoUpsert:    vi.fn(),
  periodoUpdate:    vi.fn(),
  exercicioUpsert:  vi.fn(),
  exercicioFindFirst: vi.fn(),
  lancamentoCount:  vi.fn(),
  sessaoCaixaCount: vi.fn(),
  periodoReconciliacaoCount: vi.fn(),
  faturaCount:      vi.fn(),
  notaCreditoCount: vi.fn(),
  notaDebitoCount:  vi.fn(),
  partidaGroupBy:   vi.fn(),
  partidaCount:     vi.fn(), // #764 M1b (verificador)
  userFindFirst:    vi.fn(),
  reaberturaPeriodoCreate: vi.fn(),
  contaFindMany:    vi.fn(), // #752: etiquetas da fotografia
  fechoPeriodoCreate: vi.fn(), // #752
  apuramentoIvaFindFirst: vi.fn(),
  configuracaoFiscalFindFirst: vi.fn(), // #764
  movimentoStockCount: vi.fn(),         // #764
  regularizacaoInventarioFindFirst: vi.fn(), // #764 (verificador)
  auditLogCreateMany: vi.fn(), // #838: o acto de fechar/reabrir vai ao trilho na mesma tx
  transaction:      vi.fn(),
  queryRaw:         vi.fn(),
  executeRaw:       vi.fn(), // #589: advisory por tenant+ano na criação do exercício
}));

vi.mock('@/server/db/client', () => {
  // Construído inline — só referencia `mocks` (hoisted, seguro aqui)
  const tx = {
    periodoContabil:    { findFirst: mocks.periodoFindFirst, upsert: mocks.periodoUpsert, update: mocks.periodoUpdate },
    exercicioContabil:  { upsert: mocks.exercicioUpsert, findFirst: mocks.exercicioFindFirst },
    lancamento:         { count: mocks.lancamentoCount },
    sessaoCaixa:        { count: mocks.sessaoCaixaCount },
    periodoReconciliacao: { count: mocks.periodoReconciliacaoCount }, // ADR-0038
    fatura:             { findMany: mocks.faturaCount },
    notaCredito:        { findMany: mocks.notaCreditoCount },
    notaDebito:         { findMany: mocks.notaDebitoCount },
    partidaLancamento:  { groupBy: mocks.partidaGroupBy, count: mocks.partidaCount },
    user:               { findFirst: mocks.userFindFirst },
    reaberturaPeriodo:  { create: mocks.reaberturaPeriodoCreate },
    contaPGC:           { findMany: mocks.contaFindMany },
    fechoPeriodo:       { create: mocks.fechoPeriodoCreate },
    apuramentoIva:      { findFirst: mocks.apuramentoIvaFindFirst },
    configuracaoFiscal: { findFirst: mocks.configuracaoFiscalFindFirst },
    movimentoStock:     { count: mocks.movimentoStockCount },
    regularizacaoInventario: { findFirst: mocks.regularizacaoInventarioFindFirst },
    auditLog:           { createMany: mocks.auditLogCreateMany }, // #838
    $queryRaw:          queryRawSemPendentesPOS,
    $executeRaw:        mocks.executeRaw,
  };
  return {
    prisma: tx,
    prismaBase: { ...tx, $transaction: mocks.transaction },
  };
});

vi.mock('@/server/observability/context', () => ({
  getRequestContext: vi.fn(() => ({ requestId: 'req-test-123' })),
}));

import {
  resolverPeriodo,
  fecharPeriodo,
  reabrirPeriodo,
  periodoFiscalDe,
} from '../contabilidade.service';

const CTX = { tenantId: 'tenant-test', userId: 'user-test' };

// TX para uso nos corpos dos testes (passado como argumento a resolverPeriodo)
// Mesmo conjunto de mocks — qualquer chamada vai para os vi.fn() acima
const TX_PARA_TESTES = {
  periodoContabil:   { findFirst: mocks.periodoFindFirst, upsert: mocks.periodoUpsert, update: mocks.periodoUpdate },
  exercicioContabil: { upsert: mocks.exercicioUpsert, findFirst: mocks.exercicioFindFirst },
  $queryRaw:         queryRawSemPendentesPOS,
  $executeRaw:       mocks.executeRaw, // #589
} as unknown as import('@prisma/client').Prisma.TransactionClient;

beforeEach(() => {
  vi.clearAllMocks();
  // $transaction chama o callback com o tx completo (o mesmo que está no mock)
  mocks.exercicioFindFirst.mockResolvedValue(null); // default: no previous exercise
  mocks.notaCreditoCount.mockResolvedValue([]);      // default: no NC without lancamento
  mocks.notaDebitoCount.mockResolvedValue([]);       // default: no ND without lancamento
  mocks.apuramentoIvaFindFirst.mockResolvedValue(null); // default: sem apuramento
  mocks.configuracaoFiscalFindFirst.mockResolvedValue(null); // #764: sem sistema de inventário escolhido…
  mocks.movimentoStockCount.mockResolvedValue(0);           // …e sem stock movimentado: o impedimento 8 cala-se
  mocks.regularizacaoInventarioFindFirst.mockResolvedValue(null); // #764: sem regularização (só pesa em PERIODICO)
  mocks.partidaCount.mockResolvedValue(0);                        // #764 M1b: nada na 211 depois da regularização
  mocks.transaction.mockImplementation((cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      periodoContabil:    { findFirst: mocks.periodoFindFirst, upsert: mocks.periodoUpsert, update: mocks.periodoUpdate },
      exercicioContabil:  { upsert: mocks.exercicioUpsert, findFirst: mocks.exercicioFindFirst },
      lancamento:         { count: mocks.lancamentoCount },
      sessaoCaixa:        { count: mocks.sessaoCaixaCount },
        periodoReconciliacao: { count: mocks.periodoReconciliacaoCount }, // ADR-0038
      fatura:             { findMany: mocks.faturaCount },
      notaCredito:        { findMany: mocks.notaCreditoCount },
      notaDebito:         { findMany: mocks.notaDebitoCount },
      partidaLancamento:  { groupBy: mocks.partidaGroupBy, count: mocks.partidaCount },
      user:               { findFirst: mocks.userFindFirst },
      reaberturaPeriodo:  { create: mocks.reaberturaPeriodoCreate },
      contaPGC:           { findMany: mocks.contaFindMany },
      fechoPeriodo:       { create: mocks.fechoPeriodoCreate },
      apuramentoIva:      { findFirst: mocks.apuramentoIvaFindFirst },
      configuracaoFiscal: { findFirst: mocks.configuracaoFiscalFindFirst },
      movimentoStock:     { count: mocks.movimentoStockCount },
      regularizacaoInventario: { findFirst: mocks.regularizacaoInventarioFindFirst },
      auditLog:           { createMany: mocks.auditLogCreateMany }, // #838
      $queryRaw:          queryRawSemPendentesPOS,
      $executeRaw:        mocks.executeRaw, // #589
    }),
  );
});

// ---------------------------------------------------------------------------
// Invariante periodoFiscal === periodo.codigo (ADR-0033 §1)
// ---------------------------------------------------------------------------

describe('Invariante periodoFiscal === periodo.codigo (ADR-0033 §1)', () => {
  it('periodoFiscalDe devolve o mesmo código que o campo codigo do período', () => {
    // 15 de Junho às 10h UTC = 15 de Junho às 12h Maputo → "2026-06"
    expect(periodoFiscalDe(new Date('2026-06-15T10:00:00Z'))).toBe('2026-06');
    // A escrita faz periodoFiscal = periodoLocked.codigo, e o periodo foi
    // encontrado com codigo === periodoFiscalDe(data), logo são iguais.
  });

  it('fronteira de mês: 1 de Março às 00:30 Maputo (28/Fev 22:30 UTC) → "2026-03"', () => {
    expect(periodoFiscalDe(new Date('2026-02-28T22:30:00Z'))).toBe('2026-03');
  });
});

// ---------------------------------------------------------------------------
// resolverPeriodo
// ---------------------------------------------------------------------------

describe('resolverPeriodo — caminho normal (período existe)', () => {
  it('devolve o período existente sem criar exercício', async () => {
    const per = { id: 'per-1', codigo: '2026-06', estado: 'ABERTO' };
    mocks.periodoFindFirst.mockResolvedValue(per);

    const result = await resolverPeriodo(TX_PARA_TESTES, new Date('2026-06-15T10:00:00Z'), CTX.tenantId);

    expect(result).toEqual(per);
    expect(mocks.exercicioUpsert).not.toHaveBeenCalled();
  });
});

describe('resolverPeriodo — rede de segurança (exercício não existe)', () => {
  it('cria exercício e 13 períodos quando o período não existe', async () => {
    const perNovo = { id: 'per-novo', codigo: '2026-06', estado: 'ABERTO' };
    mocks.periodoFindFirst
      .mockResolvedValueOnce(null)      // antes da criação: não existe
      .mockResolvedValueOnce(perNovo);  // após criação: existe
    mocks.exercicioUpsert.mockResolvedValue({ id: 'exc-2026' });
    mocks.periodoUpsert.mockResolvedValue({ id: 'per-novo' });

    const result = await resolverPeriodo(TX_PARA_TESTES, new Date('2026-06-15T10:00:00Z'), CTX.tenantId);

    expect(result).toEqual(perNovo);
    expect(mocks.exercicioUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId_codigo: { tenantId: CTX.tenantId, codigo: '2026' } },
      }),
    );
    expect(mocks.periodoUpsert).toHaveBeenCalledTimes(13); // 12 meses + período 13
    // #589: a criação serializa-se por advisory tenant+ano ANTES do upsert do exercício.
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1);
    const [sql, chave] = mocks.executeRaw.mock.calls[0];
    expect(sql.join('?')).toContain('pg_advisory_xact_lock');
    expect(chave).toBe(`exercicio:${CTX.tenantId}:2026`);
    expect(mocks.executeRaw.mock.invocationCallOrder[0]).toBeLessThan(mocks.exercicioUpsert.mock.invocationCallOrder[0]);
  });

  it('idempotente: segundo resolverPeriodo não cria de novo', async () => {
    const per = { id: 'per-1', codigo: '2026-06', estado: 'ABERTO' };
    mocks.periodoFindFirst.mockResolvedValue(per);

    await resolverPeriodo(TX_PARA_TESTES, new Date('2026-06-15T10:00:00Z'), CTX.tenantId);
    await resolverPeriodo(TX_PARA_TESTES, new Date('2026-06-15T10:00:00Z'), CTX.tenantId);

    expect(mocks.exercicioUpsert).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// fecharPeriodo — helper de setup
// ---------------------------------------------------------------------------

function setupFechoOk(overrides: Partial<{
  rascunhos: number; sessoesCaixa: number; reconciliacoes: number;
  faturasSem: number; debitos: string; creditos: string; estadoAnterior: string;
  ivaApurado: boolean;
}> = {}) {
  const {
    rascunhos = 0, sessoesCaixa = 0, reconciliacoes = 0,
    faturasSem = 0, debitos = '1000', creditos = '1000', estadoAnterior = 'FECHADO',
    ivaApurado = true,
  } = overrides;

  // $queryRaw é chamado 4 vezes:
  // 1. FOR UPDATE do período
  // 2. estado do exercício
  // 3. datas do período (para verificações de sessão/reconciliação)
  // 4. estado do período anterior (ordem - 1)
  mocks.queryRaw
    .mockResolvedValueOnce([{
      id: 'per-1', codigo: '2026-06', estado: 'ABERTO',
      exercicioId: 'exc-1', ordem: 2, tenantId: CTX.tenantId,
    }])
    .mockResolvedValueOnce([{ estado: 'ABERTO' }])
    .mockResolvedValueOnce([{
      data_inicio: new Date('2026-05-31T22:00:00Z'),
      data_fim:    new Date('2026-06-30T21:59:59.999Z'),
    }])
    .mockResolvedValueOnce([{ estado: estadoAnterior }]);

  mocks.lancamentoCount.mockResolvedValue(rascunhos);
  mocks.sessaoCaixaCount.mockResolvedValue(sessoesCaixa);
  // ADR-0038: a reconciliação em curso é um PeriodoReconciliacao activo (o modelo antigo saiu).
  mocks.periodoReconciliacaoCount.mockResolvedValue(reconciliacoes);
  mocks.faturaCount.mockResolvedValue(
    Array.from({ length: faturasSem }, (_, i) => ({
      id: `fat-${i + 1}`,
      numero: `FT 2026/${i + 1}`,
      dataEmissao: new Date('2026-06-10T10:00:00Z'),
    })),
  );
  // M5: notaCredito e notaDebito sem lancamento — default 0 (sobreposto pelos testes que precisam)
  mocks.notaCreditoCount.mockResolvedValue([]);
  mocks.notaDebitoCount.mockResolvedValue([]);
  // #752: o agregado passou a ser por conta e tipo — a fotografia sai da leitura do impedimento 5.
  mocks.partidaGroupBy.mockResolvedValue([
    { contaId: 'conta-d', tipo: 'DEBITO',  _sum: { valor: new Prisma.Decimal(debitos)  } },
    { contaId: 'conta-c', tipo: 'CREDITO', _sum: { valor: new Prisma.Decimal(creditos) } },
  ]);
  mocks.contaFindMany.mockResolvedValue([
    { id: 'conta-d', codigo: '111', nome: 'Caixa', classe: 'CLASSE_1' },
    { id: 'conta-c', codigo: '711', nome: 'Mercadorias', classe: 'CLASSE_7' },
  ]);
  mocks.userFindFirst.mockResolvedValue({ keycloakSub: 'kc-sub-fecho' });
  mocks.fechoPeriodoCreate.mockResolvedValue({ id: 'fecho-1' });
  mocks.periodoUpdate.mockResolvedValue({
    id: 'per-1', codigo: '2026-06', estado: 'FECHADO',
  });
  // Pré-condição 7: apuramento de IVA (ADR-0033 §6 / ADR-0034)
  mocks.apuramentoIvaFindFirst.mockResolvedValue(ivaApurado ? { id: 'apr-1' } : null);
}

// ---------------------------------------------------------------------------
// fecharPeriodo — pré-condições
// ---------------------------------------------------------------------------

describe('fecharPeriodo — pré-condição 1: RASCUNHOS_NO_PERIODO', () => {
  it('impedimento quando há lançamentos em RASCUNHO', async () => {
    setupFechoOk({ rascunhos: 3 });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('RASCUNHOS_NO_PERIODO');
  });
});

describe('fecharPeriodo — pré-condição 2: SESSAO_CAIXA_ABERTA', () => {
  it('impedimento quando há sessão de caixa aberta', async () => {
    setupFechoOk({ sessoesCaixa: 1 });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('SESSAO_CAIXA_ABERTA');
  });
});

describe('fecharPeriodo — pré-condição 3: RECONCILIACAO_EM_ANDAMENTO', () => {
  it('impedimento quando há reconciliação em andamento', async () => {
    setupFechoOk({ reconciliacoes: 2 });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('RECONCILIACAO_EM_ANDAMENTO');
  });

  it('ADR-0038: impedimento quando há um período de reconciliação activo que se sobrepõe', async () => {
    setupFechoOk();
    mocks.periodoReconciliacaoCount.mockResolvedValue(1);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('RECONCILIACAO_EM_ANDAMENTO');
    expect(mocks.periodoReconciliacaoCount.mock.calls[0][0].where).toMatchObject({
      tenantId: CTX.tenantId,
      estado: { in: ['ABERTO', 'EM_RECONCILIACAO'] },
      dataInicio: { lte: new Date('2026-06-30T21:59:59.999Z') },
      dataFim: { gte: new Date('2026-05-31T22:00:00Z') },
    });
  });
});

describe('fecharPeriodo — pré-condição 4: DOCUMENTO_SEM_LANCAMENTO', () => {
  it('impedimento quando há factura emitida sem lancamentoId', async () => {
    setupFechoOk({ faturasSem: 1 });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('DOCUMENTO_SEM_LANCAMENTO');
  });

  it('devolve quais são os documentos, com id para a ligação no ecrã', async () => {
    setupFechoOk({ faturasSem: 1 });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.documentosSemLancamento).toEqual([
        { tipo: 'FATURA', id: 'fat-1', numero: 'FT 2026/1', dataEmissao: '2026-06-10T10:00:00.000Z' },
      ]);
    }
  });
});

describe('fecharPeriodo — pré-condição 5: BALANCETE_DESEQUILIBRADO', () => {
  it('impedimento quando débitos ≠ créditos', async () => {
    setupFechoOk({ debitos: '1000', creditos: '999.50' });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('BALANCETE_DESEQUILIBRADO');
  });
});

describe('fecharPeriodo — pré-condição 6: PERIODO_ANTERIOR_ABERTO', () => {
  it('impedimento quando período anterior não está fechado', async () => {
    setupFechoOk({ estadoAnterior: 'ABERTO' });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toContain('PERIODO_ANTERIOR_ABERTO');
  });
});

describe('fecharPeriodo — todos os impedimentos de uma vez', () => {
  it('devolve o conjunto completo (não para à primeira falha)', async () => {
    setupFechoOk({ rascunhos: 1, faturasSem: 2, debitos: '1000', creditos: '500', estadoAnterior: 'ABERTO' });
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.impedimentos).toContain('RASCUNHOS_NO_PERIODO');
      expect(r.impedimentos).toContain('DOCUMENTO_SEM_LANCAMENTO');
      expect(r.impedimentos).toContain('BALANCETE_DESEQUILIBRADO');
      expect(r.impedimentos).toContain('PERIODO_ANTERIOR_ABERTO');
      expect(r.impedimentos.length).toBeGreaterThanOrEqual(4);
    }
    expect(mocks.fechoPeriodoCreate, '#752: uma recusa não regista fecho').not.toHaveBeenCalled();
    expect(mocks.auditLogCreateMany, '#838: uma recusa não vai ao trilho').not.toHaveBeenCalled();
  });
});

describe('fecharPeriodo — sucesso', () => {
  it('fecha o período quando todas as pré-condições estão satisfeitas', async () => {
    setupFechoOk();
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.periodo.estado).toBe('FECHADO');
    expect(mocks.periodoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'per-1' },
        data: expect.objectContaining({ estado: 'FECHADO' }),
      }),
    );
  });

  it('#752: regista um FechoPeriodo com a fotografia, a correlação e o mesmo instante do período', async () => {
    setupFechoOk({ debitos: '1234.5', creditos: '1234.5' });
    await fecharPeriodo({ id: 'per-1' }, CTX);

    expect(mocks.fechoPeriodoCreate).toHaveBeenCalledTimes(1);
    const { fechadoEm, ...dados } = mocks.fechoPeriodoCreate.mock.calls[0][0].data;
    expect(dados).toEqual({
      tenantId: CTX.tenantId,
      periodoId: 'per-1',
      fechadoPorId: CTX.userId,
      keycloakSub: 'kc-sub-fecho',
      requestId: 'req-test-123',
      fotografia: [
        { contaId: 'conta-d', codigo: '111', nome: 'Caixa', totalDebito: '1234.50', totalCredito: '0.00', saldoDevedor: '1234.50', saldoCredor: '0.00' },
        { contaId: 'conta-c', codigo: '711', nome: 'Mercadorias', totalDebito: '0.00', totalCredito: '1234.50', saldoDevedor: '0.00', saldoCredor: '1234.50' },
      ],
    });
    expect(fechadoEm).toBeInstanceOf(Date);
    expect(mocks.periodoUpdate.mock.calls[0][0].data.fechadoEm).toEqual(fechadoEm);
  });

  it('#838: regista o fecho no trilho (PeriodoContabil/FECHAR) com o id do FechoPeriodo e sem a fotografia', async () => {
    setupFechoOk({ debitos: '1234.5', creditos: '1234.5' });
    mocks.userFindFirst.mockResolvedValue({ id: CTX.userId, keycloakSub: 'kc-sub-fecho' });
    await fecharPeriodo({ id: 'per-1' }, CTX);

    expect(mocks.auditLogCreateMany).toHaveBeenCalledTimes(1);
    const linhas = mocks.auditLogCreateMany.mock.calls[0][0].data;
    expect(linhas).toHaveLength(1);
    const [linha] = linhas;
    expect(linha).toMatchObject({
      tenantId: CTX.tenantId,
      userId: CTX.userId,
      keycloakSub: 'kc-sub-fecho',
      // (o requestId não se afirma aqui: o helper do trilho é carregado pelo setup antes do mock do contexto)
      entity: 'PeriodoContabil',
      entityId: 'per-1',
      action: 'UPDATE',
    });
    expect(linha.data.operacao).toBe('FECHAR');
    expect(linha.data.before).toEqual({ estado: 'ABERTO' });
    expect(linha.data.after).toMatchObject({ estado: 'FECHADO', fechoPeriodoId: 'fecho-1' });
    const fechadoEm = mocks.fechoPeriodoCreate.mock.calls[0][0].data.fechadoEm as Date;
    expect(linha.data.after.fechadoEm).toBe(fechadoEm.toISOString());
    // A fotografia fica só no FechoPeriodo: nem a chave nem as contas dela chegam ao trilho.
    const texto = JSON.stringify(linha.data);
    expect(texto).not.toContain('fotografia');
    expect(texto).not.toContain('conta-d');
    expect(texto).not.toContain('1234.50');
  });
});

// ---------------------------------------------------------------------------
// fecharPeriodo — pré-condição 8: custo das vendas (ADR-0042 §5 + adenda 2026-12-06, #764)
//
// Oráculo escrito pelo verificador, a partir do ADR e não da implementação:
//  - PERIODICO  ⇒ o período só fecha com uma regularização REGULARIZADA dele
//                 (uma ESTORNADA não conta) — INVENTARIO_NAO_REGULARIZADO;
//  - NAO_APLICAVEL (ou tenant sem ConfiguracaoFiscal) ⇒ só fecha se não houve
//                 stock movimentado no período — SISTEMA_INVENTARIO_POR_ESCOLHER;
//  - PERIODICO com regularização activa ⇒ não fecha se, depois dela, se lançou na 211 com
//                 data no período (a regularização zerou a 211; o custo ficou por reconhecer)
//                 — INVENTARIO_REGULARIZACAO_DESACTUALIZADA (revisão G5, M1b);
//  - período 13 (encerramento): só 1, 5 e 6 (ADR-0035 §2/§7) — o 8 não se aplica;
//  - vem com os outros em impedimentos[], nunca sozinho à frente deles.
// ---------------------------------------------------------------------------

const INICIO_JUNHO = new Date('2026-05-31T22:00:00Z');
const FIM_JUNHO = new Date('2026-06-30T21:59:59.999Z');

/** Instante em que a regularização activa do período foi gravada. */
const REGULARIZADA_EM = new Date('2026-07-03T09:15:00.000Z');
const REGULARIZACAO_ACTIVA = { id: 'reg-1', createdAt: REGULARIZADA_EM };

function sistemaInventario(sistema: 'NAO_APLICAVEL' | 'PERIODICO' | null) {
  mocks.configuracaoFiscalFindFirst.mockResolvedValue(sistema ? { sistemaInventario: sistema } : null);
}

/**
 * O fecho do período 13: FOR UPDATE, estado do exercício, período anterior — as datas não se leem
 * (ADR-0035 §2/§7: sem verificações por datas). A fila tem de ser exacta: o `clearAllMocks` não
 * esvazia os `Once` por consumir e um a mais vaza para o teste seguinte.
 */
function setupFechoPeriodo13() {
  setupFechoOk({ ivaApurado: false });
  mocks.queryRaw.mockReset();
  mocks.queryRaw
    .mockResolvedValueOnce([{
      id: 'per-13', codigo: '2026-13', estado: 'ABERTO',
      exercicioId: 'exc-1', ordem: 13, tenantId: CTX.tenantId,
    }])
    .mockResolvedValueOnce([{ estado: 'ABERTO' }])
    .mockResolvedValueOnce([{ estado: 'FECHADO' }]);
  mocks.periodoUpdate.mockResolvedValue({ id: 'per-13', codigo: '2026-13', estado: 'FECHADO' });
}

describe('fecharPeriodo — pré-condição 8: INVENTARIO_NAO_REGULARIZADO (sistema PERIODICO)', () => {
  it('impedimento quando o tenant é PERIODICO e o período não tem regularização', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(null);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toEqual(['INVENTARIO_NAO_REGULARIZADO']);
    expect(mocks.periodoUpdate).not.toHaveBeenCalled();
  });

  it('fecha quando o tenant é PERIODICO e o período está regularizado', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(true);
    expect(mocks.periodoUpdate).toHaveBeenCalledTimes(1);
  });

  it('procura a regularização DESTE tenant, DESTE período e só REGULARIZADA (a estornada não conta)', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(mocks.regularizacaoInventarioFindFirst).toHaveBeenCalledTimes(1);
    expect(mocks.regularizacaoInventarioFindFirst.mock.calls[0][0].where).toEqual({
      tenantId: CTX.tenantId,
      periodoId: 'per-1',
      estado: 'REGULARIZADA',
    });
  });

  it('em PERIODICO o stock movimentado não acrescenta SISTEMA_INVENTARIO_POR_ESCOLHER (o sistema está escolhido)', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.movimentoStockCount.mockResolvedValue(7);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toEqual(['INVENTARIO_NAO_REGULARIZADO']);
  });

  it('vem com os outros impedimentos, não em vez deles', async () => {
    setupFechoOk({ rascunhos: 1, estadoAnterior: 'ABERTO', ivaApurado: false });
    sistemaInventario('PERIODICO');
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect([...r.impedimentos].sort()).toEqual(
        ['INVENTARIO_NAO_REGULARIZADO', 'IVA_NAO_APURADO', 'PERIODO_ANTERIOR_ABERTO', 'RASCUNHOS_NO_PERIODO'],
      );
    }
  });

  it('período 13 (encerramento): fecha sem regularização, mesmo em PERIODICO', async () => {
    setupFechoPeriodo13();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(null);
    const r = await fecharPeriodo({ id: 'per-13' }, CTX);
    expect(r).toMatchObject({ ok: true });
  });
});

describe('fecharPeriodo — pré-condição 8: SISTEMA_INVENTARIO_POR_ESCOLHER (sem sistema)', () => {
  it('impedimento quando o tenant é NAO_APLICAVEL e houve stock movimentado no período', async () => {
    setupFechoOk();
    sistemaInventario('NAO_APLICAVEL');
    mocks.movimentoStockCount.mockResolvedValue(1);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toEqual(['SISTEMA_INVENTARIO_POR_ESCOLHER']);
    expect(mocks.periodoUpdate).not.toHaveBeenCalled();
  });

  it('fecha quando o tenant é NAO_APLICAVEL e não houve stock movimentado no período', async () => {
    setupFechoOk();
    sistemaInventario('NAO_APLICAVEL');
    mocks.movimentoStockCount.mockResolvedValue(0);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(true);
    expect(mocks.periodoUpdate).toHaveBeenCalledTimes(1);
  });

  it('tenant sem ConfiguracaoFiscal conta como NAO_APLICAVEL: stock movimentado impede o fecho', async () => {
    setupFechoOk();
    sistemaInventario(null);
    mocks.movimentoStockCount.mockResolvedValue(3);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toEqual(['SISTEMA_INVENTARIO_POR_ESCOLHER']);
  });

  it('conta o stock DESTE tenant e só dentro dos limites do período (instantes de Maputo)', async () => {
    setupFechoOk();
    sistemaInventario('NAO_APLICAVEL');
    await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(mocks.movimentoStockCount).toHaveBeenCalledTimes(1);
    expect(mocks.movimentoStockCount.mock.calls[0][0].where).toEqual({
      tenantId: CTX.tenantId,
      createdAt: { gte: INICIO_JUNHO, lte: FIM_JUNHO },
    });
  });

  it('em NAO_APLICAVEL uma regularização em falta não acrescenta INVENTARIO_NAO_REGULARIZADO', async () => {
    setupFechoOk();
    sistemaInventario('NAO_APLICAVEL');
    mocks.movimentoStockCount.mockResolvedValue(2);
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(null);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).not.toContain('INVENTARIO_NAO_REGULARIZADO');
  });

  it('vem com os outros impedimentos, não em vez deles', async () => {
    setupFechoOk({ faturasSem: 1, debitos: '1000', creditos: '500' });
    sistemaInventario('NAO_APLICAVEL');
    mocks.movimentoStockCount.mockResolvedValue(4);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect([...r.impedimentos].sort()).toEqual(
        ['BALANCETE_DESEQUILIBRADO', 'DOCUMENTO_SEM_LANCAMENTO', 'SISTEMA_INVENTARIO_POR_ESCOLHER'],
      );
    }
  });

  it('período 13 (encerramento): fecha com stock movimentado e sem sistema escolhido', async () => {
    setupFechoPeriodo13();
    sistemaInventario('NAO_APLICAVEL');
    mocks.movimentoStockCount.mockResolvedValue(9);
    const r = await fecharPeriodo({ id: 'per-13' }, CTX);
    expect(r).toMatchObject({ ok: true });
  });
});

describe('fecharPeriodo — pré-condição 8: INVENTARIO_REGULARIZACAO_DESACTUALIZADA (PERIODICO, 211 mexida depois)', () => {
  it('impedimento quando há partidas na 211 do período lançadas depois da regularização activa', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    mocks.partidaCount.mockResolvedValue(2);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toEqual(['INVENTARIO_REGULARIZACAO_DESACTUALIZADA']);
    expect(mocks.periodoUpdate).not.toHaveBeenCalled();
  });

  it('fecha quando nada mexeu na 211 do período depois da regularização activa', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    mocks.partidaCount.mockResolvedValue(0);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(true);
    expect(mocks.periodoUpdate).toHaveBeenCalledTimes(1);
  });

  it('conta só a 211, DESTE tenant, em lançamentos DESTE período que os mapas leem, gravados DEPOIS da regularização', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(mocks.partidaCount).toHaveBeenCalledTimes(1);
    expect(mocks.partidaCount.mock.calls[0][0].where).toEqual({
      tenantId: CTX.tenantId,
      conta: { codigo: '211' },
      lancamento: {
        periodoId: 'per-1',
        status: { in: ['LANCADO', 'ESTORNADO'] },
        // estritamente depois: o lançamento da própria regularização (que zera a 211) não a desactualiza
        createdAt: { gt: REGULARIZADA_EM },
      },
    });
  });

  it('sem regularização activa o impedimento é INVENTARIO_NAO_REGULARIZADO, nunca «desactualizada»', async () => {
    setupFechoOk();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(null);
    mocks.partidaCount.mockResolvedValue(5);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.impedimentos).toEqual(['INVENTARIO_NAO_REGULARIZADO']);
  });

  it('em NAO_APLICAVEL a 211 não pesa: sem stock movimentado, fecha', async () => {
    setupFechoOk();
    sistemaInventario('NAO_APLICAVEL');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    mocks.partidaCount.mockResolvedValue(5);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(true);
  });

  it('vem com os outros impedimentos, não em vez deles', async () => {
    setupFechoOk({ rascunhos: 1, ivaApurado: false });
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    mocks.partidaCount.mockResolvedValue(1);
    const r = await fecharPeriodo({ id: 'per-1' }, CTX);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect([...r.impedimentos].sort()).toEqual(
        ['INVENTARIO_REGULARIZACAO_DESACTUALIZADA', 'IVA_NAO_APURADO', 'RASCUNHOS_NO_PERIODO'],
      );
    }
  });

  it('período 13 (encerramento): fecha mesmo com a 211 mexida depois da regularização', async () => {
    setupFechoPeriodo13();
    sistemaInventario('PERIODICO');
    mocks.regularizacaoInventarioFindFirst.mockResolvedValue(REGULARIZACAO_ACTIVA);
    mocks.partidaCount.mockResolvedValue(4);
    const r = await fecharPeriodo({ id: 'per-13' }, CTX);
    expect(r).toMatchObject({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// reabrirPeriodo
// ---------------------------------------------------------------------------

describe('reabrirPeriodo', () => {
  it('recusa se o período não estiver fechado', async () => {
    mocks.queryRaw.mockResolvedValueOnce([{
      id: 'per-1', codigo: '2026-06', estado: 'ABERTO',
      exercicioId: 'exc-1', tenantId: CTX.tenantId,
    }]);
    await expect(
      reabrirPeriodo({ id: 'per-1', motivo: 'Correcção necessária de erro' }, CTX),
    ).rejects.toMatchObject({ code: 'PERIODO_NAO_FECHADO' });
  });

  it('recusa se o exercício estiver ENCERRADO', async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'per-1', codigo: '2026-06', estado: 'FECHADO',
        exercicioId: 'exc-1', tenantId: CTX.tenantId,
      }])
      .mockResolvedValueOnce([{ estado: 'ENCERRADO' }]);
    await expect(
      reabrirPeriodo({ id: 'per-1', motivo: 'Correcção necessária de erro' }, CTX),
    ).rejects.toMatchObject({ code: 'EXERCICIO_ENCERRADO' });
  });

  it('grava ReaberturaPeriodo com requestId e keycloakSub', async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'per-1', codigo: '2026-06', estado: 'FECHADO',
        exercicioId: 'exc-1', tenantId: CTX.tenantId,
      }])
      .mockResolvedValueOnce([{ estado: 'ABERTO' }]);
    mocks.userFindFirst.mockResolvedValue({ keycloakSub: 'kc-sub-abc' });
    mocks.periodoUpdate.mockResolvedValue({ id: 'per-1', codigo: '2026-06', estado: 'ABERTO' });
    mocks.reaberturaPeriodoCreate.mockResolvedValue({ id: 'reab-1' });

    await reabrirPeriodo({ id: 'per-1', motivo: 'Correcção necessária de erro' }, CTX);

    expect(mocks.reaberturaPeriodoCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          tenantId: CTX.tenantId,
          periodoId: 'per-1',
          motivo: 'Correcção necessária de erro',
          reabertoPorId: CTX.userId,
          keycloakSub: 'kc-sub-abc',
          requestId: 'req-test-123',
        }),
      }),
    );
  });

  it('#838: regista a reabertura no trilho (PeriodoContabil/REABRIR) com o id da ReaberturaPeriodo', async () => {
    mocks.queryRaw
      .mockResolvedValueOnce([{
        id: 'per-1', codigo: '2026-06', estado: 'FECHADO',
        exercicioId: 'exc-1', tenantId: CTX.tenantId,
      }])
      .mockResolvedValueOnce([{ estado: 'ABERTO' }]);
    mocks.userFindFirst.mockResolvedValue({ id: CTX.userId, keycloakSub: 'kc-sub-abc' });
    mocks.periodoUpdate.mockResolvedValue({ id: 'per-1', codigo: '2026-06', estado: 'ABERTO' });
    mocks.reaberturaPeriodoCreate.mockResolvedValue({ id: 'reab-1' });

    await reabrirPeriodo({ id: 'per-1', motivo: 'Correcção necessária de erro' }, CTX);

    expect(mocks.auditLogCreateMany).toHaveBeenCalledTimes(1);
    const linhas = mocks.auditLogCreateMany.mock.calls[0][0].data;
    expect(linhas).toEqual([
      expect.objectContaining({
        tenantId: CTX.tenantId,
        userId: CTX.userId,
        entity: 'PeriodoContabil',
        entityId: 'per-1',
        action: 'UPDATE',
        data: {
          before: { estado: 'FECHADO' },
          after: { estado: 'ABERTO', reaberturaPeriodoId: 'reab-1' },
          operacao: 'REABRIR',
        },
      }),
    ]);
  });

  it('#838: uma reabertura recusada não vai ao trilho', async () => {
    mocks.queryRaw.mockResolvedValueOnce([{
      id: 'per-1', codigo: '2026-06', estado: 'ABERTO',
      exercicioId: 'exc-1', tenantId: CTX.tenantId,
    }]);
    await expect(
      reabrirPeriodo({ id: 'per-1', motivo: 'Correcção necessária de erro' }, CTX),
    ).rejects.toMatchObject({ code: 'PERIODO_NAO_FECHADO' });
    expect(mocks.auditLogCreateMany).not.toHaveBeenCalled();
  });
});

// ADR-0057 (#334): o fecho do período passou a perguntar pelas vendas POS por integrar
// (`faturasPOSPorIntegrarEmTx`). Este duplo responde «nenhuma» a essa consulta e
// deixa a sequência de `mocks.queryRaw` dos casos acima intacta.
function queryRawSemPendentesPOS(sql: unknown, ...valores: unknown[]) {
  if (Array.isArray(sql) && sql.join('').includes('PartidaVendaPOSDiferida')) return Promise.resolve([]);
  return mocks.queryRaw(sql, ...valores);
}
