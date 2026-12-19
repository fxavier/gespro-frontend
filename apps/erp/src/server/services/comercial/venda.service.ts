/**
 * VendaService + SessaoPOSService — Wave 3 (WS C)
 *
 * Integração real com WS A (stock) e WS D (caixa/faturação).
 * Cross-WS dependencies injectadas no construtor para testabilidade.
 *
 * Fluxo POS (ADR-0041). Antes da transacção: Σ pagamentos = total (PAGAMENTOS_NAO_BATEM_TOTAL)
 * e idempotência pela chave. Dentro da $transaction principal:
 *   1. com parte a CREDITO: cliente identificado obrigatório (não o Consumidor Final)
 *   2. baixarStock por item (WS A) usando localizacao ARMAZEM real, com o id da venda já atribuído
 *   3. criar Venda + ItemVenda + PagamentoVenda — CONCLUIDA se paga, FATURADA se a crédito
 *   4. HistoricoEstadoVenda inicial e comissão do vendedor (#751): calculada antes da tx, registada
 *      nela — se falhar, a venda falha
 *   5. documento fiscal pelo núcleo emitirDocumentoEmTx (WS D), com lançamento
 *      D meio de pagamento (CREDITO → 411) / C 711 / C 44331; Venda.faturaId ↔ Fatura.vendaId:
 *        - paga: Factura-Recibo (série FATURA_RECIBO, PAGA); sem cliente, contra o Consumidor Final
 *        - com parte a crédito: Factura (série FATURA), EMITIDA ou PARCIALMENTE_PAGA
 *      O número da venda, proximoNumeroSerie(tx,'VENDA'), pede-se só aqui, junto ao do documento
 *      (#754): as séries são de todo o tenant e ficam trancadas até ao commit
 *   6. registarMovimentoCaixa só pela parte em DINHEIRO (WS D)
 *   Venda com documento não transita para DEVOLVIDA/CANCELADA (VENDA_COM_DOCUMENTO): desfaz-se
 *   por nota de crédito — anular (total) ou devolução.
 *
 * Fluxo ENCOMENDA (dentro da $transaction de criar):
 *   1. reservarStock por item → ReservaStock com documentoReferenciaId = id da venda
 *   2. criar Venda + itens + pagamentos (status=RASCUNHO) e HistoricoEstadoVenda inicial
 *   3. proximoNumeroSerie → número único
 *   Transitar CONFIRMADA: sem efeito de stock (reserva já activa)
 *   Transitar FATURADA: confirmarConsumoStock por reserva activa da venda
 *   Transitar CANCELADA: libertarStock por reserva activa da venda
 *   Transitar DEVOLVIDA: entradaStock por item (devolução ao armazém)
 */
import 'server-only';

import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/server/db/client';
import { paginate } from '@/server/db/paginate';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import type { Ctx, TxClient } from '@/server/services/types';
import { resolverContaMeioPagamento } from '@/server/services/financas/meio-pagamento.service';
import { integrarSessaoPOSEmTx, integrarSessoesPOSEmTx, obterIntegracaoVendasPOS } from '@/server/services/financas';
import type { BaixaStockInput, IStockService, ReservaStockInput } from '@/server/services/inventario/stock.interface';
import type { RegistarMovimentoCaixaInput, TipoSerieDocumento } from '@/server/services/financas';
import type { IFaturacaoService } from '@/server/services/financas';
import type { ICaixaService } from '@/server/services/financas';
import {
  exigirEmailConfirmadoParaEmitir,
  exigirPeriodoAbertoEm,
  exigirSessaoCaixaAbertaDoUtilizador,
} from '@/server/services/financas';
import { trancarSaldosStock } from '@/server/services/inventario/stock.service';
import { trancarModulosPartilhado } from '@/server/modulos/trancar-partilhado';
import { calcularTotaisVendaPOS, descontoEmValor } from '@/lib/vendas-totais';
import { CLIENTE_CONSUMIDOR_FINAL } from '@/lib/consumidor-final';
import { exigirClienteParaCredito } from '@/lib/cliente-credito';
import type { CalculoComissaoResult, IComissaoService } from './comissao.interface';
import { acertarComissoesDaVendaEmTx, itensComCategoriaParaComissao, trancarComissoesDaVendaEmTx } from './comissao-ciclo';
import { exigirSessoesDaVendaPOSEmTx } from './sessao-pos-caixa';
import {
  TRANSICOES_VENDA,
  ARESTAS_SO_ANULACAO_VENDA,
  transitarVenda,
  TRANSICOES_SESSAO_POS,
  transitarSessaoPOS,
  type StatusVenda,
  type StatusSessaoPOS,
  type IVendaService,
  type ISessaoPOSService,
  type VendaRow,
  type VendaSummary,
  type PaginatedVendas,
  type ItemVendaRow,
  type PagamentoVendaRow,
  type HistoricoEstadoVendaRow,
  type SessaoPOSRow,
} from './venda.interface';
import type {
  CreateVendaInput,
  UpdateVendaInput,
  FilterVendaInput,
  TransitarVendaInput,
  AbrirSessaoPOSInput,
  FecharSessaoPOSInput,
} from '@/lib/validations/vendas';

// ---------------------------------------------------------------------------
// Helpers (Decimal → string, ADR A9)
// ---------------------------------------------------------------------------

function dec(v: Prisma.Decimal | null | undefined): string {
  return v?.toString() ?? '0';
}

// ---------------------------------------------------------------------------
// Tipo das linhas Prisma (sem includes pesados)
// ---------------------------------------------------------------------------

type PrismaVenda = Awaited<ReturnType<typeof prisma.venda.findFirstOrThrow>>;
type PrismaItemVenda = Awaited<ReturnType<typeof prisma.itemVenda.findFirstOrThrow>>;
type PrismaPagamento = Awaited<ReturnType<typeof prisma.pagamentoVenda.findFirstOrThrow>>;
type PrismaHistoricoEstado = Awaited<ReturnType<typeof prisma.historicoEstadoVenda.findFirstOrThrow>>;
type PrismaSessaoPOS = Awaited<ReturnType<typeof prisma.sessaoPOS.findFirstOrThrow>>;

function mapItemRow(i: PrismaItemVenda): ItemVendaRow {
  return {
    id: i.id,
    tenantId: i.tenantId,
    vendaId: i.vendaId,
    produtoId: i.produtoId,
    varianteProdutoId: i.varianteId,
    nomeProduto: i.nomeProduto,
    sku: i.sku,
    quantidade: dec(i.quantidade),
    precoUnitario: dec(i.precoUnitario),
    desconto: dec(i.desconto),
    taxaIva: dec(i.taxaIva),
    subtotal: dec(i.subtotal),
    ivaItem: dec(i.ivaItem),
    total: dec(i.total),
    createdAt: i.createdAt,
  };
}

function mapPagamentoRow(p: PrismaPagamento): PagamentoVendaRow {
  return {
    id: p.id,
    tenantId: p.tenantId,
    vendaId: p.vendaId,
    tipo: p.tipo as PagamentoVendaRow['tipo'],
    valor: dec(p.valor),
    referencia: p.referencia,
    troco: p.troco ? dec(p.troco) : null,
    createdAt: p.createdAt,
  };
}

function mapHistoricoEstadoRow(h: PrismaHistoricoEstado): HistoricoEstadoVendaRow {
  return {
    id: h.id,
    tenantId: h.tenantId,
    vendaId: h.vendaId,
    estadoAntes: h.estadoAntes as StatusVenda,
    estadoDepois: h.estadoDepois as StatusVenda,
    motivo: h.motivo,
    userId: h.userId,
    createdAt: h.createdAt,
  };
}

