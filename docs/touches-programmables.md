# Touches programmables (Exploitation > Touches)

L'écran dessine le poste comme un vrai Yealink, Grandstream ou Fanvil : des
touches numérotées de part et d'autre de l'écran, par pages de 12 (6 à gauche,
6 à droite). On y programme tous les types de touches que Wazo sait gérer.

- Aucune phrase d'aide affichée en permanence : les explications sont derrière
  une petite icône « ? » (survol, focus ou clic).
- Cliquer une touche ouvre l'inspecteur à droite : type de touche (tuiles avec
  icône), options du type, libellé affiché sur le poste, supervision (voyant).
- Glisser une touche sur une autre position la déplace ; sur une touche déjà
  programmée, les deux échangent leur place. Glisser au-dessus d'un point de
  page change de page.
- « Ajouter les collègues » met une touche de supervision par collègue sur les
  touches libres. Règle métier gardée : jamais de touche vers le poste lui-même
  (ni en automatique, ni à la main : le serveur refuse).
- Une seule vue : tous les types de touches sont proposés d'office (plus de mode expert).
- Le téléphone dessiné suit le modèle du poste (catalogue `MODELS` dans
  `funckeys.catalog.ts` : Yealink T2x à T5x, Grandstream GRP et GXP, Fanvil X) :
  touches de chaque côté de l'écran, colonne unique ou écran tactile, nombre de pages.
  Les valeurs sont à valider sur de vrais postes.
- Combiné sans fil Yealink (W-series, DECT) : aucune touche, le serveur refuse d'en
  écrire. « Ajouter les collègues » met nom et numéro dans l'annuaire « Collègues »
  (touche Annuaire des postes), sans doublon.
- Types natifs (Yealink de bureau) : renvoi immédiat (type 2), transfert (3), ne pas
  déranger (5), messagerie (12), parking (10), interception de groupe (23), numéro
  rapide sans voyant (13). Telora écrit `linekey.N.*` dans `X_telora_linekeys` de la
  configuration du poste (ajoutée en fin de fichier par `deploy/wazo-yealink-templates.sh`)
  puis resynchronise le poste ; l'écran affiche l'état d'envoi. Les codes de fonction
  Wazo restent pour le reste (renvoi si occupé ou sans réponse, supervision...).
  Grandstream et Fanvil gardent les codes Wazo pour l'instant.
- Chaque écriture part tout de suite dans Wazo (pas de brouillon) et est tracée
  dans le journal : « Touche ajoutée », « Touche modifiée », « Touche
  supprimée », « Touche déplacée », « Touches échangées », avec l'avant et
  l'après.

## API Telora

