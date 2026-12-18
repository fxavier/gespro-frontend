SET lock_timeout = '5s';

-- #619 — paridade da nota de débito com a nota de crédito: a ND guarda o estorno do
-- lançamento da emissão (cancelamento) e o lançamento do recebimento (liquidação).
-- FK Lancamento escalares, como as da NC.

-- AlterTable
ALTER TABLE "NotaDebito" ADD COLUMN     "lancamentoEstornoId" TEXT,
ADD COLUMN     "lancamentoLiquidacaoId" TEXT;

-- Backfill (dados): até aqui o estorno só se achava por Lancamento.lancamentoEstornoId
-- (que aponta para o ORIGINAL) e o recebimento por documentoOrigemId + origem PAGAMENTO.

-- Estorno do lançamento da emissão, nas ND canceladas.
UPDATE "NotaDebito" nd
SET "lancamentoEstornoId" = e.id
FROM (
  SELECT DISTINCT ON ("tenantId", "lancamentoEstornoId") id, "tenantId", "lancamentoEstornoId"
  FROM "Lancamento"
  WHERE "lancamentoEstornoId" IS NOT NULL
  ORDER BY "tenantId", "lancamentoEstornoId", "createdAt" ASC
) e
WHERE nd.status = 'CANCELADA'
  AND nd."lancamentoId" IS NOT NULL
  AND nd."lancamentoEstornoId" IS NULL
  AND e."tenantId" = nd."tenantId"
  AND e."lancamentoEstornoId" = nd."lancamentoId";

-- Lançamento do recebimento, nas ND liquidadas (o primeiro, se houver mais do que um).
UPDATE "NotaDebito" nd
SET "lancamentoLiquidacaoId" = r.id
FROM (
  SELECT DISTINCT ON ("tenantId", "documentoOrigemId") id, "tenantId", "documentoOrigemId"
  FROM "Lancamento"
  WHERE origem = 'PAGAMENTO' AND "documentoOrigemTipo" = 'NotaDebito'
  ORDER BY "tenantId", "documentoOrigemId", "createdAt" ASC
) r
WHERE nd.status = 'LIQUIDADA'
  AND nd."lancamentoLiquidacaoId" IS NULL
  AND r."tenantId" = nd."tenantId"
  AND r."documentoOrigemId" = nd.id;
