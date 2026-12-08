-- #727: versão dos Termos aceite no registo público e a data da aceitação.
ALTER TABLE "Tenant" ADD COLUMN "termosVersao" TEXT,
ADD COLUMN "termosAceitesEm" TIMESTAMP(3);
