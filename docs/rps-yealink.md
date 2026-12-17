# RPS Yealink

Quand un poste Yealink est préparé, remplacé ou supprimé dans Telora, il est inscrit ou retiré
automatiquement du RPS (Redirection and Provisioning Service). Au premier démarrage, le poste est
redirigé vers l'adresse de provisioning de son client (`https://prov.appgcd.fr/<clé client>/`).

## Configuration (`.env`, transmis au conteneur par `env_file`)
- `RPS_DOMAINE` : domaine de l'API, sans `https://` (ex. `eu-api.ymcs.yealink.com`).
- `RPS_AccessKey_ID` / `RPS_AccessKey_Secret` : clés créées dans YMCS, Gestion du système, Service API.
- `MCP_RPS_Service_Address` et `MCP_RPS_TOKEN` ne sont pas lus par le backend.
Sans ces variables, l'état du poste affiche « RPS non configuré » et rien n'est envoyé.

## Fonctionnement
- Appels signés `X-Ca-Key`, `X-Ca-Timestamp` (ms), `X-Ca-Nonce`, `Content-MD5` (corps), `X-Ca-Signature`
  = base64(HMAC-SHA256(secret, `MÉTHODE\nEn-têtes triés Nom:valeur\n…URI[\nrequête triée]`)). Code : `backend/src/rps/yealink-rps.client.ts`.
- Enregistrement : `device/checkMac`, puis `device/delete` si la MAC est déjà chez nous, puis `device/add`
  avec `uniqueServerUrl` = adresse du client. Rejouable sans effet de bord. MAC déjà chez un autre compte : erreur, jamais écrasée.
- Seuls les postes dont la MAC a un préfixe Yealink sont envoyés (liste `YEALINK_OUI` dans `rps.service.ts`).
- Un échec ne bloque jamais l'opération sur le poste : état `ERREUR` en base (table `RpsDevice`) et ligne dans l'historique.
- API Telora : `GET /clients/:id/rps/:poste` (état), `POST /clients/:id/rps/:poste/resend` (renvoyer). Réservé aux comptes GC.
- Aucune clé n'est stockée, journalisée ni renvoyée au navigateur.
