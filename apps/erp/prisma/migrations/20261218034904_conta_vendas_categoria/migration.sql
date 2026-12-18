SET lock_timeout = '5s';

-- #333 — conta de vendas (grupo 71) por família de produtos. A omissão (711) é a AUSÊNCIA de
-- linha: os tenants existentes não precisam de INSERT nenhum e continuam a creditar 711.

-- CreateTable
CREATE TABLE "ContaVendasCategoria" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "categoriaProdutoId" TEXT NOT NULL,
    "contaId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContaVendasCategoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContaVendasCategoria_tenantId_categoriaProdutoId_key" ON "ContaVendasCategoria"("tenantId", "categoriaProdutoId");
