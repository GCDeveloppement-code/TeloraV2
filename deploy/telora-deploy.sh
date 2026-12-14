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

PREV=$(G rev-parse HEAD)
say "Déploiement de $REF demandé (version actuelle ${PREV:0:7})"
G fetch --prune --quiet origin || die "impossible de lire le dépôt GitHub"
NEXT=$(G rev-parse --verify --quiet "refs/remotes/origin/$REF^{commit}") || die "branche $REF introuvable sur GitHub"

healthy() {
  for _ in $(seq 1 40); do
    if curl -fsS -o /dev/null http://127.0.0.1:4101/api/health && curl -fsS -o /dev/null http://127.0.0.1:4100/login; then return 0; fi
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
  install -m 755 "$APP/deploy/telora-deploy.sh" /usr/local/sbin/telora-deploy || say "ATTENTION : telora-deploy non mis à jour"
  docker image prune -f > /dev/null 2>&1 || true
  exit 0
fi

say "Telora ne répond pas après la mise à jour : retour à ${PREV:0:7}"
docker compose logs --tail 40 backend 2>&1 | tee -a "$LOG" || true
release "$PREV" && healthy && say "Version précédente rétablie (${PREV:0:7})" || say "ATTENTION : la version précédente ne répond pas non plus"
die "$REF (${NEXT:0:7}) ne démarre pas correctement"
