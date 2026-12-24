-- Liaison Synapse : ce que Synapse connaît de chaque client, pour synchroniser dans les deux sens. Migration additive.
-- CreateTable
CREATE TABLE "SynapseLink" (
    "clientId" TEXT NOT NULL,
    "sites" JSONB NOT NULL,
    "fiche" JSONB NOT NULL,
    "syn" JSONB NOT NULL,
    "pub" JSONB NOT NULL,
    "wait" JSONB,
    "ids" JSONB NOT NULL,
    "keys" JSONB NOT NULL,
    "todo" JSONB,
    "manual" JSONB NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SynapseLink_pkey" PRIMARY KEY ("clientId")
);

-- AddForeignKey
ALTER TABLE "SynapseLink" ADD CONSTRAINT "SynapseLink_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
