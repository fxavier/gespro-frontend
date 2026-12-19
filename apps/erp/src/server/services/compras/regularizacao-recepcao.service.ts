/**
 * Regularização das recepções parciais anteriores ao #567 (issue #618): stock recebido sem dívida.
 *
 * Até ao #567, `registarRecebimento` só criava a `ContaPagar` (e o lançamento) quando o pedido
 * chegava a `RECEBIDO_TOTAL`, pelo pedido inteiro. Uma recepção que deixou o pedido em
 * `RECEBIDO_PARCIAL` meteu stock sem dívida; depois do #567 a recepção seguinte reconhece só o seu
 * delta (telescópio), e as anteriores ficam sem dívida para sempre.
 *
 * Por recepção, numa só transacção: a CP da recepção (série `CONTA_PAGAR`, `recebimentoCompraId`,
 * data da recepção) e o lançamento D 211 / D 44311 / C 421 na data da recepção — pelo MESMO núcleo
 * do `registarRecebimento` (`reconhecerDividaDaRecepcaoEmTx`), com o acumulado antes da recepção
 * reconstituído pela ordem das recepções do pedido (`createdAt`, `id`). Σ das CP do pedido fecha
 * no `valorTotal` quando o pedido está completo.
 *
 * Selecção: recepção com aceite > 0, sem `ContaPagar`, cujo valor telescópico não é zero. Fica de
 * fora o regime antigo coberto — pedido `RECEBIDO_TOTAL` cujas CP são todas sem recepção (a CP do
 * pedido inteiro, criada antes do #567).
 *
 * Bloqueios (nada escrito para essa recepção, motivo no relatório, as outras seguem): pedido com CP
 * sem recepção fora do regime antigo coberto (`PEDIDO_COM_CONTA_PAGAR_SEM_RECEPCAO` — CP manual ou
 * mistura de regimes, decisão manual), período fechado (`PERIODO_FECHADO`), período com IVA apurado
 * (`PERIODO_IVA_APURADO`) ou qualquer outra recusa de negócio.
 *
 * Dry-run: a mesma transacção corre até ao fim e é revertida de propósito — o relatório prevê o que
 * `aplicar` faria (número da CP, ou o motivo da recusa) sem escrever nada.
 */
import 'server-only';

import { Prisma } from '@prisma/client';
import { prisma, prismaBase } from '@/server/db/client';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { AppError, BusinessRuleError } from '@/lib/errors';
import { reconhecerDividaDaRecepcaoEmTx, valorDaRecepcaoNoPedido } from './compras.service';

export interface RecepcaoSemDividaPorRegularizar {
  recebimentoId: string;
  pedidoId: string;
  pedidoNumero: string;
  responsavelId: string;
  data: Date;
  baseIva: string;
  valorIva: string;
  valorOriginal: string;
}

export interface ResultadoRegularizacaoRecepcao extends RecepcaoSemDividaPorRegularizar {
  /** SIMULADA = dry-run sem recusa; SALTADA = regularizada entretanto por outra corrida. */
  estado: 'SIMULADA' | 'REGULARIZADA' | 'BLOQUEADA' | 'SALTADA';
  contaPagarNumero?: string;
  motivo?: { codigo: string; mensagem: string };
}

type PedidoLido = {
  id: string;
  numero: string;
  status: string;
  fornecedorId: string;
  prazoEntregaDias: number;
  itens: Array<{ id: string; quantidade: Prisma.Decimal; precoUnitario: Prisma.Decimal; desconto: Prisma.Decimal; taxaIva: Prisma.Decimal }>;
  recebimentos: Array<{
    id: string;
    data: Date;
    responsavelId: string;
    createdAt: Date;
    contaPagar: { id: string } | null;
    itens: Array<{ itemPedidoCompraId: string; quantidadeAceita: Prisma.Decimal }>;
  }>;
  contasPagar: Array<{ id: string; recebimentoCompraId: string | null }>;
};

