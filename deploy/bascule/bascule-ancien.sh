#!/usr/bin/env bash
# =============================================================================
#  BASCULE de Telora et Wazo : côté ANCIEN serveur (51.210.247.63).
#  Même principe que la bascule de Synapse. En debian, avec sudo, dans cet ordre :
#    sudo bash bascule-ancien.sh preparer          AVANT : clé de transfert à donner au nouveau
#    sudo bash bascule-ancien.sh tester "<ligne>"  AVANT : essai, avec la ligne affichée par le nouveau
#    sudo bash bascule-ancien.sh basculer          JOUR J : arrête Telora et Wazo, envoie tout
#    sudo bash bascule-ancien.sh retour            RETOUR ARRIÈRE : relance tout ici
#    sudo bash bascule-ancien.sh fermer            LE LENDEMAIN : retire la clé et les fichiers
#
#  « basculer » coupe Telora ET la téléphonie. Rien n'est supprimé ici.
#  Les deux Wazo ne doivent JAMAIS tourner ensemble : ils s'enregistreraient tous
#  les deux chez l'opérateur et se voleraient les appels.
# =============================================================================
set -euo pipefail
trap 'echo "ERREUR inattendue (ligne $LINENO) : $BASH_COMMAND" >&2' ERR
umask 077

APP=/opt/telora/app
NOUVEAU_IP=57.129.161.129
NOUVEAU_PORT=715
CLE=/root/.ssh/bascule_telora
KNOWN=/root/.ssh/known_hosts_bascule_telora
TRAVAIL=/var/tmp/telora-bascule
DEPLOY=/usr/local/sbin/telora-deploy
NOMS="prov.appgcd.fr"   # certificats à emporter
MODE="${1:-}"

die()  { echo "ERREUR : $*" >&2; exit 1; }
etape(){ printf '\n\033[1;34m==> %s\033[0m  (%s)\n' "$*" "$(date +%H:%M:%S)"; }
ok()   { printf '  \033[32mOK\033[0m %s\n' "$*"; }
oui()  { local r; read -r -p "  $1 (oui/non) " r; [ "$r" = oui ]; }
dc()   { (cd "$APP" && docker compose "$@"); }
SSH="ssh -i $CLE -p $NOUVEAU_PORT -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$KNOWN -o ConnectTimeout=20"
SQL_COMPTAGE="select table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by table_name;"
libre(){ df -BG --output=avail "$1" | tail -1 | tr -dc 0-9; }
wazo_etat(){ incus list '^wazo$' -c s -f csv; }

[ "$(id -u)" = 0 ] || die "lance-moi avec sudo."
[ -f "$APP/docker-compose.yml" ] && command -v incus >/dev/null || die "Telora ou incus introuvable : est-ce bien l'ancien serveur ?"
! grep -qF "$NOUVEAU_IP/" <<<"$(ip -4 -br addr)" || die "ceci est le NOUVEAU serveur."

case "$MODE" in
preparer)
  install -d -m 700 /root/.ssh
  [ -f "$CLE" ] || ssh-keygen -q -t ed25519 -N '' -C "bascule-telora@ancien-serveur" -f "$CLE"
  cat <<MSG

  Sur le NOUVEAU serveur, en marco :
     sudo bash bascule-nouveau.sh preparer "$(cat "$CLE.pub")"
MSG
  ;;

tester)
  [ -f "$CLE" ] || die "lance d'abord : sudo bash $0 preparer"
  case "${2:-}" in "[$NOUVEAU_IP]:$NOUVEAU_PORT ssh-ed25519 "*) printf '%s\n' "$2" > "$KNOWN" ;; "") [ -f "$KNOWN" ] || die "passe la ligne affichée par « bascule-nouveau.sh preparer », entre guillemets." ;; *) die "ligne non reconnue." ;; esac
  # Toujours vers le dossier : le rrsync du nouveau serveur (3.5) refuse un nom de fichier déjà présent.
  t=$(mktemp -d); f=$t/test-transfert.txt; echo "test $(date -Is)" > "$f"
  rsync -a -e "$SSH" "$f" "sauvegarde@$NOUVEAU_IP:" || { rm -r "$t"; die "transfert refusé (voir ci-dessus)."; }
  rm -r "$t"; ok "transfert vers le nouveau serveur"
  if rsync --list-only -e "$SSH" "sauvegarde@$NOUVEAU_IP:" >/dev/null 2>&1; then echo "  ATTENTION : la clé permet aussi de LIRE."; else ok "la clé ne permet que d'écrire"; fi
  [ "$(libre /var/tmp)" -ge 10 ] && ok "$(libre /var/tmp) Go libres dans /var/tmp" || die "il faut 10 Go libres dans /var/tmp."
  grep -q TELORA_BACK_PORT "$APP/docker-compose.yml" && ok "version de Telora à ports réglables" || echo "  ATTENTION : la version en ligne n'a pas encore les ports réglables. Fusionne la PR de la bascule avant le jour J."
  ;;

