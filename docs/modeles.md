# Modèles d'installation

Structure de départ d'un client : rôles, groupes, files, menus, messageries partagées, horaires et chemin
des appels. Réservé aux équipes GC.

- **Création d'un client** : choix du modèle, nom des personnes et leur rôle. Une liste copiée d'un tableur
  (nom, numéro, rôle) se colle dans un nom. Sans numéro, le premier numéro libre est donné, hors urgences.
- **Client existant** (Vue d'ensemble, Raccourcis) : « Partir d'un modèle » ajoute les éléments du modèle. Le
  chemin des appels et les horaires en place ne sont remplacés que si l'interrupteur est activé.
- **Enregistrer comme modèle** : garde la structure du client, sans nom de personne, numéro ni son.
- **Admin, Modèles** : tout se modifie, se duplique et se remet à l'origine.

Un modèle n'écrit que dans le brouillon : rien ne part dans Wazo avant « Publier ». Les points à finir (annonce
à enregistrer, destination à choisir) sont listés sur la fiche du client et retirés à la publication.

Non couverts : les sons et les services qui s'appliquent tout de suite (parkings, interception, filtrage).

Code : `backend/src/config/templates.ts` (contrôle, pose, enregistrement), réglage `clients.templates` de la
table `Setting`, écrans dans `frontend/components/templates/` et `frontend/components/admin/Templates.tsx`.
