/**
 * Contrato publicado pelo comercial para o caixa (#270): quando a sessão de caixa fecha ou é
 * cancelada, as SessaoPOS ABERTA/SUSPENSA que vivem sobre ela fecham na mesma transacção — senão
 * ficam órfãs e o /pos mostra um terminal onde todas as vendas falham com SESSAO_CAIXA_FECHADA.
 *
 * Integra cada uma (ADR-0057) antes de a marcar FECHADA.
 *
 * Conservador: se alguma delas tiver vendas PENDENTE, recusa tudo com
 * SESSAO_COM_VENDAS_PENDENTES (o mesmo código de `sessaoPOSService.fechar`) e não escreve nada.
 * Corre na tx do chamador (cliente cru) — o tenantId vai explícito em todas as leituras/escritas.
 */
import 'server-only';

import { BusinessRuleError, NotFoundError } from '@/lib/errors';
import type { Ctx, TxClient } from '@/server/services/types';

export async function fecharSessoesPOSDoCaixaEmTx(
  tx: TxClient,
  sessaoCaixaId: string,
  ctx: Ctx,
): Promise<number> {
  // Tranca as sessões POS vivas do caixa: uma venda concorrente não entra entre a verificação e o fecho.
  const vivas = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "SessaoPOS"
    WHERE "tenantId" = ${ctx.tenantId} AND "sessaoCaixaId" = ${sessaoCaixaId}
      AND status IN ('ABERTA', 'SUSPENSA')
    ORDER BY id
    FOR UPDATE`;
  if (vivas.length === 0) return 0;
  const ids = vivas.map((s) => s.id);

  const pendentes = await tx.venda.count({
    where: { tenantId: ctx.tenantId, sessaoPOSId: { in: ids }, status: 'PENDENTE' },
  });
  if (pendentes > 0) {
    throw new BusinessRuleError(
      'SESSAO_COM_VENDAS_PENDENTES',
      `Existem ${pendentes} vendas pendentes nas sessões POS deste caixa. Conclua-as ou anule-as antes de encerrar o caixa.`,
    );
  }

  // ADR-0057 §1, §5: sessão FECHADA ⇔ sessão integrada. Integram aqui, todas de uma vez (as facturas
  // de TODAS trancadas antes do primeiro lançamento), ANTES de o caixa trancar a SessaoCaixa
  // (SessaoPOS → Fatura → período/diário → SessaoCaixa).
  // Import tardio: este módulo entra na composição (`src/server/composicao.ts`), que tem de ficar
  // leve — carregar finanças aqui prendia o cliente Prisma real antes dos `vi.mock` dos unitários.
  const { integrarSessoesPOSEmTx } = await import('@/server/services/financas');
  await integrarSessoesPOSEmTx(tx, ids, ctx);

  const { count } = await tx.sessaoPOS.updateMany({
    where: { tenantId: ctx.tenantId, id: { in: ids }, status: { in: ['ABERTA', 'SUSPENSA'] } },
    data: { status: 'FECHADA', fechadoEm: new Date() },
  });
  return count;
}

/**
 * #730 (ADR-0041 §6): a venda POS volta a verificar, DENTRO da sua tx e antes de gastar número, que
 * a sessão POS está ABERTA e é de quem vende, e que o caixa dela é o do pedido, está ABERTO e é de
 * quem vende. A abertura verificou tudo isto, mas um terminal esquecido noutro separador vende
 * depois do fecho, e um id de sessão alheio contornava o travão do e-mail (spec 21 R4).
 *
 * `FOR SHARE` nas duas, pela ordem SessaoPOS → SessaoCaixa (a do fecho, que as tranca `FOR UPDATE`):
 * vendas concorrentes não se bloqueiam entre si; o fecho espera pela venda, ou a venda pelo fecho e
 * vê-o confirmado.
 */
export async function exigirSessoesDaVendaPOSEmTx(
  tx: TxClient,
  sessaoPOSId: string,
  sessaoCaixaId: string,
  ctx: Ctx,
): Promise<{ integracao: 'IMEDIATA' | 'POR_SESSAO' }> {
  const [pos] = await tx.$queryRaw<
    { status: string; vendedorId: string; sessaoCaixaId: string; integracao: 'IMEDIATA' | 'POR_SESSAO' }[]
  >`
    SELECT status::text AS status, "vendedorId", "sessaoCaixaId", integracao::text AS integracao FROM "SessaoPOS"
    WHERE id = ${sessaoPOSId} AND "tenantId" = ${ctx.tenantId}
    FOR SHARE`;
  if (!pos) throw new NotFoundError('Sessão POS não encontrada');
  if (pos.status !== 'ABERTA') {
    throw new BusinessRuleError(
      'SESSAO_POS_FECHADA',
      'A sessão POS já não está aberta (o caixa pode ter sido fechado). Abra uma sessão nova para continuar a vender.',
    );
  }
  if (pos.vendedorId !== ctx.userId) {
    throw new BusinessRuleError('SESSAO_POS_DE_OUTRO_UTILIZADOR', 'A sessão POS pertence a outro utilizador.');
  }
  if (pos.sessaoCaixaId !== sessaoCaixaId) {
    throw new BusinessRuleError('SESSAO_CAIXA_NAO_CORRESPONDE', 'A sessão de caixa não é a da sessão POS.');
  }

  const [caixa] = await tx.$queryRaw<{ status: string; responsavelId: string }[]>`
    SELECT status::text AS status, "responsavelId" FROM "SessaoCaixa"
    WHERE id = ${sessaoCaixaId} AND "tenantId" = ${ctx.tenantId}
    FOR SHARE`;
  if (!caixa) throw new NotFoundError('Sessão de caixa não encontrada');
  if (caixa.status !== 'ABERTA') {
    throw new BusinessRuleError('SESSAO_CAIXA_FECHADA', 'A sessão de caixa já não está aberta. Abra o caixa para continuar a vender.');
  }
  if (caixa.responsavelId !== ctx.userId) {
    throw new BusinessRuleError(
      'SESSAO_CAIXA_DE_OUTRO_UTILIZADOR',
      'A sessão de caixa pertence a outro utilizador — quem vende presta contas do seu próprio caixa.',
    );
  }
  // ADR-0057 §6: o modo fixado na abertura, lido sob a mesma tranca.
  return { integracao: pos.integracao };
}