const SELECCAO_PEDIDO = {
  id: true,
  numero: true,
  status: true,
  fornecedorId: true,
  prazoEntregaDias: true,
  itens: { select: { id: true, quantidade: true, precoUnitario: true, desconto: true, taxaIva: true } },
  recebimentos: {
    select: {
      id: true,
      data: true,
      responsavelId: true,
      createdAt: true,
      contaPagar: { select: { id: true } },
      itens: { select: { itemPedidoCompraId: true, quantidadeAceita: true } },
    },
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
  contasPagar: { select: { id: true, recebimentoCompraId: true } },
} satisfies Prisma.PedidoCompraSelect;

const somaPorItem = (itens: Array<{ itemPedidoCompraId: string; quantidadeAceita: Prisma.Decimal }>) => {
  const m = new Map<string, Prisma.Decimal>();
  for (const i of itens) m.set(i.itemPedidoCompraId, (m.get(i.itemPedidoCompraId) ?? new Prisma.Decimal(0)).add(i.quantidadeAceita));
  return m;
};

/**
 * Por recepção do pedido sem CP: o aceite dela e os itens com o acumulado ANTES dela (o aceite das
 * recepções anteriores, pela ordem em que foram registadas — a mesma que o `quantidadeRecebida`).
 */
function recepcoesSemCP(pedido: PedidoLido) {
  const acumulado = new Map<string, Prisma.Decimal>();
  const out: Array<{
    rec: PedidoLido['recebimentos'][number];
    aceitePorItem: Map<string, Prisma.Decimal>;
    itensAntes: Array<PedidoLido['itens'][number] & { quantidadeRecebida: Prisma.Decimal }>;
  }> = [];
  for (const rec of pedido.recebimentos) {
    const aceitePorItem = somaPorItem(rec.itens);
    if (!rec.contaPagar) {
      out.push({
        rec,
        aceitePorItem,
        itensAntes: pedido.itens.map((i) => ({ ...i, quantidadeRecebida: acumulado.get(i.id) ?? new Prisma.Decimal(0) })),
      });
    }
    for (const [id, q] of aceitePorItem) acumulado.set(id, (acumulado.get(id) ?? new Prisma.Decimal(0)).add(q));
  }
  return out;
}

/** Regime anterior ao #567 completo: a CP do pedido inteiro, nenhuma CP de recepção. */
const regimeAntigoCoberto = (pedido: PedidoLido) =>
  pedido.status === 'RECEBIDO_TOTAL' &&
  pedido.contasPagar.length > 0 &&
  pedido.contasPagar.every((c) => c.recebimentoCompraId === null);

/** A consulta da issue #618, ordenada pela data da recepção. */
export async function recepcoesSemDividaPorRegularizar(tenantId: string): Promise<RecepcaoSemDividaPorRegularizar[]> {
  const candidatas = await prismaBase.recebimentoCompra.findMany({
    where: { tenantId, contaPagar: { is: null }, itens: { some: { quantidadeAceita: { gt: 0 } } } },
    select: { pedidoCompraId: true },
    distinct: ['pedidoCompraId'],
  });
  if (candidatas.length === 0) return [];
  const pedidos = (await prismaBase.pedidoCompra.findMany({
    where: { tenantId, id: { in: candidatas.map((c) => c.pedidoCompraId) } },
    select: SELECCAO_PEDIDO,
  })) as PedidoLido[];

  const out: RecepcaoSemDividaPorRegularizar[] = [];
  for (const pedido of pedidos) {
    if (regimeAntigoCoberto(pedido)) continue;
    for (const { rec, aceitePorItem, itensAntes } of recepcoesSemCP(pedido)) {
      const valor = valorDaRecepcaoNoPedido(itensAntes, aceitePorItem);
      if (!valor || valor.valorOriginal.isZero()) continue;
      out.push({
        recebimentoId: rec.id,
        pedidoId: pedido.id,
        pedidoNumero: pedido.numero,
        responsavelId: rec.responsavelId,
        data: rec.data,
        baseIva: valor.baseIva.toFixed(2),
        valorIva: valor.valorIva.toFixed(2),
        valorOriginal: valor.valorOriginal.toFixed(2),
      });
    }
  }
  return out.sort(
    (a, b) => a.data.getTime() - b.data.getTime() || a.pedidoNumero.localeCompare(b.pedidoNumero) || a.recebimentoId.localeCompare(b.recebimentoId),
  );
}

/** Reverte a transacção do dry-run depois de ela ter corrido inteira. */
class Simulacao extends Error {
  constructor(readonly contaPagarNumero: string) {
    super('simulação');
  }
}

/**
 * Uma recepção, numa só transacção. Tranca o pedido como o `registarRecebimento` (mesma ordem de
 * trancas: pedido → série → período), relê tudo depois da tranca e reconhece a dívida.
 */
async function regularizarRecepcaoEmTx(
  tx: Prisma.TransactionClient,
  alvo: RecepcaoSemDividaPorRegularizar,
  tenantId: string,
): Promise<{ contaPagarNumero: string } | null> {
  await tx.$queryRaw`SELECT id FROM "PedidoCompra" WHERE id = ${alvo.pedidoId} AND "tenantId" = ${tenantId} FOR UPDATE`;
  const pedido = (await tx.pedidoCompra.findFirst({
    where: { id: alvo.pedidoId, tenantId },
    select: SELECCAO_PEDIDO,
  })) as PedidoLido | null;
  if (!pedido) return null;
  const alvoNoPedido = recepcoesSemCP(pedido).find((r) => r.rec.id === alvo.recebimentoId);
  if (!alvoNoPedido) return null; // ganhou CP entretanto

  const semRecepcao = pedido.contasPagar.filter((c) => c.recebimentoCompraId === null);
  if (semRecepcao.length > 0) {
    throw new BusinessRuleError(
      'PEDIDO_COM_CONTA_PAGAR_SEM_RECEPCAO',
      `O pedido ${pedido.numero} tem ${semRecepcao.length} conta(s) a pagar sem recepção (manual ou do regime ` +
        'anterior ao #567) e recepções sem dívida: a dívida pode já estar reconhecida. Decisão manual.',
    );
  }

  const ctx = { tenantId, userId: alvoNoPedido.rec.responsavelId };
  const feito = await reconhecerDividaDaRecepcaoEmTx(
    tx,
    {
      pedido: { ...pedido, itens: alvoNoPedido.itensAntes },
      recebimento: alvoNoPedido.rec,
      aceitePorItem: alvoNoPedido.aceitePorItem,
      exigirIvaPorApurar: true,
    },
    ctx,
  );
  return feito ? { contaPagarNumero: feito.numero } : null;
}

/**
 * Regulariza (ou, por omissão, simula) as recepções do tenant. Cada recepção é independente: uma
 * recusa reverte só a sua transacção e fica no relatório; as outras continuam.
 */
export async function regularizarRecepcoesSemDivida(
  tenantId: string,
  opcoes: { aplicar: boolean },
): Promise<ResultadoRegularizacaoRecepcao[]> {
  const alvos = await recepcoesSemDividaPorRegularizar(tenantId);
  const resultados: ResultadoRegularizacaoRecepcao[] = [];

  for (const alvo of alvos) {
    const ctx = { tenantId, userId: alvo.responsavelId };
    try {
      const r = await runWithTenantContext(ctx, () =>
        prisma.$transaction(
          async (tx) => {
            const feito = await regularizarRecepcaoEmTx(tx, alvo, tenantId);
            if (feito && !opcoes.aplicar) throw new Simulacao(feito.contaPagarNumero);
            return feito;
          },
          { timeout: 30_000 },
        ),
      );
      resultados.push(
        r ? { ...alvo, estado: 'REGULARIZADA', contaPagarNumero: r.contaPagarNumero } : { ...alvo, estado: 'SALTADA' },
      );
    } catch (e) {
      if (e instanceof Simulacao) {
        resultados.push({ ...alvo, estado: 'SIMULADA', contaPagarNumero: e.contaPagarNumero });
        continue;
      }
      const codigo = e instanceof AppError ? e.code : 'ERRO_INESPERADO';
      const mensagem = e instanceof Error ? e.message : String(e);
      resultados.push({ ...alvo, estado: 'BLOQUEADA', motivo: { codigo, mensagem } });
    }
  }
  return resultados;
}
