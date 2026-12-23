# Trunk : trunks et sorties

Écran « Trunk » de la fiche client (anciennement « Raccordement opérateur »),
réservé aux équipes GC.
Tout ce qui y est fait part tout de suite dans Wazo (pas de brouillon) et est
tracé dans le journal des actions.

## Le chemin d'un appel vers l'extérieur dans Wazo

Un poste qui compose un numéro externe, et aussi un renvoi vers un portable
(Wazo compose le numéro de renvoi dans le contexte interne de la personne) :

1. **Contexte interne** du client (celui des lignes, `Client.wazoContext`).
2. Ce contexte **inclut** le **contexte sortant** (type `outcall`).
   Sans cette inclusion, Asterisk ne trouve aucun motif : l'appel échoue.
3. Le contexte sortant porte les **motifs** d'une **sortie** (`outcall`).
   Le motif le plus précis gagne (`_0032.` passe avant `_00.`).
4. La sortie envoie l'appel à ses **trunks**, dans l'ordre : le premier, puis
   les suivants s'il est indisponible.
5. Le **trunk SIP** doit être enregistré chez l'opérateur (ou reconnu par son
   adresse IP pour un trunk sans enregistrement).

| Telora | Wazo (wazo-confd 1.1) |
| --- | --- |
| Contexte sortant | `POST /contexts` type `outcall`, puis `PUT /contexts/{interne}/contexts` (liste complète, relue avant) |
| Trunk | `POST /trunks` (contexte entrant du client, format du numéro présenté) + `POST /endpoints/sip` + `PUT /trunks/{id}/endpoints/sip/{uuid}` |
| Modèles parents du trunk | `global` puis `registration_trunk` du tenant (avec enregistrement), `global` seul sinon ; modifiables dans Avancé |
| Contexte du trunk | toujours un contexte d'appels entrants (`incall`) du client, jamais l'interne ni le sortant |
| Transport | `GET /sip/transports` : `transport-udp`, `-tcp`, `-tls` (seul UDP existe par défaut) |
| Statut d'enregistrement | wazo-calld `GET /calld/1.0/trunks` (`registered`, `current_call_count`) |
| Sortie | `outcalls` (name, enabled) |
| Ordre des trunks | `PUT /outcalls/{id}/trunks` |
| Motif | extension dans le contexte sortant + `PUT /outcalls/{id}/extensions/{ext}` (caller_id, strip_digits, external_prefix) |

Le mot de passe SIP ne quitte jamais Wazo : l'écran affiche « Défini », un champ
vide garde le mot de passe actuel. Il n'apparaît pas non plus dans le journal.

## Fiche d'un trunk : Trunk, Codecs, Avancé

La fiche s'ouvre dans la page, à la place du schéma (pas de volet latéral).

- **Trunk** : le formulaire court du modèle d'opérateur, rien d'autre.
  - UNYC : identifiant SIP, mot de passe SIP, numéro du trunk, numéro présenté
    (facultatif, sinon le numéro du trunk).
  - Orange : serveur, numéro du trunk, numéro présenté (reconnu par l'adresse IP,
    sans enregistrement).
  - Autre : serveur, identifiant SIP, mot de passe, numéro du trunk, numéro présenté.
- **Codecs** : ordre de préférence au glisser-déposer (ou flèches haut et bas).
  Par défaut G.711 A-law, puis G.711 u-law, puis G.722 (`allow = !all,alaw,ulaw,g722`).
- **Avancé** : les huit onglets de la fiche Trunk de Wazo, dans son ordre et avec ses
  noms : Outbound Auth, Registration Outbound Auth, Registration, Identify, Endpoint,
  Authentication, AOR, Trunk. Chacun est un tableau Option Key / Option Value.
  - Les lignes marquées « auto » sont remplies par Telora avec le modèle d'opérateur et
    les informations de **ce** trunk (identifiant, numéro, serveur) : `POST trunks/apercu`.
    Elles se recalculent quand le formulaire change.
  - Modifier une ligne la fige (surcharge) ; la flèche rend la valeur automatique. Le moins
    retire l'option ; une option du modèle retirée reste proposée sous le tableau.
  - « + Option » propose les clés autorisées de la section. La recherche trouve une option
    dans tous les onglets, par son nom PJSIP ou son nom français.
  - L'identifiant est le même partout ; l'onglet Trunk permet d'en donner un autre pour
    l'authentification seule.
  - L'onglet Trunk ajoute, sous les champs de Wazo, ceux qui servent au remplissage :
    serveur, port, domaine, proxys, enregistrement, format du numéro présenté.

