#!/usr/bin/env bash
# Installation / mise a jour de Telora sur le serveur de production. A lancer en root.
set -euo pipefail
APP=/opt/telora/app
SEC=/opt/telora/secrets
cd "$APP"
if [ ! -f .env ]; then
  umask 077
  . "$SEC/wazo-backend.env"
  cat > .env <<ENV
POSTGRES_USER=telora
POSTGRES_PASSWORD=$(openssl rand -hex 24)
POSTGRES_DB=telora
TELORA_SECRET_KEY=$(openssl rand -base64 32)
APP_ORIGIN=https://telora.quentindurant.com
WAZO_URL=https://10.77.0.10
WAZO_TLS_SERVERNAME=localhost
WAZO_USER=$WAZO_USER
WAZO_PASSWORD=$WAZO_PASSWORD
ENV
  chmod 600 .env
fi
mkdir -p secrets && install -m 644 "$SEC/wazo-ca.crt" secrets/wazo-ca.crt
docker compose build
docker compose up -d
