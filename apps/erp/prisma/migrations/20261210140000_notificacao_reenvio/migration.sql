SET lock_timeout = '5s';

-- #758 — reenvio de e-mails de notificação. `tentativas` conta as reservas de envio;
-- `proximaTentativaEm` é o fim da reserva (PENDENTE) ou a hora da próxima tentativa (FALHA).
-- Coluna com DEFAULT constante e coluna anulável: só metadados, sem reescrever a tabela.
-- As FALHA anteriores ficam com `proximaTentativaEm` NULL, logo definitivas: não se reenviam
-- avisos antigos por causa desta migração.
ALTER TABLE "Notificacao" ADD COLUMN "tentativas" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "proximaTentativaEm" TIMESTAMP(3);
