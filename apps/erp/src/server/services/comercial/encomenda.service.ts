/**
 * EncomendaService — WS-10 (Spec 10)
 *
 * Fluxo:
 *  criar                  → RASCUNHO (sem efeito de stock)
 *  confirmar              → CONFIRMADA + reservarStock por item (contrato A)
 *                           localizacaoId OBRIGATÓRIO — falha com BusinessRuleError se ausente
 *  converterEmVenda       → CONCLUIDA + confirmarConsumoStock (ou baixarStock fallback)
 *                           + documento fiscal pela via do POS (emitirDocumentoEmTx, #563)
 *                           + registarMovimentoCaixa só pela parte em DINHEIRO
 *                           + comissão do vendedor, como no POS (#836)
 *  cancelar               → CANCELADA + libertarStock das reservas activas (contrato A)
 *
 * Toda a mutação com stock/caixa/contabilidade corre dentro de prismaBase.$transaction.
 */
import 'server-only';

import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { paginate } from '@/server/db/paginate';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import { exigirClienteParaCredito } from '@/lib/cliente-credito';
import { arredondarLinha, somarLinhas } from '@/lib/vendas-totais';
import type { Ctx } from '@/server/services/types';
import type { IStockService } from '@/server/services/inventario/stock.interface';
import type { ICaixaService, IFaturacaoService, RegistarMovimentoCaixaInput } from '@/server/services/financas';
import { exigirEmailConfirmadoParaEmitir } from '@/server/services/financas';
import { proximoNumeroSerie } from '@/server/services/financas/faturacao.service';
import { trancarSaldosStock } from '@/server/services/inventario/stock.service';
import { trancarModulosPartilhado } from '@/server/modulos/trancar-partilhado';
import { linhaDocumentoFiscal, saldosDosItens } from './venda.service';
import type { IComissaoService } from './comissao.interface';
import { itensComCategoriaParaComissao } from './comissao-ciclo';
import { ESTADOS_ENCOMENDA_CONVERTIVEIS, TRANSICOES_ENCOMENDA } from '@/lib/state-machines';
import type {
  CreateEncomendaInput,
  UpdateEncomendaInput,
  FilterEncomendaInput,
  TransitarEncomendaInput,
  CreatePagamentoVendaInput,
} from '@/lib/validations/vendas';

// ---------------------------------------------------------------------------
// Tipos de retorno
// ---------------------------------------------------------------------------

export interface ItemEncomendaRow {
  id: string;
  tenantId: string;
  encomendaId: string;
  produtoId: string;
  varianteId: string | null;
  nomeProduto: string;
  sku: string | null;
  quantidade: string;
  precoUnitario: string;
  desconto: string;
  taxaIva: string;
  subtotal: string;
  ivaItem: string;
  total: string;
  quantidadeEntregue: string;
  createdAt: Date;
}

