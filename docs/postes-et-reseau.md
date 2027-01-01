# Postes, provisioning et réseau

Ce qu'il faut pour qu'un téléphone (Yealink, Grandstream, Fanvil) branché chez un
client se configure seul sur un Wazo hébergé sur internet.

## Le chemin d'un poste

1. **Il connaît l'adresse du serveur.** Une de ces trois sources la lui donne :
   l'option DHCP 66 du réseau du client, le service de redirection du fabricant
   (Yealink RPS, Grandstream GDMS, Fanvil FDPS) où l'adresse MAC est enregistrée,
   ou la page Auto Provision du poste. L'adresse est affichée dans Telora, onglet
   Info du client : « Lien de provisioning ». Elle passe en HTTPS et contient **la clé
   du client** : `https://prov.appgcd.fr/<clé>/`.
2. **La clé dit à quel client il appartient.** Sans clé valable, le serveur ne
   donne rien (404), donc aucun mot de passe SIP. Avec la clé, le poste arrive
   directement dans « À attribuer » de ce client, jamais chez un autre.
3. **Wazo le reconnaît par son adresse MAC.** S'il a été préparé dans Telora
   (« Préparer un poste » : MAC, numéro de série, ligne), il reçoit directement sa
   ligne. Sinon on l'attribue depuis « À attribuer » : Telora prévient le poste,
   qui prend sa ligne tout de suite, sans qu'on y touche.
