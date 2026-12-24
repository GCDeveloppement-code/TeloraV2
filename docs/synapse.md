# Liaison Telora et Synapse

Synapse est le CRM de GC Développement : c'est lui qui connaît les partenaires et
leurs clients. Telora gère leur téléphonie dans Wazo. Ce document décrit ce qui est
déjà en place et ce qu'il reste à brancher.

## Qui possède quoi

| Donnée | Référence | Dans Telora |
|---|---|---|
| Partenaire : nom, couleur | Synapse | `Partner` (copie) |
| Client : nom, ville, numéro principal, partenaire | Synapse | `Client` (copie) |
| Note interne GC | Telora | `Client.internalNote` |
| Tenant Wazo, contexte, postes, utilisateurs, plan d'appel | Wazo, via Telora | jamais dans Synapse |

La clé commune est l'identifiant Synapse : `Partner.synapseId` et `Client.synapseId`,
uniques, facultatifs. Un client créé à la main dans Telora peut recevoir son
identifiant plus tard (bouton « Modifier » de la fiche client).

## Déjà en place

- **Un seul point d'entrée** : `backend/src/clients/directory.service.ts`. L'interface
  l'utilise aujourd'hui, et la synchronisation Synapse devra l'utiliser telle quelle.
  Ses règles s'appliquent donc partout : réservé aux équipes GC, traces dans
  l'historique, numéro vérifié, et aucun tenant Wazo orphelin en cas d'échec.
- **Création rejouable** : `createPartner` et `createClient` avec un `synapseId` déjà
  connu renvoient la fiche existante (`existing: true`) au lieu d'en créer une
  deuxième. Synapse peut donc renvoyer le même message sans risque de doublon.
- **Lien vers Synapse** : sur la fiche client, le bouton « Synapse » ouvre
  `SYNAPSE_CLIENT_URL` (ou l'adresse saisie dans Admin, Liaisons), où `{id}` est remplacé par
  l'identifiant Synapse. Exemple : `https://synapse.exemple.fr/clients/{id}`.
  Sans identifiant ou sans cette variable, le bouton reste grisé.

## Échange avec Synapse

Synapse envoie et relit, **Telora n'appelle jamais Synapse**. Les deux applications
n'ont en commun que les routes ci-dessous : l'une peut être arrêtée, déplacée ou
mise à jour sans l'autre. Une fois Telora revenu, Synapse reprend où elle en était.

| Route | Rôle |
|---|---|
| `GET /api/sync/v1/ping` | Telora répond et la clé est bonne |
| `GET /api/sync/v1/clients` | date de la dernière activité de chaque client relié, hors Synapse |
| `GET /api/sync/v1/clients/<id>` | état du client et ses plans, avec ce qui a été publié dans Telora |
| `PUT /api/sync/v1/clients/<id>` | envoi du client, du partenaire, des plans et des appareils |

Toutes demandent `Authorization: Bearer <SYNAPSE_SYNC_KEY>`. `<id>` est
l'identifiant Synapse du client. Corps de l'envoi :

```
{ "name", "city", "mainNumber"?,
  "partner": { "synapseId", "name", "color"? },
  "sites": [ { "id", "nom", "plan": <données du plan d'appels Synapse>,
               "equipements"?: [ { "mac", "serie"?, "modele"?, "role"? } ] } ],
  "rev"?, "remplacer"? }
```

**Règle de compatibilité** : on peut ajouter un champ ou une route à `v1`, jamais en
retirer ni en changer le sens. Un changement plus profond se fait dans une `v2`
servie à côté de `v1` le temps que Synapse suive.

### Ce que fait un envoi (`backend/src/sync/`)

1. **Partenaire** repris par son identifiant Synapse, ou par son nom s'il a été créé
   à la main (il est alors relié), sinon créé.
2. **Client** créé avec son tenant Wazo, ou mis à jour. Une valeur corrigée dans
   Telora n'est réécrite que si Synapse a changé la sienne depuis.
3. **Plan d'appels** converti (`synapse-plan.ts`) : postes devenus utilisateurs avec
   leur ligne, messageries, groupes, files, SVI, calendriers, numéros entrants et
   lignes directes. Tout arrive dans le **brouillon** : rien n'est en service avant
   « Publier ».
4. **Téléphones** créés pendant la publication avec leur MAC et leur numéro de série,
   puis, juste après (`phone-finisher.ts`) : mot de passe propre, combinés et bases
   DECT, touches programmables, enregistrement RPS. En cas d'échec, Telora
   réessaie seul, puis l'inscrit dans l'historique. Un numéro de série ajouté plus
   tard part au RPS sans attendre une publication.
5. **Multi-site** : tous les sites dans le même tenant. Le site de chaque utilisateur
   est gardé par Telora, pas dans son nom. Un numéro court en double est signalé.
6. **Points à reprendre** : ce que Telora ne sait pas représenter (annonces à
   enregistrer, horaires propres à un numéro, filtre appelant, interrupteur,
   conférence, fax…) est rendu à Synapse et affiché sur la fiche client.

### Synchronisation dans les deux sens

Les réglages communs sont mis à plat, un par un (`vue.ts`), et comparés à ce que
Synapse connaissait déjà (table `SynapseLink`).

- **Synapse vers Telora** : seuls les réglages changés dans Synapse sont écrits dans
  le brouillon. Le reste du brouillon ne bouge pas.
- **Telora vers Synapse** : ce qui a été **publié** est écrit dans le plan de Synapse
  (`projection.ts`), qui garde ses blocs, ses noms et sa mise en page.
- **Changé des deux côtés** : la valeur de Telora est gardée, et Synapse la reçoit une
  fois publiée.
- `rev` est la version lue par Synapse avant d'envoyer. Si Telora a changé depuis, la
  réponse est `409` avec le code `RELIRE`, et Synapse relit avant de recommencer.

Ne reviennent pas dans Synapse : les touches programmables retouchées dans Telora
(Telora les garde), les sons, le retrait d'un téléphone.

### Garde-fous

- Clé de service comparée en temps constant, refus si elle n'est pas configurée,
  route exemptée du contrôle d'origine (pas de cookie), traces au nom « Synapse ».
- Client mis en service directement dans Telora : sa fiche suit Synapse, son plan
  d'appels n'est jamais remplacé.
- Brouillon préparé à la main avant le premier envoi : `409` avec le code `BROUILLON`,
  il n'est remplacé qu'avec `"remplacer": true`.
- Un envoi et une publication du même client ne se croisent jamais (`409`).
- Un écran resté ouvert n'écrase pas ce que Synapse vient d'écrire dans le brouillon.

### Mise en place

1. Telora, Admin, Liaisons : « Générer une clé ».
2. `.env` du serveur Synapse : `TELORA_URL` (adresse de Telora) et `TELORA_SYNC_KEY`
   (cette clé), puis redémarrer le backend de Synapse.

Si Telora change d'adresse, seule la variable `TELORA_URL` est à modifier.

## Pas encore fait

- Annonces : Synapse n'a que leur description ; les fichiers son se déposent dans Telora.
- Suppression : un client supprimé dans Synapse n'efface jamais sa téléphonie.
