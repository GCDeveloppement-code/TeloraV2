-- Retour à une version : configuration d'avant chaque publication, publications
-- interrompues gardées elles aussi, points à reprendre notés avec le brouillon.
-- Migration additive.

-- AlterTable
ALTER TABLE "ConfigVersion" ADD COLUMN     "before" JSONB,
ADD COLUMN     "interrupted" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ConfigDraft" ADD COLUMN     "notes" JSONB;
