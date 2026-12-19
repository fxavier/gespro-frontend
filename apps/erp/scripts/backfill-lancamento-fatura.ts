/**
 * Backfill do lançamento contabilístico de facturas emitidas sem ele.
 *
 * As facturas do seed de demonstração nasceram antes de `emitirFatura` passar a
 * gravar `Fatura.lancamentoId`: ficam a bloquear o apuramento do IVA e o fecho
 * do período com `DOCUMENTO_SEM_LANCAMENTO`.
 *
 * Escreve PELO SERVIÇO (`registarLancamentoContabilistico`), nunca por SQL: é o
 * que o `gate-periodo` impõe e é o que resolve o período, tranca-o e numera o
 * lançamento sem lacunas. Corre com `tsx -C react-server` (como o `db:seed`),
 * para que `server-only` resolva para vazio.
 *
 *   npx tsx -C react-server scripts/backfill-lancamento-fatura.ts <tenantSlug> <numero…>
 *
 * Idempotente: uma factura que já tenha `lancamentoId` é saltada. Uma venda POS de sessão
 * POR_SESSAO (partidas diferidas, ADR-0057) também, enquanto a sessão estiver viva (integra-a o
 * fecho); com a sessão FECHADA, lança-se pelas partidas congeladas.
 */
import { prismaBase } from '../src/server/db/client';
import { runWithTenantContext } from '../src/server/db/tenant-extension';
import { registarLancamentoContabilistico } from '../src/server/services/financas/contabilidade.service';
import { construirLancamentoFatura } from '../src/server/services/financas/faturacao.service';

const [slug, ...numeros] = process.argv.slice(2);
if (!slug || numeros.length === 0) {
  console.error('uso: backfill-lancamento-fatura.ts <tenantSlug> <numero…>');
  process.exit(1);
}

async function main() {
  const tenant = await prismaBase.tenant.findFirst({ where: { slug }, select: { id: true } });
  if (!tenant) throw new Error(`Tenant "${slug}" não encontrado`);
  const utilizador = await prismaBase.user.findFirst({
    where: { tenantId: tenant.id, email: `admin@${slug}.mz` },
    select: { id: true },
  });
  if (!utilizador) throw new Error(`Utilizador admin do tenant "${slug}" não encontrado`);

  const ctx = { tenantId: tenant.id, userId: utilizador.id };

  await runWithTenantContext(ctx, async () => {
    for (const numero of numeros) {
      await prismaBase.$transaction(async (tx) => {
        const f = await tx.fatura.findFirst({ where: { numero, tenantId: ctx.tenantId } });
        if (!f) throw new Error(`Factura ${numero} não encontrada`);
        if (f.lancamentoId) {
          console.log(`· ${numero} já tem lançamento (${f.lancamentoId}) — saltado`);
          return;
        }
        // ADR-0057: uma venda POS de sessão POR_SESSAO. Com a sessão viva, quem a integra é o fecho
        // da sessão; com a sessão FECHADA e a factura ainda sem lançamento, lança-se aqui a partir
        // das partidas congeladas (os meios de pagamento reais, não o D 411 de uma factura a crédito).
        const congeladas = await tx.partidaVendaPOSDiferida.findMany({
          where: { tenantId: ctx.tenantId, faturaId: f.id },
          select: { sessaoPOSId: true, contaId: true, tipo: true, valor: true },
          orderBy: { id: 'asc' },
        });
        if (congeladas.length > 0) {
          const sessao = await tx.sessaoPOS.findFirst({
            where: { tenantId: ctx.tenantId, id: congeladas[0].sessaoPOSId },
            select: { status: true },
          });
          if (sessao?.status !== 'FECHADA') {
            console.log(`· ${numero} espera pela integração da sua sessão POS (${sessao?.status}) — feche a sessão; saltado`);
            return;
          }
        }
        const contas = congeladas.length
          ? new Map(
              (
                await tx.contaPGC.findMany({
                  where: { tenantId: ctx.tenantId, id: { in: congeladas.map((p) => p.contaId) } },
                  select: { id: true, codigo: true },
                })
              ).map((c) => [c.id, c.codigo]),
            )
          : new Map<string, string>();

        // A receita creditada é a base tributável: o desconto comercial já a
        // reduziu (`total = subtotal − desconto + IVA`). Passar `subtotal` em
        // bruto desequilibra a partida dobrada em facturas com desconto.
        const base = construirLancamentoFatura({
          id: f.id,
          numero: f.numero,
          total: f.total,
          subtotal: f.subtotal.minus(f.descontoTotal),
          ivaTotal: f.ivaTotal,
          dataEmissao: f.dataEmissao,
        });
        const lancamento = await registarLancamentoContabilistico(
          tx,
          congeladas.length
            ? {
                ...base,
                partidas: congeladas.map((p) => ({
                  contaCodigo: contas.get(p.contaId)!,
                  tipo: p.tipo,
                  valor: p.valor.toFixed(2),
                  historico: `Fatura ${f.numero}`,
                })),
              }
            : base,
          ctx,
        );
        await tx.fatura.update({ where: { id: f.id }, data: { lancamentoId: lancamento.id } });
        console.log(
          `✓ ${numero} → lançamento ${lancamento.numero} (${lancamento.periodoFiscal}), ${f.total} MT`,
        );
      });
    }
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prismaBase.$disconnect());
