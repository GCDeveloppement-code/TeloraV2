# Migrer Telora et Wazo sur un autre serveur

Règle : tout ce que le serveur exige est dans le dépôt, ou listé ici. Ce qui suit
le dépôt tout seul ne demande rien. Le reste se fait dans l'ordre ci-dessous, puis
`deploy/verifier-serveur.py` dit ce qui manque. On ne déclare pas la migration
finie tant qu'il n'affiche pas « Tout est en place » et que les appels (entrant,
sortant) et un poste ne sont pas testés.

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
| GitHub, environnement `demo` | `DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_KNOWN_HOSTS`, `DEPLOY_SSH_KEY` | plus de déploiement |

Les postes en service gardent l'ancienne adresse jusqu'à ce qu'ils retéléchargent
leur configuration : après avoir changé le registrar, resynchroniser tous les postes
(Telora, onglet Postes, ou `confd devices/{id}/synchronize`).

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

1. Paquets : docker (compose), incus, nginx, certbot, nftables, python3.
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
   c'est ce qui permet de voir qu'un poste a rechargé sa configuration (état « Rechargé »).
   Lancer `telora-deploy develop` une fois après l'étape 4.
6. `sudo bash deploy/wazo-nat.sh --install` (ensuite, les déploiements s'en chargent).
7. Dans le conteneur : `incus file push -r deploy wazo/root/` puis
   `incus exec wazo -- bash /root/deploy/wazo-provisioning.sh` (avec `--strict` si
   l'ancien serveur exigeait déjà la clé).
8. Les quatre réglages Wazo du tableau ci-dessus : nouvelle adresse publique.
9. DNS : les deux enregistrements A vers la nouvelle adresse.
10. CI : `sudo bash deploy/setup-cicd.sh <adresse> <port ssh>`, puis remplacer les 4
    secrets de l'environnement `demo` dans GitHub.
11. `sudo python3 deploy/verifier-serveur.py` jusqu'à « Tout est en place ».
12. Resynchroniser les postes, puis tester : appel sortant, appel entrant sur chaque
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
