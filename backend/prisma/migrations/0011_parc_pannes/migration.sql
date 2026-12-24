-- Vue du parc : depuis quand un poste ne répond plus. Une ligne par poste en panne, effacée à son retour.
CREATE TABLE "PosteDown" (
  "deviceId" TEXT PRIMARY KEY,
  "clientId" TEXT NOT NULL,
  "since" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "exact" BOOLEAN NOT NULL DEFAULT false
);
