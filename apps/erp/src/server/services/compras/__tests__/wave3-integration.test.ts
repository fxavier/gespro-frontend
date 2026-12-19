/**
 * Wave 3 — integração WS B → WS A (entradaStock) e WS D (registarLancamentoContabilistico)
 *
 * Verifica as invariantes críticas dos pontos de wiring sem precisar de DB real:
 *   1. Receção com itens aceites → entradaStock chamado por item, com dados correctos
 *   2. Liquidação de ContaPagar → débito Fornecedores + crédito Banco (débito=crédito)
 *
 * Para testes E2E com DB real, usar prisma/seed + npx tsx prisma/seed/index.ts.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Prisma } from '@prisma/client';

// ─── Mocks cross-WS (WS A e WS D) ──────────────────────────────────────────

const mockEntradaStock = vi.fn().mockResolvedValue({ id: 'mov-001' });
const mockTrancarSaldos = vi.fn();
const mockRegistarLancamento = vi.fn().mockResolvedValue({ id: 'lan-001' });
const mockProximoNumeroSerie = vi.fn().mockResolvedValue('NUM-2026-00001');

vi.mock('@/server/services/inventario/stock.service', () => ({
  entradaStock: mockEntradaStock,
  trancarSaldosStock: mockTrancarSaldos,
}));

vi.mock('@/server/services/financas/contabilidade.service', () => ({
  registarLancamentoContabilistico: mockRegistarLancamento,
}));

vi.mock('@/server/services/financas/faturacao.service', () => ({
  proximoNumeroSerie: mockProximoNumeroSerie,
}));

// ─── Mock Prisma ─────────────────────────────────────────────────────────────

// Recebimento mock: pedido com 2 itens; um item aceite, outro rejeitado.
// #567: a recepção valoriza o aceite pelos preços do item — coerentes com o valorTotal
// (10 × 300 + 5 × 400 = 5000, sem IVA).
const pedidoMock = {
  id: 'pc-001', tenantId: 'tenant-test', numero: 'PC-2026-00001',
  fornecedorId: 'for-001', status: 'EM_TRANSITO',
  prazoEntregaDias: 30, valorTotal: new Prisma.Decimal('5000.00'),
  itens: [
    {
      id: 'item-1', produtoId: 'prod-001', descricao: 'Produto A',
      quantidade: new Prisma.Decimal('10'), unidadeMedida: 'UN',
      quantidadeRecebida: new Prisma.Decimal('0'),
      precoUnitario: new Prisma.Decimal('300'), desconto: new Prisma.Decimal('0'), taxaIva: new Prisma.Decimal('0'),
    },
    {
      id: 'item-2', produtoId: null, descricao: 'Produto B sem código',
      quantidade: new Prisma.Decimal('5'), unidadeMedida: 'UN',
      quantidadeRecebida: new Prisma.Decimal('0'),
      precoUnitario: new Prisma.Decimal('400'), desconto: new Prisma.Decimal('0'), taxaIva: new Prisma.Decimal('0'),
    },
  ],
};

const recebimentoMock = {
  id: 'rec-001', tenantId: 'tenant-test',
  pedidoCompraId: 'pc-001', status: 'COMPLETO',
  data: new Date(), itens: [],
};

// Conta a pagar mock
const contaMock = {
  id: 'cp-001', tenantId: 'tenant-test', status: 'ABERTA',
  numero: 'CP-2026-00001', descricao: 'Compra via pedido PC-2026-00001',
  valorOriginal: new Prisma.Decimal('5000.00'),
  valorPago: new Prisma.Decimal('0'),
  valorRestante: new Prisma.Decimal('5000.00'),
  pagamentos: [],
};

const pagamentoMock = {
  id: 'pag-001', tenantId: 'tenant-test', numero: 'NUM-2026-00001',
  contaPagarId: 'cp-001', dataPagamento: new Date(),
  valor: new Prisma.Decimal('5000.00'), formaPagamento: 'Transferência',
  status: 'CONCLUIDO', lancamentoId: null, createdAt: new Date(),
};

// #78 — o pagamento passa a sair do meio escolhido: forma do enum + contaBancariaId,
// e o crédito é a conta PGC da ContaBancaria (aqui 123), não um 121 fixo.
const CONTA_BANCARIA_ID = '1c7d9a5e-2f4b-4c1e-9a0b-3d5e6f7a8b9c';
const contaPGCBancoMock = { id: 'pgc-123', tenantId: 'tenant-test', codigo: '123', ativo: true, aceitaLancamento: true };
const contaBancariaMock = {
  id: CONTA_BANCARIA_ID, tenantId: 'tenant-test', tipoConta: 'CORRENTE', ativo: true,
  // #827: a coluna existe sempre na linha real (NOT NULL, omissão MZN) e passou a ser lida.
  moeda: 'MZN', banco: 'BCI', numeroConta: '0001',
  contaContabilId: contaPGCBancoMock.id, contaContabil: contaPGCBancoMock,
};
function meioBancario() {
  return {
    $queryRaw: vi.fn(async () => []), // #554: tranca FOR UPDATE da ContaPagar
    contaBancaria: {
      findFirst: vi.fn(async () => contaBancariaMock),
      findUnique: vi.fn(async () => contaBancariaMock),
      findFirstOrThrow: vi.fn(async () => contaBancariaMock),
      findUniqueOrThrow: vi.fn(async () => contaBancariaMock),
    },
    contaPGC: {
      findFirst: vi.fn(async () => contaPGCBancoMock),
      findUnique: vi.fn(async () => contaPGCBancoMock),
    },
  };
}
const inputPagamento = {
  contaPagarId: 'cp-001', valor: 5000,
  formaPagamento: 'TRANSFERENCIA_BANCARIA', contaBancariaId: CONTA_BANCARIA_ID,
} as const;

// Itens actualizados após a recepção (todos recebidos)
const itensActualizados = [
  { id: 'item-1', quantidade: new Prisma.Decimal('10'), quantidadeRecebida: new Prisma.Decimal('8') },
  { id: 'item-2', quantidade: new Prisma.Decimal('5'), quantidadeRecebida: new Prisma.Decimal('0') },
];

/** #111 — localização activa do tenant para qualquer id; tranca do pedido devolve a linha. */
function localizacaoETranca(pedido: { id: string; tenantId: string; status: string }) {
  const loc = (id = 'loc-001') => ({ id, tenantId: pedido.tenantId, ativa: true, deletedAt: null });
  return {
    localizacao: {
      findFirst: vi.fn(async (a?: any) => loc(a?.where?.id)),
      findUnique: vi.fn(async (a?: any) => loc(a?.where?.id)),
      findMany: vi.fn(async (a?: any) => {
        const ids = a?.where?.id?.in;
        return Array.isArray(ids) ? ids.map((id: string) => loc(id)) : [loc()];
      }),
      count: vi.fn(async (a?: any) => (Array.isArray(a?.where?.id?.in) ? a.where.id.in.length : 1)),
    },
    $queryRaw: vi.fn(async () => [{ id: pedido.id, tenantId: pedido.tenantId, status: pedido.status }]),
    $queryRawUnsafe: vi.fn(async () => [{ id: pedido.id, tenantId: pedido.tenantId, status: pedido.status }]),
    $executeRaw: vi.fn(async () => 1),
    $executeRawUnsafe: vi.fn(async () => 1),
  };
}

