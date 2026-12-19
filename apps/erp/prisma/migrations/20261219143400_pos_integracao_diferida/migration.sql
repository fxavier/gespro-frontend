SET lock_timeout = '5s';
-- ADR-0057 (#334): integração contabilística diferida das vendas POS, por sessão POS.
-- O default IMEDIATA cobre os tenants e as sessões existentes: nenhum muda de comportamento.

-- CreateEnum
CREATE TYPE "IntegracaoVendasPOS" AS ENUM ('IMEDIATA', 'POR_SESSAO');

-- AlterTable
ALTER TABLE "ConfiguracaoFiscal" ADD COLUMN     "integracaoVendasPOS" "IntegracaoVendasPOS" NOT NULL DEFAULT 'IMEDIATA';

-- AlterTable
ALTER TABLE "SessaoPOS" ADD COLUMN     "integracao" "IntegracaoVendasPOS" NOT NULL DEFAULT 'IMEDIATA';

-- CreateTable
CREATE TABLE "PartidaVendaPOSDiferida" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "faturaId" TEXT NOT NULL,
    "sessaoPOSId" TEXT NOT NULL,
    "contaId" TEXT NOT NULL,
    "tipo" "TipoPartida" NOT NULL,
    "valor" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartidaVendaPOSDiferida_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntegracaoSessaoPOS" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sessaoPOSId" TEXT NOT NULL,
    "periodoId" TEXT NOT NULL,
    "lancamentoId" TEXT NOT NULL,
    "numeroDocumentos" INTEGER NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntegracaoSessaoPOS_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartidaVendaPOSDiferida_tenantId_faturaId_idx" ON "PartidaVendaPOSDiferida"("tenantId", "faturaId");

-- CreateIndex
CREATE INDEX "PartidaVendaPOSDiferida_tenantId_sessaoPOSId_idx" ON "PartidaVendaPOSDiferida"("tenantId", "sessaoPOSId");

-- CreateIndex
CREATE INDEX "IntegracaoSessaoPOS_tenantId_lancamentoId_idx" ON "IntegracaoSessaoPOS"("tenantId", "lancamentoId");

-- CreateIndex
CREATE UNIQUE INDEX "IntegracaoSessaoPOS_tenantId_sessaoPOSId_periodoId_key" ON "IntegracaoSessaoPOS"("tenantId", "sessaoPOSId", "periodoId");

