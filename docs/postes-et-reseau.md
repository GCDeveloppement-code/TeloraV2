# Postes, provisioning et réseau

Ce qu'il faut pour qu'un téléphone (Yealink, Grandstream, Fanvil) branché chez un
client se configure seul sur un Wazo hébergé sur internet.

## Le chemin d'un poste

1. **Il connaît l'adresse du serveur.** Une de ces trois sources la lui donne :
   l'option DHCP 66 du réseau du client, le service de redirection du fabricant
   (Yealink RPS, Grandstream GDMS, Fanvil FDPS) où l'adresse MAC est enregistrée,
   ou la page Auto Provision du poste. L'adresse est affichée dans Telora, onglet
   Postes : « Lien de provisioning ».
2. **Wazo le reconnaît par son adresse MAC.** S'il a été préparé dans Telora
   (« Préparer un poste » : MAC, numéro de série, ligne), il reçoit directement sa
   ligne. Sinon il apparaît dans « À attribuer ».
3. **Il reçoit un mot de passe d'administration qui n'appartient qu'à lui**
   (configuration wazo-provd `telora-<poste>`, posée à la préparation ou à
   l'attribution). Un compte GC le consulte depuis la fiche du poste, après un
   code de double authentification ; chaque consultation est tracée. Le mot de
   passe n'est stocké nulle part dans Telora.

## Réglages Wazo nécessaires (faits sur le serveur de démonstration)

| Réglage | Où | Valeur |
| --- | --- | --- |
| Plugins de postes | wazo-provd | les 27 plugins Yealink, Grandstream et Fanvil du dépôt Wazo |
| Adresse donnée aux postes | `confd provisioning/networking` | `provision_host` = adresse publique |
| Serveur SIP donné aux postes | `confd registrars/default` | `main_host` et `proxy_main_host` = adresse publique |
| NAT du serveur | `confd sip/transports` (transport-udp) | `external_signaling_address`, `external_media_address` = adresse publique ; `local_net` = réseau interne |
| NAT des postes | modèle SIP `global` de chaque client | `rewrite_contact`, `force_rport`, `rtp_symmetric` = yes |
| Annuaire et heure des postes | provd, configuration `base` | `X_xivo_phonebook_ip` = adresse publique ; `ntp_ip` = `fr.pool.ntp.org` |
| Droits de Telora | politique wazo-auth `telora-backend` | `confd.#`, `provd.#`, `dird.#`, `calld.#`, `call-logd.#` |
| Ports ouverts | hôte, `deploy/wazo-nat.nft` | seulement depuis les adresses des bureaux |

Chaque nouvelle ligne créée par Telora reçoit un identifiant SIP égal au nom de
l'endpoint, un mot de passe aléatoire et le modèle `global` du client. Sans
identifiant, un poste ne peut pas s'enregistrer.

## Attention

- **fail2ban** bannit une adresse après plusieurs échecs d'authentification SIP.
  Tous les postes d'un client sortent par la même adresse : un seul poste mal
  configuré peut couper tout le site. Débannir :
  `incus exec wazo -- fail2ban-client set asterisk-wazo unbanip <ip>`.
- Un nouveau client a son propre modèle SIP `global` : les réglages NAT ci-dessus
  doivent y être posés aussi (à automatiser à la création du client).
- Préparation zéro contact (poste neuf envoyé chez le client) : il faut en plus
  enregistrer l'adresse MAC chez le fabricant (Yealink RPS, etc.), ce qui demande
  un compte et une clé d'API chez chacun.
