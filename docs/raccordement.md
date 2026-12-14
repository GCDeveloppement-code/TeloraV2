# Raccordement opérateur : trunks et sorties

Écran « Raccordement opérateur » de la fiche client, réservé aux équipes GC.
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
| Modèle SIP du trunk | `registration_trunk` du tenant (avec enregistrement) ou `global` (sans) |
| Transport | `GET /sip/transports` : `transport-udp`, `-tcp`, `-tls` (seul UDP existe par défaut) |
| Statut d'enregistrement | wazo-calld `GET /calld/1.0/trunks` (`registered`, `current_call_count`) |
| Sortie | `outcalls` (name, enabled) |
| Ordre des trunks | `PUT /outcalls/{id}/trunks` |
| Motif | extension dans le contexte sortant + `PUT /outcalls/{id}/extensions/{ext}` (caller_id, strip_digits, external_prefix) |

Le mot de passe SIP ne quitte jamais Wazo : l'écran affiche « Défini », un champ
vide garde le mot de passe actuel. Il n'apparaît pas non plus dans le journal.

### Options SIP posées sur un trunk

- endpoint : `allow` (codecs), `language fr_FR`, `dtmf_mode rfc4733`, `direct_media no`,
  `rtp_symmetric`, `force_rport`, `rewrite_contact`, `from_domain`, `send_pai`,
  `trust_id_outbound`, `send_diversion` (renvois), `from_user` si demandé.
- aor : `contact sip:serveur:port`, `qualify_frequency 60`.
- identify : `match serveur`.
- registration : `client_uri`, `server_uri`, `contact_user`, `expiration 300`,
  `line yes` (les appels entrants sont reconnus par la ligne enregistrée), `transport`.
- `outbound_auth` et `registration_outbound_auth` : identifiant et mot de passe.

Le mode expert ajoute des options brutes (une par ligne, `clé = valeur`) qui
remplacent celles de même clé. Les clés gérées par Telora (`type`, `auth`,
`outbound_auth`, `aors`, `endpoint`, `transport`, `context`, mots de passe) sont refusées.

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

À demander à UNYC pour le client (fiche de raccordement du trunk SIP) :

- le serveur (proxy / registrar) et son port, le transport (UDP, TCP ou TLS) ;
- l'identifiant et le mot de passe SIP, et l'identifiant d'authentification s'il diffère ;
- si le compte s'enregistre (cas courant) ou s'il est reconnu par l'adresse IP
  publique du serveur Wazo (à leur communiquer) ;
- les numéros (SDA) rattachés au trunk et le numéro principal à présenter ;
- le format attendu du numéro présenté (0X national ou +33) et l'en-tête qui le
  porte (From, P-Asserted-Identity) ; s'il faut l'identifiant dans le From ;
- les codecs acceptés (G.711 A en général) ;
- les adresses IP de leurs serveurs, pour le pare-feu du serveur Wazo (SIP et RTP).

Dans Telora :

1. Fiche client, Raccordement opérateur, « Tester » : vérifier que le contexte
   sortant est en place (sinon « Réparer »).
2. « + Trunk », modèle UNYC : serveur, port, transport, identifiant, mot de
   passe, numéro principal, format du numéro, codecs. Enregistrer.
3. Attendre quelques secondes, « Relire » : le point vert indique que le trunk
   est enregistré. Rouge : identifiants, serveur ou pare-feu.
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
