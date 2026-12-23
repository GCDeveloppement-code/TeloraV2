# Page Admin

Réglages communs à tous les clients, réservés aux équipes GC (`/admin`, lien « Admin » sur l'accueil).

| Partie | Ce qui s'y règle | S'applique à |
| --- | --- | --- |
| Nouveaux clients | plages de numéros internes, appels sortants ouverts | clients créés ensuite |
| Appels | sonnerie, files, destination sans réponse, horaires types, jours fériés | prochaine création chez un client |
| Opérateurs | modèles de trunk, codecs | prochains trunks |
| Postes | serveur de temps, tâche de nuit, délai « Pas rechargé », réglages de départ | tâche et délai : tout de suite ; réglages de départ : clients créés ensuite |
| Codes de service | codes étoile de Wazo | **tous les clients**, tout de suite |
| Serveur téléphonique | sections générales d'Asterisk (transferts, RTP, messagerie, files, conférences, SIP) | **tous les clients**, tout de suite |
| Alertes, Sécurité | seuils d'alerte, durée de connexion, blocage, liens d'accès | tout de suite |
| Liaisons | Synapse, RPS Yealink, salons Discord ([alertes-discord.md](alertes-discord.md)) | tout de suite, avec un code de double authentification |
| État, Journal | lecture seule | |

## Où sont rangées les valeurs

- Réglages de Telora : table `Setting`. Priorité : page Admin, puis variable du `.env`, puis valeur
  d'origine. Ils suivent donc la sauvegarde de la base lors d'une migration.
- Secrets (clés Synapse et RPS, adresses des salons Discord) : chiffrés avec `TELORA_SECRET_KEY`, jamais renvoyés à l'écran ni
  écrits dans le journal.
- Codes de service et serveur : dans Wazo seulement. Telora relit avant d'écrire et ne change que
  ce qui est demandé.
- Restent dans le `.env`, montrés dans « État » : adresses, compte Wazo, clé de chiffrement.

## Garde-fous

- Un enregistrement est refusé si un collègue a changé le même réglage entre-temps.
- Paramètres Asterisk verrouillés : ceux qui lancent une commande ou ouvrent des appels sortants
  (`backend/src/settings/server.catalog.ts`).
- Ports RTP : à ouvrir aussi dans le pare-feu (`deploy/wazo-nat.sh`), sinon les appels sont muets.
- Code de messagerie ou d'interception changé : les touches natives Yealink prennent le nouveau code
  quand elles sont réenregistrées.

## Ajouter un réglage

Une ligne dans `backend/src/settings/catalog.ts` (libellé, bornes, contrôle, valeur d'origine) : l'écran
la dessine tout seul. Le code la lit avec `num()` ou `stored()` de `settings/store.ts`.
