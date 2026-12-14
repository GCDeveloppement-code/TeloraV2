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

# 3. Modèles Yealink : les réglages des postes posés par Telora (texte
#    X_telora_extra_client du client, puis X_telora_extra du poste) sont ajoutés en
#    fin de fichier, donc l'emportent. Le modèle du greffon est recopié à chaque
#    lancement : à relancer après chaque mise à jour des greffons Yealink.
#    Un modèle personnalisé qui n'est pas de Telora est laissé tel quel.
N=0
for P in /var/lib/wazo-provd/plugins/wazo-yealink-*/; do
  [ -f "${P}templates/base.tpl" ] || continue
  T="${P}var/templates/base.tpl"
  if [ -f "$T" ] && ! grep -q "Telora : réglages des postes" "$T"; then echo "$T : modèle personnalisé existant, laissé tel quel"; continue; fi
  mkdir -p "${P}var/templates"
  { cat "${P}templates/base.tpl"; printf '\n{# Telora : réglages des postes (client puis poste) #}\n{%% if X_telora_extra_client is defined %%}{{ X_telora_extra_client }}\n{%% endif %%}{%% if X_telora_extra is defined %%}{{ X_telora_extra }}\n{%% endif %%}\n'; } > "$T"
  chown -R wazo-provd: "${P}var/templates" 2>/dev/null || true
  N=$((N + 1))
done
if [ "$N" -gt 0 ]; then systemctl restart wazo-provd; echo "Modèles Yealink Telora : $N greffon(s)"; else echo "Modèles Yealink Telora : aucun greffon Yealink installé"; fi
