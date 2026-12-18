/**
 * Regularização das vendas POS anteriores ao ADR-0041 (issues #335 e #753).
 *
 * Antes do ADR-0041 o POS gravava a venda (`CONCLUIDA`, ou `FATURADA` com parte a crédito), baixava o
 * stock e metia o dinheiro na caixa, mas não emitia documento fiscal nem lançava nada: receita e IVA
 * fora da DRE e do apuramento. Ao contrário do #612, aqui não há lançamento antigo a estornar.
 *
 * Por venda, numa só transacção, a emissão que o POS de hoje faz (decisões registadas nas issues):
 *   - documento pela via do POS (`emitirDocumentoVendaEncomendaEmTx` → `emitirDocumentoEmTx`, que
 *     lança D meio de pagamento / C 711 / C 44331 por `construirLancamentoVendaPOS`): Factura-Recibo
 *     se nenhum pagamento é CREDITO, senão Factura com vencimento pelo prazo do cliente; sem cliente,
 *     contra o Consumidor Final (ADR-0041 §2); `Venda.faturaId` ↔ `Fatura.vendaId`;
 *   - data do documento e do lançamento = `Venda.dataVenda`, nunca re-datada: se o período não a
 *     aceita (fechado, IVA apurado) ou se a série já tem um documento de data posterior (#731), a
 *     venda fica BLOQUEADA no relatório para decisão manual;
 *   - caixa, stock, estado da venda e comissões não se tocam — já reflectem a venda desde então.
 *
 * Selecção: `origem POS`, `faturaId` nulo, estado `CONCLUIDA` ou `FATURADA` (as que houve receita; uma
 * venda cancelada ou pendente não se factura). Ficam para decisão manual (BLOQUEADA, nada escrito):
 * factura viva já apontada à venda (`VENDA_JA_COM_DOCUMENTO`), devolução não rejeitada
 * (`VENDA_COM_DEVOLUCAO`), algum lançamento com origem na venda (`VENDA_COM_LANCAMENTO` — facturá-la
 * duplicaria a receita) e qualquer recusa do núcleo da emissão (período, série, pagamentos que não
 * batem com o total…).
 *
 * Sem `exigirEmailConfirmadoParaEmitir`: regularização administrativa, sem sessão (como o #612). O
 * emissor registado é o vendedor da venda (`Venda.vendedorId`).
 *
 * Dry-run: a mesma transacção corre até ao fim e é revertida de propósito — o relatório prevê o que
 * `aplicar` faria (documento, número, ou o motivo da recusa) sem escrever nada.
 */
import 'server-only';

import { Prisma } from '@prisma/client';
import { prismaBase } from '@/server/db/client';
import { runWithTenantContext } from '@/server/db/tenant-extension';
import { AppError, BusinessRuleError } from '@/lib/errors';
import { CLIENTE_CONSUMIDOR_FINAL } from '@/lib/consumidor-final';
import { faturacaoService } from '@/server/services/financas/faturacao.service';
import { emitirDocumentoVendaEncomendaEmTx } from './encomenda.service';

export type DocumentoARegularizarPOS = 'FATURA' | 'FATURA_RECIBO';

export interface VendaPOSPorRegularizar {
  vendaId: string;
  numero: string;
  vendedorId: string;
  /** `Venda.dataVenda` — a data do documento e do lançamento. */
  data: Date;
  total: string;
  documento: DocumentoARegularizarPOS;
}

export interface ResultadoRegularizacaoPOS extends VendaPOSPorRegularizar {
  /** SIMULADA = dry-run sem recusa; SALTADA = regularizada entretanto por outra corrida. */
  estado: 'SIMULADA' | 'REGULARIZADA' | 'BLOQUEADA' | 'SALTADA';
  faturaNumero?: string;
  motivo?: { codigo: string; mensagem: string };
}

/** A consulta da #753: vendas POS `CONCLUIDA`/`FATURADA` sem `faturaId`, pela ordem da data da venda. */
export async function vendasPOSPorRegularizar(tenantId: string): Promise<VendaPOSPorRegularizar[]> {
  const vendas = await prismaBase.venda.findMany({
    where: { tenantId, origem: 'POS', faturaId: null, status: { in: ['CONCLUIDA', 'FATURADA'] } },
    select: {
      id: true,
      numero: true,
      vendedorId: true,
      dataVenda: true,
      total: true,
      pagamentos: { select: { tipo: true } },
    },
    orderBy: [{ dataVenda: 'asc' }, { numero: 'asc' }],
  });
  return vendas.map((v) => ({
    vendaId: v.id,
    numero: v.numero,
    vendedorId: v.vendedorId,
    data: v.dataVenda,
    total: v.total.toFixed(2),
    documento: v.pagamentos.some((p) => p.tipo === 'CREDITO') ? 'FATURA' : 'FATURA_RECIBO',
  }));
}

/** Reverte a transacção do dry-run depois de ela ter corrido inteira. */
class Simulacao extends Error {
  constructor(readonly faturaNumero: string) {
    super('simulação');
  }
}

