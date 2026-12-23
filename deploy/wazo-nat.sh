#!/usr/bin/env bash
# Ports du Wazo (conteneur Incus) ouverts sur l'hôte : table nftables « wazonat ».
# SEULE source de vérité : ce fichier. telora-deploy le rejoue à chaque déploiement,
# un serveur neuf l'a dès sa mise en place (docs/migration.md). Ne pas modifier
# /etc ou la table à la main : le déploiement suivant remettrait ce fichier.
#   sudo bash deploy/wazo-nat.sh             applique
#   sudo bash deploy/wazo-nat.sh --install   applique et réapplique à chaque démarrage
#
# Ouvert à toutes les IP (décision du 14/12/2026, comme le Wazo de prod actuel) :
# les postes des clients et les opérateurs (UNYC...) viennent de partout.
# Protection : fail2ban dans le conteneur (asterisk-wazo, wazo-provd, wazo-provd-key).
# Pour filtrer par IP : FILTRE=1, avec les adresses dans BUREAUX (les opérateurs
# doivent alors y être aussi, sinon les appels entrants sont jetés).
#   8667/tcp provisioning des postes, 9498/tcp annuaire des postes,
#   5060/udp SIP, 10000-20000/udp voix.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer en root (sudo)."; exit 1; }

WAZO=${WAZO_IP:-10.77.0.10}
BRIDGE=incusbr0
FILTRE=0
BUREAUX="23.90.242.164"

SRC=""; [ "$FILTRE" = 1 ] && SRC="ip saddr @bureaux "
nft -f - <<EOF
table ip wazonat
delete table ip wazonat
table ip wazonat {
	set bureaux { type ipv4_addr; elements = { ${BUREAUX// /, } }; }
	chain prerouting {
		type nat hook prerouting priority dstnat; policy accept;
		iifname "$BRIDGE" return
		# Seulement ce qui vise ce serveur : le trafic des autres conteneurs n'est pas détourné.
		fib daddr type != local return
		${SRC}tcp dport { 8667, 9498 } dnat to $WAZO
		${SRC}udp dport { 5060, 10000-20000 } dnat to $WAZO
	}
}
EOF
[ "$FILTRE" = 1 ] && echo "Pare-feu du Wazo : seulement $BUREAUX" || echo "Pare-feu du Wazo : ouvert à toutes les IP (fail2ban dans le conteneur)"

# Docker bloque par défaut ce qui traverse l'hôte : on laisse passer Wazo vers internet
# et les ports redirigés ci-dessus vers Wazo. Rien d'autre : les conteneurs voisins
# (Synapse sur le serveur partagé) ne sont pas joignables depuis Wazo par cette règle.
WAN=$(ip -4 route show default | sed -n 's/.* dev \([^ ]*\).*/\1/p' | head -1)
if [ -n "$WAN" ] && iptables -S DOCKER-USER >/dev/null 2>&1; then
  regle() { iptables -C DOCKER-USER "$@" 2>/dev/null || iptables -I DOCKER-USER "$@"; }
  regle -i "$BRIDGE" -o "$WAN" -j ACCEPT
  regle -i "$WAN" -o "$BRIDGE" -m conntrack --ctstate DNAT,ESTABLISHED,RELATED -j ACCEPT
fi

# Si l'hôte refuse par défaut ce qui entre, le conteneur doit quand même obtenir son
# adresse et résoudre les noms (DHCP et DNS d'incus sur le pont).
if iptables -S INPUT 2>/dev/null | grep -x -- '-P INPUT DROP' >/dev/null; then
  for r in "udp 67" "udp 53" "tcp 53"; do
    set -- "${1:-}" $r
    iptables -C INPUT -i "$BRIDGE" -p "$2" --dport "$3" -j ACCEPT 2>/dev/null || iptables -I INPUT -i "$BRIDGE" -p "$2" --dport "$3" -j ACCEPT
  done
fi

if [ "${1:-}" = --install ]; then
  [ "$(readlink -f "$0")" = /usr/local/sbin/wazo-nat ] || install -m 755 "$0" /usr/local/sbin/wazo-nat
  cat > /etc/systemd/system/wazo-nat.service <<'U'
[Unit]
Description=Ports du Wazo ouverts sur l'hôte (table ip wazonat, deploy/wazo-nat.sh)
After=network-pre.target netfilter-persistent.service nftables.service docker.service incus.service hostfw.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/wazo-nat
ExecStop=/usr/sbin/nft delete table ip wazonat
[Install]
WantedBy=multi-user.target
U
  rm -f /etc/wazo-nat.nft
  systemctl daemon-reload && systemctl enable --quiet wazo-nat.service
  echo "Service wazo-nat : installé (réappliqué à chaque démarrage)"
fi
