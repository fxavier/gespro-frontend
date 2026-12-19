/**
 * Documentos de venda POS à espera da integração da sua sessão (ADR-0057 §4).
 *
 * Uma factura com `lancamentoId` nulo E com `PartidaVendaPOSDiferida` é uma venda de uma sessão POS
 * em modo POR_SESSAO que ainda não fechou: o impedimento é `VENDAS_POS_POR_INTEGRAR`, e a acção é
 * «fechar a sessão». Sem partidas diferidas, continua a ser `DOCUMENTO_SEM_LANCAMENTO` (defeito). A
 * união dos dois é o conjunto de sempre.
 *
 * Módulo sem dependências de serviços: lido pelo `fecharPeriodo` (contabilidade) e pelo apuramento
 * do IVA, que não podem importar `integracao-pos` (que importa a contabilidade).
 */
import 'server-only';
import { Prisma } from '@prisma/client';

/** Sessão POS com documentos por integrar — o detalhe do impedimento. */
export interface SessaoPOSPorIntegrar {
  id: string;
  abertoEm: Date;
  vendedorId: string;
  vendedorNome: string | null;
  sessaoCaixaId: string;
}

type Janela = { gte: Date; lte: Date };

/**
 * Quantas facturas do intervalo têm partidas diferidas e não têm lançamento: `total`, e `emitidas`
 * (as que, sem partidas diferidas, contariam para `DOCUMENTO_SEM_LANCAMENTO`). Contagem no SQL, não
 * uma lista de ids: o número de vendas de uma sessão não tem tecto.
 */
export async function faturasPOSPorIntegrarEmTx(
  tx: Prisma.TransactionClient,
  tenantId: string,
  janela: Janela | undefined,
): Promise<{ total: number; emitidas: number }> {
  const filtroData = janela
    ? Prisma.sql`AND f."dataEmissao" >= ${janela.gte} AND f."dataEmissao" <= ${janela.lte}`
    : Prisma.empty;
  const [linha] = await tx.$queryRaw<{ total: number; emitidas: number }[]>`
    SELECT count(*)::int AS total,
      (count(*) FILTER (WHERE f.status::text IN ('EMITIDA', 'PAGA', 'PARCIALMENTE_PAGA', 'VENCIDA')))::int AS emitidas
    FROM "Fatura" f
    WHERE f."tenantId" = ${tenantId} AND f."lancamentoId" IS NULL ${filtroData}
      AND EXISTS (
        SELECT 1 FROM "PartidaVendaPOSDiferida" p WHERE p."faturaId" = f.id AND p."tenantId" = f."tenantId"
      )`;
  return { total: linha?.total ?? 0, emitidas: linha?.emitidas ?? 0 };
}

/** As sessões POS dessas facturas, pela ordem de abertura. */
export async function sessoesPOSPorIntegrarEmTx(
  tx: Prisma.TransactionClient,
  tenantId: string,
  janela: Janela | undefined,
): Promise<SessaoPOSPorIntegrar[]> {
  const filtroData = janela
    ? Prisma.sql`AND f."dataEmissao" >= ${janela.gte} AND f."dataEmissao" <= ${janela.lte}`
    : Prisma.empty;
  return tx.$queryRaw<SessaoPOSPorIntegrar[]>`
    SELECT s.id, s."abertoEm", s."vendedorId", u.nome AS "vendedorNome", s."sessaoCaixaId"
    FROM "SessaoPOS" s
    LEFT JOIN "User" u ON u.id = s."vendedorId" AND u."tenantId" = s."tenantId"
    WHERE s."tenantId" = ${tenantId} AND s.id IN (
      SELECT p."sessaoPOSId" FROM "PartidaVendaPOSDiferida" p
      JOIN "Fatura" f ON f.id = p."faturaId" AND f."tenantId" = p."tenantId"
      WHERE p."tenantId" = ${tenantId} AND f."lancamentoId" IS NULL ${filtroData}
    )
    ORDER BY s."abertoEm" ASC, s.id ASC`;
}
