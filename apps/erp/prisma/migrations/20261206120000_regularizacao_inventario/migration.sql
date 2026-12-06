-- CreateEnum
CREATE TYPE "EstadoRegularizacaoInventario" AS ENUM ('REGULARIZADA', 'ESTORNADA');

-- CreateEnum
CREATE TYPE "OrigemCustoInventario" AS ENUM ('MEDIO_PERIODO', 'DECLARADO');

-- CreateEnum
CREATE TYPE "SistemaInventario" AS ENUM ('NAO_APLICAVEL', 'PERIODICO', 'PERMANENTE');

-- AlterTable
ALTER TABLE "ConfiguracaoFiscal" ADD COLUMN     "sistemaInventario" "SistemaInventario" NOT NULL DEFAULT 'NAO_APLICAVEL';

-- CreateTable
CREATE TABLE "RegularizacaoInventario" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "periodoId" TEXT NOT NULL,
    "versao" INTEGER NOT NULL,
    "estado" "EstadoRegularizacaoInventario" NOT NULL DEFAULT 'REGULARIZADA',
    "inicial" BOOLEAN NOT NULL,
    "lancamentoId" TEXT,
    "valorEi" DECIMAL(18,2) NOT NULL,
    "valorCompras" DECIMAL(18,2) NOT NULL,
    "valorEf" DECIMAL(18,2) NOT NULL,
    "cmv" DECIMAL(18,2) NOT NULL,
    "saldo211Anterior" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "ajusteResultadosTransitados" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "ajusteCusto" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "regularizadoPorId" TEXT NOT NULL,
    "keycloakSub" TEXT NOT NULL,
    "requestId" TEXT,
    "estornadoPorId" TEXT,
    "estornadoEm" TIMESTAMP(3),
    "motivoEstorno" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegularizacaoInventario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinhaRegularizacaoInventario" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "regularizacaoId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "produtoSku" TEXT NOT NULL,
    "produtoNome" TEXT NOT NULL,
    "quantidadeEi" DECIMAL(18,4) NOT NULL,
    "valorEi" DECIMAL(18,2) NOT NULL,
    "quantidadeRecebida" DECIMAL(18,4) NOT NULL,
    "valorRecebido" DECIMAL(18,2) NOT NULL,
    "quantidadeEf" DECIMAL(18,4) NOT NULL,
    "custoUnitario" DECIMAL(18,6) NOT NULL,
    "valorEf" DECIMAL(18,2) NOT NULL,
    "origemCusto" "OrigemCustoInventario",

    CONSTRAINT "LinhaRegularizacaoInventario_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RegularizacaoInventario_tenantId_periodoId_idx" ON "RegularizacaoInventario"("tenantId", "periodoId");

-- CreateIndex
CREATE INDEX "RegularizacaoInventario_tenantId_estado_idx" ON "RegularizacaoInventario"("tenantId", "estado");

-- CreateIndex
CREATE UNIQUE INDEX "RegularizacaoInventario_tenantId_periodoId_versao_key" ON "RegularizacaoInventario"("tenantId", "periodoId", "versao");

-- CreateIndex
CREATE INDEX "LinhaRegularizacaoInventario_tenantId_regularizacaoId_idx" ON "LinhaRegularizacaoInventario"("tenantId", "regularizacaoId");

-- CreateIndex
CREATE INDEX "LinhaRegularizacaoInventario_tenantId_produtoId_idx" ON "LinhaRegularizacaoInventario"("tenantId", "produtoId");

