#!/usr/bin/env bash
# Déploiement de Telora sur le serveur de démonstration.
# Installé en /usr/local/sbin/telora-deploy (root) par deploy/setup-cicd.sh. C'est la
# SEULE commande que la clé de GitHub Actions peut lancer sur le serveur.
#   telora-deploy develop          à la main, en root
#   ssh telora-deploy@serveur develop   depuis la CI (la branche arrive dans SSH_ORIGINAL_COMMAND)
# Étapes : vérifie la branche, met le code à jour, reconstruit, attend que Telora
# réponde. Si Telora ne répond pas, revient à la version précédente.
set -euo pipefail
APP=${TELORA_APP:-/opt/telora/app}   # TELORA_APP : tests seulement (sudo ne le transmet pas)
LOG=${TELORA_LOG:-/var/log/telora-deploy.log}
REF="${SSH_ORIGINAL_COMMAND:-${1:-develop}}"

say() { printf '%s %s\n' "$(date '+%F %T')" "$*" | tee -a "$LOG"; }
die() { say "ÉCHEC : $*"; exit 1; }

# La branche vient de l'extérieur : on n'accepte qu'un nom de branche simple.
[[ "$REF" =~ ^[A-Za-z0-9._/-]{1,100}$ && "$REF" != *..* && "$REF" != -* ]] || die "nom de branche refusé"

exec 9>"${TELORA_LOCK:-/run/lock/telora-deploy.lock}"
flock -n 9 || die "un déploiement est déjà en cours"

cd "$APP"
G() { git -c safe.directory="$APP" "$@"; }
# Jamais d'écrasement silencieux d'une modification faite à la main sur le serveur.
[ -z "$(G status --porcelain --untracked-files=no)" ] || die "le code du serveur a été modifié à la main (git status) : rien n'est fait"
[ -f .env ] || die ".env absent : lancer d'abord deploy/install.sh"

# Ports de Telora sur l'hôte, réglables dans .env (4100 et 4101 par défaut, comme le compose).
port_env() { local v; v=$(sed -n "s/^$1=//p" .env | tail -1); [[ "$v" =~ ^[0-9]{2,5}$ ]] && echo "$v" || echo "$2"; }
FRONT=$(port_env TELORA_FRONT_PORT 4100); BACK=$(port_env TELORA_BACK_PORT 4101)
# Nom public de Telora : celui d'APP_ORIGIN.
SITE=$(sed -n 's#^APP_ORIGIN=https://\([a-z0-9.-]*\).*#\1#p' .env | tail -1); SITE=${SITE:-telora.quentindurant.com}

# Secret partagé entre le nginx de l'hôte et le backend (route interne prov-hit).
grep -q '^PROV_HIT_SECRET=.' .env || { printf '\nPROV_HIT_SECRET=%s\n' "$(openssl rand -hex 24)" >> .env; say "PROV_HIT_SECRET créé dans .env"; }

