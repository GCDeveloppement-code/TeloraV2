-- BETA Locaux : plan des bureaux par site (bâtiment, niveaux, pièces, postes) et plans d'évacuation.
-- Migration additive : deux nouvelles tables, rien n'est modifié ni supprimé.

-- CreateTable
CREATE TABLE "SitePlan" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "siteKey" TEXT NOT NULL,
    "address" TEXT,
    "banKey" TEXT,
    "lng" DOUBLE PRECISION,
    "lat" DOUBLE PRECISION,
    "rnbId" TEXT,
    "bdtopoId" TEXT,
    "footprint" JSONB,
    "heightM" DOUBLE PRECISION,
    "levels" INTEGER NOT NULL DEFAULT 1,
    "data" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "SitePlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanImage" (
    "id" TEXT NOT NULL,
    "sitePlanId" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,

    CONSTRAINT "PlanImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SitePlan_clientId_siteKey_key" ON "SitePlan"("clientId", "siteKey");

-- CreateIndex
CREATE UNIQUE INDEX "PlanImage_sitePlanId_level_key" ON "PlanImage"("sitePlanId", "level");

-- AddForeignKey
ALTER TABLE "SitePlan" ADD CONSTRAINT "SitePlan_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanImage" ADD CONSTRAINT "PlanImage_sitePlanId_fkey" FOREIGN KEY ("sitePlanId") REFERENCES "SitePlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

