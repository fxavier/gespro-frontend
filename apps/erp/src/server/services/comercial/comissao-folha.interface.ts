/**
 * Contrato publicado do comercial para a folha salarial (#751): que comissões entram na folha de um mês
 * e o que lhes acontece quando a folha é processada, paga ou cancelada.
 *
 *  - calcular (folha PENDENTE): só lê. Nada fica reservado.
 *  - processar: com as comissões trancadas, confirma que o valor calculado ainda é o devido e liga-as ao
 *    recibo (`payrollId`). A partir daqui a comissão está LIQUIDADA: não se cancela nem se paga à mão,
 *    e o que a venda perder depois é um acerto na folha seguinte.
 *  - pagar: `PAGA`, com a data do pagamento da folha. Cancelar a folha: volta a ficar por liquidar.
 *
 * Saldo negativo: os acertos só abatem comissões, nunca o salário. Se os acertos de um vendedor excedem
 * as comissões do mês, a folha leva 0 e todas as linhas transitam inteiras (`transitaFolha`).
 *
 * Trancas: FolhaPagamento → Comissao → diário → caixa. A folha nunca tranca vendas nem cria comissões.
 *
 * Só recebe o `tx`, e vive num `*.interface.ts` para o payroll não carregar a composição do comercial.
 */
import 'server-only';

import { Prisma, type Comissao } from '@prisma/client';
import { registarAuditoriaEmTx } from '@/server/db/auditoria-em-tx';
import { BusinessRuleError } from '@/lib/errors';
import type { Ctx, TxClient } from '@/server/services/types';

const ZERO = new Prisma.Decimal(0);

/** Mês da folha: `inicio` incluído, `fim` excluído. */
export interface PeriodoFolha {
  inicio: Date;
  fim: Date;
}

/** Já foi paga, ou está num recibo processado. */
export function comissaoLiquidada(c: Pick<Comissao, 'status' | 'payrollId'>): boolean {
  return c.status === 'PAGA' || c.payrollId !== null;
}

function lerComissoesDaFolha(tx: TxClient, vendedorIds: string[], { inicio, fim }: PeriodoFolha, ctx: Ctx) {
  const originalDoMes: Prisma.ComissaoWhereInput = {
    OR: [{ createdAt: { gte: inicio, lt: fim } }, { transitaFolha: true, createdAt: { lt: fim } }],
  };
  return tx.comissao.findMany({
    where: {
      tenantId: ctx.tenantId,
      vendedorId: { in: vendedorIds },
      status: 'APROVADA',
      payrollId: null,
      OR: [
        { acertoDeId: null, ...originalDoMes },
        // Original por liquidar: o acerto vai na folha dela, seja qual for a data dele.
        { acertoDe: { status: 'APROVADA', payrollId: null, ...originalDoMes } },
        // Original liquidada: o acerto entra na primeira folha por processar.
        { createdAt: { lt: fim }, acertoDe: { OR: [{ status: 'PAGA' }, { payrollId: { not: null } }] } },
      ],
    },
    orderBy: { id: 'asc' },
  });
}

function saldoPorVendedor(comissoes: ReadonlyArray<Pick<Comissao, 'vendedorId' | 'valorComissao'>>) {
  const saldos = new Map<string, Prisma.Decimal>();
  for (const c of comissoes) saldos.set(c.vendedorId, (saldos.get(c.vendedorId) ?? ZERO).plus(c.valorComissao));
  return saldos;
}

/** Comissões a pagar na folha do mês, por vendedor (`User.id`). Nunca negativo. */
export async function comissoesDaFolhaEmTx(
  tx: TxClient,
  vendedorIds: string[],
  periodo: PeriodoFolha,
  ctx: Ctx,
): Promise<Map<string, Prisma.Decimal>> {
  const saldos = saldoPorVendedor(await lerComissoesDaFolha(tx, vendedorIds, periodo, ctx));
  return new Map([...saldos].map(([id, saldo]) => [id, Prisma.Decimal.max(saldo, ZERO)]));
}

/** Tranca, por ordem de id, as comissões indicadas e as originais dos acertos. */
async function trancarFamilias(tx: TxClient, comissoes: ReadonlyArray<Pick<Comissao, 'id' | 'acertoDeId'>>, ctx: Ctx) {
  const ids = [...new Set(comissoes.flatMap((c) => (c.acertoDeId ? [c.id, c.acertoDeId] : [c.id])))];
  if (ids.length === 0) return;
  await tx.$queryRaw`
    SELECT id FROM "Comissao" WHERE "tenantId" = ${ctx.tenantId} AND id = ANY(${ids}) ORDER BY id FOR UPDATE`;
}