### Ce que Telora écrit dans Wazo

Les paramètres produisent les options du modèle ; les réglages avancés sont des
**surcharges** par section (même clé = remplacée, valeur vide = retirée). À la
lecture, les surcharges sont l'écart entre Wazo et le modèle : rien n'est rangé
ailleurs que dans Wazo, et un trunk modifié à la main dans Wazo affiche ses
différences dans Avancé. Les options posées dans Wazo que Telora ne gère pas
(par exemple `set_var`) sont affichées « Réglé dans Wazo » et gardées telles quelles.

Modèle UNYC (repris d'un trunk Wazo en service ; `<id>` = identifiant SIP du client,
`<num>` = numéro du trunk, tous deux propres au client) :

| Section | Options |
| --- | --- |
| trunk | label = numéro du trunk, `transport-udp`, modèles `global` + `registration_trunk`, contexte entrant du client |
| endpoint | `allow = !all,alaw,ulaw,g722`, `contact_user = <id>`, `identify_by = header,username` |
| aor | `contact = sip:<id>@sippbx.eqinoxe.com` |
| identify | `match = sippbx.eqinoxe.com`, `match_header = Contact: /<sip:<num>@.*>/` |
| registration | `line = yes`, `outbound_proxy = sip:sippbx.eqinoxe.com\;lr`, `contact_user = s`, `server_uri = sip:pbx.eqinoxe.com:5060`, `expiration = 600`, `client_uri = sip:<id>@pbx.eqinoxe.com:5060` |
| outbound_auth, registration_outbound_auth | `username = <id>`, mot de passe |

Appels entrants : UNYC envoie l'appel à l'adresse enregistrée (`INVITE sip:<contact_user>@…;line=…`)
et met le numéro composé dans l'en-tête `To` (« Get DID From : To » sur un Yeastar).
Avec `contact_user = s`, l'extension `s` du contexte entrant de Wazo lit le `To` et
envoie l'appel au numéro entrant composé : chaque SDA du trunk garde sa destination,
sans déclarer le numéro du trunk. Avec `contact_user = <num>` (ancien modèle), tout
arrivait sur le numéro du trunk et était rejeté s'il n'était pas déclaré. Vérifié le
14/12/2026 sur le Wazo 26.11 de démonstration.

Proxy de secours (`sippbx2.eqinoxe.com`, proposé dans Avancé) : ajouté à
`identify match`, pour reconnaître les appels qui arrivent par lui. Pour sortir
par lui, le mettre en proxy sortant (pas de bascule automatique en PJSIP).

Le numéro présenté du trunk sert de numéro présenté par défaut des nouvelles
sorties (Wazo le porte sur les motifs de la sortie) ; « Tester » signale une
sortie qui présente un autre numéro que celui de son trunk principal.

### Sécurité

- Clés modifiables sur **liste blanche** par section. Refusées : `type`, `context`,
  `subscribe_context`, `set_var`, `transport`, `aors`, `auth`, `outbound_auth`,
  `endpoint`, les mots de passe, et tout ce qui n'est pas dans la liste
  (`backend/src/ops/trunk.rules.ts`, `KNOWN`).
- Valeurs : une ligne, 255 caractères au plus, pas de guillemet ni de caractère de
  contrôle, « ; » seulement échappé (`\;`), nombres contrôlés, `match` limité à
  des adresses, réseaux ou noms d'hôte. 60 options au plus par section.
- Contexte du trunk limité aux contextes d'appels entrants du client ; modèles
  parents et transport limités à ceux qui existent dans Wazo.
- Le mot de passe SIP ne quitte jamais Wazo et n'apparaît pas dans le journal ;
  chaque création ou modification est tracée avec avant et après (réglages
  avancés compris).

## Nouveau client

À la création d'un client, Telora crée maintenant le contexte sortant, l'inclut
dans le contexte interne et prépare une sortie « Sortie principale » sans trunk :
urgences, France fixes et mobiles, 080x, Europe, numéro principal présenté.
Il ne reste qu'à déclarer le trunk de l'opérateur et à l'ajouter à la sortie.

Pour un client créé avant : « Tester » signale le manque, « Réparer » le corrige.

## Renvois vers un numéro externe

