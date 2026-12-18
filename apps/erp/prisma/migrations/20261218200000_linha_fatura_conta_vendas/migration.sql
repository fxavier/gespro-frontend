SET lock_timeout = '5s';

-- #917 (adenda ao ADR-0041 §9) — cada linha de factura guarda a conta 71x que a sua receita
-- creditou na emissão. A nota de crédito estorna nessa conta, não na que o mapeamento
-- família→conta (#333) der no acto da NC.
ALTER TABLE "LinhaFatura" ADD COLUMN "contaVendasCodigo" TEXT;

-- Preenchimento das linhas já emitidas (o trigger do #571 ainda não protege a coluna nova).
-- 1. Factura cujo lançamento de emissão (`Fatura.lancamentoId`, nunca `documentoOrigemId`)
--    credita uma só conta 71x: todas as linhas creditaram essa (é o caso de tudo o que é
--    anterior ao #333 — 711 — e das facturas de uma só família).
UPDATE "LinhaFatura" lf
   SET "contaVendasCodigo" = u.codigo
  FROM (
    SELECT f.id AS "faturaId", min(c.codigo) AS codigo
      FROM "Fatura" f
      JOIN "PartidaLancamento" p ON p."lancamentoId" = f."lancamentoId" AND p."tenantId" = f."tenantId"
                                AND p.tipo = 'CREDITO'
      JOIN "ContaPGC" c ON c.id = p."contaId" AND c.codigo LIKE '71%'
     GROUP BY f.id
    HAVING count(DISTINCT c.codigo) = 1
  ) u
 WHERE lf."faturaId" = u."faturaId";

-- 2. Factura com várias contas 71x (só depois do #333) ou sem lançamento: o lançamento não diz
--    que linha foi para que conta; reproduz-se a regra (família → conta configurada), que é a
--    da emissão enquanto o mapeamento não tiver mudado.
UPDATE "LinhaFatura" lf
   SET "contaVendasCodigo" = c.codigo
  FROM "Produto" pr
  JOIN "ContaVendasCategoria" m ON m."categoriaProdutoId" = pr."categoriaId" AND m."tenantId" = pr."tenantId"
  JOIN "ContaPGC" c ON c.id = m."contaId"
 WHERE lf."contaVendasCodigo" IS NULL
   AND lf."produtoId" = pr.id
   AND pr."tenantId" = lf."tenantId";

-- 3. O resto — linhas sem produto ou de família sem conta — creditou a omissão.
UPDATE "LinhaFatura" SET "contaVendasCodigo" = '711' WHERE "contaVendasCodigo" IS NULL;

-- A conta passa a campo fiscal protegido: não se altera depois da emissão (#571).
DROP TRIGGER "LinhaFatura_integridade_fiscal" ON "LinhaFatura";
CREATE TRIGGER "LinhaFatura_integridade_fiscal"
  BEFORE UPDATE ON "LinhaFatura"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'faturaId', 'descricao', 'quantidade', 'precoUnitario', 'desconto', 'taxaIva',
    'motivoIsencao', 'subtotal', 'ivaItem', 'total', 'ordemLinha', 'contaVendasCodigo'
  );
