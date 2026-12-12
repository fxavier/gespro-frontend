/**
 * A comissão acompanha a venda (#751): anulação, devolução, troca e nota de crédito.
 *
 * Valores de comissão nunca se alteram. O que a venda perde entra como ACERTO: uma `Comissao` nova,
 * ligada à original por `acertoDeId`. Enquanto a original está por liquidar, os acertos seguem-na
 * (mesmo estado, mesma folha); depois de liquidada, o acerto nasce `APROVADA` e entra na folha seguinte.
 *
 * Trancas: Venda → Comissao (a original; serializa a família toda) → Fatura → stock → séries → diário
 * («Ordem global de trancas», CLAUDE.md). Quem credita uma venda chama `trancarComissoesDaVendaEmTx` ANTES de trancar a factura. A
 * tranca da Venda não é só ordem: o INSERT do acerto precisa dela (FK), e pedi-la depois da factura
 * faria deadlock com a anulação.
 *
 * Só recebe o `tx` (de qualquer dos clientes) — a composição regista-o como gancho de finanças.
 */
import 'server-only';

import { Prisma, type Comissao } from '@prisma/client';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import type { Ctx, TxClient } from '@/server/services/types';
import { calcularAcertoPuro } from './comissao-calculo';
import { comissaoLiquidada } from './comissao-folha.interface';

/** Tranca a venda e as comissões originais dela, por esta ordem. */
export async function trancarComissoesDaVendaEmTx(tx: TxClient, vendaId: string, ctx: Ctx): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Venda" WHERE id = ${vendaId} AND "tenantId" = ${ctx.tenantId} FOR UPDATE`;
  await tx.$queryRaw`
    SELECT id FROM "Comissao"
    WHERE "vendaId" = ${vendaId} AND "tenantId" = ${ctx.tenantId} AND "acertoDeId" IS NULL
    ORDER BY id FOR UPDATE`;
}

/** O mesmo, a partir do documento. Devolve a venda da factura, ou `null` se não vem de uma venda. */
export async function trancarComissoesDaFaturaEmTx(tx: TxClient, faturaId: string, ctx: Ctx): Promise<string | null> {
  const fatura = await tx.fatura.findFirst({
    where: { id: faturaId, tenantId: ctx.tenantId },
    select: { vendaId: true },
  });
  if (!fatura?.vendaId) return null;
  await trancarComissoesDaVendaEmTx(tx, fatura.vendaId, ctx);
  return fatura.vendaId;
}

const UM = new Prisma.Decimal(1);

/** Quanto do total da venda já foi desfeito: notas de crédito ou, sem documento, devoluções. */
async function creditadoDaVenda(
  tx: TxClient,
  venda: { id: string; status: string; faturaId: string | null; total: Prisma.Decimal },
  ctx: Ctx,
): Promise<{ total: Prisma.Decimal; creditado: Prisma.Decimal }> {
  if (vendaDesfeita(venda.status)) return { total: UM, creditado: UM };
  const { tenantId } = ctx;
  if (venda.faturaId) {
    const fatura = await tx.fatura.findFirstOrThrow({ where: { id: venda.faturaId, tenantId }, select: { total: true } });
    const nc = await tx.notaCredito.aggregate({
      where: { tenantId, faturaOriginalId: venda.faturaId, status: { not: 'CANCELADA' } },
      _sum: { total: true },
    });
    return { total: fatura.total, creditado: nc._sum.total ?? new Prisma.Decimal(0) };
  }
  const devolvido = await tx.devolucao.aggregate({
    where: { tenantId, vendaId: venda.id, status: 'PROCESSADA' },
    _sum: { valorTotal: true },
  });
  return { total: venda.total, creditado: devolvido._sum.valorTotal ?? new Prisma.Decimal(0) };
}

const vendaDesfeita = (status: string) => status === 'CANCELADA' || status === 'DEVOLVIDA';

