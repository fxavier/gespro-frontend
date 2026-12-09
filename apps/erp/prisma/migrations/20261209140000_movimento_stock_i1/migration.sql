SET lock_timeout = '5s';

-- I1 (#712, handoff w8-desempenho D4/Q05–Q07): a listagem de movimentos de stock ordena por
-- (createdAt DESC, id DESC) — o `paginate` acrescenta o id a desempatar — e nenhum índice
-- começava por (tenantId, createdAt). CONCURRENTLY não tranca escritas; o `migrate deploy`
-- corre cada migração em autocommit, por isso pode viver aqui.
-- Se falhar a meio fica um índice INVALID e o IF NOT EXISTS salta-o na repetição:
-- `DROP INDEX CONCURRENTLY "MovimentoStock_tenantId_createdAt_id_idx";` antes de repetir.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MovimentoStock_tenantId_createdAt_id_idx"
  ON "MovimentoStock" ("tenantId", "createdAt", "id");
