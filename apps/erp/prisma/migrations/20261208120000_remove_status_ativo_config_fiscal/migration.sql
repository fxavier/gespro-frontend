-- #725: o estado do tenant tem um dono, `Tenant.deletedAt` (arbitrado por `estadoDeAcesso()`).
-- A cópia em `ConfiguracaoFiscal` deixou de ser lida e escrita.
ALTER TABLE "ConfiguracaoFiscal" DROP COLUMN "statusAtivo";
