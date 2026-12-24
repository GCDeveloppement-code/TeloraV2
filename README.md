# Telora

Interface de gestion de la téléphonie Wazo pour GC Développement (marque blanche : GC › Partenaire › Client).

- `backend/` : NestJS 11, Prisma 6, PostgreSQL 16. Seul point de contact avec Wazo.
- `frontend/` : Next.js 15 (App Router), React 19.
- `deploy/` : configuration nginx du serveur.

## Sécurité (principes)

- Tout est fermé par défaut : une route API n'est publique que si elle le déclare.
- Connexion : mot de passe haché Argon2id, puis double authentification TOTP obligatoire.
- Session serveur dans un cookie `__Host-` httpOnly, Secure, SameSite=Strict ; empreinte SHA-256 en base, révocable.
- Verrouillage après 5 échecs, limites de débit (nginx et Nest), contrôle d'origine sur toute écriture.
- Cloisonnement partenaire : un client hors périmètre répond 404, jamais 403.
- Historique en ajout seul, protégé par un déclencheur PostgreSQL.
- Wazo n'est joignable que sur le réseau interne du serveur, certificat épinglé.
- Espace du client final (`/espace`) : session à part, lien, mot de passe et TOTP, voir `docs/espace-client.md`.
- Conteneurs en lecture seule, sans privilèges, ports liés à 127.0.0.1.

Secrets : uniquement dans `.env` sur le serveur (jamais commité), voir `.env.example`.

## CI/CD

Chaque push est vérifié par GitHub Actions (types, build, tests contre un faux Wazo,
parcours dans un navigateur, images Docker). Chaque push sur `develop` est ensuite
déployé sur le serveur de démonstration, avec retour automatique à la version
précédente si Telora ne répond plus. Détails et mise en place : `docs/cicd.md`.

## Comptes

Pas d'inscription libre. Un compte GC ouvre l'écran « Comptes » (menu de gauche de
l'accueil), saisit le nom, l'adresse et le type (équipe GC ou partenaire, avec le
partenaire choisi) et obtient un lien d'accès à envoyer. Ce lien sert une seule fois,
expire après 72 heures, permet de choisir son mot de passe (12 caractères au moins)
puis impose la double authentification. « Réinitialiser » donne un nouveau lien et
déconnecte la personne ; « Désactiver » coupe l'accès immédiatement. Tout est tracé
dans le journal. Le tout premier compte se crée sur le serveur avec
`docker compose exec backend node dist/seed/create-admin.js adresse "Nom"`.

## Partenaires et clients

Réservé aux équipes GC, depuis l'accueil :

- **Nouveau partenaire** (menu de gauche) : nom, couleur de son espace, et
  identifiant Synapse s'il existe. « Modifier », en haut de l'espace d'un
  partenaire, permet de le corriger.
- **Nouveau client** : partenaire, nom, ville, numéro principal, note interne.
  Telora crée aussitôt son tenant dans Wazo, avec un contexte interne (numéros
  100 à 199) et un contexte entrant. Si Wazo refuse une étape, rien n'est gardé.
  « Modifier », sur la fiche client, corrige ces informations.

Tout est tracé dans l'historique. Liaison avec Synapse : `docs/synapse.md`.

## Installation du serveur

1. `sudo python3 deploy/wazo_service_account.py` : compte de service Telora dans Wazo.
2. `sudo deploy/install.sh` : `.env`, construction et démarrage.
3. Premier compte GC : commande `create-admin` ci-dessus.

Postes en panne chez tous les clients, causes et actions groupées : `docs/parc.md`.

Réglages communs à tous les clients : page Admin, `docs/admin.md`.
Place restante sur le serveur et problèmes à venir : `docs/charge-serveur.md`.

« Pourquoi ça ne sonne pas ? » et simulation avant de publier : `docs/diagnostic-appels.md`.

Changer de serveur : `docs/migration.md` (ordre des étapes, tout ce qui dépend de
l'adresse publique). Contrôle d'un serveur : `sudo python3 deploy/verifier-serveur.py`.
