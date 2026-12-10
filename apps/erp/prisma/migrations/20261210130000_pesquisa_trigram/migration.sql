SET lock_timeout = '5s';
-- #756 (PERF-09): pesquisa por substring (`contains` + `insensitive` = ILIKE '%x%') nas tabelas
-- que crescem. Sem índice, cada pesquisa lê todas as linhas do tenant.
-- CONCURRENTLY não tranca escritas (o MovimentoStock é o histórico, a maior das tabelas); o
-- `migrate deploy` corre cada migração em autocommit, por isso pode viver aqui.
-- Se falhar a meio: `prisma migrate resolve --rolled-back 20261210130000_pesquisa_trigram` e novo
-- `migrate deploy`. Os DROP tratam do índice INVALID que um CONCURRENTLY interrompido deixa.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

DROP INDEX IF EXISTS "Produto_nome_trgm_idx";
CREATE INDEX CONCURRENTLY "Produto_nome_trgm_idx" ON "Produto" USING GIN ("nome" gin_trgm_ops);

DROP INDEX IF EXISTS "Produto_sku_trgm_idx";
CREATE INDEX CONCURRENTLY "Produto_sku_trgm_idx" ON "Produto" USING GIN ("sku" gin_trgm_ops);

DROP INDEX IF EXISTS "Produto_codigoBarras_trgm_idx";
CREATE INDEX CONCURRENTLY "Produto_codigoBarras_trgm_idx" ON "Produto" USING GIN ("codigoBarras" gin_trgm_ops);

DROP INDEX IF EXISTS "MovimentoStock_motivo_trgm_idx";
CREATE INDEX CONCURRENTLY "MovimentoStock_motivo_trgm_idx" ON "MovimentoStock" USING GIN ("motivo" gin_trgm_ops);
