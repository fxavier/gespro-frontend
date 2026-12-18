SET lock_timeout = '5s';

-- #937 / ADR-0054 (adenda) — o NUIT do emitente fica congelado em cada documento fiscal.
--
-- O hash de FT/FR/NC/ND inclui o NUIT do emitente. Lido de `Tenant.nuit` no acto da verificação,
-- mudar o NUIT do tenant fazia o verificador acusar HASH_DIVERGENTE em todos os documentos anteriores.

-- 1. Coluna nova nas três tabelas.
ALTER TABLE "Fatura" ADD COLUMN "nuitEmitente" TEXT;
ALTER TABLE "NotaCredito" ADD COLUMN "nuitEmitente" TEXT;
ALTER TABLE "NotaDebito" ADD COLUMN "nuitEmitente" TEXT;

-- 2. Preenchimento dos documentos existentes com o NUIT actual do tenant — o que os hashes já
--    gravados usaram, se o NUIT não mudou entretanto (não há produção, ADR-0026 §5). A coluna ainda
--    não consta da lista protegida dos triggers `*_integridade_fiscal`, logo o UPDATE passa sem os
--    desligar; nenhum outro campo protegido é tocado.
UPDATE "Fatura" d SET "nuitEmitente" = t.nuit FROM "Tenant" t WHERE t.id = d."tenantId" AND d."nuitEmitente" IS NULL;
UPDATE "NotaCredito" d SET "nuitEmitente" = t.nuit FROM "Tenant" t WHERE t.id = d."tenantId" AND d."nuitEmitente" IS NULL;
UPDATE "NotaDebito" d SET "nuitEmitente" = t.nuit FROM "Tenant" t WHERE t.id = d."tenantId" AND d."nuitEmitente" IS NULL;

-- 3. Na inserção, um documento sem NUIT do emitente recebe o do tenant nesse instante (seeds,
--    fixtures e qualquer caminho que não o passe). Os serviços de emissão passam-no explicitamente,
--    o mesmo valor que entrou no hash.
CREATE OR REPLACE FUNCTION gespro_congelar_nuit_emitente() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."nuitEmitente" IS NULL THEN
    SELECT t.nuit INTO NEW."nuitEmitente" FROM "Tenant" t WHERE t.id = NEW."tenantId";
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER "Fatura_nuit_emitente" BEFORE INSERT ON "Fatura"
  FOR EACH ROW EXECUTE FUNCTION gespro_congelar_nuit_emitente();
CREATE TRIGGER "NotaCredito_nuit_emitente" BEFORE INSERT ON "NotaCredito"
  FOR EACH ROW EXECUTE FUNCTION gespro_congelar_nuit_emitente();
CREATE TRIGGER "NotaDebito_nuit_emitente" BEFORE INSERT ON "NotaDebito"
  FOR EACH ROW EXECUTE FUNCTION gespro_congelar_nuit_emitente();

-- 4. O NUIT congelado passa a campo fiscal protegido: os triggers de imutabilidade (#571) são
--    recriados com a mesma lista + "nuitEmitente".
DROP TRIGGER "Fatura_integridade_fiscal" ON "Fatura";
CREATE TRIGGER "Fatura_integridade_fiscal"
  BEFORE UPDATE ON "Fatura"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'serieDocumentoId', 'numero', 'nuitCliente', 'nuitEmitente',
    'subtotal', 'descontoTotal', 'baseIva', 'ivaTotal', 'total', 'dataEmissao'
  );

DROP TRIGGER "NotaCredito_integridade_fiscal" ON "NotaCredito";
CREATE TRIGGER "NotaCredito_integridade_fiscal"
  BEFORE UPDATE ON "NotaCredito"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'serieDocumentoId', 'numero', 'faturaOriginalId', 'motivo', 'moeda', 'nuitEmitente',
    'subtotal', 'descontoTotal', 'ivaTotal', 'total', 'dataEmissao'
  );

DROP TRIGGER "NotaDebito_integridade_fiscal" ON "NotaDebito";
CREATE TRIGGER "NotaDebito_integridade_fiscal"
  BEFORE UPDATE ON "NotaDebito"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'serieDocumentoId', 'numero', 'clienteId', 'nuitCliente', 'nuitEmitente', 'faturaReferenciaId', 'motivo', 'moeda',
    'subtotal', 'descontoTotal', 'ivaTotal', 'total', 'dataEmissao'
  );
