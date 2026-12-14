#!/usr/bin/env bash
# Ports du Wazo (conteneur Incus) ouverts sur l'hôte : table nftables « wazonat ».
# SEULE source de vérité : ce fichier. telora-deploy le rejoue à chaque déploiement,
# donc une IP ajoutée ici est en place au déploiement suivant, et un serveur neuf
# l'a dès sa mise en place (docs/migration.md).
#   sudo bash deploy/wazo-nat.sh             applique
#   sudo bash deploy/wazo-nat.sh --install   applique et réapplique à chaque démarrage
# Ports : 8667/tcp provisioning, 9498/tcp annuaire des postes, 5060/udp SIP,
# 10000-20000/udp voix. Sans « operateurs », le sortant marche (le NAT laisse
# revenir les réponses) mais l'entrant est jeté : l'INVITE de l'opérateur arrive
# sur le 5060 de l'hôte depuis une adresse non autorisée.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer en root (sudo)."; exit 1; }

WAZO=${WAZO_IP:-10.77.0.10}
BRIDGE=incusbr0
# Bureaux d'où les téléphones de démonstration se connectent.
BUREAUX="23.90.242.164"
# Opérateurs : noms DNS, résolus à chaque application (si l'opérateur change d'IP,
# le prochain déploiement ou redémarrage suit). UNYC : serveur, SRV et proxys.
OPERATEURS="pbx.eqinoxe.com sip.eqinoxe.com sip2.eqinoxe.com sippbx.eqinoxe.com sippbx2.eqinoxe.com"
CACHE=/var/lib/telora/operateurs.ips

ips=$(for h in $OPERATEURS; do getent ahostsv4 "$h" | awk '{print $1}'; done | sort -u | paste -sd, - || true)
if [ -n "$ips" ]; then mkdir -p "${CACHE%/*}"; echo "$ips" > "$CACHE"
elif [ -s "$CACHE" ]; then ips=$(cat "$CACHE"); echo "DNS indisponible : dernières IP opérateurs connues ($ips)"
else echo "ATTENTION : aucune IP opérateur (DNS indisponible, pas de cache) : appels entrants fermés"; fi
OPS=""; [ -z "$ips" ] || OPS="elements = { $ips };"

nft -f - <<EOF
table ip wazonat
delete table ip wazonat
table ip wazonat {
	set bureaux { type ipv4_addr; elements = { ${BUREAUX// /, } }; }
	set operateurs { type ipv4_addr; $OPS }
	chain prerouting {
		type nat hook prerouting priority dstnat; policy accept;
		iifname "$BRIDGE" return
		ip saddr @bureaux tcp dport { 8667, 9498 } dnat to $WAZO
		ip saddr @bureaux udp dport { 5060, 10000-20000 } dnat to $WAZO
		ip saddr @operateurs udp dport { 5060, 10000-20000 } dnat to $WAZO
	}
}
EOF
echo "Pare-feu du Wazo : bureaux $BUREAUX ; opérateurs ${ips:-aucun}"

if [ "${1:-}" = --install ]; then
  [ "$(readlink -f "$0")" = /usr/local/sbin/wazo-nat ] || install -m 755 "$0" /usr/local/sbin/wazo-nat
  cat > /etc/systemd/system/wazo-nat.service <<'U'
[Unit]
Description=Ports du Wazo ouverts sur l'hôte (table ip wazonat, deploy/wazo-nat.sh)
Wants=network-online.target
After=network-online.target incus.service docker.service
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
