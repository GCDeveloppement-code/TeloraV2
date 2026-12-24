#!/usr/bin/env bash
# Prépare le serveur de production pour le déploiement automatique. À lancer UNE
# fois en root depuis /opt/telora/app (le relancer change la clé : rotation).
#   sudo bash deploy/setup-cicd.sh [adresse publique] [port ssh]
# Crée le compte telora-deploy, sans mot de passe, qui ne peut faire qu'une chose :
# lancer /usr/local/sbin/telora-deploy. Affiche ensuite les 4 secrets à mettre dans
# GitHub, puis efface la clé privée du serveur.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer en root (sudo)."; exit 1; }
HERE=$(cd "$(dirname "$0")" && pwd)
HOST=${1:-57.129.161.129}
PORT=${2:-$(sshd -T 2>/dev/null | awk '$1=="port"{print $2; exit}')}
PORT=${PORT:-22}
U=telora-deploy

# 1. Le script de déploiement, propriété de root : le compte de déploiement ne peut pas le modifier.
install -o root -g root -m 0755 "$HERE/telora-deploy.sh" /usr/local/sbin/telora-deploy
touch /var/log/telora-deploy.log && chmod 640 /var/log/telora-deploy.log

# 2. Le compte, verrouillé (aucune connexion par mot de passe possible).
id "$U" >/dev/null 2>&1 || useradd --system --create-home --shell /bin/sh "$U"
passwd -l "$U" >/dev/null

# 3. sudo : ce script et rien d'autre ; la branche demandée passe par SSH_ORIGINAL_COMMAND.
cat > /etc/sudoers.d/telora-deploy.tmp <<EOF
Defaults!/usr/local/sbin/telora-deploy env_keep += "SSH_ORIGINAL_COMMAND"
$U ALL=(root) NOPASSWD: /usr/local/sbin/telora-deploy
EOF
visudo -cf /etc/sudoers.d/telora-deploy.tmp >/dev/null
install -o root -g root -m 0440 /etc/sudoers.d/telora-deploy.tmp /etc/sudoers.d/telora-deploy && rm -f /etc/sudoers.d/telora-deploy.tmp

# 4. La clé de GitHub Actions : « restrict » coupe tout (terminal, redirections),
#    « command » force le déploiement quelle que soit la commande envoyée.
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
ssh-keygen -q -t ed25519 -N '' -C "github-actions telora $(date +%F)" -f "$TMP/key"
H=$(getent passwd "$U" | cut -d: -f6)
install -d -o "$U" -g "$U" -m 700 "$H/.ssh"
printf 'restrict,command="sudo -n /usr/local/sbin/telora-deploy" %s\n' "$(cat "$TMP/key.pub")" > "$H/.ssh/authorized_keys"
chown "$U:$U" "$H/.ssh/authorized_keys" && chmod 600 "$H/.ssh/authorized_keys"

# 5. Si SSH limite les comptes autorisés, il faut y ajouter telora-deploy (on ne touche pas à sshd ici).
if grep -qiE '^allowusers|^allowgroups' <<<"$(sshd -T 2>/dev/null)"; then
  echo; echo "ATTENTION : sshd_config limite les comptes (AllowUsers ou AllowGroups)."
  G=$(sshd -T 2>/dev/null | awk 'tolower($1)=="allowgroups" && !v {print $2; v=1}')
  if [ -n "$G" ]; then echo "Autorise le compte : usermod -aG $G $U"
  else echo "Ajoute $U dans /etc/ssh/sshd_config, puis : systemctl reload ssh"; fi
fi

KNOWN=$(for f in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub; do [ -f "$f" ] && printf '[%s]:%s %s\n' "$HOST" "$PORT" "$(cut -d' ' -f1,2 "$f")"; done)
cat <<EOF

=====================================================================
Secrets à créer dans GitHub : dépôt > Settings > Secrets and variables > Actions,
rubrique « Repository secrets ». Plus simple, depuis le PC : bash deploy/nouvelle-cle.sh
(crée une clé et remplit les 4 secrets sans rien copier).

DEPLOY_HOST        $HOST
DEPLOY_PORT        $PORT
DEPLOY_KNOWN_HOSTS (les lignes ci-dessous, telles quelles)
$KNOWN
DEPLOY_SSH_KEY     (tout le bloc ci-dessous, lignes BEGIN et END comprises)
$(cat "$TMP/key")
=====================================================================
La clé privée n'est gardée nulle part sur ce serveur : copie-la maintenant.
Test à la main, en root : telora-deploy develop
EOF