# nginx : confs du dépôt installées, testées (nginx -t) puis rechargées ; si le test
# échoue, les anciennes reviennent. Sans nginx (tests, poste de dev), on passe.
sync_nginx() {
  command -v nginx >/dev/null 2>&1 || return 0
  local D=/etc/nginx tmp; tmp=$(mktemp -d) || return 1
  local f
  # Secret lu dans .env, écrit dans un fichier root seul (jamais dans git).
  local sec; sec=$(grep '^PROV_HIT_SECRET=' "$APP/.env" | tail -1 | cut -d= -f2-)
  [ -n "$sec" ] || return 1
  cp -a "$D/telora-prov-hit.conf" "$tmp/hit.bak" 2>/dev/null || true
  printf 'proxy_set_header X-Prov-Secret "%s";\n' "$sec" > "$D/telora-prov-hit.conf"; chmod 640 "$D/telora-prov-hit.conf"
  for f in telora-proxy.conf; do cp -a "$D/$f" "$tmp/$f.bak" 2>/dev/null || true; install -m 644 "$APP/deploy/$f" "$D/$f"; done
  local sa=$D/sites-available sn=$D/sites-enabled
  local done_dst="" new_links=""
  for f in nginx-telora.conf:$SITE nginx-prov.conf:prov.appgcd.fr; do
    local src=${f%%:*} name=${f##*:} dst
    # Fichier déjà en place pour ce nom (installé à la main sous un autre nom ?) : on le réutilise,
    # sinon deux blocs server auraient le même server_name.
    dst=$(grep -lE "server_name[^;]*\b${name//./\\.}\b" "$sa"/* 2>/dev/null | head -1); dst=${dst##*/}; [ -n "$dst" ] || dst=$name
    cp -a "$sa/$dst" "$tmp/$dst.bak" 2>/dev/null || true
    [ -e "$sn/$dst" ] || new_links="$new_links $dst"
    install -m 644 "$APP/deploy/$src" "$sa/$dst"
    # Les confs du dépôt portent le nom et les ports par défaut : on met ceux de ce serveur.
    sed -i "s/127\.0\.0\.1:4100\b/127.0.0.1:$FRONT/; s/127\.0\.0\.1:4101\b/127.0.0.1:$BACK/; s/telora\.quentindurant\.com/$SITE/g" "$sa/$dst"
    ln -sf "$sa/$dst" "$sn/$dst"; done_dst="$done_dst $dst"
  done
  if nginx -t >> "$LOG" 2>&1 && ! nginx -t 2>&1 | grep -q 'conflicting server name'; then systemctl reload nginx >> "$LOG" 2>&1 || nginx -s reload >> "$LOG" 2>&1; say "nginx : configuration du dépôt appliquée"; return 0; fi
  for f in telora-proxy.conf; do [ -f "$tmp/$f.bak" ] && cp -a "$tmp/$f.bak" "$D/$f"; done
  for dst in $done_dst; do if [ -f "$tmp/$dst.bak" ]; then cp -a "$tmp/$dst.bak" "$sa/$dst"; else rm -f "$sa/$dst"; fi; done
  for dst in $new_links; do rm -f "$sn/$dst"; done
  [ -f "$tmp/hit.bak" ] && cp -a "$tmp/hit.bak" "$D/telora-prov-hit.conf"
  return 1
}
# Même chose quand c'est Apache qui tient 80 et 443 (serveur partagé avec Synapse) : seuls
# les deux sites de Telora sont écrits, et retirés ou rétablis si configtest échoue.
sync_apache() {
  local sa=/etc/apache2/sites-available sn=/etc/apache2/sites-enabled tmp f dst; tmp=$(mktemp -d) || return 1
  install -m 755 "$APP/deploy/telora-prov-hit.py" /usr/local/sbin/telora-prov-hit
  for f in apache-telora.conf:telora.conf apache-prov.conf:telora-prov.conf; do
    dst=${f##*:}
    cp -a "$sa/$dst" "$tmp/$dst" 2>/dev/null || true
    [ ! -e "$sn/$dst" ] || touch "$tmp/$dst.actif"
    sed "s/127\.0\.0\.1:4100\b/127.0.0.1:$FRONT/; s/127\.0\.0\.1:4101\b/127.0.0.1:$BACK/; s/telora\.quentindurant\.com/$SITE/g" "$APP/deploy/${f%%:*}" > "$sa/$dst"
    chmod 644 "$sa/$dst"; ln -sf "../sites-available/$dst" "$sn/$dst"
  done
  if apache2ctl configtest >> "$LOG" 2>&1 && systemctl reload apache2 >> "$LOG" 2>&1; then sleep 2; say "Apache : configuration du dépôt appliquée"; return 0; fi
  for dst in telora.conf telora-prov.conf; do
    if [ -f "$tmp/$dst" ]; then cp -a "$tmp/$dst" "$sa/$dst"; else rm -f "$sa/$dst"; fi
    [ -e "$tmp/$dst.actif" ] || rm -f "$sn/$dst"
  done
  return 1
}
web_step() {
  if [ "$(systemctl is-active apache2 2>/dev/null)" = active ]; then
    sync_apache || say "ATTENTION : Apache non mis à jour (configtest refusé, anciennes confs rétablies) : voir $LOG"
  else
    sync_nginx || say "ATTENTION : nginx non mis à jour (nginx -t refusé, anciennes confs rétablies) : voir $LOG"
  fi
}

PREV=$(G rev-parse HEAD)
say "Déploiement de $REF demandé (version actuelle ${PREV:0:7})"
G fetch --prune --quiet origin || die "impossible de lire le dépôt GitHub"
NEXT=$(G rev-parse --verify --quiet "refs/remotes/origin/$REF^{commit}") || die "branche $REF introuvable sur GitHub"

healthy() {
  for _ in $(seq 1 40); do
    if curl -fsS -o /dev/null http://127.0.0.1:$BACK/api/health && curl -fsS -o /dev/null http://127.0.0.1:$FRONT/login; then return 0; fi
    sleep 4
  done
  return 1
}
release() { G -c advice.detachedHead=false checkout --quiet --detach "$1" && docker compose build --quiet && docker compose up -d --remove-orphans; }

if [ "$NEXT" = "$PREV" ]; then say "Déjà à jour (${NEXT:0:7}), on vérifie seulement que tout tourne"; fi
release "$NEXT" || { say "Construction impossible, retour à ${PREV:0:7}"; release "$PREV" || true; die "construction de $REF (${NEXT:0:7})"; }

if healthy; then
  say "OK : $REF (${NEXT:0:7}) est en ligne"
  # Réglages de l'hôte suivis par le dépôt : rien à recopier à la main, ni ici ni
  # sur un serveur neuf. Un échec ne casse pas le déploiement mais se voit au journal.
  bash "$APP/deploy/wazo-nat.sh" --install >> "$LOG" 2>&1 || say "ATTENTION : pare-feu du Wazo non appliqué (deploy/wazo-nat.sh)"
  python3 "$APP/deploy/telora-maj-wazo.py" --install >> "$LOG" 2>&1 || say "ATTENTION : mise à jour de Wazo depuis Telora non installée (deploy/telora-maj-wazo.py)"
  python3 "$APP/deploy/telora-charge.py" --install >> "$LOG" 2>&1 || say "ATTENTION : mesures du serveur non installées (deploy/telora-charge.py)"
  web_step
  install -m 755 "$APP/deploy/telora-deploy.sh" /usr/local/sbin/telora-deploy || say "ATTENTION : telora-deploy non mis à jour"
  docker image prune -f > /dev/null 2>&1 || true
  exit 0
fi

say "Telora ne répond pas après la mise à jour : retour à ${PREV:0:7}"
docker compose logs --tail 40 backend 2>&1 | tee -a "$LOG" || true
release "$PREV" && healthy && say "Version précédente rétablie (${PREV:0:7})" || say "ATTENTION : la version précédente ne répond pas non plus"
die "$REF (${NEXT:0:7}) ne démarre pas correctement"
