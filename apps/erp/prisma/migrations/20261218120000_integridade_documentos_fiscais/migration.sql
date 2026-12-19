SET lock_timeout = '5s';

-- #571 / ADR-0054 — integridade dos documentos fiscais.
--
-- 1. NC e ND passam a ter hash de integridade encadeado por série (como a Factura desde o #336);
--    a ND congela o NUIT do adquirente, que entra no hash. Documentos anteriores ficam a NULL:
--    o verificador conta-os como «sem hash» e a cadeia começa no primeiro documento com hash.
ALTER TABLE "NotaCredito" ADD COLUMN "hashValidacao" TEXT;
ALTER TABLE "NotaDebito" ADD COLUMN "hashValidacao" TEXT;
ALTER TABLE "NotaDebito" ADD COLUMN "nuitCliente" TEXT;

-- 2. Os campos fiscais de um documento emitido não se alteram, nem por SQL directo.
--    A função recebe a lista de colunas protegidas em TG_ARGV e compara OLD/NEW por jsonb
--    (numeric compara por valor: reescrever 10.00 como 10.0 não é alteração).
--    O `hashValidacao` NÃO está protegido: alterá-lo sozinho é apanhado pelo verificador
--    (o hash recalculado deixa de bater), e o oráculo do #336 adultera-o de propósito.
--    DELETE não é recusado: o expurgo de tenants (#42) apaga documentos; o verificador apanha
--    linhas apagadas de um documento que fica.
--    Manutenção legítima (migração de dados) desliga o trigger explicitamente na sua transacção:
--    `ALTER TABLE "Fatura" DISABLE TRIGGER "Fatura_integridade_fiscal"` — e fica no histórico.
CREATE OR REPLACE FUNCTION gespro_recusar_alteracao_fiscal() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  antigo jsonb := to_jsonb(OLD);
  novo   jsonb := to_jsonb(NEW);
  coluna text;
BEGIN
  FOREACH coluna IN ARRAY TG_ARGV LOOP
    IF antigo -> coluna IS DISTINCT FROM novo -> coluna THEN
      RAISE EXCEPTION 'DOCUMENTO_FISCAL_IMUTAVEL: "%"."%" (id %) não se altera depois da emissão; corrige-se por nota de crédito ou de débito (#571)',
        TG_TABLE_NAME, coluna, OLD.id
        USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;

-- Fatura: `moeda` e `clienteId` ficam fora — o seed reatribui facturas órfãs a clientes
-- existentes (`demo-vendas.ts`) e o oráculo do #824 simula facturas antigas em USD. Nenhum dos
-- dois é valor fiscal do documento (o NUIT congelado é que é); a moeda entra no hash e o
-- verificador apanha-a. `dataVencimento` também fica fora (não entra no hash; o E2E 41 vence-a).
CREATE TRIGGER "Fatura_integridade_fiscal"
  BEFORE UPDATE ON "Fatura"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'serieDocumentoId', 'numero', 'nuitCliente',
    'subtotal', 'descontoTotal', 'baseIva', 'ivaTotal', 'total', 'dataEmissao'
  );

CREATE TRIGGER "NotaCredito_integridade_fiscal"
  BEFORE UPDATE ON "NotaCredito"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'serieDocumentoId', 'numero', 'faturaOriginalId', 'motivo', 'moeda',
    'subtotal', 'descontoTotal', 'ivaTotal', 'total', 'dataEmissao'
  );

CREATE TRIGGER "NotaDebito_integridade_fiscal"
  BEFORE UPDATE ON "NotaDebito"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'serieDocumentoId', 'numero', 'clienteId', 'nuitCliente', 'faturaReferenciaId', 'motivo', 'moeda',
    'subtotal', 'descontoTotal', 'ivaTotal', 'total', 'dataEmissao'
  );

CREATE TRIGGER "LinhaFatura_integridade_fiscal"
  BEFORE UPDATE ON "LinhaFatura"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'faturaId', 'descricao', 'quantidade', 'precoUnitario', 'desconto', 'taxaIva',
    'motivoIsencao', 'subtotal', 'ivaItem', 'total', 'ordemLinha'
  );

CREATE TRIGGER "LinhaNotaCredito_integridade_fiscal"
  BEFORE UPDATE ON "LinhaNotaCredito"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'notaCreditoId', 'descricao', 'quantidade', 'precoUnitario', 'desconto', 'taxaIva',
    'motivoIsencao', 'subtotal', 'ivaItem', 'total', 'ordemLinha'
  );

CREATE TRIGGER "LinhaNotaDebito_integridade_fiscal"
  BEFORE UPDATE ON "LinhaNotaDebito"
  FOR EACH ROW EXECUTE FUNCTION gespro_recusar_alteracao_fiscal(
    'tenantId', 'notaDebitoId', 'descricao', 'quantidade', 'precoUnitario', 'desconto', 'taxaIva',
    'motivoIsencao', 'subtotal', 'ivaItem', 'total', 'ordemLinha'
  );
