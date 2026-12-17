-- État d'enregistrement des postes Yealink dans le RPS (aucun secret stocké)
CREATE TABLE "RpsDevice" (
  "mac" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "lastError" TEXT,
  "syncedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RpsDevice_pkey" PRIMARY KEY ("mac")
);
CREATE INDEX "RpsDevice_clientId_idx" ON "RpsDevice"("clientId");
