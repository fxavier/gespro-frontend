SET lock_timeout = '5s';

-- #750, ADR-0017 §3: chave do objecto e remoção lógica nos documentos de colaborador.
ALTER TABLE "DocumentoColaborador" ADD COLUMN "storageKey" TEXT,
ADD COLUMN "deletedAt" TIMESTAMP(3);

-- A regra de `urlRefParaKey` (lib/storage/objeto/key.ts): `gestpro-storage:{key}` dá a key, http(s)
-- dá nulo e uma key crua dá a própria. As keys da aplicação começam todas por `tenant/`; qualquer
-- outro texto não é uma referência ao armazenamento e fica nulo.
UPDATE "DocumentoColaborador"
SET "storageKey" = regexp_replace("url", '^gestpro-storage:', '')
WHERE "url" LIKE 'gestpro-storage:tenant/%' OR "url" LIKE 'tenant/%';