export interface EncomendaRow {
  id: string;
  tenantId: string;
  numero: string;
  clienteId: string;
  vendedorId: string | null;
  status: string;
  dataPrevista: Date | null;
  enderecoEntregaId: string | null;
  subtotal: string;
  desconto: string;
  iva: string;
  total: string;
  currency: string;
  notas: string | null;
  vendaId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface EncomendaCompleta extends EncomendaRow {
  itens: ItemEncomendaRow[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dec(v: Prisma.Decimal | null | undefined): string {
  return v?.toString() ?? '0';
}

type PrismaEncomenda = {
  id: string;
  tenantId: string;
  numero: string;
  clienteId: string;
  vendedorId: string | null;
  status: string;
  dataPrevista: Date | null;
  enderecoEntregaId: string | null;
  subtotal: Prisma.Decimal;
  desconto: Prisma.Decimal;
  iva: Prisma.Decimal;
  total: Prisma.Decimal;
  currency: string;
  notas: string | null;
  vendaId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function mapEncomenda(e: PrismaEncomenda): EncomendaRow {
  return {
    id: e.id,
    tenantId: e.tenantId,
    numero: e.numero,
    clienteId: e.clienteId,
    vendedorId: e.vendedorId,
    status: e.status,
    dataPrevista: e.dataPrevista,
    enderecoEntregaId: e.enderecoEntregaId,
    subtotal: dec(e.subtotal),
    desconto: dec(e.desconto),
    iva: dec(e.iva),
    total: dec(e.total),
    currency: e.currency,
    notas: e.notas,
    vendaId: e.vendaId,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

type PrismaItemEncomenda = {
  id: string;
  tenantId: string;
  encomendaId: string;
  produtoId: string;
  varianteId: string | null;
  nomeProduto: string;
  sku: string | null;
  quantidade: Prisma.Decimal;
  precoUnitario: Prisma.Decimal;
  desconto: Prisma.Decimal;
  taxaIva: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  ivaItem: Prisma.Decimal;
  total: Prisma.Decimal;
  quantidadeEntregue: Prisma.Decimal;
  createdAt: Date;
};

function mapItem(i: PrismaItemEncomenda): ItemEncomendaRow {
  return {
    id: i.id,
    tenantId: i.tenantId,
    encomendaId: i.encomendaId,
    produtoId: i.produtoId,
    varianteId: i.varianteId,
    nomeProduto: i.nomeProduto,
    sku: i.sku,
    quantidade: dec(i.quantidade),
    precoUnitario: dec(i.precoUnitario),
    desconto: dec(i.desconto),
    taxaIva: dec(i.taxaIva),
    subtotal: dec(i.subtotal),
    ivaItem: dec(i.ivaItem),
    total: dec(i.total),
    quantidadeEntregue: dec(i.quantidadeEntregue),
    createdAt: i.createdAt,
  };
}

type ItemEncomendaInput = CreateEncomendaInput['itens'][number];

/**
 * Valores de uma linha, arredondados a 2dp por linha (igual ao Postgres
 * @db.Decimal(18,2)) para evitar 1-cêntimo de desequilíbrio no lançamento
 * contabilístico. Usado pelo `criar` e pelo `atualizar` — uma só regra.
 */
function linhaEncomenda(item: ItemEncomendaInput, tenantId: string) {
  const qty = new Prisma.Decimal(item.quantidade);
  const preco = new Prisma.Decimal(item.precoUnitario);
  const descontoPct = new Prisma.Decimal(item.desconto ?? 0);
  const taxa = new Prisma.Decimal(item.taxaIva ?? 0.16);
  // #617: o arredondamento da linha é o da facturação e do POS (`arredondarLinha`).
  const { subtotal, ivaItem, total } = arredondarLinha(
    qty.mul(preco).mul(new Prisma.Decimal(1).minus(descontoPct.div(100))),
    taxa,
  );

  return {
    tenantId,
    produtoId: item.produtoId,
    varianteId: item.varianteId ?? null,
    nomeProduto: item.nomeProduto,
    sku: item.sku ?? null,
    quantidade: qty,
    precoUnitario: preco,
    desconto: descontoPct,
    taxaIva: taxa,
    subtotal,
    ivaItem,
    total,
  };
}

function calcularTotaisItens(itens: CreateEncomendaInput['itens']): {
  subtotal: Prisma.Decimal;
  iva: Prisma.Decimal;
  total: Prisma.Decimal;
} {
  const { subtotal, ivaTotal, total } = somarLinhas(itens.map((item) => linhaEncomenda(item, '')));
  return { subtotal, iva: ivaTotal, total };
}

const DIA_MS = 24 * 60 * 60 * 1000;

/**
 * Documento fiscal de uma venda vinda de encomenda, pela via do POS (ADR-0041, #563), na tx do
 * chamador: `emitirDocumentoEmTx` com o lançamento D meio de pagamento / C 711 / C 44331, e
 * `Venda.faturaId` ↔ `Fatura.vendaId`. Paga → Factura-Recibo; com parte a CREDITO → Factura,
 * vencimento = data + prazo do cliente.
 *
 * Partilhado por `converterEmVenda` e pela regularização das vendas convertidas antes do #608
 * (#612) — uma só montagem de linhas e pagamentos. Não verifica o e-mail: é do chamador.
 */
export async function emitirDocumentoVendaEncomendaEmTx(
  tx: Prisma.TransactionClient,
  faturacaoService: Pick<IFaturacaoService, 'emitirDocumentoEmTx' | 'motivoIsencaoAutomaticoEmTx'>,
  dados: {
    vendaId: string;
    clienteId: string;
    dataVenda: Date;
    /** Prazo do cliente quando há parte a CREDITO; `null` = paga a pronto. */
    diasPagamentoCredito: number | null;
    itens: ReadonlyArray<{
      produtoId: string;
      nomeProduto: string;
      quantidade: Prisma.Decimal | number;
      precoUnitario: Prisma.Decimal | number;
      taxaIva: Prisma.Decimal | number;
      subtotal: Prisma.Decimal;
      ivaItem: Prisma.Decimal;
      total: Prisma.Decimal;
    }>;
    pagamentos: ReadonlyArray<{ tipo: CreatePagamentoVendaInput['tipo']; valor: Prisma.Decimal }>;
  },
  ctx: Ctx,
) {
  const { vendaId, clienteId, dataVenda, diasPagamentoCredito } = dados;
  const motivoIsencao = await faturacaoService.motivoIsencaoAutomaticoEmTx(tx, ctx);
  const fatura = await faturacaoService.emitirDocumentoEmTx(
    tx,
    {
      clienteId,
      vendaId,
      moeda: 'MZN',
      dataEmissao: dataVenda,
      dataVencimento:
        diasPagamentoCredito != null ? new Date(dataVenda.getTime() + diasPagamentoCredito * DIA_MS) : dataVenda,
      linhas: dados.itens.map((item, i) =>
        linhaDocumentoFiscal(
          {
            ...item,
            quantidade: Number(item.quantidade),
            precoUnitario: Number(item.precoUnitario),
            taxaIva: Number(item.taxaIva),
          },
          i,
          motivoIsencao,
        ),
      ),
    },
    ctx,
    {
      tipoSerie: diasPagamentoCredito != null ? 'FATURA' : 'FATURA_RECIBO',
      pagamentos: dados.pagamentos.map((p) => ({ tipo: p.tipo, valor: p.valor })),
    },
  );
  await tx.venda.updateMany({ where: { id: vendaId, tenantId: ctx.tenantId }, data: { faturaId: fatura.id } });
  return fatura;
}

// ---------------------------------------------------------------------------
// Serviço
// ---------------------------------------------------------------------------

type StatusEncomendaPrisma = 'RASCUNHO' | 'CONFIRMADA' | 'PARCIALMENTE_ENTREGUE' | 'CONCLUIDA' | 'CANCELADA';

/**
 * Compare-and-set do estado de uma encomenda, dentro da tx do chamador: só escreve se a
 * encomenda (do tenant, não apagada) ainda estiver num dos estados `de`. O UPDATE tranca a
 * linha; um pedido concorrente espera pelo commit do primeiro e reavalia o WHERE (count 0).
 * Quem perde recebe o mesmo erro que um pedido sequencial: NotFoundError se a encomenda
 * entretanto foi apagada (cancelada), senão o erro de domínio de `recusa`.
 */
async function compararETrocarEstado(
  tx: Prisma.TransactionClient,
  id: string,
  de: readonly string[],
  data: { status: StatusEncomendaPrisma; deletedAt?: Date },
  ctx: Ctx,
  recusa: () => BusinessRuleError,
): Promise<void> {
  const { count } = await tx.encomenda.updateMany({
    where: { id, tenantId: ctx.tenantId, deletedAt: null, status: { in: [...de] as StatusEncomendaPrisma[] } },
    data,
  });
  if (count === 1) return;
  const existe = await tx.encomenda.findFirst({
    where: { id, tenantId: ctx.tenantId, deletedAt: null },
    select: { id: true },
  });
  if (!existe) throw new NotFoundError('Encomenda não encontrada');
  throw recusa();
}

export class EncomendaService {
  constructor(
    private readonly stockService: IStockService,
    private readonly caixaService: Pick<ICaixaService, 'registarMovimentoCaixa'>,
    private readonly faturacaoService: Pick<IFaturacaoService, 'emitirDocumentoEmTx' | 'motivoIsencaoAutomaticoEmTx'>,
    private readonly comissaoService: Pick<IComissaoService, 'calcularComissao' | 'registarComissao'>,
  ) {}

  async criar(input: CreateEncomendaInput, ctx: Ctx): Promise<EncomendaRow> {
    const { subtotal, iva, total } = calcularTotaisItens(input.itens);

    return prismaBase.$transaction(async (tx) => {
      // Numeração atómica (contrato D)
      const numero = await proximoNumeroSerie(tx, 'ENCOMENDA', ctx, new Date());

      const encomenda = await tx.encomenda.create({
        data: {
          tenantId: ctx.tenantId,
          numero,
          clienteId: input.clienteId,
          vendedorId: input.vendedorId ?? null,
          dataPrevista: input.dataPrevista ?? null,
          enderecoEntregaId: input.enderecoEntregaId ?? null,
          subtotal,
          desconto: new Prisma.Decimal(0),
          iva,
          total,
          notas: input.notas ?? null,
          itens: {
            create: input.itens.map((item) => linhaEncomenda(item, ctx.tenantId)),
          },
        },
      });

      return mapEncomenda(encomenda as unknown as PrismaEncomenda);
    });
  }

  async obter(id: string, ctx: Ctx): Promise<EncomendaCompleta> {
    const encomenda = await prismaBase.encomenda.findFirst({
      where: { id, tenantId: ctx.tenantId, deletedAt: null },
      include: { itens: { orderBy: { createdAt: 'asc' } } },
    });
    if (!encomenda) throw new NotFoundError('Encomenda não encontrada');

    return {
      ...mapEncomenda(encomenda as unknown as PrismaEncomenda),
      itens: (encomenda.itens as unknown as PrismaItemEncomenda[]).map(mapItem),
    };
  }

  async listar(
    filter: FilterEncomendaInput,
    ctx: Ctx,
  ): Promise<{ items: EncomendaRow[]; nextCursor: string | null }> {
    const { take, cursor, q, status, clienteId, vendedorId, dataInicio, dataFim, orderBy, order } = filter;

    const where = {
      tenantId: ctx.tenantId,
      deletedAt: null,
      ...(status && { status: status as 'RASCUNHO' | 'CONFIRMADA' | 'PARCIALMENTE_ENTREGUE' | 'CONCLUIDA' | 'CANCELADA' }),
      ...(clienteId && { clienteId }),
      ...(vendedorId && { vendedorId }),
      ...(q && {
        OR: [
          { numero: { contains: q, mode: 'insensitive' as const } },
        ],
      }),
      ...((dataInicio || dataFim) && {
        createdAt: {
          ...(dataInicio && { gte: dataInicio }),
          ...(dataFim && { lte: dataFim }),
        },
      }),
    };

    const result = await paginate(
      (args) =>
        prismaBase.encomenda.findMany({
          ...args,
          where,
        }) as Promise<{ id: string }[]>,
      { cursor, take, orderBy: { [orderBy]: order } },
    );

    return {
      items: result.items.map((r) => mapEncomenda(r as unknown as PrismaEncomenda)),
      nextCursor: result.nextCursor,
    };
  }

  async atualizar(id: string, input: UpdateEncomendaInput, ctx: Ctx): Promise<EncomendaRow> {
    const totais = input.itens ? calcularTotaisItens(input.itens) : null;

    return prismaBase.$transaction(async (tx) => {
      // Verificação de RASCUNHO atómica com a escrita: o WHERE do updateMany
      // tranca a linha e só escreve se o estado ainda for RASCUNHO.
      const { count } = await tx.encomenda.updateMany({
        where: { id, tenantId: ctx.tenantId, status: 'RASCUNHO', deletedAt: null },
        data: {
          ...(input.clienteId !== undefined && { clienteId: input.clienteId }),
          ...(input.dataPrevista !== undefined && { dataPrevista: input.dataPrevista }),
          ...(input.enderecoEntregaId !== undefined && { enderecoEntregaId: input.enderecoEntregaId }),
          ...(input.notas !== undefined && { notas: input.notas }),
          ...(input.vendedorId !== undefined && { vendedorId: input.vendedorId }),
          ...(totais && { subtotal: totais.subtotal, iva: totais.iva, total: totais.total }),
        },
      });

      if (count === 0) {
        const existente = await tx.encomenda.findFirst({
          where: { id, tenantId: ctx.tenantId, deletedAt: null },
          select: { id: true },
        });
        if (!existente) throw new NotFoundError('Encomenda não encontrada');
        throw new BusinessRuleError(
          'ENCOMENDA_NAO_EDITAVEL',
          'Só é possível editar encomendas em rascunho.',
        );
      }

      if (input.itens) {
        await tx.itemEncomenda.deleteMany({ where: { tenantId: ctx.tenantId, encomendaId: id } });
        await tx.itemEncomenda.createMany({
          data: input.itens.map((item) => ({ ...linhaEncomenda(item, ctx.tenantId), encomendaId: id })),
        });
      }

      const row = await tx.encomenda.findFirstOrThrow({ where: { id, tenantId: ctx.tenantId } });
      return mapEncomenda(row as unknown as PrismaEncomenda);
    });
  }

  /**
   * Transitar estado de encomenda.
   *
   * CONFIRMADA → reservarStock (contrato A) — localizacaoId OBRIGATÓRIO
   * CANCELADA  → libertarStock das reservas activas (contrato A)
   * Outras     → só estado
   */
  async transitar(input: TransitarEncomendaInput, ctx: Ctx): Promise<EncomendaRow> {
    return prismaBase.$transaction(async (tx) => {
      const encomenda = await tx.encomenda.findFirst({
        where: { id: input.encomendaId, tenantId: ctx.tenantId, deletedAt: null },
        select: { id: true, status: true },
      });
      if (!encomenda) throw new NotFoundError('Encomenda não encontrada');

      const atual = encomenda.status as string;
      const permitidas = TRANSICOES_ENCOMENDA[atual] ?? [];
      if (!permitidas.includes(input.paraStatus)) {
        throw new BusinessRuleError(
          'TRANSICAO_INVALIDA',
          `Encomenda: transição inválida ${atual} → ${input.paraStatus}`,
        );
      }

      // BLOCKER 2: localizacaoId obrigatório para reservar stock ao confirmar
      if (input.paraStatus === 'CONFIRMADA' && !input.localizacaoId) {
        throw new BusinessRuleError(
          'LOCALIZACAO_OBRIGATORIA',
          'É necessária uma localização de stock para confirmar a encomenda.',
        );
      }

      // Compare-and-set: só escreve se o estado ainda for o lido. Um pedido concorrente
      // fica à espera da tranca da linha e, depois do commit do primeiro, vê count = 0.
      await compararETrocarEstado(
        tx,
        encomenda.id,
        [atual],
        {
          status: input.paraStatus as StatusEncomendaPrisma,
          ...(input.paraStatus === 'CANCELADA' && { deletedAt: new Date() }),
        },
        ctx,
        () =>
          new BusinessRuleError(
            'TRANSICAO_INVALIDA',
            `Encomenda: o estado mudou entretanto; transição ${atual} → ${input.paraStatus} recusada`,
          ),
      );

      // ── CONFIRMAR → reservar stock (contrato A). Itens lidos depois da tranca.
      if (input.paraStatus === 'CONFIRMADA') {
        const itens = await tx.itemEncomenda.findMany({
          where: { tenantId: ctx.tenantId, encomendaId: encomenda.id },
        });
        await trancarModulosPartilhado(tx, ctx.tenantId);
        await trancarSaldosStock(tx, saldosDosItens(itens, input.localizacaoId!), ctx);
        for (const item of itens) {
          await this.stockService.reservarStock(
            tx,
            {
              produtoId: item.produtoId,
              varianteProdutoId: item.varianteId ?? undefined,
              localizacaoId: input.localizacaoId!,
              quantidade: Number(item.quantidade),
              documentoReferenciaId: encomenda.id,
              documentoReferenciaTipo: 'Venda', // encomenda convertida é semanticamente uma Venda
            },
            ctx,
          );
        }
      }

      // ── CANCELAR → libertar reservas activas
      if (input.paraStatus === 'CANCELADA') {
        const reservasActivas = await tx.reservaStock.findMany({
          where: {
            tenantId: ctx.tenantId,
            documentoReferenciaId: encomenda.id,
            status: 'ATIVA',
          },
          select: { id: true },
        });
        await trancarSaldosStock(tx, [], ctx, reservasActivas.map((r) => r.id));
        for (const reserva of reservasActivas) {
          await this.stockService.libertarStock(tx, reserva.id, ctx);
        }
      }

      const updated = await tx.encomenda.findFirstOrThrow({
        where: { id: encomenda.id, tenantId: ctx.tenantId },
      });
      return mapEncomenda(updated as unknown as PrismaEncomenda);
    });
  }

  /**
   * Converter encomenda CONFIRMADA em Venda + confirmar consumo de stock.
   *
   * Dentro de prismaBase.$transaction:
   *  1. confirmarConsumoStock para cada reserva activa (contrato A)
   *     Fallback: baixarStock se não existirem reservas (edge case; requer localizacaoId)
   *  2. Criar Venda com origem=ENCOMENDA e status=FATURADA; vendedor = User do Vendedor da
   *     encomenda (ou quem converte) e comissão registada como no POS (#836)
   *  3. Documento fiscal pela via do POS (ADR-0041, #563) — emitirDocumentoEmTx com lançamento
   *     D meio de pagamento / C 711 / C 44331, Venda.faturaId ↔ Fatura.vendaId:
   *     paga → Factura-Recibo; com parte a CREDITO → Factura
   *  4. registarMovimentoCaixa (contrato D) — só a parte em DINHEIRO, se sessaoCaixaId fornecido
   *  5. Marcar encomenda CONCLUIDA e rastrear vendaId
   */
  async converterEmVenda(
    encomendaId: string,
    pagamentos: Array<{ tipo: CreatePagamentoVendaInput['tipo']; valor: number; referencia?: string; troco?: number }>,
    ctx: Ctx,
    opts?: { sessaoCaixaId?: string; localizacaoId?: string },
  ): Promise<{ vendaId: string; encomendaNumero: string }> {
    // Emitir um documento fiscal exige e-mail confirmado — travão do chamador com sessão, fora da tx.
    await exigirEmailConfirmadoParaEmitir();

    return prismaBase.$transaction(async (tx) => {
      const lida = await tx.encomenda.findFirst({
        where: { id: encomendaId, tenantId: ctx.tenantId, deletedAt: null },
        select: { id: true, status: true, clienteId: true, total: true },
      });
      if (!lida) throw new NotFoundError('Encomenda não encontrada');

      const naoConfirmada = () =>
        new BusinessRuleError(
          'ENCOMENDA_NAO_CONFIRMADA',
          'Só é possível converter encomendas confirmadas em venda.',
        );
      if (!ESTADOS_ENCOMENDA_CONVERTIVEIS.includes(lida.status)) throw naoConfirmada();

      // Σ pagamentos = total, ao cêntimo (ADR-0041 §4) — antes de mexer no stock.
      const pago = pagamentos.reduce((a, p) => a.plus(String(p.valor)), new Prisma.Decimal(0));
      if (!pago.equals(lida.total)) {
        throw new BusinessRuleError(
          'PAGAMENTOS_NAO_BATEM_TOTAL',
          `A soma dos pagamentos (${pago.toFixed(2)}) não coincide com o total da encomenda (${lida.total.toFixed(2)}).`,
        );
      }

      // Venda a crédito (ADR-0041 §4, #317): nem o Consumidor Final nem um cliente
      // inactivo/apagado abrem conta corrente — mesma regra da venda POS.
      let clienteCredito: { diasPagamento: number } | null = null;
      if (pagamentos.some((p) => p.tipo === 'CREDITO')) {
        const cliente = await tx.cliente.findFirst({
          where: { id: lida.clienteId, tenantId: ctx.tenantId },
          select: { codigo: true, status: true, deletedAt: true, diasPagamento: true },
        });
        exigirClienteParaCredito(cliente);
        clienteCredito = cliente;
      }

      // Compare-and-set: dois «Converter» simultâneos — só um passa daqui.
      await compararETrocarEstado(tx, lida.id, ESTADOS_ENCOMENDA_CONVERTIVEIS, { status: 'CONCLUIDA' }, ctx, naoConfirmada);

      const encomenda = await tx.encomenda.findFirstOrThrow({
        where: { id: lida.id, tenantId: ctx.tenantId },
        include: { itens: true },
      });

      // 1. Gerir stock:
      //    a) Consumir reservas activas desta encomenda (caminho normal)
      //    b) Fallback: baixarStock directo se não houver reservas (edge case)
      const reservasActivas = await tx.reservaStock.findMany({
        where: {
          tenantId: ctx.tenantId,
          documentoReferenciaId: encomenda.id,
          status: 'ATIVA',
        },
        select: { id: true },
      });

      if (reservasActivas.length > 0) {
        await trancarSaldosStock(tx, [], ctx, reservasActivas.map((r) => r.id));
        for (const reserva of reservasActivas) {
          await this.stockService.confirmarConsumoStock(tx, reserva.id, ctx);
        }
      } else if (opts?.localizacaoId) {
        // Fallback: baixa directa (encomenda confirmada sem reserva activa)
        await trancarSaldosStock(tx, saldosDosItens(encomenda.itens, opts.localizacaoId), ctx);
        for (const item of encomenda.itens) {
          await this.stockService.baixarStock(
            tx,
            {
              produtoId: item.produtoId,
              varianteProdutoId: item.varianteId ?? undefined,
              localizacaoOrigemId: opts.localizacaoId,
              quantidade: Number(item.quantidade),
              documentoReferenciaId: encomenda.id,
              documentoReferenciaTipo: 'Venda', // encomenda convertida é semanticamente uma Venda
            },
            ctx,
          );
        }
      }

      // 2. Quem vendeu (#836): `Encomenda.vendedorId` é um `Vendedor`; `Venda.vendedorId` e
      //    `Comissao.vendedorId` são `User`. Sem vendedor, vende quem converte (como o operador do
      //    POS). Vendedor sem utilizador: a venda fica de quem converte e não há comissão — nunca se
      //    paga a quem converte uma venda que é de outro.
      let vendedorUserId: string = ctx.userId;
      let comissionado: string | null = ctx.userId;
      if (encomenda.vendedorId) {
        const vendedor = await tx.vendedor.findFirst({
          where: { id: encomenda.vendedorId, tenantId: ctx.tenantId },
          select: { userId: true },
        });
        vendedorUserId = vendedor?.userId ?? ctx.userId;
        comissionado = vendedor?.userId ?? null;
      }

      // 3. Numeração e totais
      const dataVenda = new Date();
      const numeroVenda = await proximoNumeroSerie(tx, 'VENDA', ctx, dataVenda);
      const subtotal = encomenda.subtotal as Prisma.Decimal;
      const ivaTotal = encomenda.iva as Prisma.Decimal;
      const total = encomenda.total as Prisma.Decimal;

      // 4. Criar Venda com status FATURADA (já confirmada e entregue)
      const venda = await tx.venda.create({
        data: {
          tenantId: ctx.tenantId,
          numero: numeroVenda,
          origem: 'ENCOMENDA',
          status: 'FATURADA',
          clienteId: encomenda.clienteId,
          vendedorId: vendedorUserId,
          sessaoCaixaId: opts?.sessaoCaixaId ?? null,
          dataEntregaPrevista: encomenda.dataPrevista,
          enderecoEntregaId: encomenda.enderecoEntregaId,
          subtotal,
          descontoTotal: encomenda.desconto as Prisma.Decimal,
          ivaTotal,
          total,
          observacoes: encomenda.notas,
          itens: {
            create: encomenda.itens.map((item) => ({
              tenantId: ctx.tenantId,
              produtoId: item.produtoId,
              varianteId: item.varianteId,
              nomeProduto: item.nomeProduto,
              sku: item.sku,
              quantidade: item.quantidade,
              precoUnitario: item.precoUnitario,
              desconto: item.desconto,
              taxaIva: item.taxaIva,
              subtotal: item.subtotal,
              ivaItem: item.ivaItem,
              total: item.total,
            })),
          },
          pagamentos: {
            create: pagamentos.map((p) => ({
              tenantId: ctx.tenantId,
              tipo: p.tipo,
              valor: new Prisma.Decimal(p.valor),
              referencia: p.referencia ?? null,
              troco: p.troco != null ? new Prisma.Decimal(p.troco) : null,
            })),
          },
        },
      });

      // 5. Comissão do vendedor na conversão, como na venda POS (#751, #836): base = total, linhas
      //    pelo subtotal (regras por categoria). O ciclo do #751 acerta-a em NC/devolução/troca.
      if (comissionado) {
        const calculo = await this.comissaoService.calcularComissao(
          comissionado,
          venda.id,
          total.toString(),
          await itensComCategoriaParaComissao(
            tx,
            encomenda.itens.map((item) => ({ produtoId: item.produtoId, valor: item.subtotal.toString() })),
            ctx,
          ),
          ctx,
          tx,
        );
        await this.comissaoService.registarComissao(tx, calculo, ctx);
      }

      // 6. Documento fiscal + lançamento na MESMA transacção, pela via do POS (ADR-0041, #563).
      await emitirDocumentoVendaEncomendaEmTx(
        tx,
        this.faturacaoService,
        {
          vendaId: venda.id,
          clienteId: encomenda.clienteId,
          dataVenda,
          diasPagamentoCredito: clienteCredito?.diasPagamento ?? null,
          itens: encomenda.itens,
          pagamentos: pagamentos.map((p) => ({ tipo: p.tipo, valor: new Prisma.Decimal(String(p.valor)) })),
        },
        ctx,
      );

      // 7. Só o dinheiro entra na gaveta (ADR-0041 §4).
      const dinheiro = pagamentos
        .filter((p) => p.tipo === 'DINHEIRO')
        .reduce((a, p) => a.plus(String(p.valor)), new Prisma.Decimal(0));
      if (opts?.sessaoCaixaId && dinheiro.greaterThan(0)) {
        const movInput: RegistarMovimentoCaixaInput = {
          sessaoCaixaId: opts.sessaoCaixaId,
          tipo: 'VENDA',
          valor: dinheiro,
          descricao: `Venda ${numeroVenda} (encomenda ${encomenda.numero})`,
          documentoOrigemId: venda.id,
          documentoOrigemTipo: 'Venda',
        };
        await this.caixaService.registarMovimentoCaixa(tx, movInput, ctx);
      }

      // 8. Rastrear a venda (o estado CONCLUIDA já foi escrito pelo compare-and-set)
      await tx.encomenda.update({
        where: { id: encomenda.id },
        data: { vendaId: venda.id },
      });

      return { vendaId: venda.id, encomendaNumero: encomenda.numero };
    });
  }
}