async function regularizarVendaEmTx(
  tx: Prisma.TransactionClient,
  alvo: VendaPOSPorRegularizar,
  tenantId: string,
): Promise<{ faturaNumero: string } | null> {
  // Tranca a venda (ordem Venda → Fatura → série, como o POS): duas corridas não emitem dois documentos.
  const [trancada] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "Venda"
    WHERE id = ${alvo.vendaId} AND "tenantId" = ${tenantId} AND "faturaId" IS NULL
    FOR UPDATE
  `;
  if (!trancada) return null;

  const venda = await tx.venda.findFirst({
    where: { id: alvo.vendaId, tenantId },
    include: { itens: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }, pagamentos: true },
  });
  if (!venda) return null;
  // O estado que decide é o lido sob a tranca.
  if (venda.origem !== 'POS' || (venda.status !== 'CONCLUIDA' && venda.status !== 'FATURADA')) return null;

  const documento = await tx.fatura.findFirst({
    where: { tenantId, vendaId: venda.id, status: { not: 'CANCELADA' } },
    select: { numero: true },
  });
  if (documento) {
    throw new BusinessRuleError(
      'VENDA_JA_COM_DOCUMENTO',
      `A venda ${venda.numero} já tem o documento ${documento.numero} sem estar ligado na venda. Decisão manual.`,
    );
  }
  const devolucao = await tx.devolucao.findFirst({
    where: { tenantId, vendaId: venda.id, status: { not: 'REJEITADA' } },
    select: { numero: true },
  });
  if (devolucao) {
    throw new BusinessRuleError(
      'VENDA_COM_DEVOLUCAO',
      `A venda ${venda.numero} tem a devolução ${devolucao.numero}. Decisão manual.`,
    );
  }
  const lancamentos = await tx.lancamento.count({ where: { tenantId, documentoOrigemId: venda.id } });
  if (lancamentos > 0) {
    throw new BusinessRuleError(
      'VENDA_COM_LANCAMENTO',
      `A venda ${venda.numero} já tem ${lancamentos} lançamento(s) com origem nela: emitir-lhe documento duplicaria a receita. Decisão manual.`,
    );
  }

  const aCredito = venda.pagamentos.some((p) => p.tipo === 'CREDITO');
  let clienteId = venda.clienteId;
  let diasPagamentoCredito: number | null = null;
  if (aCredito) {
    if (!clienteId) {
      throw new BusinessRuleError(
        'CLIENTE_OBRIGATORIO_CREDITO',
        `A venda ${venda.numero} tem parte a crédito sem cliente identificado. Decisão manual.`,
      );
    }
    const cliente = await tx.cliente.findFirst({ where: { id: clienteId, tenantId }, select: { diasPagamento: true } });
    diasPagamentoCredito = cliente?.diasPagamento ?? 0;
  }
  if (!clienteId) {
    const cf = await tx.cliente.findFirst({
      where: { tenantId, codigo: CLIENTE_CONSUMIDOR_FINAL.codigo },
      select: { id: true },
    });
    if (!cf) {
      throw new BusinessRuleError(
        'CONSUMIDOR_FINAL_INEXISTENTE',
        `O cliente técnico ${CLIENTE_CONSUMIDOR_FINAL.nome} (${CLIENTE_CONSUMIDOR_FINAL.codigo}) não existe nesta empresa.`,
      );
    }
    clienteId = cf.id;
  }

  const fatura = await emitirDocumentoVendaEncomendaEmTx(
    tx,
    faturacaoService,
    {
      vendaId: venda.id,
      clienteId,
      dataVenda: venda.dataVenda,
      diasPagamentoCredito,
      itens: venda.itens,
      pagamentos: venda.pagamentos,
    },
    { tenantId, userId: venda.vendedorId },
  );
  return { faturaNumero: fatura.numero };
}

/**
 * Regulariza (ou, por omissão, simula) as vendas POS sem documento do tenant. Cada venda é
 * independente: uma recusa reverte só a sua transacção e fica no relatório; as outras continuam.
 */
export async function regularizarVendasPOS(
  tenantId: string,
  opcoes: { aplicar: boolean },
): Promise<ResultadoRegularizacaoPOS[]> {
  const alvos = await vendasPOSPorRegularizar(tenantId);
  const resultados: ResultadoRegularizacaoPOS[] = [];

  for (const alvo of alvos) {
    const ctx = { tenantId, userId: alvo.vendedorId };
    try {
      const r = await runWithTenantContext(ctx, () =>
        prismaBase.$transaction(
          async (tx) => {
            const feito = await regularizarVendaEmTx(tx, alvo, tenantId);
            if (feito && !opcoes.aplicar) throw new Simulacao(feito.faturaNumero);
            return feito;
          },
          { timeout: 30_000 },
        ),
      );
      resultados.push(
        r ? { ...alvo, estado: 'REGULARIZADA', faturaNumero: r.faturaNumero } : { ...alvo, estado: 'SALTADA' },
      );
    } catch (e) {
      if (e instanceof Simulacao) {
        resultados.push({ ...alvo, estado: 'SIMULADA', faturaNumero: e.faturaNumero });
        continue;
      }
      const codigo = e instanceof AppError ? e.code : 'ERRO_INESPERADO';
      const mensagem = e instanceof Error ? e.message : String(e);
      resultados.push({ ...alvo, estado: 'BLOQUEADA', motivo: { codigo, mensagem } });
    }
  }
  return resultados;
}