basculer)
  [ -f "$CLE" ] && [ -f "$KNOWN" ] || die "lance d'abord preparer, puis tester."
  [ "$(wazo_etat)" = RUNNING ] || die "le conteneur wazo ne tourne pas ici."
  grep -q TELORA_BACK_PORT "$APP/docker-compose.yml" || die "fusionne d'abord la PR de la bascule : les ports 4100 et 4101 sont pris par Synapse sur le nouveau serveur."
  [ -z "$(git -c safe.directory="$APP" -C "$APP" status --porcelain --untracked-files=no)" ] || die "le code de $APP a été modifié à la main."
  for n in $NOMS; do [ -e "/etc/letsencrypt/live/$n/fullchain.pem" ] || die "certificat de $n introuvable."; done
  [ "$(libre /var/tmp)" -ge 10 ] || die "moins de 10 Go libres dans /var/tmp."
  rsync -a -e "$SSH" "$KNOWN" "sauvegarde@$NOUVEAU_IP:" || die "le nouveau serveur refuse le transfert : relance tester. Rien n'a été arrêté."
  cat <<MSG

  Ce qui va se passer :
    1. Telora s'arrête ici, la base est sauvegardée ;
    2. Wazo s'arrête ici : PLUS D'APPELS jusqu'à la fin de la bascule ;
    3. tout est envoyé au nouveau serveur.
  Retour arrière à tout moment : sudo bash $0 retour
MSG
  oui "Lancer la bascule maintenant ?" || die "annulé, rien n'a été modifié."

  etape "1. Arrêt de Telora et sauvegarde de la base"
  [ ! -f "$DEPLOY" ] || mv "$DEPLOY" "$DEPLOY.suspendu"   # une fusion dans develop ne doit pas relancer Telora ici
  dc stop frontend backend
  rm -rf "$TRAVAIL"; install -d -m 700 "$TRAVAIL"; cd "$TRAVAIL"
  dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > transfert-base.dump
  [ "$(head -c5 transfert-base.dump)" = PGDMP ] || die "sauvegarde de la base invalide. Lance : sudo bash $0 retour"
  printf '%s\n' "$SQL_COMPTAGE" | dc exec -T db sh -c 'psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > comptage-ancien.txt
  [ -s comptage-ancien.txt ] || die "comptage vide. Lance : sudo bash $0 retour"
  ok "base : $(du -h transfert-base.dump | cut -f1), $(wc -l < comptage-ancien.txt) tables"

  etape "2. Code, secrets et certificats"
  L=(etc/letsencrypt/accounts)
  for n in $NOMS; do L+=("etc/letsencrypt/live/$n" "etc/letsencrypt/archive/$n" "etc/letsencrypt/renewal/$n.conf"); done
  tar czf transfert-config.tgz -C / --exclude=node_modules opt/telora/app opt/telora/secrets root/telora-secrets "${L[@]}"
  ok "configuration : $(du -h transfert-config.tgz | cut -f1)"

  etape "3. Arrêt et export de Wazo (quelques minutes)"
  incus config set wazo boot.autostart=false      # un redémarrage d'ici ne doit pas le relancer
  incus stop wazo --timeout 120 || die "Wazo ne s'arrête pas. Lance : sudo bash $0 retour"
  date -Is > /root/bascule-telora-debut.txt
  incus export wazo transfert-wazo.tar.gz --instance-only
  ok "Wazo : $(du -h transfert-wazo.tar.gz | cut -f1)"

  etape "4. Envoi au nouveau serveur"
  F=(transfert-base.dump comptage-ancien.txt transfert-config.tgz transfert-wazo.tar.gz)
  sha256sum "${F[@]}" > SHA256SUMS
  rsync -a --partial --info=progress2 -e "$SSH" "${F[@]}" "sauvegarde@$NOUVEAU_IP:" || die "envoi impossible. Lance « sudo bash $0 retour »."
  rsync -a -e "$SSH" SHA256SUMS "sauvegarde@$NOUVEAU_IP:"   # en dernier : tout est arrivé
  cat <<MSG

==============================================================================
 ANCIEN SERVEUR : TERMINÉ à $(date +%H:%M:%S). Telora et Wazo sont arrêtés ici.
 Suite, sur le NOUVEAU, en marco :   sudo bash bascule-nouveau.sh basculer
==============================================================================
MSG
  ;;

retour)
  echo "  Fais D'ABORD, sur le nouveau : sudo bash bascule-nouveau.sh retour (il arrête le Wazo de là-bas)."
  oui "Le Wazo du nouveau serveur est bien arrêté (ou n'a jamais démarré), on relance tout ICI ?" || die "annulé."
  incus config set wazo boot.autostart=true
  [ "$(wazo_etat)" = RUNNING ] || incus start wazo
  [ ! -f "$DEPLOY.suspendu" ] || mv "$DEPLOY.suspendu" "$DEPLOY"
  systemctl enable --quiet wazo-nat.service; systemctl restart wazo-nat.service
  dc up -d
  ok "Telora et Wazo tournent de nouveau ici (compter 2 minutes pour Wazo)."
  echo "  Ce qui a été saisi sur le nouveau serveur depuis la bascule n'existe pas ici."
  ;;

fermer)
  oui "Retirer la clé et les fichiers de transfert ?" || die "annulé."
  rm -f "$CLE" "$CLE.pub" "$KNOWN"; rm -rf "$TRAVAIL"
  ok "terminé. Telora et Wazo restent ici, arrêtés, comme copie de secours."
  ;;

*) die "usage : sudo bash $0 preparer | tester \"<ligne>\" | basculer | retour | fermer" ;;
esac
