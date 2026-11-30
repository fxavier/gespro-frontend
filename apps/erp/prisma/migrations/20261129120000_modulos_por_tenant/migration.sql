-- CreateTable
CREATE TABLE "PlanoModulo" (
    "planoCodigo" TEXT NOT NULL,
    "modulo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlanoModulo_pkey" PRIMARY KEY ("planoCodigo","modulo")
);

-- CreateTable
CREATE TABLE "ModuloTenant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "modulo" TEXT NOT NULL,
    "ligado" BOOLEAN NOT NULL DEFAULT true,
    "primeiraActivacaoEm" TIMESTAMP(3),
    "alteradoPorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModuloTenant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ModuloTenant_tenantId_idx" ON "ModuloTenant"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ModuloTenant_tenantId_modulo_key" ON "ModuloTenant"("tenantId", "modulo");

-- AddForeignKey
ALTER TABLE "PlanoModulo" ADD CONSTRAINT "PlanoModulo_planoCodigo_fkey" FOREIGN KEY ("planoCodigo") REFERENCES "Plano"("codigo") ON DELETE RESTRICT ON UPDATE RESTRICT;

