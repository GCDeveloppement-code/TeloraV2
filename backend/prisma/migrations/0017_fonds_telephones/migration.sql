-- Fonds d'écran envoyés par un client pour ses téléphones, un fichier par taille d'écran. Migration additive.
CREATE TABLE "PhoneWallpaper" (
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhoneWallpaper_pkey" PRIMARY KEY ("name")
);

CREATE INDEX "PhoneWallpaper_clientId_idx" ON "PhoneWallpaper"("clientId");

ALTER TABLE "PhoneWallpaper" ADD CONSTRAINT "PhoneWallpaper_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
