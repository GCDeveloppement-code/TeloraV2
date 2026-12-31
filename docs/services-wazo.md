# Écrans « services » et correspondance avec Wazo

Ce document décrit ce que les écrans Groupes, Files, SVI, Boîtes vocales, Sons,
Utilisateurs, Numéros, Plan d'appel et Horaires envoient à Wazo (wazo-confd 1.1).

## Principe : brouillon, puis publication

- Toute modification (inspecteur, glisser-déposer, création, suppression) va dans
  le brouillon du client (table `ConfigDraft`). Rien n'est envoyé à Wazo.
- « Publier » relit la configuration actuelle de Wazo, calcule les différences avec
  le brouillon et les applique dans cet ordre : créations, réglages et liens,
  suppressions. À la première erreur, la publication s'arrête : ce qui a été fait
  reste fait (et tracé), le brouillon garde le reste.
- Chaque publication enregistre une version complète (`ConfigVersion`). « Restaurer »
  la remet dans le brouillon.
- Exceptions, appliquées tout de suite : la fermeture immédiate (urgence) et
  l'envoi ou la suppression d'un fichier son.

## Correspondance

| Telora | Wazo |
| --- | --- |
| Groupe : nom, numéro, stratégie, sonnerie, musique | `groups` (label, ring_strategy, timeout, music_on_hold) et `extensions` |
| Membres d'un groupe, dans l'ordre | `PUT /groups/{uuid}/members/users` (priority) |
| Si personne ne répond | `PUT /groups/{uuid}/fallbacks` (noanswer_destination) |
| Boîte du groupe | Donnée Telora (`Client.meta.grpVm`) : Wazo n'a pas de boîte attachée à un groupe |
| File : distribution, attente maximale, annonce de position | `queues` (options strategy, announce-position ; timeout) |
| Agents d'une file | `PUT/DELETE /queues/{id}/members/users/{uuid}` |
| SVI : annonce, touches, rien tapé, erreurs | `ivr` (greeting_sound, choices, timeout_destination, invalid_destination) |
| Boîte vocale partagée | `voicemails` ; les personnes qui la consultent sont une donnée Telora |
| Messagerie personnelle | `POST /users/{uuid}/voicemails` et sa dissociation |
| Options des messageries | ask_password, email, attach_audio, delete_messages, max_messages, language. Le code n'est pas demandé sur une boîte neuve ; une boîte déjà dans Wazo garde son réglage |
| Musiques d'attente | `moh` (+ fichier, voir « Sons ») |
| Annonces | `sounds`, catégorie `telora` (+ fichier, voir « Sons ») |
| Utilisateur : nom, poste, renvoi | `users`, extension de sa ligne, `PUT /users/{uuid}/fallbacks` |
| Nouvel utilisateur | `POST /users` avec une ligne SIP et son numéro interne |
| Numéro entrant | `incalls` + extension dans le contexte entrant du tenant |
| Plan d'appel « Ouvert » | destination des numéros qui suivent le plan |
| Plan d'appel « Fermé » | `closed_destination` des horaires suivis par le plan |
| Horaires | `schedules` : open_periods (une période par plage et par groupe de jours) |
| Jours fériés | exceptional_periods (journée entière, vers « Fermé ») |
| Fermeture exceptionnelle | exceptional_periods ; « matin seulement » ferme à partir de 12 h. Le motif est gardé par Telora |
| Périodes réglées dans Wazo (plusieurs jours, saison, autre destination, autres heures) | affichées « Réglé dans Wazo », gardées telles quelles à la publication, retirables |
| Fermer maintenant | exceptional_periods du jour (de maintenant à l'heure de fin) + annonce d'accueil des numéros ; le serveur rouvre seul à l'heure prévue |

Destinations : groupe, file, SVI, utilisateur, boîte vocale, annonce (son),
numéro externe (destination `extension` dans le contexte interne, qui inclut le
contexte sortant : voir [raccordement.md](raccordement.md)), annuaire,
raccrocher. Une destination Wazo que Telora ne sait pas représenter est gardée
telle quelle (« Réglage Wazo ») et n'est jamais modifiée sans action explicite.

## Limites connues de ce lot

- Pas encore testé contre un vrai Wazo : les appels suivent le code source de
  wazo-confd, mais un essai sur le Wazo de démonstration est indispensable avant
  tout client réel.
- Un SVI n'a pas de numéro interne dans Wazo : il se joint par un numéro entrant ou
  une destination.
- Le moteur côté interface (`frontend/components/services/engine.ts`) vient de la
  maquette et n'est pas encore typé.
- Un brouillon par client, partagé : le dernier qui enregistre l'emporte.

## Écrans d'exploitation (lot « téléphonie complète »)

Ces écrans lisent Wazo en direct (`GET /clients/:id/ops/:écran`). Leurs rares
actions agissent tout de suite, sans passer par le brouillon des services, et
chacune est tracée dans le journal des actions.

| Écran | Wazo | Action possible |
| --- | --- | --- |
| À attribuer | `devices`, `lines`, `devices/unallocated` (GC seulement) | Attribuer un poste à une ligne libre (`PUT /devices/unallocated/{id}` puis `PUT /lines/{id}/devices/{id}`) |
| Touches de fonction | `users/{uuid}/funckeys` | Tous les types de touches : ajouter, modifier, supprimer, glisser-déposer, et « Ajouter les collègues » (jamais de touche vers le poste lui-même). Détail dans [touches-programmables.md](touches-programmables.md) |
| Présence et renvois | `users/{uuid}/services`, `users/{uuid}/forwards` | Ne pas déranger et les trois renvois, réglés sur la ligne de la personne (voir plus bas) |
| Lignes SIP | `lines`, `endpoints/sip/{uuid}` (codecs seulement, jamais les mots de passe) | Aller au poste |
| Filtrage d’appels | `callfilters` | Lecture |
| Standard | `switchboards`, calld `switchboards/{uuid}/calls/queued` et `held` | Lecture, en direct |
| Interception | `callpickups`, `extensions/features` (code *8) | Lecture |
| Conférences | `conferences`, calld `conferences/{id}/participants` | Lecture, en direct ; les codes d'accès ne sont jamais affichés |
| Parking | `parkinglots`, calld `parkings/{id}` | Lecture, en direct |
| Interphone | `pagings` | Lecture |
| Annuaire | `users`, dird `phonebooks` | Lecture |
| Fax | `incalls` dont la destination est `application: fax_to_mail` | Lecture |
| Codes de service | `extensions/features` | Lecture |
| En direct | calld `calls` | Lecture, en direct |
| Journal d'appels | call-logd `cdr` | Lecture |
| Enregistrements | `recordings/announcements`, champs `call_record_*` des utilisateurs, call-logd `cdr` et `recordings/{uuid}/media` | Charger le message d'information ; activer ou couper l'enregistrement des entrants et des sortants ; écouter (chaque écoute est tracée) |
| Rapports | call-logd `cdr` du jour (heure de Paris) | Lecture |
| Droits d'appel | `callpermissions` | Activer ou désactiver un droit |
| Liste noire | `users/blocklist/numbers` | Lecture : Wazo ne laisse modifier la liste que par l'utilisateur lui-même |
| Alertes | call-logd `cdr` sortants des 7 derniers jours | Choisir les règles surveillées (gardées dans `Client.meta.alerts`) |
| Trunks et sorties | `outcalls`, `trunks` | Lecture, réservé aux comptes GC (403 pour un partenaire) |

Règles métier appliquées :

- Pas d'enregistrement d'appel sans message d'information chargé avant : le
  serveur refuse d'activer la règle tant que `recording_start` est vide.
- Les postes « sans client » (`devices/unallocated`) ne sont montrés qu'aux
  comptes GC : un partenaire ne doit pas découvrir le matériel d'un autre.
- Si calld, call-logd ou dird ne répondent pas, l'écran le dit et affiche le
  reste au lieu d'échouer en entier.

Pas encore fait : écouter, chuchoter ou intervenir dans un appel en cours (il
faut d'abord définir qui en a le droit), envoi automatique des alertes par
e-mail ou SMS, modification des filtrages, des interceptions et des interphones
depuis Telora.

## Fiche unique d'une personne (Utilisateurs)

Tout ce qui concerne une personne tient dans six onglets. Le badge à droite des
onglets dit si la modification part tout de suite (Immédiat) ou attend la
publication (Brouillon).

| Onglet | Contenu | Envoi |
|---|---|---|
| Appels | identité, destination sans réponse, groupes, numéro présenté | Brouillon |
| Poste | état, configuration et actions de ses postes | Immédiat |
| Touches | ses touches programmables | Immédiat |
| Renvois | Ne pas déranger et les trois renvois ; point sur l'onglet si l'un est actif | Immédiat |
| Messagerie | boîte personnelle, réglages, messages reçus, boîtes partagées | Brouillon |
| Droits | ce que la personne peut appeler, et la règle qui décide | Immédiat |

Droits : `GET …/pres/:user/rights` et `PUT …/pres/:user/rights/:perm` `{ enabled }`.
Telora suit l'ordre de Wazo : la personne d'abord, puis ses groupes, puis la
sortie. Au même niveau une autorisation l'emporte sur un blocage, et sans règle
l'appel passe. Appliquer ou retirer une règle qui autorise est réservé à GC.

## Présence et renvois (Utilisateurs > Présence et renvois)

Une ligne par personne : Ne pas déranger, puis renvoi immédiat, si occupé et si pas
de réponse. Un clic sur une case ouvre le choix de la destination, juste à côté ;
choisir suffit, il n'y a rien à enregistrer. « Tout couper » remet la personne
disponible. Les filtres du haut comptent les personnes par état. Un renvoi en
pointillés est en pause : le renvoi immédiat passe avant. Sans renvoi « si pas de
réponse », la case rappelle la suite du plan d'appel. La fiche d'une personne garde
les mêmes réglages, avec un bouton Enregistrer.
Tout part tout de suite dans Wazo et chaque action est
tracée dans le journal. Code : `backend/src/ops/forwards.service.ts`,
`forward-rules.ts` (règles pures, testées dans `test/forwards.test.js`),
`frontend/components/ops/Presence.tsx`.

| Telora | API Telora | Wazo (wazo-confd 1.1) |
| --- | --- | --- |
| Lecture du tableau | `GET /clients/:id/ops/pres/board` | `users`, `lines`, `groups`, `outcalls`, `contexts`, `callpermissions`, `extensions/features`, puis pour chaque personne `users/{uuid}/services` et `users/{uuid}/forwards` |
| « Tout couper » | `PUT …/pres/:user/state` `{ state: 'ok' }` | `PUT users/{uuid}/services/dnd` `{ enabled: false }` puis `PUT users/{uuid}/forwards` avec les trois renvois `enabled: false` (les destinations sont gardées) |
| Ne pas déranger | `PUT …/pres/:user/dnd` `{ enabled }` | `PUT users/{uuid}/services/dnd` `{ enabled }` |
| Fiche d'une personne, « Enregistrer » | `PUT …/pres/:user/forwards` `{ unconditional, busy, noanswer, dnd }` | `PUT users/{uuid}/forwards` (les trois d'un coup) et, si besoin, `PUT users/{uuid}/services/dnd` |
| Une case de renvoi | `PUT …/pres/:user/forwards/{unconditional\|busy\|noanswer}` `{ enabled, destination?, confirm? }` | `PUT users/{uuid}/forwards/{nom}` `{ enabled, destination }` |
| Aperçu pendant la saisie | `POST …/pres/:user/check` | rien n'est écrit |
| Relier la sortie aux postes (GC) | `POST …/pres/outcalls/link` | `PUT contexts/{id}/contexts` : le contexte interne inclut le contexte de la sortie |

Renvois Telora et champ `destination` de Wazo : Wazo garde une simple chaîne,
que le plan de numérotation compose depuis le contexte de la ligne de la personne.

| Destination choisie | Chaîne envoyée à Wazo |
| --- | --- |
| Un collègue | son numéro interne (`102`) |
| Un groupe | le numéro du groupe (`600`) |
| La messagerie de la personne | code de service `vmuserslt` suivi de son poste (`*97101`), sinon `vmboxslt` suivi du numéro de boîte |
| Un numéro externe | le format que reconnaît une sortie active : `0612345678` pour un `_0XXXXXXXXX`, `0044…` pour un `_00.`, `+33…` si la sortie attend le `+` |

Contrôles sur un numéro externe (serveur, revérifiés à chaque enregistrement,
y compris quand on réactive un renvoi posé depuis le poste) :

- Format strict : chiffres, espaces, points, tirets et un `+` en tête ;
  numéro français à 10 chiffres, `+33`/`0033` ramenés au format national,
  DOM (+262, +590, +594, +596) en numérotation française, international de 8 à
  15 chiffres. Un numéro court qui est un poste ou un groupe du client est
  reconnu comme tel.
- Refusés : urgences (15, 17, 18, 112, 114, 115, 119, 116xxx…), 08 9x,
  numéros courts 3xxx, 118 xxx, 10xx, indicatifs +870, +881, +882, +883, +979,
  +991, +888, +800, +808.
- À valider explicitement (case « Je valide ce numéro », tracée dans le
  journal) : 08 1x, 08 2x, autres 08 spéciaux, plages majorées européennes
  connues, et toute destination hors de la liste européenne.
- La règle est affichée derrière l'icône « ? » de l'écran.

Le renvoi peut-il aboutir ? Pour un numéro externe, Telora cherche une sortie
(`outcalls`) active, avec au moins un trunk, dont un motif couvre le numéro, et
dont le contexte est le contexte de la ligne de la personne ou y est inclus
(champ `contexts` du contexte). Sinon la carte et l'inspecteur affichent
« Ce renvoi ne pourra pas aboutir : … » (aucune sortie, aucune sortie active,
aucun motif qui couvre le numéro, sortie inaccessible aux postes). Un droit
d'appel « bloquer » qui couvre le numéro pour la personne ou la sortie est aussi
signalé. Le renvoi reste enregistrable : il fonctionnera dès que la sortie
sera en place. Les 6 derniers numéros externes utilisés sont gardés dans
`Client.meta.fwdRecent`.

À vérifier sur un vrai Wazo : le code de dépôt sur messagerie (`vmuserslt` ou
`vmboxslt`), la présence du champ `contexts` dans `GET /contexts` (sans lui,
Telora ne peut pas dire si la sortie est joignable et n'alerte pas), et le
numéro présenté à l'opérateur sur un appel renvoyé (certains trunks refusent de
présenter le numéro de l'appelant d'origine).

## Annuaires téléphoniques (Services > Annuaire)

Un annuaire Telora crée dans le tenant du client : un `phonebook` wazo-dird
(les contacts), une source `phonebook` qui le rend cherchable, et l'ajout de
cette source au profil dird `default` (recherche, affichage du nom de l'appelant,
favoris). Les postes l'interrogent par wazo-phoned (port 9498).

- Contacts : prénom, nom, société, téléphone, mobile, e-mail. Telora calcule
  `display_name` et les numéros au format international (`number_e164`,
  `mobile_e164`) : la recherche inverse trouve l'appelant que l'opérateur
  présente `02...` ou `+33...`.
- Import CSV (Excel en ; ou ,, UTF-8 ou Windows-1252, 5 Mo et 5 000 contacts au
  plus) : chaque ligne est vérifiée, les lignes refusées sont listées avec leur
  raison. Export CSV au même format.
- Cloisonnement : tout passe par l'en-tête `Wazo-Tenant` du client ; un
  annuaire d'un autre client répond 404.

## Sons

Tout son ou vidéo (MP3, MP4, M4A, WAV, Ogg, FLAC, WMA…) est converti par ffmpeg en WAV 8 kHz, mono,
16 bits, 10 minutes au plus (`backend/src/config/audio.ts`). Wazo refuse une musique d'attente
stéréo ou au-delà de 16 kHz, et accepte une annonce au mauvais format, qui reste muette à l'appel.
Au-dessus de 10 Mo (limite d'Apache), le navigateur extrait d'abord le son lui-même
(`frontend/lib/shrink-audio.ts`). Un son déjà rangé dans un mauvais format est signalé sur sa fiche,
avec un bouton « Convertir ». « Remplacer » écrit au même endroit : les liens restent.
