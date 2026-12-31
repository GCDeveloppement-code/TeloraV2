# Espace client

Le tableau de bord du client final : ses chiffres d'appels et les réglages du
quotidien. Il est à l'adresse `/espace`, avec la même présentation que Telora, mais ne
montre ni Telora, ni GC, ni Wazo : seulement le nom du partenaire et celui du client.

## Donner l'accès

Fiche client, onglet **Info** (comptes GC) : « Créer le lien du client ». On y règle
aussi les permissions et le contact affiché, on coupe l'accès ou on refait le lien.
L'onglet contient également le lien de provisioning, qui était dans Postes. Un compte
partenaire ne voit que ce dernier.

1. GC envoie le lien au client.
2. Le client choisit son mot de passe (12 caractères au moins). Le lien doit être
   activé dans le délai des invitations (page Admin, 72 h par défaut).
3. Il ajoute le compte dans une appli de codes et saisit le code.
4. Ensuite : lien, mot de passe et code à chaque connexion.

Il y a un seul accès par client, partagé par les personnes à qui il le confie.
« Nouveau lien » remplace le lien et efface le mot de passe et l'appli de codes :
c'est aussi la marche à suivre quand le client les a perdus.

## Permissions

| Permission | Ce que le client voit ou fait |
| --- | --- |
| Chiffres des appels | Vue d'ensemble, Numéros et files, appels en cours |
| Journal et export des appels | liste filtrable, export CSV sans limite de nombre (tracé dans l'historique) |
| Appels à rappeler | appels sans réponse des 7 derniers jours, pas encore rappelés |
| Noms et chiffres par salarié | page Équipe, noms dans le journal. **Coupée par défaut** : ce sont des données personnelles. Sans elle, les lignes directes sont regroupées |
| Fermer et rouvrir | fermer jusqu'au lendemain, rouvrir |
| Régler ses heures d'ouverture | la semaine des horaires suivis par le plan d'appel. Les accès créés avant l'ont si « Prévoir une fermeture » est ouverte |
| Prévoir une fermeture | ajouter ou supprimer des jours de fermeture |
| Régler les renvois | renvoyer une ligne vers un numéro français ou un collègue |
| Écouter les messages partagés | écouter et supprimer ceux des boîtes **partagées**, jamais des boîtes personnelles |
| Choisir sonnerie et fond d’écran | page Téléphones : écouter et choisir la sonnerie, choisir un fond ou envoyer une image, pour un téléphone ou pour tous |
| Personnaliser son espace | nom, logo, design, icônes et blocs de la vue d'ensemble. Coupée, l'espace reprend son apparence d'origine ; les choix du client sont gardés |

Une permission retirée ou un accès coupé s'applique à la requête suivante.

## Heures d'ouverture

Page « Horaires ». « Enregistrer » écrit tout de suite dans Wazo, sans passer par le
brouillon. Seule la semaine change : jours fériés, périodes réglées par GC et fermeture
en cours restent.

- Le changement devient une version (Suivi > Versions) : GC peut l'annuler.
- Un brouillon en cours suit, sauf les jours que le technicien y a déjà changés. Une fiche
  client ouverte avant le changement est rechargée au premier enregistrement.
- Si GC a changé les horaires pendant que le client les modifiait, rien n'est écrasé.

## Personnalisation

Page « Personnaliser ». Les choix sont gardés avec l'accès (`ClientAccess.look`), donc
les mêmes sur tous les appareils du client. Clair ou sombre, taille du texte et aides à
la lecture restent propres à chaque appareil.

- **Nom et logo** remplacent ceux du partenaire en haut du menu ; le nom du partenaire
  passe à côté du contact. Avant la connexion, la page reste au nom du partenaire.
- **Vue d'ensemble** : blocs à afficher, masquer et déplacer. Un bloc que la permission
  ne couvre pas n'est jamais proposé.
- **Logo** : réduit et converti en PNG par le navigateur. Le serveur n'accepte qu'un PNG
  de 200 Ko et 600 pixels de côté au plus, et ne le sert qu'à ce client.

## Téléphones

Le client écoute une sonnerie avant de la choisir et voit le fond comme sur le poste. Il
applique tout de suite ou la nuit suivante, car le poste redémarre. Seuls ces deux réglages lui
sont ouverts ; les autres réglages du poste ne bougent pas.

- **Sonnerie** : tous les téléphones fixes Yealink.
- **Fond d'écran** : écrans couleur seulement (T29G, T33, T34W, T44, T46, T48, T52S, T54, T56A,
  T57W, T58, T73, T74, T77U, T85W, T87W, T88). Les T30P, T31, T41, T42, T43U, T53 et T53W n'en ont pas.
