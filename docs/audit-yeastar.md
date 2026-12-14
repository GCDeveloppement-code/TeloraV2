# Audit : réglages Yeastar P-Series face à Telora et Wazo

Relevé fait le 14/12/2026 sur un Yeastar P-Series en production chez un client
(lecture seule : aucune sauvegarde, aucune action sur les postes). But : rendre
aux techs la liberté de réglage qu'ils ont sur Yeastar, sans perdre ce que
Telora automatise déjà.

Légende : **OK** = Telora le fait. **Partiel** = Telora le lit ou en fait une
partie. **Manque** = Wazo sait le faire, Telora ne le propose pas.
**Hors Wazo** = pas natif dans Wazo, à construire dans Telora ou à abandonner.

## 1. Le constat en une phrase

Telora est déjà au niveau (voire au-dessus) de Yeastar sur le trunk, les touches,
le plan d'appel, l'heure et le provisioning sécurisé. Le vrai trou, c'est
**l'onglet « Phone » du poste** : sur Yeastar, chaque poste a ~40 réglages
modifiables (langue, VLAN, codecs, LDAP, sonneries, écran...). Dans Telora,
on ne règle que l'heure et le mot de passe admin. C'est ça que les techs
ressentent comme « on ne peut rien faire ».

Deuxième trou : beaucoup d'écrans d'exploitation sont **en lecture seule**
(lignes SIP, codes de service, filtrage, interception, interphone, parking).

## 2. Ce qu'il y a sur un poste Yeastar (Extension > Phone)