vi.mock('@/server/db/client', () => ({
  prisma: {
    $transaction: vi.fn(async (fn: any) => fn({
      ...meioBancario(),
      // #111: a recepção pode passar a validar a localização de destino e a trancar o pedido
      // (FOR UPDATE) antes de ler o já recebido — duplos permissivos, sem mudar asserções.
      ...localizacaoETranca(pedidoMock),
      pedidoCompra: {
        findUnique: vi.fn().mockResolvedValue(pedidoMock),
        update: vi.fn(),
      },
      recebimentoCompra: {
        create: vi.fn().mockResolvedValue(recebimentoMock),
      },
      itemPedidoCompra: {
        update: vi.fn(),
        findMany: vi.fn().mockResolvedValue(itensActualizados),
      },
      // #567: cada recepção com aceite > 0 cria a sua conta a pagar (NUIT copiado do fornecedor).
      fornecedor: { findUnique: vi.fn().mockResolvedValue({ nuit: '123456789' }) },
      contaPagar: {
        create: vi.fn().mockResolvedValue({ id: 'cp-rec-001' }),
        findUnique: vi.fn().mockResolvedValue(contaMock),
        update: vi.fn(),
      },
      pagamento: {
        create: vi.fn().mockResolvedValue(pagamentoMock),
        update: vi.fn(),
      },
      // #116: a recepção grava o nome do responsável lido do `User` (ctx.userId).
      user: { findFirst: vi.fn().mockResolvedValue({ nome: 'Utilizador Teste' }) },
    })),
    // nível de topo (não usados nestes testes mas necessários para inicialização)
    pedidoCompra: { findUnique: vi.fn() },
    recebimentoCompra: { findMany: vi.fn() },
    contaPagar: { findUnique: vi.fn(), create: vi.fn() },
    pagamento: { findMany: vi.fn() },
  },
}));

