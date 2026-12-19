SET lock_timeout = '5s';

-- contract: #945
-- O expand é o #945: desde ele, o único escritor de produção (`emitirDocumentoEmTx`) grava a
-- coluna em todas as linhas, logo a versão anterior continua a inserir sem violar o NOT NULL
-- durante a troca. Os seeds (que não correm em produção) passam a gravá-la neste PR.

-- #949 (seguimento do #917) — `LinhaFatura.contaVendasCodigo` passa a obrigatória.
--
-- Escritores: `emitirDocumentoEmTx` (sempre, pelo `resolverContasVendas`), os seeds
-- (`demo-vendas`, `financas`, o bulk do volume — gravam 711, a conta que o lançamento de
-- emissão deles credita) e a migração `20261218200000_linha_fatura_conta_vendas`, que
-- preencheu todas as linhas então existentes. Ficaram nulas só as linhas que os seeds
-- escreveram DEPOIS dessa migração e antes do #949 — preenchem-se aqui, pela mesma regra.

-- A coluna já é protegida pelo trigger de imutabilidade (#571): desliga-se só para este
-- preenchimento, que vai de NULL a um valor e não toca em mais nenhum campo.
ALTER TABLE "LinhaFatura" DISABLE TRIGGER "LinhaFatura_integridade_fiscal";

-- Estatísticas frescas: com as linhas nulas acabadas de semear e o ANALYZE por correr, o
-- planeador estima zero e faz um ciclo aninhado sobre o Lancamento por factura.
ANALYZE "LinhaFatura";

-- 1. Factura cujo lançamento de emissão credita uma só conta 71x: essa. O de emissão é o de
--    `Fatura.lancamentoId` ou, nas facturas do seed (que não o ligam), o de origem VENDA e
--    tipo 'Fatura' com a factura como documento de origem.
WITH alvo AS (
  SELECT DISTINCT "faturaId" FROM "LinhaFatura" WHERE "contaVendasCodigo" IS NULL
), emissao AS (
  SELECT f.id AS "faturaId", f."lancamentoId"
    FROM "Fatura" f JOIN alvo a ON a."faturaId" = f.id
   WHERE f."lancamentoId" IS NOT NULL
  UNION ALL
  SELECT f.id, l.id
    FROM "Fatura" f
    JOIN alvo a ON a."faturaId" = f.id
    JOIN "Lancamento" l ON l."tenantId" = f."tenantId" AND l."documentoOrigemId" = f.id
                       AND l.origem = 'VENDA' AND l."documentoOrigemTipo" = 'Fatura'
   WHERE f."lancamentoId" IS NULL
), unica AS (
  SELECT e."faturaId", min(c.codigo) AS codigo
    FROM emissao e
    JOIN "PartidaLancamento" p ON p."lancamentoId" = e."lancamentoId" AND p.tipo = 'CREDITO'
    JOIN "ContaPGC" c ON c.id = p."contaId" AND c.codigo LIKE '71%'
   GROUP BY e."faturaId"
  HAVING count(DISTINCT c.codigo) = 1
)
UPDATE "LinhaFatura" lf
   SET "contaVendasCodigo" = u.codigo
  FROM unica u
 WHERE lf."faturaId" = u."faturaId"
   AND lf."contaVendasCodigo" IS NULL;

-- 2. O resto (sem lançamento de emissão, ou com várias contas 71x): nenhum seed configura
--    conta de vendas por família, logo creditaram a omissão.
UPDATE "LinhaFatura" SET "contaVendasCodigo" = '711' WHERE "contaVendasCodigo" IS NULL;

ALTER TABLE "LinhaFatura" ENABLE TRIGGER "LinhaFatura_integridade_fiscal";

ALTER TABLE "LinhaFatura" ALTER COLUMN "contaVendasCodigo" SET NOT NULL;