Un renvoi réglé depuis Telora est envoyé à Wazo comme une destination
`extension` (le numéro, dans le contexte interne), qui passe par les sorties.
La destination `outcall` n'est plus utilisée : Wazo la traite mal (le dialplan
place `outcall_id` dans `WAZO_DSTID`, que wazo-agid lit comme l'identifiant d'un
motif). « Réparer » convertit les renvois existants de ce type.

## Anti-fraude

Modèles proposés :

| Modèle | Motifs | Par défaut |
| --- | --- | --- |
| Urgences | 15, 17, 18, 112, 114, 115, 119, 191, 196, 197 | Toujours, jamais retirables, sans préfixe de sortie |
| France : fixes et mobiles | `_0[1-7]XXXXXXXX`, `_09XXXXXXXX` | Oui |
| Gratuits et prix d'un appel | `_080XXXXXXX` | Oui |
| Europe | `_00` + indicatif (UE, Suisse, Royaume-Uni, Norvège, Islande, Liechtenstein, Andorre, Monaco) | Oui |
| Surtaxés | `_08[1-9]XXXXXXX`, `_3XXX`, `_118XXX` | Bloqué |
| International hors Europe | `_00[124-9].`, `_003[0-24-9].` (tout sauf 0033) | Bloqué |

- Le motif générique `_0[1-9]XXXXXXXX` laisse passer le 08 surtaxé : il est
  remplacé par les deux premiers modèles.
- Un modèle bloqué ne s'active qu'après une **autorisation** donnée avec une
  raison (10 caractères au moins), gardée dans le journal avec le nom et la date.
  Retirer l'autorisation retire aussi les motifs concernés de toutes les sorties.
- Chaque motif saisi à la main est testé sur des numéros témoins (surtaxés,
  pays à risque, 0033 + surtaxé) en tenant compte des chiffres retirés et du
  préfixe ajouté : s'il en laisse passer un sans autorisation, il est refusé.
  On ne peut retirer que les chiffres fixes du début d'un motif.
- Les urgences vivent dans une seule sortie ; si elle est supprimée, elles
  passent à la suivante.
- Le test signale un numéro interne égal à un numéro d'urgence (par exemple un
  poste 112 dans la plage 100 à 199) : composé depuis un poste, il sonnerait en
  interne au lieu des secours.

## Brancher un trunk UNYC, pas à pas

À relever sur la fiche UNYC (Atlas) du trunk du client : identifiant SIP, mot de
passe SIP, numéro du trunk et, s'il diffère, le numéro à présenter. Les serveurs
(`pbx.eqinoxe.com`, `sippbx.eqinoxe.com`, `sippbx2.eqinoxe.com`) sont dans le modèle.

1. Fiche client, Trunk, « Tester » : vérifier que le contexte sortant est en
   place (sinon « Réparer »).
2. « + Trunk », UNYC : identifiant SIP, mot de passe SIP, numéro du trunk,
   numéro présenté si besoin. Enregistrer.
3. Attendre quelques secondes, « Relire » : le point vert indique que le trunk
   est enregistré. Rouge : identifiant, mot de passe ou pare-feu.
4. Ouvrir la sortie (ou « + Sortie ») : ajouter le trunk UNYC, glisser un
   trunk de secours sous lui si besoin, vérifier le numéro présenté.
5. Pour les appels entrants : créer les numéros dans Numéros entrants (contexte
   entrant du client, déjà posé sur le trunk).
6. « Tester » avec un portable, puis un vrai appel sortant, un appel entrant, un
   renvoi vers un portable et un appel au 112 de test si l'opérateur le permet
   (sinon vérifier la présence des urgences dans le test).

## Limites connues

- Écrit d'après le code source de wazo-confd, wazo-calld, wazo-agid et du
  dialplan Wazo, testé contre un faux Wazo : à valider sur le vrai Wazo.
- wazo-calld ne connaît un nouveau trunk qu'après le rechargement d'Asterisk
  (automatique) : le statut peut rester inconnu quelques secondes.
- Les trunks non SIP (custom, IAX) sont affichés mais se règlent dans Wazo.
- Sur un trunk existant relevé chez A2L, `client_uri` portait un autre identifiant
  que l'authentification. Telora met l'identifiant SIP partout ; un tel trunk
  affiche `client_uri` en surcharge dans Avancé et la garde tant qu'on ne la retire pas.
- Le statut d'enregistrement vient de wazo-calld, qui rapproche l'enregistrement
  Asterisk du trunk : à confirmer sur le vrai Wazo avec `outbound_proxy` et `line`.
