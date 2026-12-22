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

## Bouton « Telora » de Synapse

Sur un plan d'appels dont la plateforme est « Wazo (Telora) », Synapse envoie :

```
PUT /api/sync/clients/<identifiant Synapse du client>
Authorization: Bearer <SYNAPSE_SYNC_KEY>
{ "name", "city", "mainNumber"?, "internalNote"?,
  "partner": { "synapseId", "name", "color"? },
  "sites": [ { "id", "nom", "plan": <données du plan d'appels Synapse> } ] }
```

Ce que fait Telora (`backend/src/sync/`) :

1. **Partenaire** repris par son identifiant Synapse, ou par son nom s'il a été créé
   à la main (il est alors relié), sinon créé.
2. **Client** créé avec son tenant Wazo, ou mis à jour (nom, ville, numéro, partenaire).
3. **Plan d'appels** converti en **brouillon** (`synapse-plan.ts`) : postes devenus
   utilisateurs avec leur ligne, téléphones par MAC, messageries, groupes, files,
   SVI, calendriers, numéros entrants et lignes directes (SDA). Rien n'est écrit
   dans la téléphonie : le staging relit dans Telora et clique « Publier ».
   Les téléphones sont créés et rattachés à leur ligne pendant la publication.
4. **Multi-site** : tous les sites dans le même tenant, pour qu'ils s'appellent en
   interne. Le site de chaque utilisateur est gardé par Telora, pas dans son nom.
   Un numéro court en double entre deux sites est écarté et signalé.
5. **Points à reprendre** : tout ce que Telora ne sait pas encore représenter
   (annonces à enregistrer, horaires propres à un numéro, filtre appelant,
   interrupteur, conférence, fax, bloc relié à aucun numéro…) est renvoyé à
   Synapse et affiché sur la fiche client tant que le brouillon n'est pas publié.

Garde-fous : clé de service comparée en temps constant, refus si elle n'est pas
configurée, route exemptée du contrôle d'origine (pas de cookie), traces au nom
« Synapse ». Un client **déjà en service** n'est jamais réécrit : sa fiche suit
Synapse, mais le plan d'appels ne l'est plus, car la publication supprimerait ce
qui n'est pas dans le brouillon.

Réglages : la clé de service se génère dans Admin, Liaisons (à défaut `SYNAPSE_SYNC_KEY` dans
le `.env` de Telora), avec la même valeur dans le `.env` de Synapse et, côté Synapse, l'adresse de Telora.

## Pas encore fait

- Annonces : Synapse n'a que leur description ; les fichiers son se déposent dans Telora.
- Suppression : un client supprimé dans Synapse n'efface jamais sa téléphonie.
- Mise à jour d'un client déjà en service depuis Synapse.