type VendaComRelacoes = PrismaVenda & {
  itens?: PrismaItemVenda[];
  pagamentos?: PrismaPagamento[];
  historicoEstado?: PrismaHistoricoEstado[];
};

function mapVendaRow(v: VendaComRelacoes): VendaRow {
  return {
    id: v.id,
    tenantId: v.tenantId,
    numero: v.numero,
    origem: v.origem as VendaRow['origem'],
    status: v.status as StatusVenda,
    clienteId: v.clienteId,
    vendedorId: v.vendedorId,
    sessaoPOSId: v.sessaoPOSId,
    sessaoCaixaId: v.sessaoCaixaId,
    faturaId: v.faturaId,
    enderecoEntregaId: v.enderecoEntregaId,
    dataEntregaPrevista: v.dataEntregaPrevista,
    subtotal: dec(v.subtotal),
    descontoTotal: dec(v.descontoTotal),
    ivaTotal: dec(v.ivaTotal),
    total: dec(v.total),
    currency: v.currency,
    observacoes: v.observacoes,
    dataVenda: v.dataVenda,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
    itens: v.itens?.map(mapItemRow),
    pagamentos: v.pagamentos?.map(mapPagamentoRow),
    historicoEstado: v.historicoEstado?.map(mapHistoricoEstadoRow),
  };
}

type VendaComCliente = PrismaVenda & { cliente?: { nome: string } | null };

function mapVendaSummary(v: VendaComCliente): VendaSummary {
  return {
    id: v.id,
    numero: v.numero,
    origem: v.origem as VendaSummary['origem'],
    status: v.status as StatusVenda,
    clienteId: v.clienteId,
    clienteNome: v.cliente?.nome ?? null,
    vendedorId: v.vendedorId,
    total: dec(v.total),
    dataVenda: v.dataVenda,
    faturaId: v.faturaId,
  };
}

