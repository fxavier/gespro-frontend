SET lock_timeout = '5s';

-- #710 — número de dependentes do colaborador: escolhe a coluna da tabela de
-- retenção IRPS (EscalaoIRPS.numeroDependentes). Omissão 0 = tabela geral, que é
-- a única carregada hoje — nenhum cálculo existente muda.
ALTER TABLE "Colaborador" ADD COLUMN "numeroDependentes" INTEGER NOT NULL DEFAULT 0;

-- Fora do schema Prisma (não exprime CHECK); o `migrate diff` não o vê nem o remove.
ALTER TABLE "Colaborador"
  ADD CONSTRAINT "Colaborador_numeroDependentes_nao_negativo" CHECK ("numeroDependentes" >= 0);
