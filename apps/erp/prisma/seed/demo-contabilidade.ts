/**
 * Seed contabilístico do tenant demo — o reflexo das facturas nos livros.
 *
 * O `demo-vendas` cria 104 facturas e nenhuma delas chegava à contabilidade:
 * o balancete abria com sete contas vindas só das contas a pagar, e a receita
 * de 4,5 M MT não existia em lado nenhum. Isto fecha essa lacuna.
 *
 * Entra **pelo contrato do WS D** (`registarLancamentoContabilistico`) e reusa
 * o `construirLancamentoFatura` do próprio serviço de facturação — o mesmo
 * código que corre quando se emite uma factura pela aplicação. Escrever as
 * partidas à mão aqui era mais rápido e garantia que, no dia em que o serviço
 * mudasse de contas, o seed passava a mentir.
 *
 * Duas coisas que o contrato impõe e que valem por si:
 *  - **débitos = créditos**, verificado antes de gravar. Um desequilíbrio
 *    rebenta o seed em vez de produzir um balancete que não fecha.
 *  - **numeração por diário e período fiscal**, com bloqueio de linha. Por isso
 *    isto corre em série: é o mesmo caminho que a aplicação usa.
 *
 * Idempotente: só lança as facturas que ainda não têm lançamento de origem.
 */
import type { PrismaClient } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { runWithTenantContext } from '../../src/server/db/tenant-extension';
import { construirLancamentoFatura } from '../../src/server/services/financas/faturacao.service';
import { registarLancamentoContabilistico } from '../../src/server/services/financas/contabilidade.service';

/** 1.2.1 — Depósitos à ordem. O plano PGC semeado não tem folha de Caixa que
 *  aceite lançamento (`11 Caixa` é conta de agregação), por isso o dinheiro
 *  recebido entra no banco, como já acontece nos pagamentos a fornecedores. */
const PGC_BANCO = '121';
/** 4.1.1 — Clientes c/c. */
const PGC_CLIENTES = '411';

