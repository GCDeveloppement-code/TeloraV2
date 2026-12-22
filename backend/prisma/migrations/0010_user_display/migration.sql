-- Affichage choisi par chaque compte (page Affichage). Migration additive : une colonne facultative.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "display" JSONB;
