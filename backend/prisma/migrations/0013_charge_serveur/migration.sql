-- Charge du serveur : une ligne par tranche de 10 minutes,
-- puis par heure au bout de 8 jours, gardée 100 jours.
-- data : { mesure: [somme, nombre, maximum] } (src/load/load.rules.ts).
CREATE TABLE "LoadPoint" (
  "at" TIMESTAMP(3) PRIMARY KEY,
  "data" JSONB NOT NULL
);