4. **Il reçoit un mot de passe d'administration qui n'appartient qu'à lui**
   (configuration wazo-provd `telora-<poste>`, posée à la préparation ou à
   l'attribution). Un compte GC le consulte depuis la fiche du poste, après un
   code de double authentification ; chaque consultation est tracée. Le mot de
   passe n'est stocké nulle part dans Telora.

## Réglages Wazo nécessaires (faits sur le serveur de démonstration)

| Réglage | Où | Valeur |
| --- | --- | --- |
| Plugins de postes | wazo-provd | les 27 plugins Yealink, Grandstream et Fanvil du dépôt Wazo |
| Adresse donnée aux postes | `confd provisioning/networking` | `provision_host` = adresse publique ; `provision_http_base_url` = `https://prov.appgcd.fr` |
| HTTPS | nginx de l'hôte, `deploy/nginx-prov.conf` | certificat Let's Encrypt RSA ; dans le conteneur, `http_proxied_trusted_proxies_count: 2` (`60-telora.yml`) |
| Serveur SIP donné aux postes | `confd registrars/default` | `main_host` et `proxy_main_host` = adresse publique |
| NAT du serveur | `confd sip/transports` (transport-udp) | `external_signaling_address`, `external_media_address` = adresse publique ; `local_net` = réseau interne |
| NAT des postes | modèle SIP `global` de chaque client | `rewrite_contact`, `force_rport`, `rtp_symmetric` = yes, `direct_media` = no (posé par Telora à la création du client) |
| Clé de provisioning | provd `configure/provisioning_key`, par client | créée par Telora à la création du client ou au premier affichage du lien |
| Clé exigée | provd `http_auth_strategy` = `url_key` | `/etc/wazo-provd/conf.d/60-telora.yml` |
| NAT des postes en attente | compte autoprov partagé | `/etc/asterisk/pjsip.d/06-telora-autoprov-nat.conf` |
| Annuaire des postes | provd, configuration `base` | `X_xivo_phonebook_ip` = adresse publique |
| Heure des postes | provd, configuration `telora-<poste>` | posée par Telora, voir « Heure des postes » ci-dessous (serveur de temps réglable dans Admin, Postes) |
| Réglages des postes | provd, `telora-cli-<tenant>` (client) puis `telora-<poste>` | voir [reglages-postes.md](reglages-postes.md) ; modèle Yealink Telora posé par `deploy/wazo-provisioning.sh`, entretenu ensuite par l'unité `telora-yealink-templates.path` |
| Droits de Telora | politique wazo-auth `telora-backend` | `confd.#`, `provd.#`, `dird.#`, `calld.#`, `call-logd.#`, `amid.action.PJSIPShowEndpoints.create`, `amid.action.PJSIPShowContacts.create`, `amid.action.PJSIPNotify.create` |
| Ports ouverts | hôte, `deploy/wazo-nat.sh` (rejoué à chaque déploiement) | ouverts à toutes les IP, protégés par fail2ban dans le conteneur (voir [migration.md](migration.md)) |

Les deux fichiers serveur se posent avec `deploy/wazo-provisioning.sh` (à lancer
dans le conteneur Wazo, en root). Ordre à respecter sur un serveur qui a déjà des
postes : créer les clés, resynchroniser les postes (ils reçoivent l'adresse avec
la clé), puis seulement exiger la clé. Sinon les postes déjà installés ne peuvent
plus rien télécharger.

## Bornes DECT

On provisionne la borne, pas les combinés, en monocellule comme en multicellule.

| Rôle | Modèles | Dans Telora |
|---|---|---|
| Borne | W70B (et packs W73P, W76P, W78P, W79P), W60B (W56P, W53P), W75DM, W80DM, W90DM, Grandstream DP750 et DP752 | Un équipement, plusieurs lignes : une par compte SIP |
| Base radio | W75B, W80B, W90B | Jamais préparée ni envoyée au RPS : elle rejoint son DM |
| Combiné | W73H, W56H, W59R... | Appairé sur la borne, rien à faire dans Telora |

- Chaque ligne d'une borne a une **position** (compte 1, 2, 3...). Telora prend la
  première position libre à l'attribution et la pose sur la ligne avant de l'associer :
  deux lignes à la même position, la seconde écraserait la première dans la config.
- Maximum de lignes : W70B 10, W60B 8, W75DM 20, W80DM 100, W90DM 250 (greffons
  `wazo-yealink-v85` et `v87`, installés sur le serveur de démonstration).
- « Retirer la ligne » sur une borne ne retire que cette ligne, les autres comptes restent.
- RPS : une entrée par borne (la MAC du DM), quel que soit le nombre de combinés.
- Import Synapse : plusieurs utilisateurs avec la même MAC prennent chacun un compte de
  la borne. Le modèle doit être connu (Synapse, préparation, ou premier contact avec
  Wazo), sinon Telora la traite comme un poste simple et refuse la deuxième ligne.
- **Préparer** : on choisit d'abord le modèle. Une borne ouvre le tableau des combinés
  (compte, modèle, ligne, IPUI pour W80DM et W90DM) et, pour un DM, celui des bases radio
  (MAC, emplacement, niveau de synchro). Tout part en une fois, RPS compris.
- **Fiche de la borne** (Postes, comptes GC) : bases, borne, puis comptes, combinés et
  utilisateurs. On glisse une ligne libre sur un compte (ou on la choisit puis « Placer ici »),
  on change un combiné, puis « Enregistrer et resynchroniser ».
- **Combiné n = compte n**, toujours. Telora l'écrit dans la configuration propre de la borne
  (`X_telora_dect`, rendu en lignes Yealink en tête de `X_telora_extra`, avant les paramètres
  bruts, qui gardent le dernier mot) :
  - borne monocellule : `handset.n.name`, `incoming_lines`, `dial_out_lines`, `dial_out_default_line` = n ;
  - DM : `handset.n.name`, et si l'IPUI est saisi `handset.n.ipui` + `handset.n.reg.enable = 1` ;
    bases : `station.allowed.n.mac`, `.name`, `.sync.level`.
- À vérifier sur le matériel avant de s'y fier : le nom exact du paramètre IPUI
  (`handset.n.ipui`), le format de MAC attendu par `station.allowed.n.mac` (Telora écrit
  12 caractères sans séparateur), et la pré-inscription des bases sur un W75DM (documentée
  pour le W80). Saisir l'IPUI d'un combiné déjà appairé le désappaire (doc Yealink) : ne le
  remplir que pour un combiné neuf.

## Heure des postes

Chaque poste reçoit le fuseau de son client (Europe/Paris par défaut, réglable
dans l'onglet Postes parmi une liste fermée : métropole, Belgique, Luxembourg,
Suisse, Monaco, outre-mer), l'heure d'été et un serveur de temps.

- **Où** : dans la configuration wazo-provd propre au poste, `telora-<poste>`
  (celle qui porte déjà son mot de passe). wazo-provd applique les parents puis
  le poste : cette valeur passe donc avant `base` et `defaultconfigdevice`.
  Attention : `defaultconfigdevice` contient `ntp_ip` = adresse du serveur Wazo
  (assistant Wazo), qui écrase celle de `base`. Ce serveur n'est pas joignable
  par les postes (NAT, port 123 fermé) : sans Telora, les postes restent à l'heure
  d'usine.
- **Serveur de temps** : `fr.pool.ntp.org`, ou celui choisi dans Admin, Postes, sinon la variable `TELORA_NTP_SERVER`
  (nom ou adresse IP) dans le `.env` du backend.
- **Par marque** (`backend/src/devices/clock.ts`) :

| Marque | Ce que Telora pose | Ce que le poste reçoit |
| --- | --- | --- |
| Yealink | `XX_timezone` (pas de `timezone`) | `local_time.time_zone = +1`, `time_zone_name = France(Paris)`, `summer_time = 1`, `dst_time_type = 1`, `start_time = 3/5/7/2`, `end_time = 10/5/7/3` (5 = dernier dimanche), `ntp_server1` |
| Fanvil (séries X, V, I, H, W) | `XX_timezone` (pas de `timezone`) | `Time_Zone = 4`, `Time_Zone_Name = UTC+1`, DST semaine -1 (dernière), `SNTP_Server` |
| Fanvil C58, C62 (greffon 2.3) | `timezone` | traduit par le greffon |
| Grandstream | `timezone` et `XX_timezone` (règle POSIX) | `P64 = CET-1CEST-2,M3.5.0/02:00:00,M10.5.0/03:00:00`, `P30` = serveur de temps |
| Autre ou marque encore inconnue | `timezone` | traduit par le greffon |

  Pourquoi pas seulement `timezone` : depuis 2025, wazo-provd calcule la règle
  d'heure d'été d'après les dates de l'année en cours (« 4e dimanche d'octobre »
  en 2026 au lieu de « dernier dimanche »). Les Yealink et Fanvil changeraient
  d'heure une semaine trop tôt en octobre 2027. Et le greffon Grandstream ne
  connaît que Europe/Paris. Les deux sont contournés par `XX_timezone`, que les
  greffons ne remplacent que si `timezone` est présent. Ne pas mettre `timezone`
  dans `base` ni `defaultconfigdevice` : il annulerait ce contournement.
- **Quand** :
  - à la préparation et à l'attribution d'un poste, avec son mot de passe ;
  - bouton « Mettre les postes à l'heure » (onglet Postes) : tous les postes du
    client, puis resynchronisation (tracé au journal) ; changer le fuseau du
    client fait la même chose ;
  - chaque nuit vers 3 h (heure de Paris), Telora corrige et resynchronise
    seulement les postes dont le réglage n'est pas le bon (ancien poste, marque
    découverte depuis, fuseau changé). Jamais en journée : une resynchronisation
    peut couper un appel. Elle se désactive et change d'heure dans Admin, Postes
    (`TELORA_CLOCK_NIGHTLY=0` la désactive aussi tant que rien n'est réglé dans Admin) ;
  - un poste qui n'a pas relu son heure est compté en échec et renvoyé la nuit suivante.
- Un ancien poste sans configuration propre en reçoit une qui ne contient que
  l'heure : son mot de passe d'administration ne change pas (il reste celui du
  modèle commun, la fiche du poste le signale toujours).
- La fiche du poste affiche le fuseau voulu et s'il est bien posé.

Chaque nouvelle ligne créée par Telora reçoit un identifiant SIP égal au nom de
l'endpoint, un mot de passe aléatoire et le modèle `global` du client. Sans
identifiant, un poste ne peut pas s'enregistrer.

## Attention

- **fail2ban** bannit une adresse après plusieurs échecs d'authentification SIP.
  Tous les postes d'un client sortent par la même adresse : un seul poste mal
  configuré peut couper tout le site. Débannir :
  `incus exec wazo -- fail2ban-client set asterisk-wazo unbanip <ip>`.
- **fail2ban `wazo-provd-key`** bannit, sur tous les ports, une adresse qui
  essaie plus de 20 clés fausses en 10 minutes. Même risque de couper un site.
  Débannir : `fail2ban-client set wazo-provd-key unbanip <ip>`.
- **Ne pas changer la clé d'un client qui a des postes** : ils gardent l'ancienne
  adresse et ne peuvent plus se mettre à jour. Il faudrait la leur repousser
  d'abord (pas encore prévu dans Telora).
- **Grandstream** : le plugin Wazo ne réécrit pas l'adresse du serveur dans le
  poste. Elle doit contenir la clé dès le départ (DHCP 66, GDMS ou page web).
  Yealink et Fanvil reçoivent l'adresse avec la clé à leur premier provisioning.
- **Prévenir un poste en attente** : les postes pas encore attribués partagent
  un compte SIP. Telora prévient tous ceux qui sortent par la même adresse
  publique que le poste attribué ; les autres relisent leur configuration
  d'attente, sans effet.
- **Le nom `prov.appgcd.fr` ne doit plus changer** : il est gravé dans les
  postes. À la migration du serveur, on change seulement l'adresse IP dans la
  zone DNS (durée de vie courte).
- **L'ancien accès HTTP (port 8667) reste ouvert**, à toutes les IP depuis le 14/12/2026, pour les
  postes qui n'ont pas encore reçu l'adresse HTTPS. À fermer ensuite : par lui,
  un poste peut annoncer une fausse adresse IP (en-tête X-Forwarded-For).
- **Vérification du certificat par les postes** : les Yealink vérifient la
  chaîne, mais pas le nom du serveur par défaut (`cn_validation`). À durcir.
- **Heure prise sur le réseau du client** : si le DHCP du site donne un serveur
  de temps (option 42) ou un décalage (option 2), un Yealink peut le préférer
  (`local_time.manual_ntp_srv_prior`, `local_time.dhcp_time`, non gérés par le
  greffon Wazo). Si un poste reste faux après resynchronisation, regarder là.
- Préparation zéro contact (poste neuf envoyé chez le client) : il faut en plus
  enregistrer l'adresse MAC chez le fabricant (Yealink RPS, etc.), ce qui demande
  un compte et une clé d'API chez chacun.
