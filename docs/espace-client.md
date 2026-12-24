# Espace client

La page que le client final ouvre lui-même pour gérer le strict minimum de sa
téléphonie. Elle est à l'adresse `/espace` et ne montre ni Telora, ni GC, ni Wazo :
seulement le nom du partenaire et celui du client.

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

| Permission | Ce que le client peut faire |
| --- | --- |
| Fermer et rouvrir | fermer jusqu'au lendemain, rouvrir |
| Fermetures prévues | ajouter ou supprimer des jours de fermeture |
| Renvois | renvoyer une ligne vers un numéro français ou un collègue |
| Messages | écouter et supprimer ceux des boîtes **partagées**, jamais des boîtes personnelles |
| Appels manqués | voir ceux des 7 derniers jours |

Une permission retirée ou un accès coupé s'applique à la requête suivante.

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