| Route | Rôle | Wazo |
| --- | --- | --- |
| `GET /api/clients/:id/funckeys?user=<uuid>` | Postes du client, touches du poste choisi, listes de choix (collègues, groupes, files, salles, interphones, parkings, agents, filtrages) | `GET /users/{uuid}/funckeys` et les listes `confd` du tenant |
| `PUT /api/clients/:id/funckeys/:user/:pos` | Ajouter ou modifier une touche | `PUT /users/{uuid}/funckeys/{position}` |
| `DELETE /api/clients/:id/funckeys/:user/:pos` | Supprimer une touche | `DELETE /users/{uuid}/funckeys/{position}` |
| `POST /api/clients/:id/funckeys/:user/move` `{from, to}` | Déplacer ou échanger | `PUT /users/{uuid}/funckeys` (toutes les touches propres au poste d'un coup) |
| `POST /api/clients/:id/funckeys/:user/blf` | Ajouter les collègues | `PUT /users/{uuid}/funckeys/{position}` par collègue, `DELETE` des touches vers soi |

Le déplacement passe par le `PUT` global parce que Wazo refuse deux touches
identiques sur un même poste : déplacer touche par touche créerait un doublon
temporaire et échouerait.

## Correspondance Telora et Wazo

| Tuile Telora | `destination.type` | Champs envoyés | Voyant possible |
| --- | --- | --- | --- |
| Collègue | `user` | `user_id` | oui |
| Numéro rapide | `custom` | `exten` | oui |
| Groupe | `group` | `group_id` | non |
| File d'attente | `queue` | `queue_id` | non |
| Conférence | `conference` | `conference_id` | oui |
| Interphone | `paging` | `paging_id` | non |
| Renvoi | `forward` | `forward` (`unconditional`, `busy`, `noanswer`), `exten` facultatif | oui |
| Ne pas déranger | `service` | `service: enablednd` | oui |
| Messagerie | `service` | `service: vmusermsg` | non |
| Autre service | `service` | `service` parmi `enablevm`, `vmuserpurge`, `fwdundoall`, `incallfilter`, `callrecord`, `pickup`, `directoryaccess`, `phonestatus`, `recsnd` | `enablevm`, `incallfilter`, `callrecord` seulement |
| Transfert | `transfer` | `transfer` (`blind` direct, `attended` supervisé) | non |
| Parking | `parking` | `parking_lot_id` (le parking doit avoir un numéro) | non |
| Place de parking | `park_position` | `parking_lot_id`, `position` (dans la plage du parking) | oui |
| Enregistrer | `onlinerec` | aucun | non |
| Entrer / sortir d'un groupe | `groupmember` | `group_id`, `action` (`join`, `leave`, `toggle`) | oui |
| Agent | `agent` | `agent_id`, `action` (`login`, `logout`, `toggle`) | oui |
| Filtrage d'appels | `bsfilter` | `filter_member_id` (membre secrétaire d'un filtrage où figure la personne) | oui |

La colonne « voyant » reprend la règle de wazo-confd (`_adjust_blfs`) : pour les
autres types, Wazo coupe la supervision de lui-même ; Telora ne la propose donc pas.

Les touches héritées d'un modèle de touches partagé (`inherited: true`) sont
affichées avec un cadenas : elles ne se suppriment ni ne se déplacent depuis le
poste. Les enregistrer depuis le poste crée une touche propre à ce poste à la même
position, qui remplace celle du modèle pour ce poste seulement.

## Contrôles côté serveur

La téléphonie est très ciblée par la fraude : rien de ce qu'envoie le navigateur
n'est transmis tel quel à Wazo.

- Formulaire fermé (`FunckeyDto`, class-validator, champs inconnus refusés) :
  `type` dans la liste ci-dessus, `action` dans les valeurs prévues, `target` et
  `position` entiers, `label` de 40 caractères au plus.
- La destination est reconstruite champ par champ selon le type
  (`funckeys.catalog.ts`) : un champ d'un autre type est ignoré, une action qui ne
  va pas avec le type est refusée.
- Chaque objet visé (collègue, groupe, file, salle, interphone, parking, agent,
  filtrage) doit figurer dans les listes lues dans Wazo avec l'en-tête du client :
  impossible de viser l'objet d'un autre client. Le poste lui-même doit appartenir
  au client.
- Numéros : chiffres, `*` et `+` en tête, 20 caractères au plus (plus strict que
  Wazo, qui accepte aussi des lettres). Espaces, points et tirets sont retirés.
- Libellé : ni caractère de contrôle ni point-virgule (Wazo refuse aussi `\n`,
  `\r`, `\t` et `;`).
- Position de 1 à 120. Place de parking dans la plage `slots_start` à
  `slots_end`. Deux touches identiques sur un poste sont refusées avec un message
  clair (Wazo les refuserait aussi).
- Lors d'un déplacement, les touches existantes sont relues et renvoyées sans
  leurs champs d'affichage ; si l'une a un type inconnu de Telora, le déplacement
  est annulé pour ne rien perdre.

Tests : `backend/test/funckeys.test.js` (construction de chaque type, refus des
entrées non prévues, règle « jamais vers soi », doublons, déplacement et échange,
touches du modèle partagé, formulaire HTTP).
