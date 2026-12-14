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
| Options des messageries | ask_password, email, attach_audio, delete_messages, max_messages, language |
| Musiques d'attente | `moh` (+ envoi du fichier) |
| Annonces | `sounds`, catégorie `telora` (+ envoi du fichier) |
| Utilisateur : nom, poste, renvoi | `users`, extension de sa ligne, `PUT /users/{uuid}/fallbacks` |
| Nouvel utilisateur | `POST /users` avec une ligne SIP et son numéro interne |
| Numéro entrant | `incalls` + extension dans le contexte entrant du tenant |
| Plan d'appel « Ouvert » | destination des numéros qui suivent le plan |
| Plan d'appel « Fermé » | `closed_destination` des horaires suivis par le plan |
| Horaires | `schedules` : open_periods (une période par plage et par groupe de jours) |
| Jours fériés | exceptional_periods (journée entière, vers « Fermé ») |
| Fermeture exceptionnelle | exceptional_periods ; « matin seulement » ferme à partir de 12 h. Le motif est gardé par Telora |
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
| Présence et renvois | `users/{uuid}/services`, `users/{uuid}/forwards` | Mettre ou retirer « Ne pas déranger » |
| Lignes SIP | `lines`, `endpoints/sip/{uuid}` (codecs seulement, jamais les mots de passe) | Aller au poste |
| Patron et secrétaire | `callfilters` | Lecture |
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
e-mail ou SMS, modification des renvois, des filtrages, des interceptions et des
interphones depuis Telora.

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
