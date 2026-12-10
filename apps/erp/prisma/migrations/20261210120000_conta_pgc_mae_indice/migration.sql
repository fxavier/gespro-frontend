SET lock_timeout = '5s';

-- Apagar uma conta obriga o Postgres a procurar as filhas por "contaMaeId", sem tenantId. Sem índice
-- é um Seq Scan sobre o plano de todos os tenants por cada conta apagada: com 120 tenants de 506
-- contas, apagar as de um tenant levava 3,5 s; com o índice, 0,05 s.
--
-- Se falhar a meio: `prisma migrate resolve --rolled-back 20261210120000_conta_pgc_mae_indice` e novo
-- `migrate deploy`. O DROP trata do índice INVALID que um CONCURRENTLY interrompido deixa.
DROP INDEX IF EXISTS "ContaPGC_contaMaeId_idx";
CREATE INDEX CONCURRENTLY "ContaPGC_contaMaeId_idx" ON "ContaPGC"("contaMaeId");