| Réglage Yeastar | Wazo (wazo-provd) | Telora |
| --- | --- | --- |
| Modèle, MAC, template, « Release from Phone » | device + config | OK (préparer, attribuer) ; manque « libérer le poste » |
| Langue du poste et de l'interface web | `locale` | Manque |
| Tonalités pays (Signal Tones) | `X_` du greffon ou modèle perso | Manque |
| Mots de passe admin / user / var | `admin_password`, `user_password` | Partiel (admin seulement, consultable avec 2FA : mieux que Yeastar) |
| Double appel (Call Waiting) | paramètre greffon | Manque |
| Décroché auto (Auto Answer) | paramètre greffon | Manque |
| Masquer les DTMF à l'écran | paramètre greffon | Manque |
| Fuseau, heure d'été, NTP 1 et 2 | `timezone`, `ntp_ip`, `XX_timezone` | OK (un seul NTP) |
| Format heure / date | paramètre greffon | Manque |
| Mode de transfert des touches (supervisé / aveugle) | paramètre greffon | Manque |
| uaCSTA (pilotage par CTI) | paramètre greffon | Manque |
| Fond d'écran, économiseur, rétroéclairage | fichiers + paramètres greffon | Manque |
| Voyant messagerie / appels manqués | paramètre greffon | Manque |
| Sonneries distinctives (Alert-Info → sonnerie) | paramètre greffon | Manque |
| Codecs du poste (ordre) | codecs de la ligne (`endpoints/sip`) | Partiel (lecture) |
| Annuaire LDAP sur le poste (filtres, attributs, recherche à l'appel) | `X_xivo_phonebook_ip` (annuaire Wazo) | Partiel (annuaire Wazo posé, pas de réglages) |
| VLAN port WAN / port PC / DHCP VLAN | `vlan_enabled`, `vlan_id`, `vlan_priority`, `vlan_pc_port_id` | Manque |
| Options générales : mot de passe aléatoire, chiffrement des fichiers Yealink | mot de passe propre au poste ; `config_encryption_enabled` | Partiel (mot de passe OK, chiffrement manque) |
| Lien de provisioning, méthode (PnP, DHCP, RPS) | `provisioning_key` | OK (HTTPS avec clé : mieux que Yeastar) |
| Liste des postes : IP, firmware, statut, mot de passe admin visible | provd devices + AMI contacts | Partiel (pas de colonne firmware ni IP partout) |
| Reprovisionner / redémarrer / mettre à jour le firmware | `devices/{id}/synchronize`, NOTIFY `check-sync;reboot=true`, paquets firmware provd | Partiel (resync pour l'heure seulement) |
| Bibliothèque de modèles (165 modèles par marque), modèles perso, firmwares, images | greffons provd + modèles personnalisés | Manque |

### Comment donner la liberté sans casser l'automatique : 3 étages

1. **Formulaire guidé** par poste (et par défaut du client) : les ~25 réglages
   ci-dessus, avec la valeur du modèle en grisé. Rien de rempli = Telora décide.
2. **Profils de postes** (= « Custom Templates » Yeastar) : un profil par client
   ou par usage (accueil, entrepôt, salle de réunion), appliqué à N postes.
   Ordre d'héritage : défaut GC, puis client, puis profil, puis poste.
   C'est la même logique que la config `telora-<poste>` déjà en place.
3. **Mode expert « paramètres bruts »** : un éditeur clé/valeur par marque
   (`static.auto_provision...` Yealink, `P` Grandstream, clés Fanvil), injecté
   dans le fichier du poste. C'est la porte de sortie pour tous les cas pointus,
   exactement comme les « Options PJSIP » du trunk.

Point dur à vérifier avant de coder l'étage 3 : les paramètres standards de
provd (langue, VLAN, NTP, mots de passe, DTMF, SRTP, transport, LDAP Wazo)
passent par l'API. Les réglages propres à une marque (sonneries, rétroéclairage,
double appel...) passent par les **modèles personnalisés** des greffons provd
(fichiers sur le serveur Wazo, par modèle ou par MAC). L'API confd ne les écrit
pas : il faudra un petit service sur le serveur Wazo, ou les monter dans le
conteneur. À tester sur la démo avant d'annoncer quoi que ce soit.

## 3. L'utilisateur (Extension : User, Presence, Voicemail, Features, Advanced, Security)

| Yeastar | Wazo | Telora |
| --- | --- | --- |
| Nom, e-mail, mobile, langue, numéro, nom présenté | `users` | OK |
| Plusieurs appareils en même temps (poste + softphones) | plusieurs lignes par utilisateur, `max_contacts` de l'AOR | Manque |
| Numéro présenté, numéro d'urgence, choix du numéro par code court | `outgoing_caller_id`, numéro présenté de la sortie | Partiel (pas de choix par code court : Hors Wazo) |
| 6 statuts de présence, chacun avec ses renvois | DND + 3 renvois | Partiel. Proposition : **profils de présence stockés dans Telora** qui posent les renvois (même mécanique que « Fermer maintenant ») |
| Renvois internes / externes séparés | non (un renvoi pour tous) | Hors Wazo |
| Sonner le mobile en même temps, confirmation d'appel | pas natif | Hors Wazo (faisable par groupe utilisateur + numéro externe) |
| Durée de sonnerie | `ring_seconds` | À exposer si absent |
| Messagerie : PIN, date/heure, numéro appelant, durée, annonce par statut | `voicemails` : `ask_password` + `options` (`saycid`, `envelope`, `sayduration`) | Partiel : ajouter les options et l'annonce |
| Musique d'attente par utilisateur, tonalité de retour | `music_on_hold`, `ringing_time` | Manque |
| Droit d'enregistrer à la demande (*1) | `online_call_record_enabled` | Manque (enregistrement global seulement) |
| Patron / secrétaire | `callfilters` | Partiel (lecture) : à rendre modifiable |
| Écoute / chuchotement / intervention | droits calld à définir | Manque (déjà noté) |
| Ligne : DTMF, transport, qualify, T.38, NAT, SRTP | options de l'endpoint SIP de la ligne | Partiel (lecture). **Gain rapide : réutiliser l'éditeur Avancé du trunk sur les lignes** |
| Enregistrement à distance autorisé, restriction IP, User-Agent | AOR `contact_permit` / `contact_deny`, `identify` | Manque. Attention à la règle validée : les postes clients doivent pouvoir s'enregistrer sans liste blanche. Donc option, jamais par défaut |
| Interdire les sorties, l'international, hors horaires | `callpermissions` + horaires sur la sortie | Partiel (activer / désactiver un droit existant) : permettre la création |
| Durée max d'appel, fréquence d'appels | pas natif | Partiel (alertes Telora) |

## 4. Touches (Function Keys)

Types Yeastar relevés : Line, BLF, Speed Dial, Set Presence, Check Voicemail,
Check Group Voicemail, Park & Retrieve, Intercom, DTMF, Agent Login/Logout,
Agent Pause/Unpause, LDAP Directory, Boss-Secretary, Call Forward, Action URL.

Telora couvre déjà tout sauf :
- **Touches de ligne** (position des lignes SIP sur le poste, 2 lignes sur un
  T73W comme chez ce client) : à faire par paramètre de poste ;
- **DTMF** et **Action URL** : pas des types Wazo, passent par l'étage 3 ;
- **Modèles de touches** (« Apply Function Keys Template ») : Wazo a les
  `funckeys/templates`, Telora les affiche avec un cadenas. Manque l'écran pour
  les créer et les appliquer à plusieurs postes d'un coup.

## 5. Trunk

Couvert, et mieux rangé que Yeastar (voir `raccordement.md`). Reste :
- nombre max d'appels simultanés (Yeastar « Maximum Concurrent Calls ») ;
- bascule sur un autre trunk selon le code SIP d'échec (Wazo : ordre des trunks
  dans la sortie, sans choix du code) ;
