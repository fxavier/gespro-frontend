SET lock_timeout = '5s';

-- #752 (ADR-0033 §8.2 e §8.4) — cada fecho de período regista a fotografia do balancete e a correlação.
-- Sem backfill: os períodos já fechados ficam sem linha. O nome das contas à data desse fecho não é
-- recuperável, e uma fotografia tirada hoje passaria por evidência do que não viu.

-- CreateTable
CREATE TABLE "FechoPeriodo" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "periodoId" TEXT NOT NULL,
    "fotografia" JSONB NOT NULL,
    "fechadoEm" TIMESTAMP(3) NOT NULL,
    "fechadoPorId" TEXT NOT NULL,
    "keycloakSub" TEXT NOT NULL,
    "requestId" TEXT,

    CONSTRAINT "FechoPeriodo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FechoPeriodo_periodoId_fechadoEm_idx" ON "FechoPeriodo"("periodoId", "fechadoEm");

-- AddForeignKey
ALTER TABLE "FechoPeriodo" ADD CONSTRAINT "FechoPeriodo_periodoId_fkey" FOREIGN KEY ("periodoId") REFERENCES "PeriodoContabil"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

