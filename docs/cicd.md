# CI/CD

## Intégration continue (`.github/workflows/ci.yml`)

À chaque push (sauf `develop`, voir plus bas) et à chaque pull request :

| Étape | Ce qui est vérifié |
| --- | --- |
| Backend | `npm ci`, `prisma generate`, types (`npm run lint`), `npm run build`, tests du service d'exploitation contre un faux Wazo (`npm test`, fichiers `backend/test/`) |
| Frontend | `npm ci`, types (`npm run lint`), `next build` |
| Parcours dans un navigateur | Next + `tests/e2e/mock.js` (le vrai `OpsService` branché sur le faux Wazo), puis `tests/e2e/test_ui.py` avec Playwright : brouillon, glisser-déposer, horaires, publication, fermeture, versions, les 21 écrans d'exploitation et leurs actions, affichage mobile. Les captures d'écran sont gardées 7 jours dans l'onglet Actions. |
| Images Docker | `docker build` du backend et du frontend |

Aucun secret n'est utilisé par la CI (l'annonce Discord est dans `deploy.yml`).

Lancer les mêmes contrôles sur sa machine :

```bash
cd backend && npm ci && npx prisma generate && npm run lint && npm run build && npm test
cd ../frontend && npm ci && npm run lint && npm run build
# parcours navigateur (pip install playwright && python -m playwright install chromium)
(cd frontend && npx next start -p 3000 &) ; node tests/e2e/mock.js & python3 tests/e2e/test_ui.py
```

## Déploiement continu (`.github/workflows/deploy.yml`)

- **Automatique** : chaque push sur `develop` relance toute la CI, puis déploie en
  production (https://telora.appgcd.fr) si elle est verte. Fusionner, c'est mettre en ligne.
- **À la main** : onglet Actions, « Déploiement », « Run workflow », pour relancer `develop`.
  Une autre branche n'est jamais déployée.

GitHub se connecte en SSH avec le compte `telora-deploy`. Ce compte n'a pas de mot de
passe et sa clé ne peut lancer qu'une commande : `/usr/local/sbin/telora-deploy`
(copie de `deploy/telora-deploy.sh`, propriété de root). Ce script :

1. refuse tout nom de branche bizarre ;
2. refuse de toucher au serveur si quelqu'un y a modifié le code à la main ;
3. récupère la branche, reconstruit et redémarre avec `docker compose` ;
4. attend que `/api/health` et la page de connexion répondent (2 min 40 au plus) ;
5. sinon revient à la version précédente et échoue (la CI passe au rouge) ;
6. une fois en ligne, réapplique le pare-feu du Wazo (`deploy/wazo-nat.sh`), le service de mise à
   jour de Wazo (`deploy/telora-maj-wazo.py`), le relevé de charge (`deploy/telora-charge.py`) et se recopie lui-même depuis le dépôt : une
   modification de ces fichiers arrive
   sur le serveur sans rien recopier à la main.

Un seul déploiement à la fois (verrou côté serveur et côté GitHub). Journal :
`/var/log/telora-deploy.log`.

### Mise en place (une seule fois)

Sur le serveur, en root, dans `/opt/telora/app` (après avoir récupéré cette branche) :

```bash
sudo bash deploy/setup-cicd.sh 57.129.161.129 715
```

Puis, depuis le PC (avec `gh` connecté à GitHub) :

```bash
bash deploy/nouvelle-cle.sh
```

Il crée une clé neuve, l'essaie et remplit les 4 secrets du dépôt (`DEPLOY_HOST`,
`DEPLOY_PORT`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_SSH_KEY`, dans Settings > Secrets and variables >
Actions). La clé privée n'est jamais affichée. Le relancer remplace la clé : à faire
dès qu'une clé a pu être vue.

Conseillé dans GitHub :

- Settings > Branches : protéger `develop` (pull request obligatoire, CI verte
  obligatoire). C'est ce qui empêche un push direct d'arriver sur le serveur.
- Settings > Environments, `production` : « Required reviewers » si chaque déploiement doit être validé
  par quelqu'un.

### Annonce sur Discord

Chaque déploiement (réussi, en échec, bloqué par la CI) est annoncé dans le salon ci-cd si le secret
`DISCORD_WEBHOOK_URL` existe : dépôt > Settings > Secrets and variables > Actions > New repository
secret. Voir [alertes-discord.md](alertes-discord.md).

### Limites

- Si le dépôt passe en privé, le serveur doit pouvoir lire GitHub : ajouter une
  « deploy key » en lecture seule au compte root du serveur.
- Le retour en arrière remet l'ancien code, pas l'ancienne base : une migration de
  base déjà appliquée reste en place. Les migrations doivent donc rester compatibles
  avec la version précédente (ajouter des colonnes, ne pas en supprimer dans le même
  lot).
- Le faux Wazo des tests suit le code source de Wazo, pas un vrai serveur : la CI ne
  remplace pas un essai sur le Wazo de démonstration.