// ─── Testes ──────────────────────────────────────────────────────────────────

const ctx = { tenantId: 'tenant-test', userId: 'user-test' };

beforeEach(() => {
  vi.clearAllMocks();
  mockProximoNumeroSerie.mockResolvedValue('NUM-2026-00001');
  mockEntradaStock.mockResolvedValue({ id: 'mov-001' });
  mockRegistarLancamento.mockResolvedValue({ id: 'lan-001' });
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. Receção → entradaStock (WS A)
// ─────────────────────────────────────────────────────────────────────────────

describe('Wave 3 — Receção → entradaStock (WS A)', () => {
  it('chama entradaStock para cada item aceite com produtoId', async () => {
    const { comprasService } = await import('../compras.service');

    await comprasService.registarRecebimento(
      {
        pedidoCompraId: 'pc-001',
        data: new Date(),
        itens: [
          {
            itemPedidoCompraId: 'item-1',
            localizacaoDestinoId: 'loc-001',
            quantidadeRecebida: 8,
            quantidadeAceita: 8,
            quantidadeRejeitada: 0,
          },
          {
            itemPedidoCompraId: 'item-2',
            localizacaoDestinoId: 'loc-001',
            quantidadeRecebida: 3,
            quantidadeAceita: 0,
            quantidadeRejeitada: 3,
            motivoRejeicao: 'Danificado',
          },
        ],
      },
      ctx,
    );

    // Apenas item-1 tem produtoId e quantidadeAceita > 0 → 1 chamada
    expect(mockEntradaStock).toHaveBeenCalledTimes(1);
    expect(mockEntradaStock).toHaveBeenCalledWith(
      expect.anything(), // tx (TransactionClient)
      expect.objectContaining({
        produtoId: 'prod-001',
        localizacaoDestinoId: 'loc-001',
        quantidade: 8,
        documentoReferenciaId: 'rec-001',
        documentoReferenciaTipo: 'RecebimentoCompra',
      }),
      ctx,
    );
    // #835: tranca os saldos do aceite antes do movimento, do número da conta a pagar e do lançamento.
    expect(mockTrancarSaldos).toHaveBeenCalledExactlyOnceWith(
      mockEntradaStock.mock.calls[0][0], // a mesma tx
      [{ produtoId: 'prod-001', localizacaoId: 'loc-001' }],
      ctx,
    );
    const ordem = [mockTrancarSaldos, mockEntradaStock, mockProximoNumeroSerie, mockRegistarLancamento].map(
      (f) => f.mock.invocationCallOrder[0],
    );
    expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
  });

  it('não chama entradaStock quando quantidadeAceita = 0', async () => {
    const { comprasService } = await import('../compras.service');

    await comprasService.registarRecebimento(
      {
        pedidoCompraId: 'pc-001',
        data: new Date(),
        itens: [
          {
            itemPedidoCompraId: 'item-1',
            localizacaoDestinoId: 'loc-001',
            quantidadeRecebida: 5,
            quantidadeAceita: 0,
            quantidadeRejeitada: 5,
            motivoRejeicao: 'Qualidade insuficiente',
          },
        ],
      },
      ctx,
    );

    expect(mockEntradaStock).not.toHaveBeenCalled();
  });

  it('não chama entradaStock para itens sem produtoId (serviços)', async () => {
    const { comprasService } = await import('../compras.service');

    await comprasService.registarRecebimento(
      {
        pedidoCompraId: 'pc-001',
        data: new Date(),
        itens: [
          {
            itemPedidoCompraId: 'item-2', // produtoId: null
            localizacaoDestinoId: 'loc-001',
            quantidadeRecebida: 5,
            quantidadeAceita: 5,
            quantidadeRejeitada: 0,
          },
        ],
      },
      ctx,
    );

    expect(mockEntradaStock).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Liquidação ContaPagar → registarLancamentoContabilistico (WS D)
// ─────────────────────────────────────────────────────────────────────────────

describe('Wave 3 — ContaPagar liquidada → lançamento contabilístico (WS D)', () => {
  it('chama registarLancamentoContabilistico com partidas equilibradas (débito=crédito)', async () => {
    const { contaPagarService } = await import('../conta-pagar.service');

    await contaPagarService.registarPagamento(
      { ...inputPagamento, dataPagamento: new Date() } as any,
      ctx,
    );

    expect(mockRegistarLancamento).toHaveBeenCalledTimes(1);
    const [, input] = mockRegistarLancamento.mock.calls[0];

    // Invariante: débitos = créditos
    function soma(tipo: 'DEBITO' | 'CREDITO'): Prisma.Decimal {
      return input.partidas
        .filter((p: { tipo: string }) => p.tipo === tipo)
        .reduce(
          (acc: Prisma.Decimal, p: { valor: string }) => acc.plus(new Prisma.Decimal(String(p.valor))),
          new Prisma.Decimal(0),
        );
    }
    const totalDebito = soma('DEBITO');
    const totalCredito = soma('CREDITO');
    expect(totalDebito.equals(totalCredito)).toBe(true);
  });

  it('lançamento usa conta 421 (Fornecedores c/c) como DÉBITO', async () => {
    const { contaPagarService } = await import('../conta-pagar.service');

    await contaPagarService.registarPagamento(
      { ...inputPagamento, dataPagamento: new Date() } as any,
      ctx,
    );

    const [, input] = mockRegistarLancamento.mock.calls[0];
    const debito = input.partidas.find((p: any) => p.tipo === 'DEBITO');
    expect(debito?.contaCodigo).toBe('421');
  });

  // #78: era «usa conta 121 como CRÉDITO». O crédito passa a ser a conta PGC da
  // ContaBancaria por onde se pagou (decisão humana C1).
  it('lançamento credita a conta PGC da ContaBancaria escolhida (123 no mock)', async () => {
    const { contaPagarService } = await import('../conta-pagar.service');

    await contaPagarService.registarPagamento(
      { ...inputPagamento, dataPagamento: new Date() } as any,
      ctx,
    );

    const [, input] = mockRegistarLancamento.mock.calls[0];
    const credito = input.partidas.find((p: any) => p.tipo === 'CREDITO');
    expect(credito?.contaCodigo).toBe(contaPGCBancoMock.codigo);
  });

  it('lançamento tem origem PAGAMENTO e diário BANCO', async () => {
    const { contaPagarService } = await import('../conta-pagar.service');

    await contaPagarService.registarPagamento(
      { ...inputPagamento, dataPagamento: new Date() } as any,
      ctx,
    );

    const [, input] = mockRegistarLancamento.mock.calls[0];
    expect(input.origem).toBe('PAGAMENTO');
    expect(input.diarioTipo).toBe('BANCO');
    expect(input.documentoOrigemTipo).toBe('Pagamento');
    expect(input.documentoOrigemId).toBe('pag-001'); // id do pagamento criado
  });

  it('pagamento actualiza lancamentoId após lançamento registado', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;
    const mockPagUpdate = vi.fn().mockResolvedValue({});

    db.$transaction.mockImplementationOnce(async (fn: any) => fn({
      ...meioBancario(),
      contaPagar: {
        findUnique: vi.fn().mockResolvedValue(contaMock),
        update: vi.fn(),
      },
      pagamento: {
        create: vi.fn().mockResolvedValue(pagamentoMock),
        update: mockPagUpdate,
      },
    }));

    const { contaPagarService } = await import('../conta-pagar.service');
    await contaPagarService.registarPagamento(
      { ...inputPagamento, dataPagamento: new Date() } as any,
      ctx,
    );

    expect(mockPagUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pag-001' },
        data: { lancamentoId: 'lan-001' },
      }),
    );
  });
});
