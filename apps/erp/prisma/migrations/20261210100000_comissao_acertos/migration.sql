SET lock_timeout = '5s';

-- #751: a comissão acompanha a venda. Só estrutura, sem escrita de dados: as comissões que já existem
-- ficam como originais (`acertoDeId` nulo), fora de qualquer folha (`payrollId` nulo). Que comissões
-- aprovadas foram pagas por folhas antigas não está gravado em lado nenhum, e não se adivinha aqui
-- (docs/handoff/feat-06-payroll.md, secção #751).
--
-- Repetível. O `migrate deploy` corre cada instrução em autocommit (ver 20261209130000_indices_fk): se uma
-- escrita em "Comissao" durar mais de 5 s, falha a meio com 55P03 e ficam as instruções já feitas.
-- Recuperação, sem limpar nada à mão:
--   prisma migrate resolve --rolled-back 20261210100000_comissao_acertos && prisma migrate deploy
ALTER TABLE "Comissao" ADD COLUMN IF NOT EXISTS "acertoDeId" TEXT,
ADD COLUMN IF NOT EXISTS "payrollId" TEXT,
ADD COLUMN IF NOT EXISTS "transitaFolha" BOOLEAN NOT NULL DEFAULT false;

-- Só fazem alguma coisa na repetição: um CONCURRENTLY falhado deixa um índice INVALID com o nome definitivo,
-- que um CREATE … IF NOT EXISTS saltaria. DROP simples: com um DROP INDEX CONCURRENTLY, o Prisma 7.8 manda o
-- ficheiro inteiro numa só transacção e a migração falha (provado numa base descartável).
DROP INDEX IF EXISTS "Comissao_tenantId_payrollId_idx";
DROP INDEX IF EXISTS "Comissao_acertoDeId_idx";

CREATE INDEX CONCURRENTLY "Comissao_tenantId_payrollId_idx" ON "Comissao"("tenantId", "payrollId");
CREATE INDEX CONCURRENTLY "Comissao_acertoDeId_idx" ON "Comissao"("acertoDeId");

-- A coluna nasceu nula: NOT VALID + VALIDATE não segura a tabela durante a verificação.
ALTER TABLE "Comissao" DROP CONSTRAINT IF EXISTS "Comissao_acertoDeId_fkey";
ALTER TABLE "Comissao" ADD CONSTRAINT "Comissao_acertoDeId_fkey" FOREIGN KEY ("acertoDeId") REFERENCES "Comissao"("id") ON DELETE NO ACTION ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Comissao" VALIDATE CONSTRAINT "Comissao_acertoDeId_fkey";
