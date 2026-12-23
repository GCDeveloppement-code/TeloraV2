#!/usr/bin/env bash
# =============================================================================
#  BASCULE de Telora et Wazo : côté NOUVEAU serveur (57.129.161.129), qui
#  héberge déjà la prod de Synapse. En marco, avec sudo, dans cet ordre :
#    sudo bash bascule-nouveau.sh verifier           ne change RIEN : dit si Telora peut cohabiter
#    sudo bash bascule-nouveau.sh preparer "<clé>"   AVANT : incus, clé de transfert, certificat, TTL DNS
#    sudo bash bascule-nouveau.sh basculer           JOUR J, après « bascule-ancien.sh basculer »
#    sudo bash bascule-nouveau.sh dns                (re)fait pointer prov.appgcd.fr ici
#    sudo bash bascule-nouveau.sh retour             RETOUR ARRIÈRE : arrête tout ici, DNS vers l'ancien
#    sudo bash bascule-nouveau.sh fermer             LE LENDEMAIN : clé et fichiers retirés, TTL à 1 h
#
#  Synapse n'est jamais arrêté ni modifié. Apache est rechargé (pas redémarré).
# =============================================================================
set -euo pipefail
trap 'echo "ERREUR inattendue (ligne $LINENO) : $BASH_COMMAND" >&2' ERR
umask 022   # le code récupéré doit rester lisible par les conteneurs

IP_NOUVEAU=57.129.161.129
IP_ANCIEN=51.210.247.63
PORT_SSH=715
APP=/opt/telora/app
MARQUE=/opt/telora/.bascule          # posée par ce script : seul ce qui la porte peut être refait
FAIT=/root/bascule-telora-dns.txt    # posée quand le DNS a changé : on ne restaure plus par-dessus
DEPOT=/var/lib/telora-bascule
FRONT=4200                            # 4100 et 4101 sont à Synapse prod
BACK=4201
WAZO=10.77.0.10
PONT=incusbr0
TELORA=telora.appgcd.fr               # nouvelle adresse de Telora, pointe déjà ici
NOMS="prov.appgcd.fr"                 # nom à faire basculer (l'ancienne adresse de Telora ne bouge pas)
OVH_ENV=/opt/netbird/ovh.env
API=https://eu.api.ovh.com/1.0
MODE="${1:-}"

die()  { echo "ERREUR : $*" >&2; exit 1; }
etape(){ printf '\n\033[1;34m==> %s\033[0m  (%s)\n' "$*" "$(date +%H:%M:%S)"; }
ok()   { printf '  \033[32mOK\033[0m     %s\n' "$*"; }
KO=0
ko()   { printf '  \033[31mBLOQUE\033[0m %s\n' "$*"; KO=$((KO+1)); }
note() { printf '  À VOIR %s\n' "$*"; }
oui()  { local r; read -r -p "  $1 (oui/non) " r; [ "$r" = oui ]; }
dc()   { (cd "$APP" && docker compose "$@"); }

[ "$(id -u)" = 0 ] || die "lance-moi avec sudo."
grep -qF "$IP_NOUVEAU/" <<<"$(ip -4 -br addr)" || die "ce serveur n'a pas l'adresse $IP_NOUVEAU."

