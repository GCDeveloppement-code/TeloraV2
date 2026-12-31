# Réglages des postes et avancé des lignes SIP

Équivalent des onglets « Phone », « Advanced » et « Security » d'une extension
Yeastar (voir [audit-yeastar.md](audit-yeastar.md)). Réservé aux comptes GC,
chaque enregistrement est tracé avec ses changements.

## Réglages des postes (onglet Postes)

- Carte **Réglages des postes du client** : réglages communs à tous les postes.
- Fiche d'un poste > **Réglages du poste** : réglages propres au poste, qui
  l'emportent. Un champ vide reprend la valeur du client (affichée en grisé).
- **Appliquer** : un poste ne lit sa configuration qu'en se resynchronisant, ce qui
  le redémarre et coupe un appel. « Cette nuit » (par défaut) : la tâche de 3 h
  resynchronise les postes concernés (désactivée dans Admin, Postes, ou avec `TELORA_CLOCK_NIGHTLY=0` :
  il faut alors choisir « Maintenant »). Un poste dont l'envoi échoue reste en attente pour la nuit
  suivante et son adresse MAC est notée dans le journal. « Maintenant » : tout de suite.

### Téléphone fixe ou sans fil

La fiche d'un poste ne montre que les réglages de sa famille (`fam` dans
`phone-settings.ts`). Fixe : port PC, touches, écran, voyants, sonnerie. Sans fil :
groupe « Combinés », envoyé à la borne et appliqué à tous ses combinés, avec
`auto_provision.handset_configured.enable = 1`. Au niveau du client, quand il a les deux
familles, chaque réglage réservé à une seule le dit. Clés tirées du guide
d'administration du W60P ; à vérifier sur une W70B et un W80DM réels.

### Sonneries Telora

Le réglage « Sonnerie » propose dix sonneries Telora (liste dans `ringtones.ts`, fichiers dans
`frontend/public/sonneries/`) puis celles de Yealink. **Onde** est posée d'office chez les clients
créés ensuite (Admin, Postes, réglages de départ) ; un client existant garde la sienne.
Pour une sonnerie Telora, le poste reçoit `ringtone.url`, qui lui fait télécharger le fichier,
puis `phone_setting.ring_type`. Le fichier vient de `https://prov.appgcd.fr/sonneries/`
(`TELORA_RINGS_URL` pour une autre adresse), public et sans clé. Les combinés sans fil n'ont pas ce réglage.
Ajouter une sonnerie : un WAV PCMU 8 kHz mono de 100 Ko au plus et une ligne dans la liste (vérifiés par les tests).

Le fond d'écran (`y_wall`, liste et tailles dans `wallpapers.ts`) se choisit dans l'espace client,
page « Téléphones ». Le poste reçoit `wallpaper_upload.url` puis `phone_setting.backgrounds`. Écran
couleur seulement : voir `docs/espace-client.md`.
À vérifier sur un vrai poste : téléchargement et volume.

### Trois étages

| Étage | Marques | Comment ça arrive au poste |
| --- | --- | --- |
| Guidé : langue, VLAN (port réseau et port PC), DNS, DTMF, SRTP, transport SIP, voyant de messagerie, chiffrement des fichiers, syslog | toutes | paramètres standards de wazo-provd, traduits par le greffon de la marque |
| Guidé Yealink : double appel, décroché auto, interphone, transfert par touche, DTMF masqués, uaCSTA, format heure et date, rétroéclairage, économiseur, langue web, voyants, sonnerie, tonalités du pays | Yealink | lignes `clé = valeur` ajoutées en fin de fichier (modèle Telora, voir plus bas) |
| Paramètres bruts Yealink : toute clé du fichier `.cfg` | Yealink | idem, après les guidés : la dernière valeur l'emporte |