export async function seedDemoContabilidade(
  prisma: PrismaClient,
  tenantId: string,
  adminUserId: string,
): Promise<void> {
  const ctx = { tenantId, userId: adminUserId };

  const faturas = await prisma.fatura.findMany({
    where: { tenantId },
    select: {
      id: true, numero: true, total: true, baseIva: true, ivaTotal: true,
      totalPago: true, dataEmissao: true, dataPagamento: true, status: true, lancamentoId: true,
    },
    orderBy: { dataEmissao: 'asc' },
  });
  if (faturas.length === 0) {
    console.log('[seed:demo-contabilidade] sem facturas — nada a lançar.');
    return;
  }

  // Já lançadas, pelo significado do lançamento: a emissão é o de `construirLancamentoFatura`
  // (origem VENDA, tipo 'Fatura'); recebimento é qualquer um com origem RECEBIMENTO (o deste
  // seed) ou PAGAMENTO (o `registarPagamento` da aplicação, tipo 'Fatura' também).
  const existentes = await prisma.lancamento.findMany({
    where: { tenantId, documentoOrigemId: { in: faturas.map((f) => f.id) } },
    select: { documentoOrigemId: true, documentoOrigemTipo: true, origem: true },
  });
  const emitida = new Set(
    existentes
      .filter((l) => l.origem === 'VENDA' && l.documentoOrigemTipo === 'Fatura')
      .map((l) => l.documentoOrigemId),
  );
  const recebida = new Set(
    existentes
      .filter((l) => l.origem === 'RECEBIMENTO' || l.origem === 'PAGAMENTO')
      .map((l) => l.documentoOrigemId),
  );
  // ADR-0057: a venda POS de uma sessão POR_SESSAO não tem lançamento com o id dela como origem — o
  // agregado da sessão aponta para a SessaoPOS. Emitida é a que tem `lancamentoId` (este seed nunca
  // o escreve) ou partidas congeladas à espera do fecho; o débito dessas partidas é o meio por onde
  // foi recebida, logo também não leva recebimento.
  const diferidas = new Set(
    (
      await prisma.partidaVendaPOSDiferida.findMany({
        where: { tenantId },
        distinct: ['faturaId'],
        select: { faturaId: true },
      })
    ).map((p) => p.faturaId),
  );
  // Abatido por nota de crédito liquidada por COMPENSACAO: entra no `totalPago` sem dinheiro
  // nenhum, logo sem recebimento (o seed comercial compensa NC sobre facturas do funil).
  const compensado = new Map<string, Prisma.Decimal>();
  for (const nc of await prisma.notaCredito.findMany({
    where: { tenantId, status: 'LIQUIDADA', formaLiquidacao: 'COMPENSACAO' },
    select: { faturaOriginalId: true, total: true },
  })) {
    compensado.set(nc.faturaOriginalId, (compensado.get(nc.faturaOriginalId) ?? new Prisma.Decimal(0)).plus(nc.total));
  }
  for (const f of faturas) {
    // Emitida pelo serviço (`lancamentoId` gravado na emissão): o dinheiro dela também passou pela
    // aplicação — Factura-Recibo no próprio lançamento, `registarPagamento` com o seu —, nada a lançar.
    if (f.lancamentoId) {
      emitida.add(f.id);
      recebida.add(f.id);
    }
    if (diferidas.has(f.id)) {
      emitida.add(f.id);
      recebida.add(f.id);
    }
  }

  let emissoes = 0;
  let recebimentos = 0;

  for (const f of faturas) {
    await runWithTenantContext(ctx, async () => {
      if (!emitida.has(f.id)) {
        await prisma.$transaction(async (tx) => {
          await registarLancamentoContabilistico(
            tx,
            construirLancamentoFatura({
              id: f.id,
              numero: f.numero,
              total: f.total,
              // `baseIva` e não `subtotal`: a base tributável já está líquida do
              // desconto comercial, e é ela que soma com o IVA para dar o total.
              // Passar o `subtotal` bruto desequilibrava a partida em todas as
              // facturas com desconto — e o contrato recusaria a gravação.
              subtotal: f.baseIva,
              ivaTotal: f.ivaTotal,
              dataEmissao: f.dataEmissao,
            }),
            ctx,
          );
        });
        emissoes++;
      }

      // Recebimento do cliente das facturas que o funil do seed deu como pagas (o
      // `totalPago` foi escrito sem passar pelo `registarPagamento`, que lança D meio /
      // C 411). Basta UM recebimento já lançado para saltar: se o `totalPago` exceder os
      // recebimentos lançados (pagamentos parciais pela UI sobre um seed antigo), a
      // diferença fica por lançar — não se tenta reconciliar o resto aqui.
      const pago = new Prisma.Decimal(f.totalPago).minus(compensado.get(f.id) ?? 0);
      if (pago.greaterThan(0) && !recebida.has(f.id)) {
        await prisma.$transaction(async (tx) => {
          await registarLancamentoContabilistico(
            tx,
            {
              data: f.dataPagamento ?? f.dataEmissao,
              diarioTipo: 'BANCO',
              origem: 'RECEBIMENTO',
              documentoOrigemId: f.id,
              documentoOrigemTipo: 'Recebimento',
              historico: `Recebimento da factura ${f.numero}`,
              partidas: [
                {
                  contaCodigo: PGC_BANCO,
                  tipo: 'DEBITO',
                  valor: pago.toFixed(2),
                  historico: `Factura ${f.numero} — entrada em depósitos à ordem`,
                },
                {
                  contaCodigo: PGC_CLIENTES,
                  tipo: 'CREDITO',
                  valor: pago.toFixed(2),
                  historico: `Factura ${f.numero} — liquidação de clientes c/c`,
                },
              ],
            },
            ctx,
          );
        });
        recebimentos++;
      }
    });
  }

  console.log(
    `[seed:demo-contabilidade] lançamentos: ${emissoes} emissões, ${recebimentos} recebimentos.`,
  );
}
