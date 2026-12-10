SET lock_timeout = '5s';
-- #756 (PERF-09): pesquisa por substring (`contains` + `insensitive` = ILIKE '%x%') nas tabelas
-- que crescem. Sem índice, cada pesquisa lê todas as linhas do tenant.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- CreateIndex
CREATE INDEX "Produto_nome_trgm_idx" ON "Produto" USING GIN ("nome" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Produto_sku_trgm_idx" ON "Produto" USING GIN ("sku" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "Produto_codigoBarras_trgm_idx" ON "Produto" USING GIN ("codigoBarras" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "MovimentoStock_motivo_trgm_idx" ON "MovimentoStock" USING GIN ("motivo" gin_trgm_ops);
