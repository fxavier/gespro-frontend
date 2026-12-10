/**
 * Testes unitários do serviço de Compras — WS B
 * Mock completo do Prisma para testar lógica de negócio sem BD.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import {
  transitar,
  verificarQuorum,
  calcularTotaisPedido,
} from '../compras.service';
import {
  TRANSICOES_REQUISICAO,
  TRANSICOES_PEDIDO_COMPRA,
} from '../compras.service.interface';

// Mocks dos contratos cross-WS (WS A e WS D) — Wave 3
vi.mock('@/server/services/inventario/stock.service', () => ({
  entradaStock: vi.fn().mockResolvedValue({ id: 'mov-001', produtoId: 'prod-001', quantidade: 1 }),
  trancarSaldosStock: vi.fn(), // #835: os saldos trancam-se antes do primeiro movimento
}));
vi.mock('@/server/services/financas/faturacao.service', () => ({
  proximoNumeroSerie: vi.fn().mockResolvedValue('REQ-2024-00001'),
}));
vi.mock('@/server/services/financas/contabilidade.service', () => ({
  registarLancamentoContabilistico: vi.fn().mockResolvedValue({ id: 'lan-rec-001' }),
}));

// Mock do módulo prisma (nunca toca DB em testes unitários)
// Cotação e convites partilhados entre o client e o `tx` do `$transaction` (#109): o
// adjudicar passa a ler o convite do vencedor, e pode fazê-lo dentro ou fora de uma transacção.
const cotacaoMock = vi.hoisted(() => ({
  cotacao: {
    findUnique: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(),
  },
  cotacaoFornecedor: { findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
}));

vi.mock('@/server/db/client', () => ({
  prisma: {
    $transaction: vi.fn(async (fn: any) => fn({
      requisicaoCompra: { findUnique: vi.fn(), update: vi.fn() },
      aprovacaoCompra: { findFirst: vi.fn(), update: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
      pedidoCompra: { findUnique: vi.fn() },
      cotacao: cotacaoMock.cotacao,
      cotacaoFornecedor: cotacaoMock.cotacaoFornecedor,
    })),
    requisicaoCompra: {
      findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(),
    },
    pedidoCompra: {
      findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(),
    },
    cotacao: cotacaoMock.cotacao,
    cotacaoFornecedor: cotacaoMock.cotacaoFornecedor,
    itemCotacao: { findUnique: vi.fn() },
    respostaItemCotacao: { upsert: vi.fn() },
    recebimentoCompra: { findMany: vi.fn() },
    itemPedidoCompra: { findMany: vi.fn(), update: vi.fn() },
    contaPagar: { create: vi.fn() },
    configuracaoWorkflow: { findFirst: vi.fn() },
    aprovacaoCompra: { findFirst: vi.fn(), update: vi.fn(), createMany: vi.fn(), findMany: vi.fn() },
  },
}));

const ctx = { tenantId: 'tenant-test', userId: 'user-test' };

// =====================================================================
// transitar() — validação de transições
// =====================================================================

describe('transitar()', () => {
  it('não lança para transição válida', () => {
    expect(() =>
      transitar(TRANSICOES_REQUISICAO, 'R', 'RASCUNHO', 'PENDENTE'),
    ).not.toThrow();
  });

  it('lança BusinessRuleError para transição inválida', () => {
    expect(() =>
      transitar(TRANSICOES_REQUISICAO, 'R', 'APROVADA', 'RASCUNHO'),
    ).toThrow(BusinessRuleError);
  });

  it('lança BusinessRuleError para transição de estado terminal', () => {
    expect(() =>
      transitar(TRANSICOES_REQUISICAO, 'R', 'CANCELADA', 'PENDENTE'),
    ).toThrow(BusinessRuleError);
  });

  it('transição de CONVERTIDA (terminal) lança erro', () => {
    expect(() =>
      transitar(TRANSICOES_REQUISICAO, 'R', 'CONVERTIDA', 'APROVADA'),
    ).toThrow(BusinessRuleError);
  });

  it('código de erro é TRANSICAO_INVALIDA', () => {
    try {
      transitar(TRANSICOES_REQUISICAO, 'R', 'PAGA' as any, 'RASCUNHO');
    } catch (e) {
      expect(e).toBeInstanceOf(BusinessRuleError);
      expect((e as BusinessRuleError).code).toBe('TRANSICAO_INVALIDA');
    }
  });
});

// =====================================================================
// verificarQuorum() — lógica de quórum
// =====================================================================

describe('verificarQuorum()', () => {
  it('QUALQUER_UM: false quando apenas PENDENTE', () => {
    expect(verificarQuorum([{ status: 'PENDENTE' }, { status: 'PENDENTE' }], 'QUALQUER_UM')).toBe(false);
  });

  it('QUALQUER_UM: true com 1 APROVADO mesmo com PENDENTE', () => {
    expect(verificarQuorum([{ status: 'APROVADO' }, { status: 'PENDENTE' }], 'QUALQUER_UM')).toBe(true);
  });

  it('TODOS: false com 1 PENDENTE restante', () => {
    expect(verificarQuorum([{ status: 'APROVADO' }, { status: 'PENDENTE' }], 'TODOS')).toBe(false);
  });

  it('TODOS: true quando todos APROVADO', () => {
    expect(verificarQuorum([{ status: 'APROVADO' }, { status: 'APROVADO' }], 'TODOS')).toBe(true);
  });

  it('MAIORIA: ceil(n/2) aprovações — 2 de 3 chega', () => {
    expect(verificarQuorum(
      [{ status: 'APROVADO' }, { status: 'APROVADO' }, { status: 'PENDENTE' }],
      'MAIORIA',
    )).toBe(true);
  });

  it('MAIORIA: 1 de 3 não chega', () => {
    expect(verificarQuorum(
      [{ status: 'APROVADO' }, { status: 'PENDENTE' }, { status: 'PENDENTE' }],
      'MAIORIA',
    )).toBe(false);
  });

  it('MAIORIA: 1 de 1 é maioria', () => {
    expect(verificarQuorum([{ status: 'APROVADO' }], 'MAIORIA')).toBe(true);
  });

  it('MAIORIA com 5 aprovadores: ceil(5/2)=3 aprovações necessárias', () => {
    const dois = Array(2).fill({ status: 'APROVADO' }).concat(Array(3).fill({ status: 'PENDENTE' }));
    const tres = Array(3).fill({ status: 'APROVADO' }).concat(Array(2).fill({ status: 'PENDENTE' }));
    expect(verificarQuorum(dois, 'MAIORIA')).toBe(false);
    expect(verificarQuorum(tres, 'MAIORIA')).toBe(true);
  });
});

// =====================================================================
// calcularTotaisPedido() — cálculo financeiro
// =====================================================================

describe('calcularTotaisPedido()', () => {
  it('item único: cálculo correto', () => {
    const t = calcularTotaisPedido([{ quantidade: 5, precoUnitario: 200, desconto: 0, taxaIva: 0.16 }]);
    expect(t.valorSubtotal.toNumber()).toBe(1000);
    expect(t.valorDesconto.toNumber()).toBe(0);
    expect(t.valorIva.toNumber()).toBeCloseTo(160, 1);
    expect(t.valorTotal.toNumber()).toBeCloseTo(1160, 1);
  });

  it('múltiplos itens: soma correcta', () => {
    const t = calcularTotaisPedido([
      { quantidade: 10, precoUnitario: 100, desconto: 0, taxaIva: 0.16 },
      { quantidade: 5, precoUnitario: 50, desconto: 0, taxaIva: 0.16 },
    ]);
    expect(t.valorSubtotal.toNumber()).toBeCloseTo(1250, 1);
    expect(t.valorIva.toNumber()).toBeCloseTo(200, 1);
    expect(t.valorTotal.toNumber()).toBeCloseTo(1450, 1);
  });

  it('lista vazia: totais zero', () => {
    const t = calcularTotaisPedido([]);
    expect(t.valorSubtotal.toNumber()).toBe(0);
    expect(t.valorTotal.toNumber()).toBe(0);
  });

  it('IVA zero: valorTotal = valorSubtotal - valorDesconto', () => {
    const t = calcularTotaisPedido([{ quantidade: 2, precoUnitario: 500, desconto: 0, taxaIva: 0 }]);
    expect(t.valorTotal.toNumber()).toBeCloseTo(t.valorSubtotal.toNumber() - t.valorDesconto.toNumber(), 2);
  });
});

// =====================================================================
// submeterRequisicao() — sem workflow configurado → aprovação automática
// =====================================================================

describe('submeterRequisicao — sem workflow', () => {
  it('sem workflow → requisição passa a APROVADA directamente', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    const requisicaoMock = {
      id: 'req-1', tenantId: 'tenant-test',
      numero: 'REQ-001', status: 'RASCUNHO',
      valorTotal: 1000, solicitanteId: 'user-test',
      solicitanteNome: 'Utilizador test', departamento: 'TI',
      prioridade: 'MEDIA', justificativa: 'Teste',
      data: new Date(), createdAt: new Date(),
      itens: [{ id: 'item-1', descricao: 'Item 1', quantidade: 1, precoEstimado: 1000, subtotal: 1000, unidadeMedida: 'UN' }],
    };

    db.requisicaoCompra.findUnique.mockResolvedValue(requisicaoMock);
    db.configuracaoWorkflow.findFirst.mockResolvedValue(null); // sem workflow
    db.requisicaoCompra.update.mockResolvedValue({ ...requisicaoMock, status: 'APROVADA', aprovacoes: [] });

    const { comprasService } = await import('../compras.service');
    const result = await comprasService.submeterRequisicao('req-1', ctx);

    expect(db.requisicaoCompra.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'req-1' },
        data: { status: 'APROVADA' },
      }),
    );
    expect(result.status).toBe('APROVADA');
  });
});

// =====================================================================
// cancelarRequisicao() — estados válidos e inválidos
// =====================================================================

describe('cancelarRequisicao()', () => {
  it('RASCUNHO pode ser cancelada', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.requisicaoCompra.findUnique.mockResolvedValue({
      id: 'req-1', tenantId: 'tenant-test', status: 'RASCUNHO',
    });
    db.requisicaoCompra.update.mockResolvedValue({});

    const { comprasService } = await import('../compras.service');
    await expect(comprasService.cancelarRequisicao('req-1', 'Motivo', ctx)).resolves.toBeUndefined();
  });

  it('CONVERTIDA não pode ser cancelada', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.requisicaoCompra.findUnique.mockResolvedValue({
      id: 'req-1', tenantId: 'tenant-test', status: 'CONVERTIDA',
    });

    const { comprasService } = await import('../compras.service');
    await expect(comprasService.cancelarRequisicao('req-1', 'Motivo', ctx)).rejects.toThrow(BusinessRuleError);
  });

  it('cross-tenant → NotFoundError', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.requisicaoCompra.findUnique.mockResolvedValue({
      id: 'req-1', tenantId: 'outro-tenant', status: 'RASCUNHO',
    });

    const { comprasService } = await import('../compras.service');
    await expect(comprasService.cancelarRequisicao('req-1', 'Motivo', ctx)).rejects.toThrow(NotFoundError);
  });

  it('não encontrado → NotFoundError', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.requisicaoCompra.findUnique.mockResolvedValue(null);

    const { comprasService } = await import('../compras.service');
    await expect(comprasService.cancelarRequisicao('nao-existe', 'Motivo', ctx)).rejects.toThrow(NotFoundError);
  });
});

// =====================================================================
// adjudicarCotacao() — transição de estado
// =====================================================================

describe('adjudicarCotacao()', () => {
  it('RESPONDIDA → ADJUDICADA é válido', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    // #109: o vencedor tem de ser um convidado desta cotação que respondeu — o mock dá-o por
    // todas as leituras plausíveis (include na cotação, findFirst/findUnique/findMany/count).
    const conviteRespondido = {
      id: 'cf-1', tenantId: 'tenant-test', cotacaoId: 'cot-1', fornecedorId: 'for-1', status: 'RESPONDIDA',
    };
    const cotacaoRespondida = {
      id: 'cot-1', tenantId: 'tenant-test', status: 'RESPONDIDA', fornecedores: [conviteRespondido],
    };
    db.cotacao.findUnique.mockResolvedValue(cotacaoRespondida);
    db.cotacao.findFirst.mockResolvedValue(cotacaoRespondida);
    db.cotacaoFornecedor.findFirst.mockResolvedValue(conviteRespondido);
    db.cotacaoFornecedor.findUnique.mockResolvedValue(conviteRespondido);
    db.cotacaoFornecedor.findMany.mockResolvedValue([conviteRespondido]);
    db.cotacaoFornecedor.count.mockResolvedValue(1);
    db.cotacao.update.mockResolvedValue({});
    db.cotacao.updateMany.mockResolvedValue({ count: 1 });

    const { comprasService } = await import('../compras.service');
    await expect(
      comprasService.adjudicarCotacao({ cotacaoId: 'cot-1', fornecedorVencedorId: 'for-1' }, ctx),
    ).resolves.toBeUndefined();
  });

  it('RASCUNHO → ADJUDICADA é inválido', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    const rascunho = { id: 'cot-1', tenantId: 'tenant-test', status: 'RASCUNHO', fornecedores: [] };
    db.cotacao.findUnique.mockResolvedValue(rascunho);
    db.cotacao.findFirst.mockResolvedValue(rascunho);

    const { comprasService } = await import('../compras.service');
    await expect(
      comprasService.adjudicarCotacao({ cotacaoId: 'cot-1', fornecedorVencedorId: 'for-1' }, ctx),
    ).rejects.toThrow(BusinessRuleError);
  });
});

// =====================================================================
// expirarCotacoesVencidas() — operação de bulk
// =====================================================================

describe('expirarCotacoesVencidas()', () => {
  it('retorna o número de cotações expiradas', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.cotacao.updateMany.mockResolvedValue({ count: 3 });

    const { comprasService } = await import('../compras.service');
    const count = await comprasService.expirarCotacoesVencidas(ctx);
    expect(count).toBe(3);
  });
});

// =====================================================================
// enviarPedido() — transição de estado
// =====================================================================

describe('enviarPedido()', () => {
  it('RASCUNHO → ENVIADO é válido', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.pedidoCompra.findUnique.mockResolvedValue({
      id: 'pc-1', tenantId: 'tenant-test', status: 'RASCUNHO',
    });
    db.pedidoCompra.update.mockResolvedValue({});

    const { comprasService } = await import('../compras.service');
    await expect(comprasService.enviarPedido('pc-1', ctx)).resolves.toBeUndefined();
  });

  it('CONFIRMADO → ENVIADO é inválido', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;

    db.pedidoCompra.findUnique.mockResolvedValue({
      id: 'pc-1', tenantId: 'tenant-test', status: 'CONFIRMADO',
    });

    const { comprasService } = await import('../compras.service');
    await expect(comprasService.enviarPedido('pc-1', ctx)).rejects.toThrow(BusinessRuleError);
  });
});

// =====================================================================
// Invariante: TRANSICOES_PEDIDO_COMPRA — RECEBIDO_PARCIAL
// =====================================================================

describe('TRANSICOES_PEDIDO_COMPRA — invariantes críticos', () => {
  it('EM_TRANSITO pode ir para RECEBIDO_PARCIAL (recepção parcial)', () => {
    expect(TRANSICOES_PEDIDO_COMPRA.EM_TRANSITO).toContain('RECEBIDO_PARCIAL');
  });

  it('EM_TRANSITO pode ir directamente para RECEBIDO_TOTAL (recepção total na 1ª entrega)', () => {
    expect(TRANSICOES_PEDIDO_COMPRA.EM_TRANSITO).toContain('RECEBIDO_TOTAL');
  });

  it('RECEBIDO_PARCIAL só pode progredir para RECEBIDO_TOTAL ou fechar em falta (não volta a EM_TRANSITO) (#567)', () => {
    expect(TRANSICOES_PEDIDO_COMPRA.RECEBIDO_PARCIAL).toEqual(['RECEBIDO_TOTAL', 'FECHADO_EM_FALTA']);
  });
});

// =====================================================================
// registarRecebimento() — RECEBIDO_TOTAL → ContaPagar + bloco fiscal
// (ADR-0034 §1 — reconhecimento da dívida ao fornecedor)
// =====================================================================

describe('registarRecebimento() — RECEBIDO_TOTAL cria ContaPagar com bloco fiscal', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  /**
   * Monta o mock de tx para um cenário de recebimento total:
   * 1 item no pedido, totalRecebido = quantidade pedida → RECEBIDO_TOTAL.
   */
  function buildTxMock(overrides: Record<string, any> = {}) {
    const itemPedido = {
      id: 'ip-1', tenantId: 'tenant-test', pedidoCompraId: 'pc-1',
      produtoId: 'prod-1', descricao: 'Produto A',
      quantidade: 10, quantidadeRecebida: 0,
      // Coerente com o pedido abaixo: 10 × 100 = 1000 de base, 16% = 160 de IVA.
      precoUnitario: 100, desconto: 0, taxaIva: 0.16,
    };
    const pedido = {
      id: 'pc-1', tenantId: 'tenant-test', numero: 'PED-2026-001',
      fornecedorId: 'for-1', status: 'EM_TRANSITO',
      valorSubtotal: 1000, valorIva: 160, valorTotal: 1160,
      taxaIva: 0.16, prazoEntregaDias: 30,
      itens: [itemPedido],
      ...overrides,
    };
    const recebimento = {
      id: 'rec-1', tenantId: 'tenant-test', pedidoCompraId: 'pc-1',
      data: new Date(), status: 'COMPLETO', itens: [],
    };
    const contaPagarCriada = {
      id: 'cp-rec-1', tenantId: 'tenant-test', numero: 'CP-2026-00001',
    };
    // #111: a recepção pode passar a validar a localização de destino e a trancar o pedido
    // (FOR UPDATE) antes de ler o já recebido — duplos permissivos, sem mudar asserções.
    const loc = (id = 'loc-1') => ({ id, tenantId: 'tenant-test', ativa: true, deletedAt: null });
    const linhaTrancada = [{ id: pedido.id, tenantId: pedido.tenantId, status: pedido.status }];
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
      $queryRaw: vi.fn(async () => linhaTrancada),
      $queryRawUnsafe: vi.fn(async () => linhaTrancada),
      $executeRaw: vi.fn(async () => 1),
      $executeRawUnsafe: vi.fn(async () => 1),
      pedidoCompra: {
        findUnique: vi.fn().mockResolvedValue(pedido),
        update: vi.fn().mockResolvedValue({ ...pedido, status: 'RECEBIDO_TOTAL' }),
      },
      recebimentoCompra: {
        create: vi.fn().mockResolvedValue(recebimento),
      },
      itemPedidoCompra: {
        findMany: vi.fn().mockResolvedValue([{ ...itemPedido, quantidadeRecebida: 10 }]),
        update: vi.fn().mockResolvedValue({}),
      },
      fornecedor: {
        findUnique: vi.fn().mockResolvedValue({ nuit: '123456789' }),
      },
      contaPagar: {
        create: vi.fn().mockResolvedValue(contaCriadaMock ?? contaPagarCriada),
        // #566: a recepção grava o lancamentoId do reconhecimento na conta criada.
        update: vi.fn().mockResolvedValue({}),
      },
      // #116: a recepção grava o nome do responsável lido do `User` (ctx.userId).
      user: { findFirst: vi.fn().mockResolvedValue({ nome: 'Utilizador Teste' }) },
    };
  }

  const contaCriadaMock = {
    id: 'cp-rec-1', tenantId: 'tenant-test', numero: 'CP-2026-00001',
    fornecedor: { nome: 'Fornecedor A' }, pagamentos: [],
  };

  it('cria ContaPagar com bloco fiscal (baseIva, valorIva, taxaIva, nuitFornecedor) populado', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;
    const txMock = buildTxMock();
    db.$transaction.mockImplementation(async (fn: any) => fn(txMock));

    const { comprasService } = await import('../compras.service');
    await comprasService.registarRecebimento(
      {
        pedidoCompraId: 'pc-1',
        data: new Date(),
        itens: [{ itemPedidoCompraId: 'ip-1', quantidadeRecebida: 10, quantidadeAceita: 10, quantidadeRejeitada: 0, localizacaoDestinoId: 'loc-1' }],
      },
      ctx,
    );

    expect(txMock.contaPagar.create).toHaveBeenCalledOnce();
    const data = txMock.contaPagar.create.mock.calls[0][0].data;
    // bloco fiscal preenchido a partir do PedidoCompra
    expect(Number(data.baseIva)).toBeCloseTo(1000, 5);
    expect(Number(data.valorIva)).toBeCloseTo(160, 5);
    expect(Number(data.taxaIva)).toBeCloseTo(0.16, 5);
    expect(data.nuitFornecedor).toBe('123456789');
    expect(data.tipoAquisicao).toBeNull();    // sem factura → sem dedução
    expect(data.numeroDocumento).toBeNull();  // factura não chegou ainda
  });

  it('produz lançamento D 211 base / D 44311 IVA / C 421 total equilibrado ao cêntimo, sem 4432x (#567)', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;
    db.$transaction.mockImplementation(async (fn: any) => fn(buildTxMock()));

    const { comprasService } = await import('../compras.service');
    const { registarLancamentoContabilistico } = await import('@/server/services/financas/contabilidade.service');
    const mockLan = registarLancamentoContabilistico as any;
    mockLan.mockResolvedValue({ id: 'lan-211' });

    await comprasService.registarRecebimento(
      {
        pedidoCompraId: 'pc-1',
        data: new Date(),
        itens: [{ itemPedidoCompraId: 'ip-1', quantidadeRecebida: 10, quantidadeAceita: 10, quantidadeRejeitada: 0, localizacaoDestinoId: 'loc-1' }],
      },
      ctx,
    );

    expect(mockLan).toHaveBeenCalledOnce();
    const chamada = mockLan.mock.calls[0][1];

    // Conta correcta: 211 Mercadorias
    const debito211 = chamada.partidas.find((p: any) => p.tipo === 'DEBITO' && p.contaCodigo === '211');
    const credito421 = chamada.partidas.find((p: any) => p.tipo === 'CREDITO' && p.contaCodigo === '421');
    expect(debito211).toBeDefined();
    expect(credito421).toBeDefined();

    // Equilibrado ao cêntimo
    const totalDebito  = chamada.partidas.filter((p: any) => p.tipo === 'DEBITO').reduce((s: number, p: any) => s + Number(p.valor), 0);
    const totalCredito = chamada.partidas.filter((p: any) => p.tipo === 'CREDITO').reduce((s: number, p: any) => s + Number(p.valor), 0);
    expect(totalDebito).toBeCloseTo(totalCredito, 5);

    // #567: D 211 pela base sem IVA; o IVA vai para a 44311 (suportado, não dedutível sem factura)
    const debito44311 = chamada.partidas.find((p: any) => p.tipo === 'DEBITO' && p.contaCodigo === '44311');
    expect(debito44311).toBeDefined();
    expect(Number(debito211.valor)).toBeCloseTo(1000, 5);
    expect(Number(debito44311.valor)).toBeCloseTo(160, 5);
    expect(Number(credito421.valor)).toBeCloseTo(1160, 5);

    // Exactamente 3 partidas — sem 4432x (sem factura do fornecedor)
    expect(chamada.partidas).toHaveLength(3);
    expect(chamada.partidas.find((p: any) => p.contaCodigo.startsWith('4432'))).toBeUndefined();
  });

  it('não lança excepção — recepção nunca pode ser bloqueada por motivo contabilístico', async () => {
    const { prisma } = await import('@/server/db/client');
    const db = prisma as any;
    db.$transaction.mockImplementation(async (fn: any) => fn(buildTxMock()));

    const { comprasService } = await import('../compras.service');
    await expect(
      comprasService.registarRecebimento(
        {
          pedidoCompraId: 'pc-1',
          data: new Date(),
          itens: [{ itemPedidoCompraId: 'ip-1', quantidadeRecebida: 10, quantidadeAceita: 10, quantidadeRejeitada: 0, localizacaoDestinoId: 'loc-1' }],
        },
        ctx,
      ),
    ).resolves.toBeDefined();
  });
});
