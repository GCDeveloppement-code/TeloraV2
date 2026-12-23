#!/usr/bin/env bash
# =============================================================================
#  BASCULE de Telora et Wazo : côté ANCIEN serveur (51.210.247.63).
#  Même principe que la bascule de Synapse. En debian, avec sudo, dans cet ordre :
#    sudo bash bascule-ancien.sh preparer          AVANT : clé de transfert à donner au nouveau
#    sudo bash bascule-ancien.sh tester "<ligne>"  AVANT : essai, avec la ligne affichée par le nouveau
#    sudo bash bascule-ancien.sh basculer          JOUR J : arrête Telora et Wazo, envoie tout
#    sudo bash bascule-ancien.sh relais            JOUR J, à la fin : renvoie les postes vers le nouveau
#    sudo bash bascule-ancien.sh retour            RETOUR ARRIÈRE : relance tout ici
#    sudo bash bascule-ancien.sh fermer            LE LENDEMAIN : retire relais, clé et fichiers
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
NOMS="telora.quentindurant.com prov.appgcd.fr"
# Le relais ne sert que ces adresses (bureaux) : pas de porte ouverte aux robots.
RELAIS_SOURCES=${RELAIS_SOURCES:-23.90.242.164}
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
relais_off(){
  nft delete table ip telora_relais 2>/dev/null || true
  iptables -D DOCKER-USER -d "$NOUVEAU_IP" -m conntrack --ctstate DNAT -j ACCEPT 2>/dev/null || true
  iptables -D DOCKER-USER -s "$NOUVEAU_IP" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT 2>/dev/null || true
}

[ "$(id -u)" = 0 ] || die "lance-moi avec sudo."
[ -f "$APP/docker-compose.yml" ] && command -v incus >/dev/null || die "Telora ou incus introuvable : est-ce bien l'ancien serveur ?"
! grep -qF "$NOUVEAU_IP/" <<<"$(ip -4 -br addr)" || die "ceci est le NOUVEAU serveur."

case "$MODE" in
preparer)
  command -v conntrack >/dev/null || { oui "Installer le paquet conntrack (nécessaire au relais) ?" && apt-get install -y conntrack; } || die "conntrack est nécessaire."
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
  f=$(mktemp); echo "test $(date -Is)" > "$f"
  rsync -a -e "$SSH" "$f" "sauvegarde@$NOUVEAU_IP:test-transfert.txt" || { rm -f "$f"; die "transfert refusé (voir ci-dessus)."; }
  rm -f "$f"; ok "transfert vers le nouveau serveur"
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
  rsync -a -e "$SSH" "$KNOWN" "sauvegarde@$NOUVEAU_IP:test-transfert.txt" || die "le nouveau serveur refuse le transfert : relance tester. Rien n'a été arrêté."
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

relais)
  [ "$(wazo_etat)" = STOPPED ] || die "Wazo tourne encore ici : le relais ne s'active qu'après « basculer »."
  command -v conntrack >/dev/null || die "conntrack absent : lance preparer."
  systemctl stop wazo-nat.service 2>/dev/null || true; systemctl disable --quiet wazo-nat.service 2>/dev/null || true
  nft delete table ip wazonat 2>/dev/null || true
  relais_off
  nft -f - <<EOF
table ip telora_relais {
	chain prerouting {
		type nat hook prerouting priority dstnat; policy accept;
		ip saddr != { ${RELAIS_SOURCES// /, } } return
		fib daddr type != local return
		tcp dport { 8667, 9498 } dnat to $NOUVEAU_IP
		udp dport { 5060, 10000-20000 } dnat to $NOUVEAU_IP
	}
	chain postrouting {
		type nat hook postrouting priority srcnat; policy accept;
		ip daddr $NOUVEAU_IP ct status dnat masquerade
	}
}
EOF
  iptables -I DOCKER-USER -d "$NOUVEAU_IP" -m conntrack --ctstate DNAT -j ACCEPT
  iptables -I DOCKER-USER -s "$NOUVEAU_IP" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  conntrack -D -p udp --orig-port-dst 5060 >/dev/null 2>&1 || true   # sinon les postes restent collés à l'ancien Wazo
  ok "relais actif pour : $RELAIS_SOURCES (jusqu'à « fermer » ou au redémarrage de ce serveur)"
  echo "  Attends 5 minutes que les postes s'enregistrent, puis sur le NOUVEAU : sudo bash bascule-nouveau.sh postes"
  ;;

retour)
  echo "  Fais D'ABORD, sur le nouveau : sudo bash bascule-nouveau.sh retour (il arrête le Wazo de là-bas)."
  oui "Le Wazo du nouveau serveur est bien arrêté (ou n'a jamais démarré), on relance tout ICI ?" || die "annulé."
  relais_off
  incus config set wazo boot.autostart=true
  [ "$(wazo_etat)" = RUNNING ] || incus start wazo
  [ ! -f "$DEPLOY.suspendu" ] || mv "$DEPLOY.suspendu" "$DEPLOY"
  systemctl enable --quiet wazo-nat.service; systemctl restart wazo-nat.service
  conntrack -D -p udp --orig-port-dst 5060 >/dev/null 2>&1 || true
  dc up -d
  ok "Telora et Wazo tournent de nouveau ici (compter 2 minutes pour Wazo)."
  echo "  Ce qui a été saisi sur le nouveau serveur depuis la bascule n'existe pas ici."
  ;;

fermer)
  echo "  À faire quand tous les postes sont enregistrés sur le nouveau serveur."
  oui "Retirer le relais, la clé et les fichiers de transfert ?" || die "annulé."
  relais_off
  rm -f "$CLE" "$CLE.pub" "$KNOWN"; rm -rf "$TRAVAIL"
  ok "terminé. Telora et Wazo restent ici, arrêtés, comme copie de secours."
  ;;

*) die "usage : sudo bash $0 preparer | tester \"<ligne>\" | basculer | relais | retour | fermer" ;;
esac
