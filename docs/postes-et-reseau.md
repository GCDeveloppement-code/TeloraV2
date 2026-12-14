# Postes, provisioning et réseau

Ce qu'il faut pour qu'un téléphone (Yealink, Grandstream, Fanvil) branché chez un
client se configure seul sur un Wazo hébergé sur internet.

## Le chemin d'un poste

1. **Il connaît l'adresse du serveur.** Une de ces trois sources la lui donne :
   l'option DHCP 66 du réseau du client, le service de redirection du fabricant
   (Yealink RPS, Grandstream GDMS, Fanvil FDPS) où l'adresse MAC est enregistrée,
   ou la page Auto Provision du poste. L'adresse est affichée dans Telora, onglet
   Postes : « Lien de provisioning ». Elle passe en HTTPS et contient **la clé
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
| Annuaire et heure des postes | provd, configuration `base` | `X_xivo_phonebook_ip` = adresse publique ; `ntp_ip` = `fr.pool.ntp.org` |
| Droits de Telora | politique wazo-auth `telora-backend` | `confd.#`, `provd.#`, `dird.#`, `calld.#`, `call-logd.#`, `amid.action.PJSIPShowEndpoints.create`, `amid.action.PJSIPShowContacts.create`, `amid.action.PJSIPNotify.create` |
| Ports ouverts | hôte, `deploy/wazo-nat.nft` | seulement depuis les adresses des bureaux |

Les deux fichiers serveur se posent avec `deploy/wazo-provisioning.sh` (à lancer
dans le conteneur Wazo, en root). Ordre à respecter sur un serveur qui a déjà des
postes : créer les clés, resynchroniser les postes (ils reçoivent l'adresse avec
la clé), puis seulement exiger la clé. Sinon les postes déjà installés ne peuvent
plus rien télécharger.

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
- **L'ancien accès HTTP (port 8667) reste ouvert** depuis les bureaux, pour les
  postes qui n'ont pas encore reçu l'adresse HTTPS. À fermer ensuite : par lui,
  un poste peut annoncer une fausse adresse IP (en-tête X-Forwarded-For).
- **Vérification du certificat par les postes** : les Yealink vérifient la
  chaîne, mais pas le nom du serveur par défaut (`cn_validation`). À durcir.
- Préparation zéro contact (poste neuf envoyé chez le client) : il faut en plus
  enregistrer l'adresse MAC chez le fabricant (Yealink RPS, etc.), ce qui demande
  un compte et une clé d'API chez chacun.