const comissoesAlteradas = () =>
  new BusinessRuleError(
    'COMISSOES_ALTERADAS',
    'As comissões mudaram desde que a folha foi calculada (aprovação, pagamento, anulação ou devolução). ' +
      'Processe de novo a folha do mês para a recalcular e confirme os valores.',
  );

/**
 * Liga as comissões aos recibos que as pagam. Recusa (`COMISSOES_ALTERADAS`) se o valor calculado de
 * algum recibo já não é o devido — a folha nunca lança uma comissão entretanto cancelada.
 */
export async function incluirComissoesNaFolhaEmTx(
  tx: TxClient,
  recibos: ReadonlyArray<{ payrollId: string; vendedorId: string | null; comissoes: Prisma.Decimal }>,
  periodo: PeriodoFolha,
  ctx: Ctx,
): Promise<void> {
  const vendedorIds = recibos.flatMap((r) => r.vendedorId ?? []);
  await trancarFamilias(tx, await lerComissoesDaFolha(tx, vendedorIds, periodo, ctx), ctx);
  // Relidas depois da tranca: é esta leitura que decide.
  const comissoes = await lerComissoesDaFolha(tx, vendedorIds, periodo, ctx);
  const saldos = saldoPorVendedor(comissoes);

  for (const r of recibos) {
    const saldo = (r.vendedorId && saldos.get(r.vendedorId)) || ZERO;
    if (!Prisma.Decimal.max(saldo, ZERO).equals(r.comissoes)) throw comissoesAlteradas();
    const doRecibo = comissoes.filter((c) => c.vendedorId === r.vendedorId);
    if (doRecibo.length === 0) continue;
    await mudarNaFolha(
      tx,
      doRecibo,
      saldo.isNegative() ? { transitaFolha: true } : { payrollId: r.payrollId },
      saldo.isNegative() ? 'TRANSITAR_FOLHA' : 'INCLUIR_FOLHA',
      ctx,
    );
  }
}

/** A folha foi paga: as comissões dos seus recibos ficam `PAGA`. */
export async function pagarComissoesDaFolhaEmTx(
  tx: TxClient,
  payrollIds: string[],
  pagoEm: Date,
  ctx: Ctx,
): Promise<void> {
  await mudarNaFolha(tx, await trancarDosRecibos(tx, payrollIds, ctx), { status: 'PAGA', pagoEm }, 'PAGAR_FOLHA', ctx);
}

/** A folha processada foi cancelada: as comissões voltam a ficar por liquidar. */
export async function libertarComissoesDaFolhaEmTx(tx: TxClient, payrollIds: string[], ctx: Ctx): Promise<void> {
  await mudarNaFolha(tx, await trancarDosRecibos(tx, payrollIds, ctx), { payrollId: null }, 'LIBERTAR_FOLHA', ctx);
}

/** As comissões ligadas aos recibos, trancadas. A folha, trancada pelo chamador, impede que mudem de recibo. */
async function trancarDosRecibos(tx: TxClient, payrollIds: string[], ctx: Ctx): Promise<Comissao[]> {
  const comissoes = await tx.comissao.findMany({
    where: { tenantId: ctx.tenantId, payrollId: { in: payrollIds }, status: 'APROVADA' },
    orderBy: { id: 'asc' },
  });
  await trancarFamilias(tx, comissoes, ctx);
  return comissoes;
}

async function mudarNaFolha(
  tx: TxClient,
  comissoes: readonly Comissao[],
  data: { payrollId?: string | null; transitaFolha?: boolean; status?: 'PAGA'; pagoEm?: Date },
  operacao: string,
  ctx: Ctx,
): Promise<void> {
  if (comissoes.length === 0) return;
  // O WHERE repete o estado lido: uma linha aprovada entre a tranca e a releitura não está trancada.
  const porLiquidar = comissoes[0].payrollId === null;
  const { count } = await tx.comissao.updateMany({
    where: {
      tenantId: ctx.tenantId,
      id: { in: comissoes.map((c) => c.id) },
      status: 'APROVADA',
      payrollId: porLiquidar ? null : { not: null },
    },
    data,
  });
  if (count !== comissoes.length) throw comissoesAlteradas();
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
