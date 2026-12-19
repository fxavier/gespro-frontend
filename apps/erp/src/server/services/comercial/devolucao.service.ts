/**
 * DevolucaoService — WS-10 (Spec 10)
 *
 * Fluxo:
 *  criar     → PENDENTE (documento append-only; sem efeito de stock)
 *  aprovar   → APROVADA
 *  processar → PROCESSADA, numa só prismaBase.$transaction (ADR-0041 §8):
 *                NC pelo núcleo emitirNotaCreditoEmTx (contrato D) + entradaStock +
 *                reembolso (registarMovimentoCaixa + liquidação da NC) + status=PROCESSADA.
 *              Se algo falhar nada fica: a devolução permanece APROVADA e pode ser re-tentada.
 *  rejeitar  → REJEITADA
 *
 * Documentos são append-only; a fatura original nunca é alterada.
 */
import 'server-only';

import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { paginate } from '@/server/db/paginate';
import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import type { Ctx } from '@/server/services/types';
import type { IStockService } from '@/server/services/inventario/stock.interface';
import type { IFaturacaoService } from '@/server/services/financas/faturacao.interface';
import type { ICaixaService } from '@/server/services/financas/caixa.interface';
import { exigirEmailConfirmadoParaEmitir, proximoNumeroSerie } from '@/server/services/financas';
import { trancarSaldosStock } from '@/server/services/inventario/stock.service';
import { saldosDosItens } from './venda.service';
import { acertarComissoesDaVendaEmTx, trancarComissoesDaFaturaEmTx, trancarComissoesDaVendaEmTx } from './comissao-ciclo';
import { TRANSICOES_DEVOLUCAO } from '@/lib/state-machines';
import { arredondarLinha } from '@/lib/vendas-totais';
import type {
  CreateDevolucaoInput,
  FilterDevolucaoInput,
} from '@/lib/validations/vendas';

// ---------------------------------------------------------------------------
// Tipos de retorno
// ---------------------------------------------------------------------------

export interface ItemDevolucaoRow {
  id: string;
  tenantId: string;
  devolucaoId: string;
  produtoId: string;
  varianteId: string | null;
  nomeProduto: string;
  sku: string | null;
  quantidade: string;
  valorUnitario: string;
  taxaIva: string;
  subtotal: string;
  ivaItem: string;
  total: string;
  createdAt: Date;
}

