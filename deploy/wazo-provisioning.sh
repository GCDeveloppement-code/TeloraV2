#!/usr/bin/env bash
# Réglages de provisioning sécurisé pour un Wazo hébergé, à lancer en root dans le
# conteneur Wazo. Sans effet s'ils sont déjà posés. Voir docs/postes-et-reseau.md.
#   --strict : exige la clé de provisioning (à faire seulement quand chaque client
#              a sa clé et que les postes en service ont été resynchronisés).
set -euo pipefail

# 1. Postes en attente d'attribution derrière un routeur : Asterisk répond à
#    l'adresse publique vue et garde le passage NAT ouvert.
AP=$(sed -n 's/^\[\(ap[A-Za-z0-9]\{8\}\)\](autoprov-endpoint)/\1/p' /etc/asterisk/pjsip.d/05-autoprov-wizard.conf)
[ -n "$AP" ] || { echo "Compte autoprov introuvable (assistant Wazo non passé ?)"; exit 1; }
F=/etc/asterisk/pjsip.d/06-telora-autoprov-nat.conf
cat > "$F" <<A
; Telora : postes en attente d'attribution derrière un routeur (Wazo hébergé).
; Asterisk répond à l'adresse publique vue, garde le passage NAT ouvert et peut
; prévenir le poste dès qu'on lui attribue une ligne.
[$AP](+type=endpoint)
force_rport=yes
rewrite_contact=yes
rtp_symmetric=yes
direct_media=no

[$AP](+type=aor)
qualify_frequency=60
A
chown asterisk:www-data "$F"; chmod 640 "$F"
asterisk -rx "module reload res_pjsip.so" > /dev/null
echo "NAT du compte autoprov $AP : posé"

# 2. Clé de provisioning exigée (chaque client a la sienne, créée par Telora).
if [ "${1:-}" = "--strict" ]; then
  printf '%s\n' "# Telora : chaque client a sa clé de provisioning, exigée dans l'adresse." "general:" "  http_auth_strategy: url_key" > /etc/wazo-provd/conf.d/60-telora.yml
  T=$(wazo-auth-cli token create)
  curl -fsk -H "X-Auth-Token: $T" -H "Content-Type: application/vnd.proformatique.provd+json" -X PUT \
    https://localhost/api/provd/0.2/configure/http_auth_strategy -d '{"param":{"value":"url_key"}}'
  echo "Clé de provisioning : exigée"
fi

# 3. Modèles Yealink : les réglages des postes posés par Telora arrivent dans le
#    fichier Yealink. Le script est installé avec une unité systemd qui le relance
#    toute seule à chaque installation ou mise à jour d'un greffon : rien à refaire
#    à la main ensuite. Les changements faits dans Telora, eux, s'appliquent sans
#    script (wazo-provd régénère le fichier du poste).
D=$(cd "$(dirname "$0")" && pwd)
install -m 755 "$D/wazo-yealink-templates.sh" /usr/local/sbin/telora-yealink-templates
cat > /etc/systemd/system/telora-yealink-templates.service <<'U'
[Unit]
Description=Telora : modèle Yealink (réglages des postes)
After=wazo-provd.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/telora-yealink-templates
[Install]
WantedBy=multi-user.target
U
cat > /etc/systemd/system/telora-yealink-templates.path <<'U'
[Unit]
Description=Telora : surveille les greffons wazo-provd (installation, mise à jour)
[Path]
PathChanged=/var/lib/wazo-provd/plugins
[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload
systemctl enable --now telora-yealink-templates.path > /dev/null
systemctl enable telora-yealink-templates.service > /dev/null
/usr/local/sbin/telora-yealink-templates