-- AddForeignKey
ALTER TABLE "RegularizacaoInventario" ADD CONSTRAINT "RegularizacaoInventario_periodoId_fkey" FOREIGN KEY ("periodoId") REFERENCES "PeriodoContabil"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinhaRegularizacaoInventario" ADD CONSTRAINT "LinhaRegularizacaoInventario_regularizacaoId_fkey" FOREIGN KEY ("regularizacaoId") REFERENCES "RegularizacaoInventario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------
-- Dados (ADR-0042 §4/§5 + adenda 2026-12-06, #764). Os tenants futuros recebem o mesmo
-- do plano-contas-pgc.json e do rubricas-fluxo-caixa.json via tenant-bootstrap.
-- ---------------------------------------------------------------------------

-- 1. Conta folha 223 Mercadorias em armazém, sob 22 (uuid, como o bootstrap faz às contas PGC).
INSERT INTO "ContaPGC" ("id", "tenantId", "codigo", "nome", "classe", "tipo", "natureza", "nivel",
                        "contaMaeId", "aceitaLancamento", "ativo", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, m."tenantId", '223', 'Mercadorias em armazém', 'CLASSE_2', 'ATIVO', 'DEVEDORA', 3,
       m."id", true, true, now(), now()
FROM "ContaPGC" m
WHERE m."codigo" = '22'
ON CONFLICT ("tenantId", "codigo") DO NOTHING;

-- 2. DFC (I7: toda a conta que aceita lançamento tem rubrica): 223 → OP-03 Variação de inventários.
INSERT INTO "MapeamentoContaFluxo" ("id", "tenantId", "contaId", "rubricaId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, c."tenantId", c."id", r."id", now(), now()
FROM "ContaPGC" c
JOIN "RubricaFluxoCaixa" r
  ON r."tenantId" = c."tenantId" AND r."codigo" = 'OP-03' AND r."deletedAt" IS NULL
WHERE c."codigo" = '223' AND c."aceitaLancamento" AND c."ativo"
ON CONFLICT ("tenantId", "contaId") DO NOTHING;

-- 3. O mapeamento mudou → versão nova PENDING com o instantâneo vivo (ADR-0037 E1, V2), na forma
--    canónica da 22c. Só para tenants com versões cujo último instantâneo ainda não tem a 223.
INSERT INTO "VersaoMapeamentoFluxo" ("id", "tenantId", "numero", "estado", "instantaneo", "createdAt")
SELECT gen_random_uuid()::text, t."id",
  (SELECT max(v."numero") + 1 FROM "VersaoMapeamentoFluxo" v WHERE v."tenantId" = t."id"),
  'PENDING'::"EstadoVersaoMapeamento",
  jsonb_build_object(
    'rubricas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', r."id", 'codigo', r."codigo", 'designacao', r."designacao",
               'atividade', r."atividade", 'sinal', r."sinal", 'ordem', r."ordem",
               'origem', r."origem", 'ativo', r."ativo")
             ORDER BY r."codigo" COLLATE "C", r."id" COLLATE "C")
      FROM "RubricaFluxoCaixa" r WHERE r."tenantId" = t."id" AND r."deletedAt" IS NULL), '[]'::jsonb),
    'mapeamentos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('contaId', m."contaId", 'rubricaId', m."rubricaId")
             ORDER BY m."contaId" COLLATE "C", m."rubricaId" COLLATE "C")
      FROM "MapeamentoContaFluxo" m WHERE m."tenantId" = t."id"), '[]'::jsonb)
  ),
  now()
FROM "Tenant" t
WHERE EXISTS (SELECT 1 FROM "VersaoMapeamentoFluxo" v WHERE v."tenantId" = t."id")
  AND EXISTS (
    SELECT 1 FROM "MapeamentoContaFluxo" m
    JOIN "ContaPGC" c ON c."id" = m."contaId" AND c."codigo" = '223'
    WHERE m."tenantId" = t."id"
      AND NOT EXISTS (
        SELECT 1 FROM "VersaoMapeamentoFluxo" v
        WHERE v."tenantId" = t."id"
          AND v."numero" = (SELECT max(v2."numero") FROM "VersaoMapeamentoFluxo" v2 WHERE v2."tenantId" = t."id")
          AND v."instantaneo"->'mapeamentos' @> jsonb_build_array(jsonb_build_object('contaId', m."contaId"))))
ON CONFLICT ("tenantId", "numero") DO NOTHING;

-- 4. Sistema de inventário: PERIODICO onde já há stock movimentado; os outros ficam NAO_APLICAVEL.
UPDATE "ConfiguracaoFiscal" cf
SET "sistemaInventario" = 'PERIODICO'
WHERE cf."sistemaInventario" = 'NAO_APLICAVEL'
  AND EXISTS (SELECT 1 FROM "MovimentoStock" ms WHERE ms."tenantId" = cf."tenantId");
