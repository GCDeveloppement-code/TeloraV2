#!/usr/bin/env bash
# Modèle Yealink Telora, dans le conteneur Wazo. Installé en
# /usr/local/sbin/telora-yealink-templates par deploy/wazo-provisioning.sh, et relancé
# tout seul (unité systemd telora-yealink-templates.path) dès qu'un greffon est
# installé ou mis à jour. Voir docs/reglages-postes.md.
#
# Pour chaque greffon Yealink : copie de son base.tpl dans var/templates/, avec en fin
# de fichier les réglages posés par Telora (client, puis poste), qui l'emportent.
# Ne réécrit que ce qui a changé, et ne redémarre wazo-provd que dans ce cas.
# Un modèle personnalisé qui n'est pas de Telora est laissé tel quel.
set -euo pipefail
MARK='Telora : réglages des postes'
N=0; TMP=$(mktemp); trap 'rm -f "$TMP"' EXIT
for P in /var/lib/wazo-provd/plugins/wazo-yealink-*/; do
  [ -f "${P}templates/base.tpl" ] || continue
  T="${P}var/templates/base.tpl"
  if [ -f "$T" ] && ! grep -q "$MARK" "$T"; then echo "$T : modèle personnalisé existant, laissé tel quel"; continue; fi
  { cat "${P}templates/base.tpl"
    printf '\n{# %s (client puis poste) #}\n' "$MARK"
    printf '{%% if X_telora_extra_client is defined %%}{{ X_telora_extra_client }}\n{%% endif %%}'
    printf '{%% if X_telora_extra is defined %%}{{ X_telora_extra }}\n{%% endif %%}'
    printf '{%% if X_telora_linekeys is defined %%}{{ X_telora_linekeys }}\n{%% endif %%}\n'
  } > "$TMP"
  if [ -f "$T" ] && cmp -s "$TMP" "$T"; then continue; fi
  mkdir -p "${P}var/templates"
  install -m 644 "$TMP" "$T"
  chown -R wazo-provd: "${P}var/templates" 2>/dev/null || true
  N=$((N + 1)); echo "Modèle Yealink Telora posé : $(basename "$P")"
done
if [ "$N" -gt 0 ]; then systemctl restart wazo-provd; echo "wazo-provd redémarré ($N greffon(s))"; else echo "Modèles Yealink Telora : déjà à jour"; fi
