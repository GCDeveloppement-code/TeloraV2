-- Réglages généraux de Telora (page Admin). Migration additive : une nouvelle table.
-- Sans ligne pour un réglage, c'est la variable d'environnement ou la valeur d'origine qui s'applique.

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);
