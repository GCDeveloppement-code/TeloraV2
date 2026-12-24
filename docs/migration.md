# Migrer Telora et Wazo sur un autre serveur

Règle : tout ce que le serveur exige est dans le dépôt, ou listé ici. Ce qui suit
le dépôt tout seul ne demande rien. Le reste se fait dans l'ordre ci-dessous, puis
`deploy/verifier-serveur.py` dit ce qui manque. On ne déclare pas la migration
finie tant qu'il n'affiche pas « Tout est en place » et que les appels (entrant,
sortant) et un poste ne sont pas testés.

## Avec les scripts (57.129.161.129, serveur partagé avec Synapse)

`deploy/bascule/` fait tout ce qui suit, sur le modèle de la bascule de Synapse. La
suite de ce document reste la référence pour comprendre ou reprendre une étape à la main.

| Quand | Ancien (debian) | Nouveau (marco) |
| --- | --- | --- |
| Avant | | `bascule-nouveau.sh verifier` (ne change rien) |
| Avant | `bascule-ancien.sh preparer` | |
| Avant | | `bascule-nouveau.sh preparer "<clé>"` |
| Avant | `bascule-ancien.sh tester "<ligne>"` | |
| Jour J | `bascule-ancien.sh basculer` (coupe Telora et les appels) | |
| Jour J | | `bascule-nouveau.sh basculer` |
| Jour J | | `setup-cicd.sh`, secrets et variable `TELORA_URL` dans GitHub, `verifier-serveur.py` |
| Problème | 2. `bascule-ancien.sh retour` | 1. `bascule-nouveau.sh retour` |
| Lendemain | `bascule-ancien.sh fermer` | `bascule-nouveau.sh fermer` |

- **Ports** : 4100 et 4101 sont à Synapse prod sur ce serveur. Telora y prend 4200 et 4201
  (`TELORA_FRONT_PORT`, `TELORA_BACK_PORT` dans `.env`).
- **Apache, pas nginx** : c'est l'Apache de Synapse qui tient 80 et 443. Telora y ajoute deux
  sites (`deploy/apache-telora.conf`, `deploy/apache-prov.conf`), rechargés sans redémarrage.
  `telora-deploy` choisit Apache quand il est actif, nginx sinon. Différence avec nginx : le
  débit de `/api/auth/` et du provisioning n'est plus limité par le serveur web ; restent les
  limites de Telora et le fail2ban de Wazo.
- **Pare-feu fermé par défaut** : `deploy/wazo-nat.sh` ouvre les ports de Wazo, et le DHCP et
  le DNS du conteneur. Rien d'autre ne change dans les règles existantes.
- **SSH** : réservé au groupe `ssh-users`, `telora-deploy` doit y être.
- **Conteneurs** : `telora-db-1`, `telora-backend-1`, `telora-frontend-1` et le volume
  `telora_db_data` (`COMPOSE_PROJECT_NAME` dans `.env`), séparés de ceux de Synapse.
- **Jamais deux Wazo allumés** : ils s'enregistreraient tous les deux chez l'opérateur et
  les appels entrants partiraient vers l'un ou l'autre.
- **Adresse** : Telora passe de `telora.quentindurant.com` à `telora.appgcd.fr` (`APP_ORIGIN`
  dans `.env` ; `telora-deploy` met ce nom dans Apache). `prov.appgcd.fr` ne change pas de nom.
- **Postes** : aucun poste n'est branché sur Telora au 23/12/2026, rien à prévoir. Sinon : un
  poste en service reste enregistré à l'ancienne adresse, le nouveau Wazo ne peut pas le
  prévenir. Il faut le redémarrer une fois le DNS changé.
- Même version de Wazo des deux côtés : une mise à jour se fait à part, jamais le même jour.

## Ce qui suit le dépôt tout seul

| Élément | Comment |
| --- | --- |
| Code Telora | chaque push sur `develop` (CI puis `telora-deploy`) |
| Pare-feu du Wazo (SIP, voix, provisioning, annuaire) | `deploy/wazo-nat.sh`, rejoué à chaque déploiement et au démarrage |
| Script de déploiement | `telora-deploy` se recopie depuis le dépôt après chaque déploiement réussi |
| Modèle Yealink Telora | unité `telora-yealink-templates.path` dans le conteneur Wazo |

## Ce qui dépend de l'adresse du serveur (le piège)

Ces valeurs contiennent l'adresse publique. Elles ne changent pas toutes seules.