export interface DevolucaoRow {
  id: string;
  tenantId: string;
  numero: string;
  clienteId: string;
  vendaId: string | null;
  faturaId: string | null;
  motivo: string;
  status: string;
  valorTotal: string;
  currency: string;
  notaCreditoId: string | null;
  reembolso: boolean;
  observacoes: string | null;
  aprovadoPorId: string | null;
  aprovadoEm: Date | null;
  processadoPorId: string | null;
  processadoEm: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DevolucaoCompleta extends DevolucaoRow {
  itens: ItemDevolucaoRow[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function dec(v: Prisma.Decimal | null | undefined): string {
  return v?.toString() ?? '0';
}

type PrismaDevolucao = {
  id: string;
  tenantId: string;
  numero: string;
  clienteId: string;
  vendaId: string | null;
  faturaId: string | null;
  motivo: string;
  status: string;
  valorTotal: Prisma.Decimal;
  currency: string;
  notaCreditoId: string | null;
  reembolso: boolean;
  observacoes: string | null;
  aprovadoPorId: string | null;
  aprovadoEm: Date | null;
  processadoPorId: string | null;
  processadoEm: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function mapDevolucao(d: PrismaDevolucao): DevolucaoRow {
  return {
    ...d,
    valorTotal: dec(d.valorTotal),
    motivo: d.motivo,
    status: d.status,
  };
}

type PrismaItemDevolucao = {
  id: string;
  tenantId: string;
  devolucaoId: string;
  produtoId: string;
  varianteId: string | null;
  nomeProduto: string;
  sku: string | null;
  quantidade: Prisma.Decimal;
  valorUnitario: Prisma.Decimal;
  taxaIva: Prisma.Decimal;
  subtotal: Prisma.Decimal;
  ivaItem: Prisma.Decimal;
  total: Prisma.Decimal;
  createdAt: Date;
};

function mapItem(i: PrismaItemDevolucao): ItemDevolucaoRow {
  return {
    ...i,
    quantidade: dec(i.quantidade),
    valorUnitario: dec(i.valorUnitario),
    taxaIva: dec(i.taxaIva),
    subtotal: dec(i.subtotal),
    ivaItem: dec(i.ivaItem),
    total: dec(i.total),
  };
}

const r2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

export interface LinhasDevolviveis {
  faturaId: string | null;
  faturaNumero: string | null;
  clienteId: string | null;
  linhas: Array<{
    produtoId: string;
    descricao: string;
    quantidadeFacturada: string;
    quantidadeDevolvivel: string;
    valorUnitario: string;
    taxaIva: string;
  }>;
}

interface LinhaFacturada {
  produtoId: string;
  descricao: string;
  quantidade: Prisma.Decimal;
  devolvivel: Prisma.Decimal;
  /** Preço unitário líquido do desconto da linha (subtotal ÷ quantidade, a 2 casas). */
  valorUnitario: Prisma.Decimal;
  taxaIva: Prisma.Decimal;
  subtotal: Prisma.Decimal;
}

/**
 * Linhas da factura agregadas por (produto, preço líquido) — duas linhas iguais são uma só, senão a
 * segunda ficava inalcançável —, com o que já foi creditado por NC não canceladas abatido ao grupo
 * da mesma chave (o resto, aos grupos do produto pela ordem da factura).
 */
async function lerLinhasFacturadas(
  db: Pick<Prisma.TransactionClient, 'linhaFatura' | 'linhaNotaCredito'>,
  faturaId: string,
  ctx: Ctx,
): Promise<LinhaFacturada[]> {
  const linhas = await db.linhaFatura.findMany({
    where: { tenantId: ctx.tenantId, faturaId, produtoId: { not: null } },
    orderBy: [{ ordemLinha: 'asc' }, { createdAt: 'asc' }],
  });
  const grupos = new Map<string, LinhaFacturada>();
  for (const l of linhas) {
    const valorUnitario = r2(l.subtotal.div(l.quantidade));
    const chave = `${l.produtoId}|${valorUnitario.toFixed(2)}`;
    const g = grupos.get(chave);
    if (g) {
      g.quantidade = g.quantidade.plus(l.quantidade);
      g.devolvivel = g.devolvivel.plus(l.quantidade);
      g.subtotal = g.subtotal.plus(l.subtotal);
    } else {
      grupos.set(chave, {
        produtoId: l.produtoId!,
        descricao: l.descricao,
        quantidade: l.quantidade,
        devolvivel: l.quantidade,
        valorUnitario,
        taxaIva: l.taxaIva,
        subtotal: l.subtotal,
      });
    }
  }
  const creditadas = await db.linhaNotaCredito.findMany({
    where: {
      tenantId: ctx.tenantId,
      produtoId: { not: null },
      notaCredito: { faturaOriginalId: faturaId, status: { not: 'CANCELADA' } },
    },
    select: { produtoId: true, quantidade: true, subtotal: true, precoUnitario: true, desconto: true },
  });
  // O creditado abate-se ao grupo com a mesma chave (produto, preço líquido). Sem desconto, a chave
  // é o `precoUnitario` — a NC de devolução grava aí o preço do grupo, e o seu subtotal ÷ quantidade
  // arredondado pode afastar-se dele com quantidades decimais (#592: 30,03 × 0,1 ÷ 3 = 1,00 → 10,00,
  // não 10,01). Se essa chave não casar, ou com desconto, vale subtotal ÷ quantidade, que é exacto
  // para a anulação POS (copia as linhas da factura). O que não cair em grupo nenhum (NC manual com
  // outro preço) abate-se, pela ordem da factura, aos grupos do produto.
  const porAbater = new Map<string, Prisma.Decimal>();
  for (const c of creditadas) {
    let resto = c.quantidade;
    const chave = (preco: Prisma.Decimal) => `${c.produtoId}|${r2(preco).toFixed(2)}`;
    const g = c.quantidade.isZero()
      ? undefined
      : ((c.desconto.isZero() ? grupos.get(chave(c.precoUnitario)) : undefined) ??
        grupos.get(chave(c.subtotal.div(c.quantidade))));
    if (g) {
      const abatido = Prisma.Decimal.min(resto, g.devolvivel);
      g.devolvivel = g.devolvivel.minus(abatido);
      resto = resto.minus(abatido);
    }
    if (resto.greaterThan(0)) {
      porAbater.set(c.produtoId!, (porAbater.get(c.produtoId!) ?? new Prisma.Decimal(0)).plus(resto));
    }
  }
  return [...grupos.values()].map((g) => {
    const resto = porAbater.get(g.produtoId) ?? new Prisma.Decimal(0);
    const abatido = Prisma.Decimal.min(resto, g.devolvivel);
    porAbater.set(g.produtoId, resto.minus(abatido));
    return { ...g, devolvivel: g.devolvivel.minus(abatido) };
  });
}

/**
 * Casa cada item com o seu grupo facturado e recusa produto fora da factura, preço diferente do
 * facturado e quantidade (acumulada por grupo) acima de facturado − já creditado. Usado ao criar e,
 * com a factura trancada, ao emitir a NC (duas devoluções criadas antes da primeira NC).
 */
function casarComFactura(
  linhas: LinhaFacturada[],
  itens: ReadonlyArray<{ produtoId: string; nomeProduto: string; quantidade: Prisma.Decimal.Value; valorUnitario: Prisma.Decimal.Value }>,
  faturaNumero: string,
) {
  const pedido = new Map<LinhaFacturada, Prisma.Decimal>();
  return itens.map((item) => {
    const doProduto = linhas.filter((l) => l.produtoId === item.produtoId);
    if (doProduto.length === 0) {
      throw new BusinessRuleError('PRODUTO_NAO_FACTURADO', `${item.nomeProduto} não consta da factura ${faturaNumero}.`);
    }
    const valorUnitario = r2(new Prisma.Decimal(item.valorUnitario));
    const linha = doProduto.find((l) => l.valorUnitario.equals(valorUnitario));
    if (!linha) {
      throw new BusinessRuleError(
        'PRECO_DIFERENTE_DO_FACTURADO',
        `${item.nomeProduto}: o preço ${valorUnitario.toFixed(2)} não é o facturado na ${faturaNumero} ` +
          `(${doProduto.map((l) => l.valorUnitario.toFixed(2)).join(', ')}).`,
      );
    }
    const quantidade = new Prisma.Decimal(item.quantidade);
    const acumulado = (pedido.get(linha) ?? new Prisma.Decimal(0)).plus(quantidade);
    if (acumulado.greaterThan(linha.devolvivel)) {
      throw new BusinessRuleError(
        'QUANTIDADE_ACIMA_DO_FACTURADO',
        `${item.nomeProduto}: só ${linha.devolvivel.toString()} de ${linha.quantidade.toString()} facturados ` +
          `na ${faturaNumero} ainda não foram creditados.`,
      );
    }
    pedido.set(linha, acumulado);
    return { linha, quantidade, valorUnitario };
  });
}

// ---------------------------------------------------------------------------
// Núcleo partilhado com a troca (mesmo domínio): leitura trancada e NC da devolução
// ---------------------------------------------------------------------------

export type DevolucaoComItens = NonNullable<Awaited<ReturnType<typeof lerDevolucaoTrancada>>>;

/** Tranca a devolução (`FOR UPDATE`) e lê-a com os itens; o estado que decide vem daqui. */
export async function lerDevolucaoTrancada(tx: Prisma.TransactionClient, id: string, ctx: Ctx) {
  await tx.$queryRaw`SELECT id FROM "Devolucao" WHERE id = ${id} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  const devolucao = await tx.devolucao.findFirst({
    where: { id, tenantId: ctx.tenantId },
    include: { itens: { orderBy: { createdAt: 'asc' } } },
  });
  if (!devolucao) throw new NotFoundError('Devolução não encontrada');
  return devolucao;
}

/**
 * Tranca a origem da devolução, por ordem: a venda, as comissões dela (#751) e o documento — a NC
 * que a devolução já traga (resíduo do desenho antigo) ou a factura a creditar. O stock e as séries
 * só depois (#835). Devolve a venda, ou `null` se a devolução não vem de uma.
 */
export async function trancarOrigemDaDevolucaoEmTx(
  tx: Prisma.TransactionClient,
  devolucao: Pick<DevolucaoComItens, 'vendaId' | 'faturaId' | 'notaCreditoId'>,
  ctx: Ctx,
): Promise<string | null> {
  let vendaId = devolucao.vendaId;
  if (vendaId) await trancarComissoesDaVendaEmTx(tx, vendaId, ctx);
  else if (devolucao.faturaId) vendaId = await trancarComissoesDaFaturaEmTx(tx, devolucao.faturaId, ctx);

  if (devolucao.notaCreditoId) {
    await tx.$queryRaw`SELECT id FROM "NotaCredito" WHERE id = ${devolucao.notaCreditoId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  } else if (devolucao.faturaId) {
    await tx.$queryRaw`SELECT id FROM "Fatura" WHERE id = ${devolucao.faturaId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  }
  return vendaId;
}

/**
 * NC dos bens devolvidos, na transacção do chamador (processar e troca), que já trancou a origem
 * (`trancarOrigemDaDevolucaoEmTx`): reutiliza a que a devolução já traga, lida depois da tranca para
 * que o estado que o chamador verifica (`exigirNotaCreditoComCredito`) seja o de depois de
 * qualquer liquidação/cancelamento concorrente (#331); senão, com factura, emite-a pelo núcleo
 * `emitirNotaCreditoEmTx` (contrato D). Sem factura → `null`.
 */
export async function notaCreditoDaDevolucaoEmTx(
  faturacao: Pick<IFaturacaoService, 'emitirNotaCreditoEmTx' | 'motivoIsencaoAutomaticoEmTx'>,
  tx: Prisma.TransactionClient,
  devolucao: DevolucaoComItens,
  motivo: string,
  data: Date,
  ctx: Ctx,
): Promise<{ id: string; numero: string; total: Prisma.Decimal; status: string } | null> {
  if (devolucao.notaCreditoId) {
    const existente = await tx.notaCredito.findFirst({
      where: { id: devolucao.notaCreditoId, tenantId: ctx.tenantId },
      select: { id: true, numero: true, total: true, status: true },
    });
    if (!existente) throw new NotFoundError('Nota de crédito da devolução não encontrada');
    return existente;
  }
  if (!devolucao.faturaId) return null;

  // Com a factura já trancada, revalida por item (#562): duas devoluções criadas antes da
  // primeira NC passavam ambas — o NC_EXCEDE_FATURA do núcleo só compara o valor total.
  const fatura = await tx.fatura.findFirst({
    where: { id: devolucao.faturaId, tenantId: ctx.tenantId },
    select: { numero: true },
  });
  if (!fatura) throw new NotFoundError('Factura de origem não encontrada');
  casarComFactura(await lerLinhasFacturadas(tx, devolucao.faturaId, ctx), devolucao.itens, fatura.numero);

  const motivoIsencao = await faturacao.motivoIsencaoAutomaticoEmTx(tx, ctx);
  const nc = await faturacao.emitirNotaCreditoEmTx(
    tx,
    {
      faturaOriginalId: devolucao.faturaId,
      motivo,
      moeda: devolucao.currency,
      dataEmissao: data,
      linhas: devolucao.itens.map((item, idx) => ({
        produtoId: item.produtoId,
        descricao: item.nomeProduto,
        quantidade: Number(item.quantidade),
        precoUnitario: Number(item.valorUnitario),
        desconto: 0,
        taxaIva: Number(item.taxaIva),
        ...(Number(item.taxaIva) === 0 ? { motivoIsencao } : {}),
        ordemLinha: idx + 1,
        subtotal: item.subtotal.toFixed(2),
        ivaItem: item.ivaItem.toFixed(2),
        total: item.total.toFixed(2),
      })),
    },
    ctx,
  );
  return { id: nc.id, numero: nc.numero, total: new Prisma.Decimal(String(nc.total)), status: nc.status };
}

/**
 * A NC só tem crédito a abater/devolver enquanto `EMITIDA`. Códigos separados (#331):
 * `NC_JA_LIQUIDADA` (LIQUIDADA) e `NC_CANCELADA` (CANCELADA). `nc` tem de vir da leitura trancada.
 */
export function exigirNotaCreditoComCredito(
  nc: { numero: string; status: string },
  devolucaoNumero: string,
  consequencia: string,
): void {
  if (nc.status === 'EMITIDA') return;
  throw new BusinessRuleError(
    nc.status === 'CANCELADA' ? 'NC_CANCELADA' : 'NC_JA_LIQUIDADA',
    `A nota de crédito ${nc.numero} da devolução ${devolucaoNumero} está ${nc.status}: ${consequencia}`,
  );
}

// ---------------------------------------------------------------------------
// Serviço
// ---------------------------------------------------------------------------

export class DevolucaoService {
  constructor(
    private readonly stockService: Pick<IStockService, 'entradaStock'>,
    private readonly faturacaoService: Pick<
      IFaturacaoService,
      'emitirNotaCreditoEmTx' | 'liquidarNotaCreditoEmTx' | 'motivoIsencaoAutomaticoEmTx'
    >,
    private readonly caixaService: Pick<ICaixaService, 'registarMovimentoCaixa'>,
  ) {}

  /**
   * Criar devolução (#562). Com factura de origem — a escolhida ou, com `vendaId`, a da venda — o
   * servidor é a fonte de verdade: cliente, preço (líquido do desconto da linha) e taxa vêm da
   * `LinhaFatura`; recusa produto que não está na factura (`PRODUTO_NAO_FACTURADO`), preço
   * diferente do facturado (`PRECO_DIFERENTE_DO_FACTURADO`) e quantidade acima de facturado − já
   * creditado (`QUANTIDADE_ACIMA_DO_FACTURADO`). Sem factura só entra stock: reembolso recusado
   * (`REEMBOLSO_SEM_DOCUMENTO`) — o dinheiro só sai da caixa contra uma nota de crédito.
   */
  async criar(input: CreateDevolucaoInput, ctx: Ctx): Promise<DevolucaoRow> {
    return prismaBase.$transaction(async (tx) => {
      let faturaId = input.faturaId ?? null;
      if (input.vendaId) {
        const venda = await tx.venda.findFirst({
          where: { id: input.vendaId, tenantId: ctx.tenantId },
          select: { numero: true, faturaId: true },
        });
        if (!venda) throw new NotFoundError('Venda não encontrada');
        if (faturaId && venda.faturaId !== faturaId) {
          throw new BusinessRuleError('FATURA_NAO_E_DA_VENDA', `A factura escolhida não é a da venda ${venda.numero}.`);
        }
        faturaId = venda.faturaId;
      }
      if (!faturaId && input.reembolso) {
        throw new BusinessRuleError(
          'REEMBOLSO_SEM_DOCUMENTO',
          'Sem factura de origem não há nota de crédito: a devolução não pode ter reembolso.',
        );
      }

      let clienteId = input.clienteId;
      let itens: Array<{
        produtoId: string;
        varianteId: string | null;
        nomeProduto: string;
        sku: string | null;
        quantidade: Prisma.Decimal;
        valorUnitario: Prisma.Decimal;
        taxaIva: Prisma.Decimal;
        subtotal: Prisma.Decimal;
      }>;
      if (faturaId) {
        const fatura = await tx.fatura.findFirst({
          where: { id: faturaId, tenantId: ctx.tenantId },
          select: { numero: true, clienteId: true },
        });
        if (!fatura) throw new NotFoundError('Factura de origem não encontrada');
        clienteId = fatura.clienteId;
        const linhas = await lerLinhasFacturadas(tx, faturaId, ctx);
        itens = casarComFactura(linhas, input.itens, fatura.numero).map(({ linha, quantidade, valorUnitario }, i) => ({
          produtoId: linha.produtoId,
          varianteId: input.itens[i].varianteId ?? null,
          // A descrição fiscal é a da factura, não a que o cliente envia.
          nomeProduto: linha.descricao,
          sku: input.itens[i].sku ?? null,
          quantidade,
          valorUnitario,
          taxaIva: linha.taxaIva,
          // Proporcional ao grupo: devolver tudo credita exactamente o facturado, sem cêntimos a mais.
          subtotal: linha.subtotal.mul(quantidade).div(linha.quantidade),
        }));
      } else {
        itens = input.itens.map((item) => {
          const quantidade = new Prisma.Decimal(item.quantidade);
          const valorUnitario = new Prisma.Decimal(item.valorUnitario);
          return {
            produtoId: item.produtoId,
            varianteId: item.varianteId ?? null,
            nomeProduto: item.nomeProduto,
            sku: item.sku ?? null,
            quantidade,
            valorUnitario,
            taxaIva: new Prisma.Decimal(item.taxaIva),
            subtotal: quantidade.mul(valorUnitario),
          };
        });
      }

      // #617: subtotal e IVA por linha, a 2 casas, pela função da facturação e do POS.
      const comIva = itens.map((i) => ({ ...i, ...arredondarLinha(i.subtotal, i.taxaIva) }));
      const valorTotal = comIva.reduce((a, i) => a.plus(i.total), new Prisma.Decimal(0));

      const numero = await proximoNumeroSerie(tx, 'NOTA_DEVOLUCAO', ctx, new Date());

      const devolucao = await tx.devolucao.create({
        data: {
          tenantId: ctx.tenantId,
          numero,
          clienteId,
          vendaId: input.vendaId ?? null,
          faturaId,
          motivo: input.motivo as 'DEFEITO' | 'PRODUTO_ERRADO' | 'INSATISFACAO' | 'EXCESSO_PEDIDO' | 'AVARIA_TRANSPORTE' | 'OUTRO',
          reembolso: input.reembolso ?? false,
          observacoes: input.observacoes ?? null,
          valorTotal,
          itens: { create: comIva.map((i) => ({ tenantId: ctx.tenantId, ...i })) },
        },
      });

      return mapDevolucao(devolucao as unknown as PrismaDevolucao);
    });
  }

  /**
   * O que ainda se pode devolver de uma venda (#562): as linhas da sua factura com preço líquido,
   * taxa e quantidade facturada − já creditada. Venda sem factura → `faturaId: null`, sem linhas.
   */
  async linhasDevolviveis(vendaId: string, ctx: Ctx): Promise<LinhasDevolviveis> {
    const venda = await prismaBase.venda.findFirst({
      where: { id: vendaId, tenantId: ctx.tenantId },
      select: { faturaId: true },
    });
    if (!venda) throw new NotFoundError('Venda não encontrada');
    const fatura = venda.faturaId
      ? await prismaBase.fatura.findFirst({
          where: { id: venda.faturaId, tenantId: ctx.tenantId },
          select: { id: true, numero: true, clienteId: true },
        })
      : null;
    if (!fatura) return { faturaId: null, faturaNumero: null, clienteId: null, linhas: [] };
    const linhas = await lerLinhasFacturadas(prismaBase, fatura.id, ctx);
    return {
      faturaId: fatura.id,
      faturaNumero: fatura.numero,
      clienteId: fatura.clienteId,
      linhas: linhas.map((l) => ({
        produtoId: l.produtoId,
        descricao: l.descricao,
        quantidadeFacturada: l.quantidade.toString(),
        quantidadeDevolvivel: l.devolvivel.toString(),
        valorUnitario: l.valorUnitario.toString(),
        taxaIva: l.taxaIva.toString(),
      })),
    };
  }

  async obter(id: string, ctx: Ctx): Promise<DevolucaoCompleta> {
    const devolucao = await prismaBase.devolucao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      include: { itens: { orderBy: { createdAt: 'asc' } } },
    });
    if (!devolucao) throw new NotFoundError('Devolução não encontrada');

    return {
      ...mapDevolucao(devolucao as unknown as PrismaDevolucao),
      itens: (devolucao.itens as unknown as PrismaItemDevolucao[]).map(mapItem),
    };
  }

  async listar(
    filter: FilterDevolucaoInput,
    ctx: Ctx,
  ): Promise<{ items: DevolucaoRow[]; nextCursor: string | null }> {
    const { take, cursor, q, status, motivo, clienteId, dataInicio, dataFim, orderBy, order } = filter;

    const where = {
      tenantId: ctx.tenantId,
      ...(status && { status: status as 'PENDENTE' | 'APROVADA' | 'PROCESSADA' | 'REJEITADA' }),
      ...(motivo && { motivo: motivo as 'DEFEITO' | 'PRODUTO_ERRADO' | 'INSATISFACAO' | 'EXCESSO_PEDIDO' | 'AVARIA_TRANSPORTE' | 'OUTRO' }),
      ...(clienteId && { clienteId }),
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
        prismaBase.devolucao.findMany({
          ...args,
          where,
        }) as Promise<{ id: string }[]>,
      { cursor, take, orderBy: { [orderBy]: order } },
    );

    return {
      items: result.items.map((r) => mapDevolucao(r as unknown as PrismaDevolucao)),
      nextCursor: result.nextCursor,
    };
  }

  async aprovar(id: string, ctx: Ctx): Promise<DevolucaoRow> {
    return this.transitarSimples(id, 'APROVADA', ctx);
  }

  /**
   * Processar devolução aprovada (ADR-0041 §8) — tudo numa só transacção, ou nada:
   *
   *  1. Tranca a devolução e relê-a: a transição APROVADA → PROCESSADA decide-se na leitura
   *     trancada (dois processamentos concorrentes não emitem duas NC).
   *  2. Com factura: nota de crédito pelo núcleo `emitirNotaCreditoEmTx` (estorno 711/44331 →
   *     411). Uma devolução que já traga `notaCreditoId` (resíduo do desenho antigo, em que a NC
   *     era emitida numa transacção própria) reutiliza-a.
   *  3. Entrada de stock por item (contrato A).
   *  4. Reembolso (com sessão de caixa): `MovimentoCaixa` DEVOLUCAO e, com NC, liquidação da NC
   *     por devolução em numerário (D 411 / C 111) — o cliente deixa de ter crédito na 411.
   *  5. PROCESSADA com `notaCreditoId`.
   *  6. Acerto da comissão da venda, na proporção do devolvido (#751).
   *
   * Qualquer falha (caixa fechada, período fechado, NC acima da factura…) desfaz tudo: não fica
   * NC órfã nem número de série gasto, e a devolução continua APROVADA para nova tentativa.
   *
   * As duas vias de reembolso (ADR-0041 §8, «Devolução — reembolso»):
   *  - com sessão de caixa: o reembolso sai da gaveta (D 411 / C 111 + MovimentoCaixa DEVOLUCAO)
   *    e a NC fica LIQUIDADA por DEVOLUCAO;
   *  - sem sessão de caixa: a NC fica EMITIDA (crédito do cliente na 411) e liquida-se depois em
   *    Facturação — por devolução (ex.: banco) ou por COMPENSACAO na factura original.
   * A anulação POS devolve pelos meios originais; a devolução, pelo que fisicamente sai. Na troca,
   * a NC compensa o documento de substituição (ver `TrocaService.criar`).
   */
  async processar(
    id: string,
    ctx: Ctx,
    options?: {
      sessaoCaixaId?: string;
      localizacaoId?: string;
    },
  ): Promise<DevolucaoRow> {
    const previa = await prismaBase.devolucao.findFirst({
      where: { id, tenantId: ctx.tenantId },
      select: { faturaId: true, notaCreditoId: true },
    });
    if (!previa) throw new NotFoundError('Devolução não encontrada');
    // O travão de e-mail é de quem tem sessão (o núcleo da NC não o aplica) — só quando se emite:
    // há factura e ainda não há NC. A série é a activa do tipo/ano (#93, #241).
    if (previa.faturaId && !previa.notaCreditoId) {
      await exigirEmailConfirmadoParaEmitir();
    }

    return prismaBase.$transaction((tx) => this.processarEmTx(tx, id, ctx, options));
  }

  /**
   * Núcleo de `processar`, na transacção do chamador e SEM o travão de e-mail (como
   * `emitirNotaCreditoEmTx`): o travão é de quem chama com sessão — `processar` — ou de quem
   * decide por si o que é «e-mail confirmado» (o seed de demonstração, pelo realm).
   */
  async processarEmTx(
    tx: Prisma.TransactionClient,
    id: string,
    ctx: Ctx,
    options?: {
      sessaoCaixaId?: string;
      localizacaoId?: string;
    },
  ): Promise<DevolucaoRow> {
    const devolucao = await lerDevolucaoTrancada(tx, id, ctx);

    const permitidas = TRANSICOES_DEVOLUCAO[devolucao.status] ?? [];
    if (!permitidas.includes('PROCESSADA')) {
      throw new BusinessRuleError(
        'TRANSICAO_INVALIDA',
        `Devolução: transição inválida ${devolucao.status} → PROCESSADA`,
      );
    }
    const vendaId = await trancarOrigemDaDevolucaoEmTx(tx, devolucao, ctx);
    const localizacaoId = options?.localizacaoId;
    // O stock tranca-se antes de a NC numerar e lançar (#835); as entradas são mais abaixo.
    if (localizacaoId) await trancarSaldosStock(tx, saldosDosItens(devolucao.itens, localizacaoId), ctx);

    const agora = new Date();
    const nc = await notaCreditoDaDevolucaoEmTx(this.faturacaoService, tx, devolucao, `Devolução ${devolucao.numero}: ${devolucao.motivo}`, agora, ctx);
    // NC reutilizada: o estado (lido depois da tranca) decide ANTES de qualquer escrita, em
    // todos os ramos — sem reembolso também, senão fica PROCESSADA a apontar para uma NC
    // cancelada ou já liquidada (#412). Uma NC acabada de emitir nasce EMITIDA.
    if (nc) exigirNotaCreditoComCredito(nc, devolucao.numero, 'não tem crédito para esta devolução.');
    // Sem NC não sai dinheiro da caixa (#562) — trava também as devoluções antigas sem factura.
    if (devolucao.reembolso && !nc) {
      throw new BusinessRuleError(
        'REEMBOLSO_SEM_DOCUMENTO',
        `A devolução ${devolucao.numero} não tem factura de origem: não há nota de crédito para reembolsar.`,
      );
    }

    // Entrada de stock por item devolvido (contrato A)
    if (localizacaoId) {
      for (const item of devolucao.itens) {
        await this.stockService.entradaStock(
          tx,
          {
            produtoId: item.produtoId,
            varianteProdutoId: item.varianteId ?? undefined,
            localizacaoDestinoId: localizacaoId,
            quantidade: Number(item.quantidade),
            documentoReferenciaId: devolucao.id,
            documentoReferenciaTipo: 'DevolucaoVenda',
          },
          ctx,
        );
      }
    }

    // Reembolso em dinheiro: sai da gaveta e liquida a NC (a 411 do cliente fica a zero).
    if (nc && devolucao.reembolso && options?.sessaoCaixaId) {
      const valor = new Prisma.Decimal(String(nc.total));
      await this.caixaService.registarMovimentoCaixa(
        tx,
        {
          sessaoCaixaId: options.sessaoCaixaId,
          tipo: 'DEVOLUCAO',
          valor,
          descricao: `Reembolso devolução ${devolucao.numero}`,
          documentoOrigemId: devolucao.id,
          documentoOrigemTipo: 'Devolucao',
        },
        ctx,
      );
      await this.faturacaoService.liquidarNotaCreditoEmTx(
        tx,
        { notaCreditoId: nc.id, data: agora, numerario: valor, compensado: new Prisma.Decimal(0) },
        ctx,
      );
    }

    const updated = await tx.devolucao.update({
      where: { id: devolucao.id },
      data: {
        status: 'PROCESSADA',
        processadoPorId: ctx.userId,
        processadoEm: agora,
        ...(nc && { notaCreditoId: nc.id }),
      },
    });
    // 6. A comissão da venda perde a parte devolvida (#751).
    if (vendaId) await acertarComissoesDaVendaEmTx(tx, vendaId, `Devolução ${devolucao.numero}`, ctx);

    return mapDevolucao(updated as unknown as PrismaDevolucao);
  }

  async rejeitar(id: string, ctx: Ctx): Promise<DevolucaoRow> {
    return this.transitarSimples(id, 'REJEITADA', ctx);
  }

  /**
   * Aprovar e rejeitar (#130) — compare-and-set: o estado de que a transição parte é lido
   * trancado (`FOR UPDATE`) na mesma transacção que escreve. Lido antes, um «Rejeitar»
   * atrasado carimbava REJEITADA por cima de uma devolução já PROCESSADA (NC emitida, stock
   * reentrado), e dois «Aprovar» passavam ambos.
   *
   * A rejeição continua a carimbar `aprovadoPorId`/`aprovadoEm` (quem decidiu e quando): o
   * modelo não tem campos próprios, e o detalhe chama-lhe «Rejeitada em».
   */
  private async transitarSimples(
    id: string,
    alvo: 'APROVADA' | 'REJEITADA',
    ctx: Ctx,
  ): Promise<DevolucaoRow> {
    return prismaBase.$transaction(async (tx) => {
      const devolucao = await lerDevolucaoTrancada(tx, id, ctx);

      const permitidas = TRANSICOES_DEVOLUCAO[devolucao.status] ?? [];
      if (!permitidas.includes(alvo)) {
        throw new BusinessRuleError(
          'TRANSICAO_INVALIDA',
          `Devolução: transição inválida ${devolucao.status} → ${alvo}`,
        );
      }

      const updated = await tx.devolucao.update({
        where: { id: devolucao.id },
        data: { status: alvo, aprovadoPorId: ctx.userId, aprovadoEm: new Date() },
      });

      return mapDevolucao(updated as unknown as PrismaDevolucao);
    });
  }
}
