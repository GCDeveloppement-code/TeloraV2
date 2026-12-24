#!/usr/bin/env bash
# Remplace la clé de déploiement de GitHub, à lancer depuis TON PC (pas le serveur).
#   bash deploy/nouvelle-cle.sh [alias ssh du serveur, synapse-prod par défaut]
# La clé privée n'est jamais affichée ni copiée à la main : elle est créée ici en mémoire,
# envoyée chiffrée à GitHub par « gh », puis effacée. Le serveur ne reçoit que la clé
# publique. L'ancienne clé cesse aussitôt de marcher. Peut se relancer sans risque.
set -euo pipefail
SERVEUR=${1:-synapse-prod}
DEPOT=${DEPOT:-GCDeveloppement-code/TeloraV2}
HOTE=${HOTE:-57.129.161.129}; PORT=${PORT:-715}
EMPREINTE=${EMPREINTE:-ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILfZ3d9bq+3f/FXE09vOfJU9oRN/OnmHNR94/SP9I77Y}
die(){ echo "ERREUR : $*" >&2; exit 1; }

command -v gh >/dev/null || die "l'outil GitHub manque : sudo apt install gh, puis gh auth login, et relance."
gh secret list -R "$DEPOT" >/dev/null || die "GitHub refuse l'accès aux secrets : lance « gh auth login » avec ton compte, et relance. Rien n'a changé."

T=$(mktemp -d -p /dev/shm 2>/dev/null || mktemp -d); trap 'rm -rf "$T"' EXIT
ssh-keygen -q -t ed25519 -N '' -C "github-actions telora $(date +%F)" -f "$T/cle"
printf '[%s]:%s %s\n' "$HOTE" "$PORT" "$EMPREINTE" > "$T/hotes"

echo "1/3  Serveur : nouvelle clé publique (mot de passe sudo demandé)"
B64=$( { printf 'PUB=%q\n' "$(cat "$T/cle.pub")"; cat <<'S'; } | base64 -w0
set -e
U=telora-deploy
H=$(getent passwd "$U" | cut -d: -f6)
[ -n "$H" ] || { echo "compte $U absent : lance d'abord setup-cicd.sh sur le serveur" >&2; exit 1; }
printf 'restrict,command="sudo -n /usr/local/sbin/telora-deploy" %s\n' "$PUB" > "$H/.ssh/authorized_keys"
chown "$U:$U" "$H/.ssh/authorized_keys"; chmod 600 "$H/.ssh/authorized_keys"
# SSH réservé à un groupe : le compte de déploiement doit en faire partie.
G=$(sshd -T 2>/dev/null | awk 'tolower($1)=="allowgroups" && !v {print $2; v=1}')
[ -z "$G" ] || usermod -aG "$G" "$U"
S
)
ssh -t "$SERVEUR" "sudo bash -c \"\$(echo $B64 | base64 -d)\"" || die "le serveur n'a pas pris la clé. GitHub n'a pas été modifié."

echo "2/3  Essai de connexion"
# Un nom de branche invalide : le serveur répond, mais ne déploie rien.
r=$(ssh -F /dev/null -i "$T/cle" -p "$PORT" -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o ConnectTimeout=15 \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$T/hotes" "telora-deploy@$HOTE" '../essai' 2>&1 || true)
grep -q 'nom de branche refusé' <<<"$r" || die "la nouvelle clé ne se connecte pas : $r"

echo "3/3  GitHub : secrets du dépôt"
gh secret set DEPLOY_SSH_KEY -R "$DEPOT" < "$T/cle"
gh secret set DEPLOY_KNOWN_HOSTS -R "$DEPOT" < "$T/hotes"
gh secret set DEPLOY_HOST -R "$DEPOT" --body "$HOTE"
gh secret set DEPLOY_PORT -R "$DEPOT" --body "$PORT"
echo "Terminé : clé en place et essayée. Rien à copier."