/**
 * Põe as comissões da venda de acordo com o que resta dela. Chama-se depois de gravar o que a mudou,
 * na mesma tx. Repetir não faz nada: decide pelo acumulado, com as comissões trancadas.
 *
 *  - Venda desfeita (`CANCELADA`/`DEVOLVIDA`) e nada liquidado: cancela a comissão e os acertos.
 *  - Nos outros casos: um acerto pela diferença. Uma nota de crédito total não cancela a comissão,
 *    leva-a a zero — a nota ainda pode ser cancelada, e `CANCELADA` é final.
 */
export async function acertarComissoesDaVendaEmTx(
  tx: TxClient,
  vendaId: string,
  motivo: string,
  ctx: Ctx,
): Promise<void> {
  await trancarComissoesDaVendaEmTx(tx, vendaId, ctx);
  const vivas = await tx.comissao.findMany({
    where: { tenantId: ctx.tenantId, vendaId, status: { not: 'CANCELADA' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  if (vivas.length === 0) return;
  const venda = await tx.venda.findFirstOrThrow({
    where: { id: vendaId, tenantId: ctx.tenantId },
    select: { id: true, status: true, faturaId: true, total: true },
  });
  const { total, creditado } = await creditadoDaVenda(tx, venda, ctx);

  for (const original of vivas.filter((c) => !c.acertoDeId)) {
    const acertos = vivas.filter((c) => c.acertoDeId === original.id);
    if (vendaDesfeita(venda.status) && ![original, ...acertos].some(comissaoLiquidada)) {
      await mudarComissoesEmTx(tx, [original, ...acertos], { status: 'CANCELADA', detalhes: motivo }, 'CANCELAR', ctx);
      continue;
    }
    const valores = calcularAcertoPuro(original, acertos, total, creditado);
    if (!valores) continue;
    const acerto = await tx.comissao.create({
      data: {
        tenantId: ctx.tenantId,
        vendaId,
        vendedorId: original.vendedorId,
        percentualAplicado: original.percentualAplicado,
        ...valores,
        regrasAplicadas: original.regrasAplicadas,
        detalhes: motivo,
        status: comissaoLiquidada(original) ? 'APROVADA' : original.status,
        acertoDeId: original.id,
      },
    });
    await registarAuditoriaEmTx(
      tx,
      { entidade: 'Comissao', entidadeId: acerto.id, accao: 'CREATE', operacao: 'ACERTAR', depois: acerto },
      ctx,
    );
  }
}

/** Muda o estado de comissões já trancadas (pela original) e deixa uma linha no trilho por cada uma. */
export async function mudarComissoesEmTx(
  tx: TxClient,
  comissoes: readonly Comissao[],
  data: Pick<Prisma.ComissaoUpdateManyMutationInput, 'status' | 'pagoEm' | 'detalhes'>,
  operacao: string,
  ctx: Ctx,
): Promise<void> {
  await tx.comissao.updateMany({ where: { tenantId: ctx.tenantId, id: { in: comissoes.map((c) => c.id) } }, data });
  await registarAuditoriaEmTx(
    tx,
    comissoes.map((c) => ({
      entidade: 'Comissao',
      entidadeId: c.id,
      accao: 'UPDATE' as const,
      operacao,
      antes: c,
      depois: { ...c, ...data },
    })),
    ctx,
  );
}

/**
 * #861 — itens de uma venda para o cálculo da comissão, com a categoria REAL de cada produto (antes ia
 * o `produtoId` no lugar da categoria, e uma regra POR_CATEGORIA nunca casava). Uma leitura só.
 */
export async function itensComCategoriaParaComissao(
  tx: Pick<Prisma.TransactionClient, 'produto'>,
  itens: ReadonlyArray<{ produtoId: string; valor: string }>,
  ctx: Ctx,
): Promise<Array<{ categoriaId: string; valor: string }>> {
  const produtos = await tx.produto.findMany({
    where: { tenantId: ctx.tenantId, id: { in: [...new Set(itens.map((i) => i.produtoId))] } },
    select: { id: true, categoriaId: true },
  });
  const categoria = new Map(produtos.map((p) => [p.id, p.categoriaId]));
  return itens.flatMap((i) => {
    const categoriaId = categoria.get(i.produtoId);
    return categoriaId ? [{ categoriaId, valor: i.valor }] : [];
  });
}