- « Return 302 on External Forward » : Hors Wazo.

## 6. Routes, groupes, SVI

| Yeastar | Wazo | Telora |
| --- | --- | --- |
| Route entrante : horaires, destination ouvert / fermé / férié, tonalité de retour | `incalls` + `schedules` | OK (plan d'appel) |
| Route entrante selon le numéro de l'appelant | pas natif | Hors Wazo |
| Détection de fax sur la route | pas natif (destination fax) | Hors Wazo |
| Route sortante : motifs, suppression, préfixe, trunks de secours, mot de passe, horaires | `outcalls` (strip, prefix), `callpermissions`, `schedules` | Partiel (lecture GC) |
| Groupe : horaires propres, annonce d'entrée, tonalité de retour, Alert-Info | `groups` + `schedules` | Partiel : annonce d'entrée et Alert-Info à ajouter |
| SVI : répétitions, délai de réponse, délai entre chiffres | `max_tries`, `timeout` | À vérifier dans l'écran |
| SVI : composer directement un poste, une sortie, sa messagerie | pas natif | Hors Wazo |

## 7. Réglages du serveur (PBX Settings, Feature Code)

| Yeastar | Wazo | Telora |
| --- | --- | --- |
| Ports SIP / RTP, minuteries d'enregistrement, qualify | `asterisk/sip/general`, `sip/transports`, `rtp` | Manque (réservé GC) |
| Codecs globaux, TLS, session timers, QoS (ToS/CoS), T.38, invités | PJSIP global et modèles | Manque (réservé GC) |
| Codes de service (transfert, renvois, interception, parking, écoute, files, présence...) | `extensions/features` (modifiables) | Partiel (lecture) |
| Parking : plage, délai, destination au délai, musique | `parkinglots` | Partiel (lecture) |
| Interception, interphone | `callpickups`, `pagings` | Partiel (lecture) |

## 8. Ce qui n'a rien à faire dans Telora

Linkus (applis Yeastar), AI Toolbox, Messaging (SMS/WhatsApp), Hotel
Management, AutoCLIP, Call Flow Designer (Telora a déjà son plan d'appel visuel).

## 9. Ordre conseillé

Fait (branche `feature/reglages-postes`, voir [reglages-postes.md](reglages-postes.md)) :
étapes 1, 2 et 6 (réglages guidés et bruts, niveau client et poste, firmware dans la
fiche, avancé des lignes SIP). Le bouton « Redémarrer » n'est pas utile : la
resynchronisation Wazo redémarre déjà le poste. Les sorties (routes sortantes) sont
déjà modifiables dans Trunk.


1. Réglages de poste guidés (étage 1) : langue, VLAN, codecs de ligne, double
   appel, décroché auto, mode de transfert, mots de passe user, 2e NTP.
   Plus colonne firmware / IP / statut et actions Resynchroniser / Redémarrer.
2. Avancé des lignes SIP en réutilisant l'éditeur du trunk.
3. Passer en écriture : codes de service, parking, interception, interphone,
   filtrage patron / secrétaire, droits d'appel, routes sortantes.
4. Profils de postes (étage 2) et modèles de touches.
5. Profils de présence, options de messagerie, enregistrement à la demande.
6. Paramètres bruts par marque (étage 3), après test du mécanisme de modèles
   personnalisés provd sur la démo.
7. Réglages serveur SIP (GC seulement).

## 10. Remarques sur le Yeastar audité (à signaler au client / support)

- Sauvegarde planifiée **désactivée**.
- Serveur e-mail en erreur : les notifications (messagerie, appels manqués)
  ne partent pas.
- Groupe « Accueil » : délai de sonnerie de 200 s, probablement une erreur.
- SVI « Predec » : délai de réponse et entre chiffres à 1 s, très court.