function mapSessaoPOSRow(s: PrismaSessaoPOS): SessaoPOSRow {
  return {
    id: s.id,
    tenantId: s.tenantId,
    vendedorId: s.vendedorId,
    sessaoCaixaId: s.sessaoCaixaId,
    status: s.status as StatusSessaoPOS,
    abertoEm: s.abertoEm,
    fechadoEm: s.fechadoEm,
    totalVendas: dec(s.totalVendas),
    numeroPedidos: s.numeroPedidos,
    integracao: s.integracao,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Helpers de localização (Wave 3)
// ---------------------------------------------------------------------------

/**
 * Resolve o primeiro armazém activo do tenant dentro de uma transacção.
 * Lança BusinessRuleError('LOCALIZACAO_NAO_ENCONTRADA') se não existir nenhum.
 */
async function _resolverArmazem(tx: TxClient, ctx: Ctx): Promise<string> {
  const loc = await tx.localizacao.findFirst({
    where: { tenantId: ctx.tenantId, tipo: 'ARMAZEM' as never, ativa: true, deletedAt: null },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!loc) {
    throw new BusinessRuleError(
      'LOCALIZACAO_NAO_ENCONTRADA',
      'Nenhum armazém activo encontrado. Crie pelo menos um armazém no módulo de stock.',
    );
  }
  return loc.id;
}

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Linha do documento fiscal a partir de uma linha da venda — a MESMA derivação na Factura-Recibo
 * (criar), na nota de crédito da anulação e na Factura-Recibo da troca (TrocaService), para a NC
 * creditar exactamente as linhas da factura.
 */
export function linhaDocumentoFiscal(
  l: {
    produtoId: string;
    nomeProduto: string;
    quantidade: number;
    precoUnitario: number;
    taxaIva: number;
    subtotal: Prisma.Decimal;
    ivaItem: Prisma.Decimal;
    total: Prisma.Decimal;
  },
  ordemLinha: number,
  /** Texto legal da linha a 0% (#329) — `motivoIsencaoAutomaticoEmTx`; ignorado nas tributadas. */
  motivoIsencao: string,
) {
  return {
    produtoId: l.produtoId,
    descricao: l.nomeProduto,
    quantidade: l.quantidade,
    precoUnitario: l.precoUnitario,
    // Na factura o desconto é um valor, não uma percentagem (#897: derivado pela regra única).
    desconto: descontoEmValor(l.quantidade, l.precoUnitario, l.subtotal).toNumber(),
    taxaIva: l.taxaIva,
    subtotal: l.subtotal.toFixed(2),
    ivaItem: l.ivaItem.toFixed(2),
    total: l.total.toFixed(2),
    ...(Number(l.taxaIva) === 0 ? { motivoIsencao } : {}),
    ordemLinha,
  };
}

/** Chaves de `SaldoStock` de linhas comerciais (`varianteId`) numa localização. */
export function saldosDosItens(
  itens: ReadonlyArray<{ produtoId: string; varianteId?: string | null }>,
  localizacaoId: string,
) {
  return itens.map((i) => ({ produtoId: i.produtoId, varianteProdutoId: i.varianteId, localizacaoId }));
}

/**
 * Cliente de uma venda POS com parte a crédito (ADR-0041 §4): tem de ser identificado —
 * nem anónimo nem o Consumidor Final, que não tem conta corrente a que se cobrar —
 * e activo e não apagado (#317).
 */
async function _clienteDoCredito(
  tx: Prisma.TransactionClient,
  input: CreateVendaInput,
  ctx: Ctx,
): Promise<{ id: string; diasPagamento: number }> {
  const cliente = input.clienteId
    ? await tx.cliente.findFirst({
        where: { id: input.clienteId, tenantId: ctx.tenantId },
        select: { id: true, codigo: true, diasPagamento: true, status: true, deletedAt: true },
      })
    : null;
  if (input.clienteId && !cliente) throw new NotFoundError('Cliente não encontrado');
  exigirClienteParaCredito(cliente);
  return { id: cliente.id, diasPagamento: cliente.diasPagamento };
}

/** Cliente técnico a que se factura a venda sem cliente (ADR-0041 §2). */
async function _consumidorFinal(tx: Prisma.TransactionClient, ctx: Ctx): Promise<string> {
  const cf = await tx.cliente.findFirst({
    where: { tenantId: ctx.tenantId, codigo: CLIENTE_CONSUMIDOR_FINAL.codigo },
    select: { id: true },
  });
  if (!cf) {
    throw new BusinessRuleError(
      'CONSUMIDOR_FINAL_INEXISTENTE',
      `O cliente técnico ${CLIENTE_CONSUMIDOR_FINAL.nome} (${CLIENTE_CONSUMIDOR_FINAL.codigo}) não existe nesta empresa.`,
    );
  }
  return cf.id;
}

// ---------------------------------------------------------------------------
// VendaService
// ---------------------------------------------------------------------------

export class VendaService implements IVendaService {
  constructor(
    private readonly stockService: Pick<
      IStockService,
      'baixarStock' | 'reservarStock' | 'libertarStock' | 'entradaStock' | 'confirmarConsumoStock'
    >,
    private readonly caixaService: Pick<ICaixaService, 'registarMovimentoCaixa'>,
    private readonly faturacaoService: Pick<
      IFaturacaoService,
      | 'proximoNumeroSerie'
      | 'emitirDocumentoEmTx'
      | 'avisosLimiteCreditoEmTx'
      | 'emitirNotaCreditoEmTx'
      | 'devolverNotaCreditoPelosMeiosOriginaisEmTx'
      | 'motivoIsencaoAutomaticoEmTx'
    >,
    private readonly comissaoService: Pick<
      IComissaoService,
      'calcularComissao' | 'registarComissao'
    >,
  ) {}

  async criar(input: CreateVendaInput, ctx: Ctx): Promise<VendaRow> {
    // 1. Calcular totais (puro — o mesmo cálculo do terminal POS, por linha a 2 casas).
    //    Aplica-se a TODAS as origens: é a regra de totais da venda, não uma regra só do POS.
    const totais = calcularTotaisVendaPOS(input.itens);
    const { total } = totais;
    const itensTotais = input.itens.map((item, k) => ({ item, ...totais.linhas[k] }));
    // #731 — a venda POS é sempre «agora», no relógio do servidor: a data do terminal (cliente)
    // seria a do documento fiscal emitido na mesma tx, e podia recuar na série.
    const dataVenda = input.origem === 'POS' ? new Date() : (input.dataVenda ?? new Date());

    // 1a. Venda POS: Σ pagamentos = total, ao cêntimo (ADR-0041 §4). Verificado antes da
    //     transacção para que esta regra fale primeiro — dentro dela, um crédito desalinhado
    //     seria recusado pelo núcleo da emissão já com o stock mexido na tx.
    if (input.origem === 'POS') {
      const pago = input.pagamentos.reduce((a, p) => a.plus(String(p.valor)), new Prisma.Decimal(0));
      if (!pago.equals(total)) {
        throw new BusinessRuleError(
          'PAGAMENTOS_NAO_BATEM_TOTAL',
          `A soma dos pagamentos (${pago.toFixed(2)}) não coincide com o total da venda (${total.toFixed(2)}).`,
        );
      }
    }

    // 1b. Idempotência (ADR-0041 §5): um retry com a mesma chave devolve a venda já gravada,
    //     sem escrever nada. Esta leitura é só o atalho; a garantia é o índice único
    //     (tenantId, chaveIdempotencia) — ver o catch da transacção abaixo.
    const chave = input.chaveIdempotencia;
    if (chave) {
      const existente = await this._vendaComChave(chave, input, ctx);
      if (existente) return existente;
    }

    // 2. Status inicial por origem: ENCOMENDA em RASCUNHO; POS paga nasce CONCLUIDA e POS
    //    com parte a crédito nasce FATURADA (ADR-0041 §7); os outros em PENDENTE.
    const posACredito = input.origem === 'POS' && input.pagamentos.some((p) => p.tipo === 'CREDITO');
    const statusInicial: StatusVenda =
      input.origem === 'ENCOMENDA'
        ? 'RASCUNHO'
        : input.origem === 'POS'
          ? posACredito
            ? 'FATURADA'
            : 'CONCLUIDA'
          : 'PENDENTE';

    // 2a. Comissão (#751): as leituras do cálculo fazem-se aqui, fora das trancas; na transacção
    //     fica só o registo, com o id da venda.
    const comissao = input.vendedorId
      ? await this.comissaoService.calcularComissao(
          input.vendedorId,
          '',
          total.toString(),
          await itensComCategoriaParaComissao(
            prisma,
            itensTotais.map(({ item, subtotal }) => ({ produtoId: item.produtoId, valor: subtotal.toString() })),
            ctx,
          ),
          ctx,
        )
      : null;

    // 3. Transacção principal: número + venda + itens + pagamentos + stock + caixa + histórico + comissão
    try {
      return await this._criarEmTx(input, ctx, {
        totais,
        itensTotais,
        dataVenda,
        posACredito,
        statusInicial,
        comissao,
      });
    } catch (err) {
      // Pode ser a corrida com a mesma chave, e esta transacção foi desfeita inteira (número, stock,
      // caixa, documento): a outra tentativa ganhou o índice (tenantId, chaveIdempotencia) ou, como
      // o stock se baixa antes de gravar a venda (#754), levou as últimas unidades. Só se devolve a
      // venda quando existe mesmo uma gravada com esta chave (e com o mesmo conteúdo); senão relança.
      if (
        chave &&
        ((err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') ||
          (err instanceof BusinessRuleError && err.code === 'STOCK_INSUFICIENTE'))
      ) {
        const vencedora = await this._vendaComChave(chave, input, ctx);
        if (vencedora) return vencedora;
      }
      throw err;
    }
  }

  /**
   * Venda já gravada com esta chave de idempotência no tenant, ou `null`. A chave cobre o
   * conteúdo fiscal inteiro da venda (ADR-0041 §5): cliente, origem, linhas (produto, variante,
   * quantidade, preço, desconto, IVA) e pagamentos (tipo, valor), sem olhar à ordem. O `troco`
   * não é conteúdo fiscal e fica de fora. Mesma chave com outro conteúdo é um pedido novo
   * disfarçado de retry → `CHAVE_IDEMPOTENCIA_REUTILIZADA`.
   */
  private async _vendaComChave(
    chave: string,
    input: CreateVendaInput,
    ctx: Ctx,
  ): Promise<VendaRow | null> {
    const existente = await prisma.venda.findFirst({
      where: { tenantId: ctx.tenantId, chaveIdempotencia: chave },
      include: { itens: true, pagamentos: true },
    });
    if (!existente) return null;

    // Normaliza à escala das colunas (Decimal(18,2) e taxaIva Decimal(9,6)), como o Postgres grava.
    const n = (v: unknown, casas = 2) => new Prisma.Decimal(String(v)).toFixed(casas);
    const assinaturaLinha = (l: {
      produtoId: string;
      varianteId?: string | null;
      quantidade: unknown;
      precoUnitario: unknown;
      desconto: unknown;
      taxaIva: unknown;
    }) =>
      [l.produtoId, l.varianteId ?? '', n(l.quantidade), n(l.precoUnitario), n(l.desconto), n(l.taxaIva, 6)].join('|');
    const assinaturaPagamento = (p: { tipo: string; valor: unknown }) => `${p.tipo}|${n(p.valor)}`;
    const ordenadas = (xs: string[]) => [...xs].sort().join('\n');

    const mesmoConteudo =
      (existente.clienteId ?? null) === (input.clienteId ?? null) &&
      existente.origem === input.origem &&
      ordenadas(existente.itens.map(assinaturaLinha)) === ordenadas(input.itens.map(assinaturaLinha)) &&
      ordenadas(existente.pagamentos.map(assinaturaPagamento)) ===
        ordenadas(input.pagamentos.map(assinaturaPagamento));

    if (!mesmoConteudo) {
      throw new BusinessRuleError(
        'CHAVE_IDEMPOTENCIA_REUTILIZADA',
        'Esta chave de idempotência já foi usada numa venda com outro conteúdo.',
      );
    }
    return mapVendaRow({ ...existente, historicoEstado: [] });
  }

  private async _criarEmTx(
    input: CreateVendaInput,
    ctx: Ctx,
    {
      totais,
      itensTotais,
      dataVenda,
      posACredito,
      statusInicial,
      comissao,
    }: {
      totais: ReturnType<typeof calcularTotaisVendaPOS>;
      itensTotais: Array<
        { item: CreateVendaInput['itens'][number] } & ReturnType<typeof calcularTotaisVendaPOS>['linhas'][number]
      >;
      dataVenda: Date;
      posACredito: boolean;
      statusInicial: StatusVenda;
      comissao: CalculoComissaoResult | null;
    },
  ): Promise<VendaRow> {
    const { subtotal: subtotalTotal, ivaTotal: ivaTotalAcc, total } = totais;
    return prisma.$transaction(async (tx) => {
      let avisos: string[] = [];
      // 3. #730: sessão POS e caixa ainda abertos e de quem vende — sob tranca, antes do número.
      //    ADR-0057: o modo de integração é o que a sessão fixou na abertura.
      let lancamento: 'IMEDIATO' | 'DIFERIDO' = 'IMEDIATO';
      if (input.sessaoPOSId) {
        const { integracao } = await exigirSessoesDaVendaPOSEmTx(
          tx as TxClient,
          input.sessaoPOSId,
          input.sessaoCaixaId ?? '',
          ctx,
        );
        if (integracao === 'POR_SESSAO') lancamento = 'DIFERIDO';
      }
      // 3a. Crédito exige cliente identificado (ADR-0041 §4) — antes de gastar qualquer número.
      const clienteCredito = posACredito ? await _clienteDoCredito(tx as Prisma.TransactionClient, input, ctx) : null;

      // 3b. Stock primeiro (#754, #835): saldos trancados por ordem única e antes da série. O id da
      //     venda atribui-se aqui porque os movimentos e as reservas o referem antes de ela existir.
      const vendaId = randomUUID();
      const armazemId = await _resolverArmazem(tx as TxClient, ctx);
      const localizacaoId = input.localizacaoOrigemId ?? armazemId;
      if (input.origem === 'POS') {
        await trancarSaldosStock(tx, saldosDosItens(input.itens, localizacaoId), ctx);
        for (const item of input.itens) {
          const baixaInput: BaixaStockInput = {
            produtoId: item.produtoId,
            varianteProdutoId: item.varianteId,
            localizacaoOrigemId: localizacaoId,
            quantidade: item.quantidade,
            documentoReferenciaId: vendaId,
            documentoReferenciaTipo: 'Venda',
          };
          await this.stockService.baixarStock(tx as TxClient, baixaInput, ctx);
        }
      }
      // ENCOMENDA: ReservaStock.documentoReferenciaId = id da venda permite lookup ao cancelar/confirmar.
      if (input.origem === 'ENCOMENDA') {
        await trancarModulosPartilhado(tx, ctx.tenantId);
        await trancarSaldosStock(tx, saldosDosItens(input.itens, localizacaoId), ctx);
        for (const item of input.itens) {
          const reservaInput: ReservaStockInput = {
            produtoId: item.produtoId,
            varianteProdutoId: item.varianteId,
            localizacaoId,
            quantidade: item.quantidade,
            documentoReferenciaId: vendaId,
            documentoReferenciaTipo: 'Venda',
          };
          await this.stockService.reservarStock(tx as TxClient, reservaInput, ctx);
        }
      }

      // 3c. Criar Venda. Entra com o id no lugar do número e recebe-o no fim (3e): a série é de todo o
      //     tenant e fica trancada até ao commit, e o número provisório nunca sai desta transacção.
      const venda = await tx.venda.create({
        data: {
          id: vendaId,
          tenantId: ctx.tenantId,
          numero: vendaId,
          origem: input.origem,
          status: statusInicial,
          clienteId: input.clienteId ?? null,
          vendedorId: input.vendedorId,
          sessaoPOSId: input.sessaoPOSId ?? null,
          sessaoCaixaId: input.sessaoCaixaId ?? null,
          faturaId: null,
          enderecoEntregaId: input.enderecoEntregaId ?? null,
          dataEntregaPrevista: input.dataEntregaPrevista ?? null,
          subtotal: subtotalTotal,
          descontoTotal: new Prisma.Decimal(0),
          ivaTotal: ivaTotalAcc,
          total,
          currency: 'MZN',
          observacoes: input.observacoes ?? null,
          chaveIdempotencia: input.chaveIdempotencia ?? null,
          dataVenda,
          itens: {
            create: itensTotais.map(({ item, subtotal, ivaItem, total: tot }) => ({
              tenantId: ctx.tenantId,
              produtoId: item.produtoId,
              varianteId: item.varianteId ?? null,
              nomeProduto: item.nomeProduto,
              sku: item.sku ?? null,
              quantidade: new Prisma.Decimal(String(item.quantidade)),
              precoUnitario: new Prisma.Decimal(String(item.precoUnitario)),
              desconto: new Prisma.Decimal(String(item.desconto)),
              taxaIva: new Prisma.Decimal(String(item.taxaIva)),
              subtotal,
              ivaItem,
              total: tot,
            })),
          },
          pagamentos: {
            create: input.pagamentos.map((p) => ({
              tenantId: ctx.tenantId,
              tipo: p.tipo,
              valor: new Prisma.Decimal(String(p.valor)),
              referencia: p.referencia ?? null,
              troco: p.troco != null ? new Prisma.Decimal(String(p.troco)) : null,
            })),
          },
        },
        include: { itens: true, pagamentos: true },
      });

      // 3d. Histórico de estado inicial
      await tx.historicoEstadoVenda.create({
        data: {
          tenantId: ctx.tenantId,
          vendaId,
          // Marca de nascimento (#328): antes = depois. Não é aresta de TRANSICOES_VENDA — a venda
          // nasce já no estado inicial (ex.: a ENCOMENDA em RASCUNHO, a que nada volta).
          estadoAntes: statusInicial,
          estadoDepois: statusInicial,
          motivo: 'Venda criada',
          userId: ctx.userId,
        },
      });

      //     Comissão do vendedor: não há venda sem a sua comissão (#751).
      if (comissao) await this.comissaoService.registarComissao(tx, { ...comissao, vendaId }, ctx);

      // 3e. Número da venda, o mais tarde possível (#754).
      const numerar = async () => {
        venda.numero = await this.faturacaoService.proximoNumeroSerie(
          tx as Prisma.TransactionClient,
          'VENDA' as TipoSerieDocumento,
          ctx,
          dataVenda,
        );
      };

      // 3f. Efeitos laterais de POS: documento e caixa (WS D)
      if (input.origem !== 'POS') {
        await numerar();
        await tx.venda.updateMany({ where: { id: vendaId, tenantId: ctx.tenantId }, data: { numero: venda.numero } });
      } else {
        // Documento fiscal + lançamento na MESMA transacção (ADR-0041 §1, §3, §4).
        const fatura = await this._emitirDocumentoPOS(
          tx as Prisma.TransactionClient,
          input,
          vendaId,
          itensTotais,
          dataVenda,
          clienteCredito,
          numerar,
          ctx,
          lancamento,
        );
        if (venda.numero === vendaId) throw new Error(`Venda ${vendaId} emitiu documento sem receber o seu número`);
        venda.faturaId = fatura.id;
        await tx.venda.updateMany({
          where: { id: vendaId, tenantId: ctx.tenantId },
          data: { numero: venda.numero, faturaId: fatura.id },
        });
        // Crédito acima do limite não bloqueia a venda: segue como aviso (#318).
        if (clienteCredito) {
          avisos = await this.faturacaoService.avisosLimiteCreditoEmTx(
            tx as Prisma.TransactionClient,
            clienteCredito.id,
            ctx,
          );
        }

        // Só o dinheiro entra na gaveta (ADR-0041 §4).
        const dinheiro = venda.pagamentos
          .filter((p) => p.tipo === 'DINHEIRO')
          .reduce((a, p) => a.plus(p.valor), new Prisma.Decimal(0));
        if (input.sessaoCaixaId && dinheiro.greaterThan(0)) {
          const movInput: RegistarMovimentoCaixaInput = {
            sessaoCaixaId: input.sessaoCaixaId,
            tipo: 'VENDA',
            valor: dinheiro,
            descricao: `Venda ${venda.numero}`,
            documentoOrigemId: venda.id,
            documentoOrigemTipo: 'Venda',
          };
          await this.caixaService.registarMovimentoCaixa(tx as TxClient, movInput, ctx);
        }
      }

      return { ...mapVendaRow({ ...venda, historicoEstado: [] }), ...(avisos.length ? { avisos } : {}) };
    });
  }

  /**
   * Documento fiscal da venda POS (ADR-0041 §1–§4), ligado à venda (o chamador liga a venda a ele), com
   * lançamento D meio de pagamento (CREDITO → 411) / C 711 / C 44331:
   *   - paga: Factura-Recibo (série FATURA_RECIBO, PAGA); sem cliente, contra o Consumidor Final (§2);
   *   - com parte a crédito: Factura (série FATURA), EMITIDA ou PARCIALMENTE_PAGA pelo que foi
   *     recebido nos outros meios, vencimento = emissão + prazo do cliente.
   */
  private async _emitirDocumentoPOS(
    tx: Prisma.TransactionClient,
    input: CreateVendaInput,
    vendaId: string,
    itensTotais: Array<{
      item: CreateVendaInput['itens'][number];
      subtotal: Prisma.Decimal;
      ivaItem: Prisma.Decimal;
      total: Prisma.Decimal;
    }>,
    dataVenda: Date,
    clienteCredito: { id: string; diasPagamento: number } | null,
    antesDeNumerar: () => Promise<void>,
    ctx: Ctx,
    lancamento: 'IMEDIATO' | 'DIFERIDO' = 'IMEDIATO',
  ) {
    const clienteId = clienteCredito?.id || input.clienteId || (await _consumidorFinal(tx, ctx));
    const motivoIsencao = await this.faturacaoService.motivoIsencaoAutomaticoEmTx(tx, ctx);
    const pagamentos = input.pagamentos.map((p) => ({ tipo: p.tipo, valor: new Prisma.Decimal(String(p.valor)) }));
    return this.faturacaoService.emitirDocumentoEmTx(
      tx,
      {
        clienteId,
        vendaId,
        moeda: 'MZN',
        dataEmissao: dataVenda,
        dataVencimento: clienteCredito
          ? new Date(dataVenda.getTime() + clienteCredito.diasPagamento * DIA_MS)
          : dataVenda,
        linhas: itensTotais.map(({ item, subtotal, ivaItem, total }, i) =>
          linhaDocumentoFiscal({ ...item, subtotal, ivaItem, total }, i, motivoIsencao),
        ),
      },
      ctx,
      // O núcleo deriva dos pagamentos o estado (FR PAGA §1; Factura com o recebido fora do
      // crédito §4) e o lançamento, com a conta de cada meio configurada pelo tenant.
      // ADR-0057: numa sessão POR_SESSAO o lançamento fica para o fecho da sessão.
      {
        tipoSerie: clienteCredito ? 'FATURA' : 'FATURA_RECIBO',
        pagamentos,
        antesDeNumerar,
        lancamento,
        ...(lancamento === 'DIFERIDO' ? { sessaoPOSId: input.sessaoPOSId ?? undefined } : {}),
      },
    );
  }

  async transitar(input: TransitarVendaInput, ctx: Ctx): Promise<VendaRow> {
    return prisma.$transaction(async (tx) => {
      // #559 — tranca a venda antes de a ler (como `anular`): dois «Cancelar» concorrentes
      // libertavam a reserva duas vezes. O estado que decide é o lido sob a tranca.
      await trancarComissoesDaVendaEmTx(tx, input.vendaId, ctx);
      const venda = await tx.venda.findFirst({
        where: { id: input.vendaId, tenantId: ctx.tenantId },
        include: { itens: true },
      });

      if (!venda) {
        throw new NotFoundError(`Venda ${input.vendaId} não encontrada`);
      }

      // ADR-0041 §8 — uma venda com documento fiscal só se desfaz por nota de crédito: DEVOLVIDA
      // reentraria stock sem NC e CANCELADA deixaria a factura viva. FATURADA → CONCLUIDA continua.
      if (venda.faturaId && (input.paraStatus === 'DEVOLVIDA' || input.paraStatus === 'CANCELADA')) {
        throw new BusinessRuleError(
          'VENDA_COM_DOCUMENTO',
          `A venda ${venda.numero} tem documento fiscal: use «Anular venda» (nota de crédito total) ou registe uma devolução.`,
        );
      }

      // #328: as arestas da anulação estão no mapa, mas a porta manual não as percorre.
      if (ARESTAS_SO_ANULACAO_VENDA.some(([de, para]) => de === venda.status && para === input.paraStatus)) {
        throw new BusinessRuleError(
          'TRANSICAO_INVALIDA',
          `A venda ${venda.numero} no estado ${venda.status} não se cancela directamente: só uma nota de crédito a desfaz.`,
          { estadoActual: venda.status, estadoAlvo: input.paraStatus },
        );
      }

      // Valida transição (lança BusinessRuleError se inválida)
      transitarVenda(venda.status as StatusVenda, input.paraStatus);

      // Efeitos laterais da transição
      if (input.paraStatus === 'CANCELADA') {
        if (venda.origem === 'ENCOMENDA') {
          // Liberta todas as reservas activas desta venda (por documentoReferenciaId)
          const reservasAtivas = await tx.reservaStock.findMany({
            where: { tenantId: ctx.tenantId, documentoReferenciaId: venda.id, status: 'ATIVA' },
            select: { id: true },
          });
          await trancarSaldosStock(tx, [], ctx, reservasAtivas.map((x) => x.id));
          for (const reserva of reservasAtivas) {
            await this.stockService.libertarStock(tx as TxClient, reserva.id, ctx);
          }
        }
      }

      if (input.paraStatus === 'FATURADA' && venda.origem === 'ENCOMENDA') {
        // Confirma consumo das reservas activas — gera MovimentoStock(SAIDA)
        const reservasAtivas = await tx.reservaStock.findMany({
          where: { tenantId: ctx.tenantId, documentoReferenciaId: venda.id, status: 'ATIVA' },
          select: { id: true },
        });
        await trancarSaldosStock(tx, [], ctx, reservasAtivas.map((x) => x.id));
        for (const reserva of reservasAtivas) {
          await this.stockService.confirmarConsumoStock(tx as TxClient, reserva.id, ctx);
        }
      }

      if (input.paraStatus === 'DEVOLVIDA') {
        // Entrada de stock por devolução ao armazém padrão
        const armazemId = await _resolverArmazem(tx as TxClient, ctx);
        await trancarSaldosStock(tx, saldosDosItens(venda.itens, armazemId), ctx);
        for (const item of venda.itens) {
          const entradaInput: import('@/lib/validations/stock').EntradaStockInput = {
            produtoId: item.produtoId,
            varianteProdutoId: item.varianteId ?? undefined,
            localizacaoDestinoId: armazemId,
            quantidade: Number(item.quantidade.toString()),
            documentoReferenciaId: venda.id,
            documentoReferenciaTipo: 'DevolucaoVenda',
          };
          await this.stockService.entradaStock(tx as TxClient, entradaInput, ctx);
        }
      }

      // Atualizar estado
      const atualizada = await tx.venda.update({
        where: { id: venda.id },
        data: { status: input.paraStatus },
        include: { itens: true, pagamentos: true },
      });
      if (input.paraStatus === 'CANCELADA' || input.paraStatus === 'DEVOLVIDA') {
        const desfecho = input.paraStatus === 'CANCELADA' ? 'cancelada' : 'devolvida';
        await acertarComissoesDaVendaEmTx(tx, venda.id, `Venda ${venda.numero} ${desfecho}`, ctx);
      }

      // Registar histórico (append-only)
      await tx.historicoEstadoVenda.create({
        data: {
          tenantId: ctx.tenantId,
          vendaId: venda.id,
          estadoAntes: venda.status,
          estadoDepois: input.paraStatus,
          motivo: input.motivo ?? null,
          userId: ctx.userId,
        },
      });

      return mapVendaRow(atualizada);
    });
  }

  /**
   * Anulação da venda POS por nota de crédito (ADR-0041 §8). Nunca se altera nem apaga o
   * documento: a Factura-Recibo e o seu lançamento ficam como estão; o que anula é a NC, com o
   * seu estorno, a devolução pelos meios originais, a saída de caixa e a reentrada de stock —
   * tudo numa só transacção. Qualquer falha (período fechado, sem caixa aberto, conta inactiva…)
   * desfaz tudo, inclusive o número da NC.
   *
   * Venda a crédito ou mista (FATURADA, #322): a mesma NC total; a parte a crédito compensa-se
   * contra a factura (a 411 do cliente não se devolve) e só a parte paga sai pelos meios
   * originais. Se a factura já recebeu pagamentos em Facturação, recusa (NC_COMPENSACAO_EXCEDE_SALDO).
   */
  async anular(vendaId: string, input: { motivo: string }, ctx: Ctx): Promise<VendaRow> {
    // Travão do e-mail com sessão, antes da tx — os núcleos em tx não o verificam (como devolução/troca).
    await exigirEmailConfirmadoParaEmitir();
    const motivo = input.motivo?.trim() ?? '';
    if (!motivo) {
      throw new BusinessRuleError('MOTIVO_OBRIGATORIO', 'Indique o motivo da anulação: fica na nota de crédito.');
    }

    return prisma.$transaction(async (tx) => {
      // Tranca a venda (e as comissões dela, #751) antes de a ler: duas anulações concorrentes não
      // emitem duas NC. A factura só depois — ordem Venda → Comissao → Fatura.
      await trancarComissoesDaVendaEmTx(tx, vendaId, ctx);
      const venda = await tx.venda.findFirst({
        where: { id: vendaId, tenantId: ctx.tenantId },
        include: { itens: { orderBy: { createdAt: 'asc' } }, pagamentos: true },
      });
      if (!venda) throw new NotFoundError(`Venda ${vendaId} não encontrada`);
      // Tranca também a factura: serializa com uma NC concorrente emitida em Facturação, que
      // passaria a verificação de NC existente abaixo e creditaria a factura duas vezes.
      if (venda.faturaId) {
        await tx.$queryRaw`SELECT id FROM "Fatura" WHERE id = ${venda.faturaId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
      }

      if (venda.status === 'CANCELADA') {
        throw new BusinessRuleError('VENDA_JA_ANULADA', `A venda ${venda.numero} já está anulada.`);
      }
      // A venda de substituição de uma troca foi paga em parte pelo crédito da NC da devolução
      // (COMPENSACAO, ADR-0041 §8): devolvê-la «pelos meios originais» devolveria em dinheiro o
      // que o cliente pagou com crédito. Corrige-se em Facturação, por nota de crédito.
      const troca = await tx.troca.findFirst({
        where: { tenantId: ctx.tenantId, vendaSubstituicaoId: venda.id },
        select: { numero: true },
      });
      if (troca) {
        throw new BusinessRuleError(
          'VENDA_DE_TROCA',
          `A venda ${venda.numero} é a venda de troca ${troca.numero}: corrija em Facturação, por nota de crédito.`,
        );
      }
      if (venda.origem !== 'POS' || !venda.faturaId) {
        throw new BusinessRuleError(
          'VENDA_SEM_DOCUMENTO',
          `A venda ${venda.numero} não tem documento fiscal de venda POS: não há nota de crédito a emitir. ` +
            (venda.origem === 'POS' ? 'É uma venda anterior à emissão automática de documento.' : 'Use o fluxo da encomenda.'),
        );
      }
      if (venda.status !== 'CONCLUIDA' && venda.status !== 'FATURADA') {
        throw new BusinessRuleError('VENDA_NAO_ANULAVEL', `A venda ${venda.numero} no estado ${venda.status} não se anula.`);
      }
      // Uma NC já emitida (devolução parcial) mais a NC total creditariam a factura duas vezes.
      const ncExistente = await tx.notaCredito.findFirst({
        where: { tenantId: ctx.tenantId, faturaOriginalId: venda.faturaId, status: { not: 'CANCELADA' } },
        select: { numero: true },
      });
      if (ncExistente) {
        throw new BusinessRuleError(
          'VENDA_COM_NOTA_CREDITO',
          `A factura da venda ${venda.numero} já tem a nota de crédito ${ncExistente.numero}: a anulação total creditá-la-ia duas vezes.`,
        );
      }

      // O dinheiro a devolver sai do caixa ABERTO de quem anula (#327) — nunca do da venda só por
      // ser o da venda (no dia seguinte está fechado), nem do de outro utilizador. Resolve-se antes
      // de escrever: sem caixa aberto, SESSAO_CAIXA_NECESSARIA e nada fica gravado.
      const dinheiro = venda.pagamentos
        .filter((p) => p.tipo === 'DINHEIRO')
        .reduce((a, p) => a.plus(p.valor), new Prisma.Decimal(0));
      const sessaoCaixaDevolucaoId = dinheiro.greaterThan(0)
        ? (await resolverContaMeioPagamento(tx, { forma: 'NUMERARIO' }, ctx)).sessaoCaixaId
        : undefined;

      // O stock reentra no fim, já com o número da NC no motivo, mas tranca-se antes de ela numerar e
      // lançar: a venda POS tranca o stock primeiro e o diário depois, e ao contrário havia deadlock (#835).
      const saidas = await tx.movimentoStock.findMany({
        where: { tenantId: ctx.tenantId, documentoReferenciaId: venda.id, documentoReferenciaTipo: 'Venda', tipo: 'SAIDA' },
        select: { produtoId: true, varianteProdutoId: true, localizacaoOrigemId: true },
      });
      let armazemId: string | null = null;
      const reentradas: Array<{ item: (typeof venda.itens)[number]; localizacaoId: string }> = [];
      for (const item of venda.itens) {
        const saida = saidas.find(
          (m) => m.produtoId === item.produtoId && (m.varianteProdutoId ?? null) === (item.varianteId ?? null),
        );
        reentradas.push({
          item,
          localizacaoId: saida?.localizacaoOrigemId ?? (armazemId ??= await _resolverArmazem(tx, ctx)),
        });
      }
      await trancarSaldosStock(
        tx,
        reentradas.flatMap(({ item, localizacaoId }) => saldosDosItens([item], localizacaoId)),
        ctx,
      );

      const agora = new Date();

      // 1. NC de todas as linhas, pela mesma derivação das linhas da Factura-Recibo.
      const motivoIsencao = await this.faturacaoService.motivoIsencaoAutomaticoEmTx(tx, ctx);
      const nc = await this.faturacaoService.emitirNotaCreditoEmTx(
        tx,
        {
          faturaOriginalId: venda.faturaId,
          motivo,
          moeda: venda.currency,
          dataEmissao: agora,
          linhas: venda.itens.map((i, k) =>
            linhaDocumentoFiscal(
              {
                produtoId: i.produtoId,
                nomeProduto: i.nomeProduto,
                quantidade: Number(i.quantidade.toString()),
                precoUnitario: Number(i.precoUnitario.toString()),
                taxaIva: Number(i.taxaIva.toString()),
                subtotal: i.subtotal,
                ivaItem: i.ivaItem,
                total: i.total,
              },
              k,
              motivoIsencao,
            ),
          ),
        },
        ctx,
      );

      // 2. Liquidação pelos meios originais: a parte a crédito compensa-se na factura, a paga
      //    devolve-se (um lançamento D 411 / C meios).
      await this.faturacaoService.devolverNotaCreditoPelosMeiosOriginaisEmTx(tx, { notaCreditoId: nc.id, data: agora }, ctx);

      // 3. Só o dinheiro sai da gaveta — a do caixa aberto de quem anula (resolvido acima).
      if (sessaoCaixaDevolucaoId) {
        await this.caixaService.registarMovimentoCaixa(
          tx,
          {
            sessaoCaixaId: sessaoCaixaDevolucaoId,
            tipo: 'DEVOLUCAO',
            valor: dinheiro,
            descricao: `Anulação da venda ${venda.numero} (NC ${nc.numero})`,
            documentoOrigemId: nc.id,
            documentoOrigemTipo: 'NotaCredito',
          },
          ctx,
        );
      }

      // 4. Reentrada de stock por item, na localização de onde a venda o tirou (trancada no início).
      for (const { item, localizacaoId } of reentradas) {
        await this.stockService.entradaStock(
          tx,
          {
            produtoId: item.produtoId,
            varianteProdutoId: item.varianteId ?? undefined,
            localizacaoDestinoId: localizacaoId,
            quantidade: Number(item.quantidade.toString()),
            documentoReferenciaId: venda.id,
            documentoReferenciaTipo: 'DevolucaoVenda',
            motivo: `Anulação da venda ${venda.numero} (NC ${nc.numero})`,
          },
          ctx,
        );
      }

      // 5. Venda CANCELADA: aresta de TRANSICOES_VENDA que só esta anulação percorre
      //    (ARESTAS_SO_ANULACAO_VENDA, #328) — o `transitar` recusa-a. O fim da venda é
      //    acompanhado pela NC que a compensa.
      transitarVenda(venda.status as StatusVenda, 'CANCELADA');
      const anulada = await tx.venda.update({
        where: { id: venda.id },
        data: { status: 'CANCELADA' },
        include: { itens: true, pagamentos: true },
      });
      await acertarComissoesDaVendaEmTx(tx, venda.id, `Venda ${venda.numero} anulada (NC ${nc.numero})`, ctx);
      await tx.historicoEstadoVenda.create({
        data: {
          tenantId: ctx.tenantId,
          vendaId: venda.id,
          estadoAntes: venda.status,
          estadoDepois: 'CANCELADA',
          motivo: `Anulada pela nota de crédito ${nc.numero}: ${motivo}`,
          userId: ctx.userId,
        },
      });

      return mapVendaRow(anulada);
    });
  }

  async buscarPorId(id: string, ctx: Ctx): Promise<VendaRow> {
    const venda = await prisma.venda.findUnique({
      where: { id },
      include: { itens: true, pagamentos: true, historicoEstado: { orderBy: { createdAt: 'asc' } } },
    });

    if (!venda || venda.tenantId !== ctx.tenantId) {
      throw new NotFoundError(`Venda ${id} não encontrada`);
    }

    return mapVendaRow(venda);
  }

  async listar(filtros: FilterVendaInput, ctx: Ctx): Promise<PaginatedVendas> {
    // #806 (como o #712 no stock): o cursor do Prisma vira `(k = X AND id <= Y) OR k < X`, que o
    // Postgres não usa como limite do índice — a página funda lia tudo até ao cursor. O tecto na
    // chave de ordenação é redundante (não muda o resultado) e põe-na a ler ~uma página (q21–q25).
    const ancora = filtros.cursor
      ? await prisma.venda.findFirst({
          where: { id: filtros.cursor, tenantId: ctx.tenantId },
          select: { dataVenda: true, total: true, createdAt: true },
        })
      : null;
    const limite = <V>(v: V) => (filtros.order === 'desc' ? { lte: v } : { gte: v });
    const tecto: Prisma.VendaWhereInput = !ancora
      ? {}
      : filtros.orderBy === 'total'
        ? { total: limite(ancora.total) }
        : filtros.orderBy === 'createdAt'
          ? { createdAt: limite(ancora.createdAt) }
          : { dataVenda: limite(ancora.dataVenda) };
    const page = await paginate(
      (args) =>
        prisma.venda.findMany({
          ...args,
          where: {
            AND: [tecto],
            ...(filtros.q
              ? {
                  OR: [
                    { numero: { contains: filtros.q, mode: 'insensitive' } },
                    { cliente: { nome: { contains: filtros.q, mode: 'insensitive' } } },
                  ],
                }
              : {}),
            ...(filtros.origem ? { origem: filtros.origem } : {}),
            ...(filtros.status ? { status: filtros.status } : {}),
            ...(filtros.clienteId ? { clienteId: filtros.clienteId } : {}),
            ...(filtros.vendedorId ? { vendedorId: filtros.vendedorId } : {}),
            ...(filtros.sessaoPOSId ? { sessaoPOSId: filtros.sessaoPOSId } : {}),
            ...(filtros.dataInicio || filtros.dataFim
              ? {
                  dataVenda: {
                    ...(filtros.dataInicio ? { gte: filtros.dataInicio } : {}),
                    ...(filtros.dataFim ? { lte: filtros.dataFim } : {}),
                  },
                }
              : {}),
          },
          include: { cliente: { select: { nome: true } } },
        }) as Promise<{ id: string }[]>,
      { cursor: filtros.cursor, take: filtros.take, orderBy: { [filtros.orderBy]: filtros.order } as Prisma.VendaOrderByWithRelationInput },
    );

    return {
      items: (page.items as unknown as VendaComCliente[]).map(mapVendaSummary),
      nextCursor: page.nextCursor,
    };
  }

  async atualizar(id: string, input: UpdateVendaInput, ctx: Ctx): Promise<VendaRow> {
    const venda = await prisma.venda.findUnique({
      where: { id },
      select: { tenantId: true, status: true },
    });

    if (!venda || venda.tenantId !== ctx.tenantId) {
      throw new NotFoundError(`Venda ${id} não encontrada`);
    }

    if (!(['RASCUNHO', 'PENDENTE'] as StatusVenda[]).includes(venda.status as StatusVenda)) {
      throw new BusinessRuleError(
        'VENDA_NAO_EDITAVEL',
        `Venda no estado ${venda.status} não pode ser editada`,
      );
    }

    const atualizada = await prisma.venda.update({
      where: { id },
      data: {
        ...(input.clienteId !== undefined ? { clienteId: input.clienteId } : {}),
        ...(input.observacoes !== undefined ? { observacoes: input.observacoes } : {}),
      },
      include: { itens: true, pagamentos: true },
    });

    return mapVendaRow(atualizada);
  }
}

// ---------------------------------------------------------------------------
// SessaoPOSService
// ---------------------------------------------------------------------------

export class SessaoPOSService implements ISessaoPOSService {
  async abrir(input: AbrirSessaoPOSInput, ctx: Ctx): Promise<SessaoPOSRow> {
    // ADR-0041 §6: falhar na abertura, não com o cliente ao balcão. Tudo antes de
    // qualquer escrita (inclusive o fecho das órfãs abaixo). A venda continua a ser
    // recusada pelo lançamento se o período fechar entretanto.
    await exigirEmailConfirmadoParaEmitir();
    await exigirPeriodoAbertoEm(new Date(), ctx);
    await exigirSessaoCaixaAbertaDoUtilizador(input.sessaoCaixaId, ctx);

    // #788: verificar «já há sessão aberta» e criar na mesma tx, serializado por vendedor — um
    // duplo clique abria duas SessaoPOS ABERTA. Advisory e não `FOR UPDATE` na SessaoCaixa: a
    // regra é por vendedor e terminal (não há linha única a trancar), e a advisory não entra na
    // ordem de trancas de linha (`SessaoPOS → SessaoCaixa`).
    return prisma.$transaction(async (tx) => {
      const chave = `sessao-pos:${ctx.tenantId}:${ctx.userId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}::text))`;

      // Sessões POS ABERTAS cuja caixa já não está ABERTA são órfãs (nenhuma venda
      // passaria: SESSAO_CAIXA_FECHADA). Fecham-se aqui para o vendedor poder recomeçar.
      const abertas = await tx.sessaoPOS.findMany({
        where: { tenantId: ctx.tenantId, vendedorId: ctx.userId, status: 'ABERTA' },
      });
      const caixasAbertas = await this.caixasAbertas(abertas.map((s) => s.sessaoCaixaId), ctx, tx);
      const orfas = abertas.filter((s) => !caixasAbertas.has(s.sessaoCaixaId));
      if (orfas.length > 0) {
        // ADR-0057: fechar é integrar — também as órfãs, todas de uma vez (SessaoPOS → Fatura → diário).
        await integrarSessoesPOSEmTx(tx as TxClient, orfas.map((s) => s.id), ctx);
        await tx.sessaoPOS.updateMany({
          where: { tenantId: ctx.tenantId, id: { in: orfas.map((s) => s.id) }, status: 'ABERTA' },
          data: { status: 'FECHADA', fechadoEm: new Date() },
        });
      }
      // #267: uma SessaoPOS ABERTA por terminal (o do caixa pedido); sem terminal, conta como um posto só.
      const terminalPedido = (await this.caixasAbertas([input.sessaoCaixaId], ctx, tx)).get(input.sessaoCaixaId) ?? null;
      const sessaoExistente = abertas.find(
        (s) => caixasAbertas.has(s.sessaoCaixaId) && caixasAbertas.get(s.sessaoCaixaId) === terminalPedido,
      );

      if (sessaoExistente) {
        throw new BusinessRuleError(
          'SESSAO_JA_ABERTA',
          `Já existe uma sessão POS aberta (${sessaoExistente.id}) para este vendedor neste terminal`,
        );
      }

      // ADR-0057 §6: o modo fixa-se aqui, da configuração, e não muda com ela depois.
      const integracao = await obterIntegracaoVendasPOS(ctx, tx as TxClient);

      const nova = await tx.sessaoPOS.create({
        data: {
          tenantId: ctx.tenantId,
          vendedorId: ctx.userId,
          sessaoCaixaId: input.sessaoCaixaId,
          integracao,
          status: 'ABERTA',
          abertoEm: new Date(),
          totalVendas: new Prisma.Decimal(0),
          numeroPedidos: 0,
        },
      });

      return mapSessaoPOSRow(nova);
    });
  }

  async fechar(input: FecharSessaoPOSInput, ctx: Ctx): Promise<SessaoPOSRow> {
    // ADR-0057 §5: tranca a sessão e decide pelo estado lido sob a tranca — um duplo fecho integrava
    // duas vezes. Ordem: SessaoPOS → Fatura (integração) → período; nunca a SessaoCaixa.
    return prisma.$transaction(async (tx) => {
      const [trancada] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "SessaoPOS" WHERE id = ${input.sessaoPOSId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
      if (!trancada) throw new NotFoundError(`Sessão POS ${input.sessaoPOSId} não encontrada`);
      const sessao = await tx.sessaoPOS.findFirst({ where: { id: input.sessaoPOSId, tenantId: ctx.tenantId } });
      if (!sessao) throw new NotFoundError(`Sessão POS ${input.sessaoPOSId} não encontrada`);

      transitarSessaoPOS(sessao.status as StatusSessaoPOS, 'FECHADA');

      // Verificar vendas pendentes
      const vendasPendentes = await tx.venda.count({
        where: { tenantId: ctx.tenantId, sessaoPOSId: sessao.id, status: 'PENDENTE' },
      });

      if (vendasPendentes > 0) {
        throw new BusinessRuleError(
          'SESSAO_COM_VENDAS_PENDENTES',
          `Existem ${vendasPendentes} vendas pendentes. Feche-as antes de encerrar a sessão.`,
        );
      }

      // Sessão FECHADA ⇔ sessão integrada (ADR-0057 §1).
      await integrarSessaoPOSEmTx(tx as TxClient, sessao.id, ctx);

      const fechada = await tx.sessaoPOS.update({
        where: { id: sessao.id },
        data: { status: 'FECHADA', fechadoEm: new Date() },
      });

      return mapSessaoPOSRow(fechada);
    });
  }

  async suspender(sessaoPOSId: string, ctx: Ctx): Promise<SessaoPOSRow> {
    return this.transitarTrancada(sessaoPOSId, 'SUSPENSA', ctx);
  }

  async retomar(sessaoPOSId: string, ctx: Ctx): Promise<SessaoPOSRow> {
    return this.transitarTrancada(sessaoPOSId, 'ABERTA', ctx);
  }

  /**
   * Suspender/retomar sob a tranca da SessaoPOS, decidindo pelo estado lido DEPOIS dela: um
   * `retomar` que lesse SUSPENSA antes de um `fechar` concorrente reabria uma sessão já integrada
   * (FECHADA → ABERTA), e o fecho seguinte batia no @@unique da IntegracaoSessaoPOS para sempre.
   */
  private transitarTrancada(sessaoPOSId: string, alvo: 'ABERTA' | 'SUSPENSA', ctx: Ctx): Promise<SessaoPOSRow> {
    return prisma.$transaction(async (tx) => {
      const [trancada] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "SessaoPOS" WHERE id = ${sessaoPOSId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
      if (!trancada) throw new NotFoundError(`Sessão POS ${sessaoPOSId} não encontrada`);
      const sessao = await tx.sessaoPOS.findFirst({ where: { id: sessaoPOSId, tenantId: ctx.tenantId } });
      if (!sessao) throw new NotFoundError(`Sessão POS ${sessaoPOSId} não encontrada`);

      transitarSessaoPOS(sessao.status as StatusSessaoPOS, alvo);

      const actualizada = await tx.sessaoPOS.update({ where: { id: sessaoPOSId }, data: { status: alvo } });
      return mapSessaoPOSRow(actualizada);
    });
  }

  async obterAtual(ctx: Ctx, opcoes?: { terminalId?: string }): Promise<SessaoPOSRow | null> {
    // Só leitura (corre no render de /pos): uma sessão POS sobre uma caixa já não
    // ABERTA conta como fechada — o `abrir` seguinte fecha-a de facto.
    const abertas = await prisma.sessaoPOS.findMany({
      where: { tenantId: ctx.tenantId, vendedorId: ctx.userId, status: 'ABERTA' },
      orderBy: { abertoEm: 'desc' },
    });
    const caixasAbertas = await this.caixasAbertas(abertas.map((s) => s.sessaoCaixaId), ctx);
    // #267: com terminal, só a sessão sobre o caixa desse terminal.
    const sessao = abertas.find(
      (s) =>
        caixasAbertas.has(s.sessaoCaixaId) &&
        (!opcoes?.terminalId || caixasAbertas.get(s.sessaoCaixaId) === opcoes.terminalId),
    );

    return sessao ? mapSessaoPOSRow(sessao) : null;
  }

  /** Sessões de caixa (de entre `ids`) ainda ABERTAS → terminal de cada uma — leitura cross-domínio estreita. */
  private async caixasAbertas(ids: string[], ctx: Ctx, db: TxClient = prisma): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const caixas = await db.sessaoCaixa.findMany({
      where: { tenantId: ctx.tenantId, id: { in: ids }, status: 'ABERTA' },
      select: { id: true, terminalId: true },
    });
    return new Map(caixas.map((c) => [c.id, c.terminalId]));
  }

  async buscarPorId(id: string, ctx: Ctx): Promise<SessaoPOSRow> {
    const sessao = await prisma.sessaoPOS.findUnique({ where: { id } });
    if (!sessao || sessao.tenantId !== ctx.tenantId) {
      throw new NotFoundError(`Sessão POS ${id} não encontrada`);
    }
    return mapSessaoPOSRow(sessao);
  }
}

// Exporta referências de estado para uso em testes/outros módulos
export { TRANSICOES_VENDA, TRANSICOES_SESSAO_POS, transitarVenda, transitarSessaoPOS };