Clés brutes interdites (refusées par le serveur) : `account.*` (compte SIP),
`static.auto_provision.*`, `auto_provision.*`, `static.zero_touch.*` (provisioning),
`security.*`, `static.security.*`, `static.firmware.*`, `firmware.*`, certificats,
`action_url.*`, `features.action_uri*` (envoi d'événements à l'extérieur) et les
clés `local_time.*` gérées par « Heure des postes ». Pas de retour à la ligne dans
une valeur : impossible d'injecter une autre clé.

### Où c'est rangé dans Wazo

Chaîne des configurations wazo-provd, la plus précise l'emporte :

```
telora-<poste>        mot de passe, heure, réglages propres au poste
  -> telora-cli-<tenant>   réglages du client (créée au premier besoin, langue française)
    -> defaultconfigdevice  Wazo (mot de passe commun, annuaire)
```

Dans chaque niveau : les clés standards, `X_telora_set` (valeurs guidées, pour les
relire), `X_telora_raw` (paramètres bruts) et le texte Yealink
(`X_telora_extra_client` pour le client, `X_telora_extra` pour le poste).

- Enregistrer les réglages du client rattache tous ses postes à
  `telora-cli-<tenant>` (un ancien poste reçoit sa configuration propre avec l'heure).
- La langue ne fait plus partie de l'heure des postes : l'ancienne valeur `fr_FR`
  posée sur chaque poste est retirée au premier enregistrement, sinon elle
  masquerait la langue du client.
- Remplacer un poste : ses réglages propres passent au nouveau, avec son mot de passe.
- Le mot de passe d'administration commun se retrouve en remontant la chaîne.

### Modèle Yealink Telora

Le texte Yealink n'est écrit dans le fichier du poste que si le modèle du greffon le
prévoit. Une fois ce modèle en place, **chaque changement fait dans Telora s'applique
tout seul** : wazo-provd régénère le fichier du poste dès que sa configuration change.

Le modèle se maintient lui-même : `telora-yealink-templates` recopie `base.tpl` de
chaque greffon Yealink dans `var/templates/` avec le texte Telora, et une unité
systemd (`telora-yealink-templates.path`) le relance dès qu'un greffon est installé ou
mis à jour. Il ne réécrit que ce qui a changé et ne redémarre wazo-provd que dans ce cas.

Seule étape manuelle, une fois par serveur Wazo (depuis l'hôte, en root, dans le
dépôt) :

```bash
incus file push -r deploy wazo/root/
incus exec wazo -- bash /root/deploy/wazo-provisioning.sh
```

Sans ce modèle, les réglages guidés communs marchent ; les réglages Yealink restent
enregistrés et arrivent au poste dès que le modèle est posé.

## Avancé des lignes SIP (Lignes SIP > clic sur une ligne)

| Onglet | Contenu | Wazo |
| --- | --- | --- |
| Réglages | Média et DTMF, NAT, Appareils (nombre d'appareils en même temps, présence), Sécurité (adresses autorisées ou refusées), Minuteries, Identité ; transport | options de l'endpoint et de l'AOR (`endpoints/sip/{uuid}`) |
| Codecs | ordre au glisser-déposer ; vide = codecs du modèle `global` | `allow = !all,...` |
| Options PJSIP | clé = valeur libres, liste blanche ; options posées dans Wazo hors liste affichées en lecture seule | idem |

Jamais modifiables depuis Telora : authentification (identifiant, mot de passe),
`context`, `set_var`, `callerid`, `contact`, groupes d'interception. Les options
posées dans Wazo hors de la liste blanche restent telles quelles à l'enregistrement.

## À vérifier sur le Wazo de démonstration avant un client réel

- Clés Yealink guidées : reprises du guide d'administration Yealink, à confirmer sur
  un T4x et un T5x (une clé inconnue est ignorée par le poste, sans casse).
- Rendu du modèle Telora par wazo-provd après `wazo-provisioning.sh`.
- Fanvil et Grandstream : seuls les réglages guidés communs sont gérés. Les clés
  propres à ces marques demanderaient leur propre modèle (format XML pour
  Grandstream).