# ---------------------------------------------------------------- DNS (API OVH)
val(){ sed -n "s/^$1=//p" "$OVH_ENV" | tail -1; }
ovh(){
  local m=$1 url="$API$2" corps=${3:-} ts sig rep code AK AS CK
  [ -r "$OVH_ENV" ] || return 1
  AK=$(val OVH_APPLICATION_KEY); AS=$(val OVH_APPLICATION_SECRET); CK=$(val OVH_CONSUMER_KEY)
  ts=$(curl -fsS -m 15 "$API/auth/time") || return 1
  sig='$1$'$(printf '%s' "$AS+$CK+$m+$url+$corps+$ts" | sha1sum | cut -d' ' -f1)
  rep=$(curl -sS -m 20 -X "$m" "$url" -w '\n%{http_code}' -H 'Content-Type: application/json' ${corps:+--data "$corps"} \
        -H @<(printf 'X-Ovh-Application: %s\nX-Ovh-Consumer: %s\nX-Ovh-Timestamp: %s\nX-Ovh-Signature: %s\n' "$AK" "$CK" "$ts" "$sig")) || return 1
  code=${rep##*$'\n'}; [ "$code" -lt 400 ] || return 1
  printf '%s' "${rep%$'\n'*}"
}
entree(){   # entree <nom> : affiche l'identifiant de l'unique enregistrement A
  local ids; ids=$(ovh GET "/domain/zone/${1#*.}/record?subDomain=${1%%.*}&fieldType=A") || return 1
  [ "$(jq length <<<"$ids")" = 1 ] || return 1
  jq -r '.[0]' <<<"$ids"
}
dns_regler(){   # dns_regler <nom> <ip ou -> <ttl>
  local id z=${1#*.} ip=$2
  id=$(entree "$1") || return 1
  [ "$ip" != - ] || ip=$(ovh GET "/domain/zone/$z/record/$id" | jq -r .target) || return 1
  ovh PUT "/domain/zone/$z/record/$id" "{\"target\":\"$ip\",\"ttl\":$3}" >/dev/null || return 1
  ovh POST "/domain/zone/$z/refresh" >/dev/null
}
dns_public(){ curl -s -m 10 "https://cloudflare-dns.com/dns-query?name=$1&type=A" -H 'accept: application/dns-json' | jq -r '[.Answer[]?|select(.type==1)|.data][0] // empty'; }
dns_tous(){   # dns_tous <ip> <ttl> : par l'API si elle a le droit, sinon à la main
  local n
  for n in $NOMS; do
    if dns_regler "$n" "$1" "$2"; then ok "$n : enregistrement réglé par l'API OVH (TTL $2 s)"
    elif [ "$1" = - ]; then note "$n : pas d'accès par l'API. À la main chez OVH : TTL à $2 secondes"
    else note "$n : pas d'accès par l'API. À la main chez OVH, MAINTENANT : enregistrement A vers $1, TTL $2"; fi
  done
}

# ---------------------------------------------------------------- contrôle
verifier(){
  local p x l
  etape "Contrôle du serveur (lecture seule)"
  [ "$(uname -m)" = x86_64 ] && ok "$(. /etc/os-release; echo "$PRETTY_NAME"), $(nproc) CPU" || ko "architecture $(uname -m), Wazo est en x86_64"
  x=$(awk '/^MemAvailable/{print int($2/1024)}' /proc/meminfo)
  [ "$x" -ge 6000 ] && ok "mémoire disponible : $x Mo" || { [ "$x" -ge 4500 ] && note "mémoire disponible : $x Mo, juste (Wazo et Telora en utilisent 4000, Wazo peut monter à 7000)" || ko "mémoire disponible : $x Mo, il en faut 4500 au moins"; }
  for p in /var/lib /; do x=$(df -BG --output=avail "$p" | tail -1 | tr -dc 0-9); [ "$x" -ge 25 ] && ok "$p : $x Go libres" || ko "$p : $x Go libres, il en faut 25"; done
  for x in jq rsync curl python3 git iptables nft docker apache2ctl sha256sum; do command -v "$x" >/dev/null || ko "commande absente : $x"; done
  docker compose version >/dev/null 2>&1 || ko "docker compose (v2) absent"

  if [ ! -f "$MARQUE" ]; then
    for p in $FRONT $BACK; do [ -z "$(ss -Htln "sport = :$p")" ] && ok "port $p libre" || ko "port $p déjà pris"; done
    [ ! -e /opt/telora ] || ko "/opt/telora existe déjà et ne vient pas de ce script"
    ! docker volume inspect telora_db_data >/dev/null 2>&1 || ko "un volume Docker telora_db_data existe déjà"
    [ -z "$(docker ps -aq --filter label=com.docker.compose.project=app 2>/dev/null)" ] || ko "un projet Docker nommé « app » existe déjà"
  fi
  l=$(ss -Htln '( sport = :8667 or sport = :9498 )'; ss -Huln '( sport = :5060 or ( sport >= :10000 and sport <= :20000 ) )')
  [ -z "$l" ] && ok "ports de Wazo libres (5060, 8667, 9498, 10000 à 20000)" || { ko "des programmes écoutent sur les ports de Wazo :"; echo "$l" | sed 's/^/           /'; }

  x=$(ss -Htlnp '( sport = :80 or sport = :443 )')
  if [ "$(systemctl is-active apache2 2>/dev/null)" = active ] && grep -q '"apache2"' <<<"$x" && ! grep -qv '"apache2"' <<<"$x"; then
    ok "80 et 443 servis par l'Apache du serveur"
    apache2ctl configtest >/dev/null 2>&1 && ok "configuration Apache actuelle valide" || ko "« apache2ctl configtest » échoue déjà"
    x=$(apache2ctl -M 2>/dev/null)
    for p in alias authz_core headers proxy proxy_http ssl; do grep -q " ${p}_module" <<<"$x" || ko "module Apache absent : sudo a2enmod $p"; done
    x=$(apache2ctl -S 2>/dev/null | grep -E "$TELORA|prov\.appgcd\.fr" || true)
    [ -z "$x" ] || [ -f "$MARQUE" ] || ko "Apache a déjà un site à ce nom : $x"
  else ko "80 et 443 ne sont pas servis par l'Apache du serveur :"; echo "$x" | sed 's/^/           /'; fi
  command -v certbot >/dev/null && ok "certbot" || note "certbot absent : « preparer » l'installe, pour les deux certificats de Telora"

  x=$(ip -4 route show table all | grep -E '(^| )10\.77\.0\.' | grep -v "dev $PONT" || true)
  [ -z "$x" ] && ok "réseau 10.77.0.0/24 libre" || ko "réseau 10.77.0.0/24 déjà utilisé : $x"
  if command -v incus >/dev/null; then
    ok "incus $(incus version 2>/dev/null | tail -1 | tr -dc '0-9.')"
    [ -f "$MARQUE" ] || [ -z "$(incus list '^wazo$' -c n -f csv 2>/dev/null)" ] || ko "un conteneur wazo existe déjà"
  else
    ! command -v lxd >/dev/null || ko "LXD est installé : à regarder avant d'ajouter incus"
    x=$(LC_ALL=C apt-cache policy incus 2>/dev/null | sed -n 's/^ *Candidate: *//p')
    # L'export vient d'incus 6.0.4 : une version 6.0 au moins est nécessaire.
    [ -n "$x" ] && [ "$x" != "(none)" ] && dpkg --compare-versions "${x#*:}" ge 6.0 && ok "incus installable ($x)" || ko "incus 6.0 absent des dépôts de ce système (trouvé : ${x:-rien})"
  fi

  iptables -S DOCKER-USER >/dev/null 2>&1 && ok "chaîne DOCKER-USER présente" || ko "chaîne iptables DOCKER-USER absente"
  x=$(iptables -S DOCKER-USER 2>/dev/null | grep -E 'REJECT|DROP' || true)
  [ -z "$x" ] || note "DOCKER-USER contient des blocages : $(tr '\n' ';' <<<"$x")"
  x=$(nft -j list chains 2>/dev/null | jq -r '.nftables[].chain? | select(.!=null and (.hook=="forward" or .hook=="input") and .policy=="drop") | "\(.family) \(.table) \(.name)"' || true)
  [ -z "$x" ] || note "pare-feu fermé par défaut dans : $(tr '\n' ';' <<<"$x")"
  id sauvegarde >/dev/null 2>&1 && [ -f /home/sauvegarde/.ssh/authorized_keys ] && ok "compte de transfert « sauvegarde »" || ko "compte « sauvegarde » absent (créé pour la bascule de Synapse)"
  command -v rrsync >/dev/null || ko "rrsync absent"
  x=$(sshd -T 2>/dev/null | grep -iE '^(allowusers|allowgroups|denyusers|denygroups)' || true)
  [ -z "$x" ] || note "SSH limite les comptes ($(tr '\n' ';' <<<"$x")) : telora-deploy devra y être pour les déploiements"
  for x in $NOMS; do entree "$x" >/dev/null 2>&1 && ok "DNS de $x modifiable par l'API OVH" || note "DNS de $x : à changer à la main (l'API OVH d'ici n'y a pas accès)"; done
  echo
  [ "$KO" = 0 ] && echo "  Rien de bloquant." || echo "  $KO point(s) bloquant(s)."
}

certificat(){   # certificat de la nouvelle adresse, qui pointe déjà ici
  local v c=/etc/apache2/sites-available/telora-certificat.conf l=/etc/apache2/sites-enabled/telora-certificat.conf r=0
  # Apache relit les certificats renouvelés.
  install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
  printf '#!/bin/sh\nsystemctl reload apache2\n' > /etc/letsencrypt/renewal-hooks/deploy/telora-apache; chmod 755 /etc/letsencrypt/renewal-hooks/deploy/telora-apache
  [ ! -r "/etc/letsencrypt/live/$TELORA/fullchain.pem" ] || { ok "certificat de $TELORA présent"; return 0; }
  v=$(dns_public "$TELORA"); [ "$v" = "$IP_NOUVEAU" ] || die "$TELORA répond « ${v:-rien} », $IP_NOUVEAU attendu."
  install -d -m 755 /var/www/html
  # Site provisoire, le temps que Let's Encrypt vérifie le nom ; retiré dans tous les cas.
  printf '<VirtualHost *:80>\n    ServerName %s\n    DocumentRoot /var/www/html\n    <Directory /var/www/html>\n        Require all denied\n    </Directory>\n    <Directory /var/www/html/.well-known/acme-challenge>\n        Require all granted\n    </Directory>\n</VirtualHost>\n' "$TELORA" > "$c"
  ln -sf "$c" "$l"
  if apache2ctl configtest 2>/dev/null; then systemctl reload apache2; sleep 2; certbot certonly --webroot -w /var/www/html -d "$TELORA" || r=1; else r=1; fi
  rm -f "$l" "$c"; ! apache2ctl configtest 2>/dev/null || systemctl reload apache2
  [ "$r" = 0 ] || die "certificat de $TELORA refusé (voir ci-dessus). Synapse n'est pas touché."
  ok "certificat de $TELORA obtenu"
}

vider_essai(){   # retire la copie d'un essai précédent (refusé plus haut si elle est en service)
  [ -f "$MARQUE" ] || return 0
  echo "  Un essai précédent de cette bascule est encore ici."
  oui "Le supprimer et repartir des fichiers reçus ?" || die "annulé."
  [ ! -f "$APP/docker-compose.yml" ] || dc down -v --remove-orphans
  [ -z "$(incus list '^wazo$' -c n -f csv)" ] || incus delete --force wazo
  rm -rf /opt/telora
}

case "$MODE" in
verifier) verifier; exit $((KO > 0)) ;;

preparer)
  CLE="${2:-}"
  case "$CLE" in *$'\n'*) die "la clé tient sur une seule ligne." ;; ssh-ed25519\ *\ bascule-telora@ancien-serveur) ;; *) die "passe la clé affichée par « bascule-ancien.sh preparer », entre guillemets." ;; esac
  ssh-keygen -l -f /dev/stdin <<<"$CLE" >/dev/null 2>&1 || die "clé invalide."
  verifier; [ "$KO" = 0 ] || die "corrige d'abord les points bloquants. Rien n'a été modifié."
  oui "Installer incus et certbot si besoin, et préparer le transfert ?" || die "annulé, rien n'a été modifié."

  etape "1. Incus (conteneur de Wazo)"
  command -v incus >/dev/null || apt-get install -y incus
  incus storage show default >/dev/null 2>&1 || incus storage create default dir
  incus network show "$PONT" >/dev/null 2>&1 || incus network create "$PONT" ipv4.address=10.77.0.1/24 ipv4.nat=true ipv6.address=none
  [ "$(incus network get "$PONT" ipv4.address)" = 10.77.0.1/24 ] || die "$PONT existe avec une autre adresse que 10.77.0.1/24."
  grep -q '^root:' <<<"$(incus profile device show default)" || incus profile device add default root disk path=/ pool=default
  grep -q '^eth0:' <<<"$(incus profile device show default)" || incus profile device add default eth0 nic name=eth0 network="$PONT"
  ok "incus prêt"

  etape "2. Dépôt $DEPOT, écriture seule, depuis l'ancien serveur seulement"
  install -d -m 700 -o sauvegarde -g sauvegarde "$DEPOT"
  AK=/home/sauvegarde/.ssh/authorized_keys
  sed -i '/bascule-telora@ancien-serveur$/d' "$AK"
  [ -z "$(tail -c1 "$AK")" ] || echo >> "$AK"
  printf 'from="%s",restrict,command="%s -wo %s" %s\n' "$IP_ANCIEN" "$(command -v rrsync)" "$DEPOT" "$CLE" >> "$AK"
  ok "clé acceptée"

  etape "3. Certificat de $TELORA"
  command -v certbot >/dev/null || apt-get install -y certbot
  certificat

  etape "4. TTL DNS à 5 minutes"
  dns_tous - 300
  cat <<MSG

  Sur l'ANCIEN serveur :
     sudo bash bascule-ancien.sh tester "[$IP_NOUVEAU]:$PORT_SSH $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
