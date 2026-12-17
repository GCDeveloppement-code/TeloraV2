# RPS Yealink

Quand un poste Yealink est préparé, remplacé ou supprimé dans Telora, il est inscrit ou retiré
automatiquement du RPS (Redirection and Provisioning Service). Au premier démarrage, le poste est
redirigé vers l'adresse de provisioning de son client (`https://prov.appgcd.fr/<clé client>/`).

## Configuration (`.env`, transmis au conteneur par `env_file`)
- `RPS_DOMAINE` : domaine de l'API, sans `https://` (ex. `eu-api.ymcs.yealink.com`).
- `RPS_AccessKey_ID` / `RPS_AccessKey_Secret` : clés créées dans YMCS, Gestion du système, Service API.
- `MCP_RPS_Service_Address` et `MCP_RPS_TOKEN` ne sont pas lus par le backend.
Sans ces variables, l'état du poste affiche « RPS non configuré » et rien n'est envoyé.

## Fonctionnement (API YMCS v2)
- Jeton : `POST /v2/token`, `Authorization: Basic base64(clientId:clientSecret)`, en-têtes `timestamp` (ms) et `nonce`,
  corps `{"grant_type":"client_credentials"}`. Valable 24 h, gardé en mémoire (jamais en base) puis redemandé un peu avant
  l'expiration ou sur un 401. Chaque appel : `Authorization: Bearer <jeton>` + `timestamp` + `nonce`. Code : `backend/src/rps/yealink-rps.client.ts`.
- Enregistrement (idempotent) : `POST /v2/rps/listDevices` filtré par MAC. Déjà chez nous : `PATCH /v2/rps/devices/{id}`
  (`uniqueServerUrl`, `remark`). Sinon `POST /v2/rps/devices` avec `mac` (12 caractères sans séparateur), `sn`,
  `uniqueServerUrl` = adresse du client et `remark` = « Telora <client> ».
- Numéro de série : lu sur le poste (champ `sn` du poste Wazo), saisi dans « Préparer un poste » (obligatoire pour un modèle Yealink)
  ou dans le bloc RPS de la fiche du poste quand il manque. Sans `sn`, Telora tente `POST /v2/rps/addDevicesByMac`
  (permission spéciale à demander à Yealink) ; refusé : état `ERREUR` « Numéro de série requis pour le RPS ».
- Suppression : `listDevices` puis `POST /v2/rps/delDevices` (`deviceIds` = MAC, `deviceIdType` = `mac`).
- Erreurs : `{code, requestId, message}` traduites en français avec le code Yealink (800004 : MAC déjà enregistrée dans un autre
  compte Yealink, 800001 MAC invalide, 800002 numéro de série invalide, 800003 déjà existant, 429 limite de 50 requêtes par seconde).
- Seuls les postes Yealink (marque Wazo ou préfixe MAC, liste `YEALINK_OUI` dans `rps.service.ts`) sont envoyés.
- Un échec ne bloque jamais l'opération sur le poste : état `ERREUR` en base (table `RpsDevice`) et ligne dans l'historique.
- API Telora : `GET /clients/:id/rps/:poste` (état et numéro de série), `POST /clients/:id/rps/:poste/resend`
  (renvoyer, corps facultatif `{sn}` enregistré d'abord sur le poste). Réservé aux comptes GC.
- Aucune clé ni jeton n'est stocké, journalisé ni renvoyé au navigateur.

## Points non confirmés par la documentation Yealink
- Réponse exacte de `addDevicesByMac` sans permission (traitée comme « numéro de série requis »).
- Valeurs acceptées par `deviceIdType` de `delDevices` (seul `mac` figure dans l'exemple).
- Casse et séparateurs de la MAC à l'ajout (on envoie 12 caractères minuscules sans séparateur, comme l'exemple de la doc).
