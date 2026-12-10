SET lock_timeout = '5s';

-- #758 — índice do varredor `/api/cron/despachar-notificacoes` (estado + idade). Numa migração
-- própria por ser CONCURRENTLY: não tranca as escritas de notificações enquanto se constrói.
--
-- Se falhar a meio: `prisma migrate resolve --rolled-back 20261210140100_notificacao_reenvio_indice`
-- e novo `migrate deploy`. O DROP trata do índice INVALID que um CONCURRENTLY interrompido deixa.
DROP INDEX IF EXISTS "Notificacao_estadoEnvio_createdAt_idx";
CREATE INDEX CONCURRENTLY "Notificacao_estadoEnvio_createdAt_idx" ON "Notificacao"("estadoEnvio", "createdAt");