MSG
  ;;

basculer)
  [ ! -f "$FAIT" ] || die "la bascule est déjà faite ($(cat "$FAIT")) : on n'écrase pas une version en service."
  etape "1. Fichiers reçus"
  [ -f "$DEPOT/SHA256SUMS" ] || die "rien de reçu : lance d'abord « bascule-ancien.sh basculer » sur l'ancien serveur."
  [ -n "$(find "$DEPOT/SHA256SUMS" -mmin -180)" ] || die "fichiers de plus de 3 h : relance la bascule côté ancien."
  (cd "$DEPOT" && sha256sum -c --quiet SHA256SUMS) || die "fichiers abîmés pendant le transfert."
  ok "fichiers intacts"
  verifier; [ "$KO" = 0 ] || die "points bloquants. Retour arrière : « bascule-ancien.sh retour » sur l'ancien."
  [ -r "/etc/letsencrypt/live/$TELORA/fullchain.pem" ] || die "certificat de $TELORA absent : relance preparer."
  oui "Restaurer Telora et Wazo ici ? (le DNS ne change qu'après une autre confirmation)" || die "annulé, rien n'a été modifié ici."
  vider_essai
  AVANT=$(docker ps --format '{{.Names}}' | sort)

  etape "2. Code, secrets et certificats"
  install -d -m 755 /opt/telora; date -Is > "$MARQUE"
  tar xzf "$DEPOT/transfert-config.tgz" -C / opt/telora/app opt/telora/secrets root/telora-secrets
  tar xzf "$DEPOT/transfert-config.tgz" -C / --skip-old-files etc/letsencrypt
  for n in $NOMS; do [ -r "/etc/letsencrypt/live/$n/fullchain.pem" ] || die "certificat de $n absent."; done
  install -d -m 755 /var/www/html
  sed -i '/^TELORA_\(FRONT\|BACK\)_PORT=/d; /^APP_ORIGIN=/d; /^COMPOSE_PROJECT_NAME=/d' "$APP/.env"
  # COMPOSE_PROJECT_NAME : conteneurs nommés telora-…, pas app-… (nom du dossier).
  printf '\nTELORA_FRONT_PORT=%s\nTELORA_BACK_PORT=%s\nAPP_ORIGIN=https://%s\nCOMPOSE_PROJECT_NAME=telora\n' "$FRONT" "$BACK" "$TELORA" >> "$APP/.env"
  git -c safe.directory="$APP" -C "$APP" fetch --quiet origin || die "ce serveur ne lit pas le dépôt GitHub de Telora."
  ok "Telora : https://$TELORA, ports $FRONT et $BACK"

  etape "3. Wazo"
  incus import "$DEPOT/transfert-wazo.tar.gz" --storage default
  incus config set wazo boot.autostart=true
  bash "$APP/deploy/wazo-nat.sh" --install
  incus start wazo
  printf '  démarrage de Wazo '
  for i in $(seq 1 60); do [ "$(curl -ks -m 5 -o /dev/null -w '%{http_code}' "https://$WAZO/api/confd/1.1/infos")" = 401 ] && { echo; break; }; [ "$i" -lt 60 ] || { echo; die "Wazo ne répond pas sur $WAZO (pare-feu entre l'hôte et $PONT ?). DNS inchangé."; }; printf .; sleep 5; done
  ok "Wazo répond"
  incus exec wazo -- curl -s -m 10 -o /dev/null https://deb.debian.org/ && ok "Wazo sort sur internet" || die "Wazo ne sort pas sur internet : le pare-feu de ce serveur bloque $PONT. DNS inchangé."

  etape "4. Base de Telora"
  dc up -d db
  for i in $(seq 1 30); do dc exec -T db sh -c 'pg_isready -q -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' && break; [ "$i" -lt 30 ] || die "la base ne démarre pas."; sleep 2; done
  dc exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error' < "$DEPOT/transfert-base.dump"
  SQL="select table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name;"
  printf '%s\n' "$SQL" | dc exec -T db sh -c 'psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > /root/comptage-telora.txt
  diff -u "$DEPOT/comptage-ancien.txt" /root/comptage-telora.txt || die "les comptages diffèrent. DNS inchangé."
  ok "comptages identiques ($(wc -l < /root/comptage-telora.txt) tables)"

  etape "5. Nouvelle adresse dans Wazo"
  # Rejouable : au démarrage, tous les services de Wazo ne sont pas prêts en même temps.
  for i in $(seq 1 12); do python3 "$APP/deploy/wazo-adresse.py" "$IP_ANCIEN" "$IP_NOUVEAU" && break; [ "$i" -lt 12 ] || die "Wazo refuse sa nouvelle adresse. DNS inchangé."; echo "  nouvel essai dans 10 s"; sleep 10; done
  incus exec wazo -- systemctl restart asterisk
  ok "Asterisk redémarré avec la nouvelle adresse"

  etape "6. Telora (construction : plusieurs minutes)"
  install -m 755 "$APP/deploy/telora-deploy.sh" /usr/local/sbin/telora-deploy
  touch /var/log/telora-deploy.log; chmod 640 /var/log/telora-deploy.log
  /usr/local/sbin/telora-deploy develop || die "Telora ne démarre pas. DNS inchangé."
  for u in "https://$TELORA/api/health" "https://$TELORA/login"; do
    h=${u#https://}; h=${h%%/*}
    [ "$(curl -s -m 15 -o /dev/null -w '%{http_code}' --resolve "$h:443:$IP_NOUVEAU" "$u")" = 200 ] || die "$u ne répond pas ici (voir /var/log/telora-deploy.log). DNS inchangé."
    ok "$u"
  done
  c=$(curl -s -m 15 -o /dev/null -w '%{http_code}' --resolve "prov.appgcd.fr:443:$IP_NOUVEAU" https://prov.appgcd.fr/y000000000044.cfg)
  [ "$c" = 404 ] && ok "provisioning joignable, refusé sans clé" || die "provisioning : HTTP $c sans clé, 404 attendu. DNS inchangé."
  P=$(comm -23 <(echo "$AVANT") <(docker ps --format '{{.Names}}' | sort))
  [ -z "$P" ] && ok "les conteneurs déjà présents (Synapse compris) tournent toujours" || note "ne tournent plus depuis le début : $P"

  etape "7. DNS"
  if oui "Faire pointer $NOMS sur ce serveur maintenant ?"; then bash "$0" dns; else echo "  DNS inchangé. Plus tard : sudo bash $0 dns"; fi
  ;;

dns)
  [ -f "$MARQUE" ] || die "Telora n'est pas encore restauré ici."
  dns_tous "$IP_NOUVEAU" 300
  date -Is > "$FAIT"
  for n in $NOMS; do
    printf '  %s ' "$n"; v=
    for i in $(seq 1 60); do v=$(dns_public "$n" || true); [ "$v" = "$IP_NOUVEAU" ] && break; printf .; sleep 15; done
    echo; [ "$v" = "$IP_NOUVEAU" ] && ok "$n répond $IP_NOUVEAU" || note "$n répond encore ${v:-rien} : relance « sudo bash $0 dns » une fois l'enregistrement changé"
  done
  cat <<MSG

==============================================================================
 Suite :
  1. ouvrir https://$TELORA et se connecter
  2. ici :  sudo bash $APP/deploy/setup-cicd.sh $IP_NOUVEAU $PORT_SSH
            sudo usermod -aG ssh-users telora-deploy
            puis, dans GitHub, environnement « demo » : remplacer les 4 secrets
            et créer la variable TELORA_URL = https://$TELORA
  3. ici :  sudo python3 $APP/deploy/verifier-serveur.py $IP_NOUVEAU
  4. brancher un poste, tester un appel entrant et un appel sortant
 Problème grave : ici « sudo bash $0 retour », puis « retour » sur l'ancien.
==============================================================================
MSG
  ;;

retour)
  echo "  Telora et Wazo s'arrêtent ici, le DNS repart vers $IP_ANCIEN."
  echo "  Ce qui a été saisi ICI depuis la bascule n'existera pas là-bas."
  oui "Confirmer ?" || die "annulé."
  if command -v incus >/dev/null && [ -n "$(incus list '^wazo$' -c n -f csv)" ]; then
    incus config set wazo boot.autostart=false
    [ "$(incus list '^wazo$' -c s -f csv)" != RUNNING ] || incus stop wazo --timeout 60 || incus stop wazo --force
  fi
  systemctl disable --now --quiet wazo-nat.service 2>/dev/null || true
  [ ! -f "$APP/docker-compose.yml" ] || dc stop
  dns_tous "$IP_ANCIEN" 300
  rm -f "$FAIT"
  ok "tout est arrêté ici. Sur l'ancien : sudo bash bascule-ancien.sh retour"
  ;;

fermer)
  oui "Retirer la clé et les fichiers de transfert, remettre le TTL à 1 h ?" || die "annulé."
  sed -i '/bascule-telora@ancien-serveur$/d' /home/sauvegarde/.ssh/authorized_keys
  rm -rf "$DEPOT"
  dns_tous - 3600
  for n in $NOMS "$TELORA"; do
    # Un certificat venu de l'ancien serveur peut encore compter sur nginx : il passe au dossier d'Apache (essai compris).
    sed -i '/^installer = nginx/d' "/etc/letsencrypt/renewal/$n.conf" || true
    certbot reconfigure --cert-name "$n" --webroot -w /var/www/html --non-interactive >/dev/null 2>&1 && ok "renouvellement du certificat de $n" || note "le renouvellement de $n échoue : certbot reconfigure --cert-name $n --webroot -w /var/www/html"
  done
  ;;

*) die "usage : sudo bash $0 verifier | preparer \"<clé>\" | basculer | dns | retour | fermer" ;;
esac
