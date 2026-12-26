-- Sonnerie Telora « Onde » par défaut pour les prochains clients, aussi quand les réglages
-- de départ des postes ont déjà été enregistrés dans Admin. Une sonnerie déjà choisie reste.
UPDATE "Setting" SET "value" = jsonb_set("value", '{set,y_ring}', '"Telora-Onde.wav"')
WHERE "key" = 'phones.defaults' AND jsonb_typeof("value"->'set') = 'object' AND NOT ("value"->'set' ? 'y_ring');