| Où | Valeur | Conséquence si oubliée |
| --- | --- | --- |
| DNS (OVH) `telora.quentindurant.com`, `prov.appgcd.fr` | enregistrement A | Telora et le provisioning injoignables |
| Wazo `confd sip/transports`, transport-udp | `external_signaling_address`, `external_media_address` | appels sans voix, entrants perdus |
| Wazo `confd registrars/default` | `main_host`, `proxy_main_host` | les postes s'enregistrent sur l'ancien serveur |
| Wazo `confd provisioning/networking` | `provision_host` | postes neufs non provisionnés |
| Wazo provd, configuration `base` | `X_xivo_phonebook_ip` | annuaire des postes vide |
| GitHub, secrets du dépôt (`deploy/nouvelle-cle.sh`) | `DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_SSH_KEY` | plus de déploiement |

Les postes en service gardent l'ancienne adresse jusqu'à ce qu'ils retéléchargent
leur configuration. Il faut donc les redémarrer une fois le DNS changé.

Rien à changer chez UNYC : le trunk s'enregistre, l'opérateur suit l'adresse.

## Avant de couper l'ancien serveur

1. Baisser le TTL des deux enregistrements DNS (300 s) la veille.
2. Sauvegarder :
   - base Telora : `docker compose exec -T db pg_dump -U telora telora > telora.sql`
     (dans `/opt/telora/app`) ;
   - `/opt/telora/app/.env` : **`TELORA_SECRET_KEY` doit être gardée**, sinon ce
     qu'elle chiffre en base (clés des liaisons comprises) devient illisible ;
   - `/opt/telora/secrets/` et `/root/telora-secrets/` ;
   - le conteneur Wazo entier : `incus stop wazo && incus export wazo wazo.tar.gz`
     (tenants, lignes, trunks, provd, clés de provisioning : tout part ensemble).

## Sur le nouveau serveur, dans l'ordre

1. Paquets : docker (compose), incus, nginx (ou Apache), certbot, nftables, python3.
2. Wazo : `incus import wazo.tar.gz && incus start wazo`. Garder l'adresse
   10.77.0.10 sur `incusbr0` (sinon : `WAZO_IP` pour les scripts, `WAZO_URL` dans
   `.env`).
3. Code : `git clone` dans `/opt/telora/app`, remettre `.env`, `/opt/telora/secrets/`
   et `/root/telora-secrets/`.
4. `sudo bash deploy/install.sh`, puis remettre la base :
   `docker compose exec -T db psql -U telora telora < telora.sql`.
5. nginx : `certbot certonly` pour les deux noms (les confs du dépôt pointent déjà
   vers les certificats). Les confs `deploy/nginx-telora.conf`, `nginx-prov.conf` et
   `telora-proxy.conf` ne se copient plus à la main : `telora-deploy` les installe,
   fait `nginx -t` puis recharge nginx (anciennes confs rétablies si le test échoue).
   Il crée aussi `PROV_HIT_SECRET` dans `.env` et `/etc/nginx/telora-prov-hit.conf` :
   (sous Apache : `/usr/local/sbin/telora-prov-hit`)
   c'est ce qui permet de voir qu'un poste a rechargé sa configuration (état « Rechargé »).
   Lancer `telora-deploy develop` une fois après l'étape 4.
6. `sudo bash deploy/wazo-nat.sh --install` (ensuite, les déploiements s'en chargent).
7. Dans le conteneur : `incus file push -r deploy wazo/root/` puis
   `incus exec wazo -- bash /root/deploy/wazo-provisioning.sh` (avec `--strict` si
   l'ancien serveur exigeait déjà la clé).
8. Les quatre réglages Wazo du tableau ci-dessus :
   `sudo python3 deploy/wazo-adresse.py <ancienne> <nouvelle>`.
9. DNS : les deux enregistrements A vers la nouvelle adresse.
10. CI : `sudo bash deploy/setup-cicd.sh <adresse> <port ssh>`, puis
    `bash deploy/nouvelle-cle.sh` depuis le PC (adresse et empreinte en tête du script).
11. `sudo python3 deploy/verifier-serveur.py` jusqu'à « Tout est en place ».
12. Redémarrer les postes, puis tester : appel sortant, appel entrant sur chaque
    numéro, un poste qui redémarre, la page Telora depuis l'extérieur.

## Ouverture du Wazo

Le Wazo est ouvert à toutes les IP (décision du 14/12/2026, comme le Wazo de prod
actuel) : les postes des clients et les opérateurs viennent de partout. La protection
est fail2ban dans le conteneur, contrôlé par `verifier-serveur.py`. Pour revenir à un
filtrage par IP : `FILTRE=1` et `BUREAUX` dans `deploy/wazo-nat.sh`, en y mettant
aussi les IP de chaque opérateur, sinon les appels entrants sont jetés. Ne jamais
modifier la table ou `/etc` à la main : le déploiement suivant remet le dépôt.

Le provisioning HTTPS (`deploy/nginx-prov.conf`) reste limité à l'adresse des
bureaux (`allow`) : à ouvrir avant la mise en service chez les clients.
