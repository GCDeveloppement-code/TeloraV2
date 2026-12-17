-- Dernière fois où le poste a redemandé sa configuration (preuve qu'il l'a rechargée)
ALTER TABLE "DeviceSync" ADD COLUMN "lastFetchAt" TIMESTAMP(3);
