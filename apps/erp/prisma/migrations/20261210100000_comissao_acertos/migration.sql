SET lock_timeout = '5s';

-- #751: a comissão acompanha a venda. Só estrutura, sem escrita de dados: as comissões que já existem
-- ficam como originais (`acertoDeId` nulo), fora de qualquer folha (`payrollId` nulo). Que comissões
-- aprovadas foram pagas por folhas antigas não está gravado em lado nenhum, e não se adivinha aqui
-- (docs/handoff/feat-06-payroll.md, secção #751).
ALTER TABLE "Comissao" ADD COLUMN     "acertoDeId" TEXT,
ADD COLUMN     "payrollId" TEXT,
ADD COLUMN     "transitaFolha" BOOLEAN NOT NULL DEFAULT false;

-- CONCURRENTLY: o `migrate deploy` não abre transacção (ver 20261209130000_indices_fk, incluindo a
-- recuperação se falhar a meio).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Comissao_tenantId_payrollId_idx" ON "Comissao"("tenantId", "payrollId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Comissao_acertoDeId_idx" ON "Comissao"("acertoDeId");

-- A coluna nasceu nula: NOT VALID + VALIDATE não segura a tabela durante a verificação.
ALTER TABLE "Comissao" ADD CONSTRAINT "Comissao_acertoDeId_fkey" FOREIGN KEY ("acertoDeId") REFERENCES "Comissao"("id") ON DELETE NO ACTION ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Comissao" VALIDATE CONSTRAINT "Comissao_acertoDeId_fkey";