- **Ni l'un ni l'autre** : combinés sans fil, Grandstream et Fanvil. L'espace renvoie au menu de l'appareil.
- **« Changer sur tous »** : la sonnerie devient celle du client, un poste ajouté ensuite l'aura.
  Le fond est posé sur chaque poste : un poste ajouté ensuite garde celui d'origine.
- **Image du client** : le navigateur l'envoie en JPEG, le serveur la réécrit à la taille de chaque
  écran (`PhoneWallpaper`, 8 images au plus). Le poste la lit à
  `https://prov.appgcd.fr/fonds/perso/`, sans session, sous un nom tiré au hasard. Les fonds
  proposés sont dans `frontend/public/fonds/`. `TELORA_WALLS_URL` change l'adresse.
- Dans Postes, le fond choisi se voit dans les réglages du poste, avec le retour à celui d'origine.

À vérifier sur un vrai poste : téléchargement du fond, et lisibilité des touches par-dessus.

## Ce que disent les chiffres

Ils sont calculés à partir du journal d'appels de Wazo (call-logd), à l'heure de Paris.

- **Reçus** : appels venus de l'extérieur. Les appels internes et les numéros bloqués
  n'y sont pas ; un appel transféré compte une fois.
- **Décrochés** : une personne a répondu. **Messagerie** : le répondeur a pris l'appel.
  **Manqués** : tout le reste.
- **Attente** : du début de l'appel au décroché, annonces comprises.
- **Dates choisies** : « Choisir les dates » prend n'importe quels jours déjà passés et, au
  besoin, une tranche horaire appliquée à chaque jour. Le choix vaut pour toutes les pages
  et pour les exports. La comparaison recule alors d'un nombre entier de semaines.
- **Comparaison** : même durée, arrêtée à la même heure. Aujourd'hui et hier se
  comparent au même jour de la semaine d'avant. Rien n'est affiché si le journal ne
  remonte pas assez loin.
- **Files d'attente** : statistiques de Wazo, qu'il recalcule toutes les 6 heures. Il les
  compte par heure entière : 9 h à 12 h 30 donne 9 h à 13 h pour les files seulement.

Ne sont pas affichés, faute de donnée fiable : les chiffres par groupe et par site, les
appels hors horaires, la « qualité de service » de Wazo.

Le journal est lu par pages de 1 000, gardé 60 secondes en mémoire par client et par
période. Au-delà de 30 000 appels, la page demande une période plus courte. L'export, lui,
n'a pas de plafond : il lit le journal mois par mois et écrit le fichier au fil de l'eau.
Il ne remonte pas plus loin que ce que Wazo a gardé.

## Protection

- Session à part (cookie `__Host-telora-espace`) : elle n'ouvre aucune route de
  Telora, et un compte Telora n'ouvre pas l'espace client.
- Le client vient toujours de la session, jamais de la requête : il n'existe pas de
  paramètre à changer pour voir un autre client.
- Le secret du lien est après le `#` : il ne part ni dans les journaux du serveur, ni
  dans l'en-tête `Referer`. La base n'a que son empreinte et une copie chiffrée, pour
  que GC puisse le recopier.
- Essais : 5 par minute et par adresse, puis blocage de l'accès après trop d'erreurs
  (page Admin), doublé à chaque série jusqu'à 24 h, avec une alerte Discord. Un client
  déjà connecté n'est pas coupé.
- Renvois limités aux numéros français non surtaxés et aux numéros internes du client.
- Une panne donne un message simple, jamais le texte d'erreur de Wazo.
- Chaque action est tracée dans l'historique, avec « (espace client) ».

Les fermetures prévues sont appliquées par Telora, vérifiées toutes les 60 secondes.
Code : `backend/src/portal/`, `frontend/components/portal/`, `frontend/app/espace/`.
