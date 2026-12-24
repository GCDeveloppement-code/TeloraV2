-- Espace client personnalisé : design, icônes, nom et blocs choisis par le client, et son logo.
ALTER TABLE "ClientAccess" ADD COLUMN "look" JSONB;

CREATE TABLE "PortalLogo" (
  "accessId" TEXT NOT NULL,
  "data" BYTEA NOT NULL,
  CONSTRAINT "PortalLogo_pkey" PRIMARY KEY ("accessId"),
  CONSTRAINT "PortalLogo_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "ClientAccess"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
