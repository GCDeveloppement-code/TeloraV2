-- Dernier envoi de configuration à un poste (envoyé ou échec)
CREATE TABLE "DeviceSync" (
  "deviceId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "err" TEXT,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeviceSync_pkey" PRIMARY KEY ("deviceId")
);
CREATE INDEX "DeviceSync_clientId_idx" ON "DeviceSync"("clientId");
