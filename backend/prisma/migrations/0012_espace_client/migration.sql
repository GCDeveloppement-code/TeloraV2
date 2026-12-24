-- Espace client : accès du client final (lien, mot de passe, double authentification), ses sessions et les fermetures qu'il prévoit. Migration additive.
-- CreateTable
CREATE TABLE "ClientAccess" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenEnc" TEXT NOT NULL,
    "passwordHash" TEXT,
    "setupExpiresAt" TIMESTAMP(3) NOT NULL,
    "totpSecretEnc" TEXT,
    "totpEnabled" BOOLEAN NOT NULL DEFAULT false,
    "totpStep" INTEGER,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "perms" JSONB NOT NULL,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "lastLoginAt" TIMESTAMP(3),

    CONSTRAINT "ClientAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClientAccessSession" (
    "id" TEXT NOT NULL,
    "accessId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "mfaPassed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientAccessSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlannedClosure" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "fromDay" TEXT NOT NULL,
    "toDay" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "closureId" TEXT,

    CONSTRAINT "PlannedClosure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccess_clientId_key" ON "ClientAccess"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccess_tokenHash_key" ON "ClientAccess"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "ClientAccessSession_tokenHash_key" ON "ClientAccessSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ClientAccessSession_accessId_idx" ON "ClientAccessSession"("accessId");

-- CreateIndex
CREATE INDEX "PlannedClosure_clientId_idx" ON "PlannedClosure"("clientId");

-- CreateIndex
CREATE INDEX "PlannedClosure_startedAt_fromDay_idx" ON "PlannedClosure"("startedAt", "fromDay");

-- AddForeignKey
ALTER TABLE "ClientAccess" ADD CONSTRAINT "ClientAccess_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientAccessSession" ADD CONSTRAINT "ClientAccessSession_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "ClientAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlannedClosure" ADD CONSTRAINT "PlannedClosure_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

