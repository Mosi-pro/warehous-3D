#!/bin/sh
# Wählt anhand von NGINX_MODE (http|https) die passende Vorlage.
# Die offizielle Nginx-Einstiegsroutine ersetzt danach ${SERVER_NAME} (20-envsubst-on-templates.sh).
set -e
MODE="${NGINX_MODE:-http}"
SERVER_NAME="${SERVER_NAME:-_}"
mkdir -p /etc/nginx/templates
rm -f /etc/nginx/templates/*.template

if [ "$MODE" = "https" ]; then
  if [ "$SERVER_NAME" = "_" ] || [ ! -f "/etc/letsencrypt/live/$SERVER_NAME/fullchain.pem" ]; then
    echo "[wareflow] HTTPS angefordert, aber kein Zertifikat für '$SERVER_NAME' gefunden – starte im HTTP-Modus." >&2
    MODE=http
  fi
fi
cp "/etc/nginx/wareflow/$MODE.conf.template" /etc/nginx/templates/default.conf.template
echo "[wareflow] Nginx-Modus: $MODE (Server: $SERVER_NAME)"

# Zertifikatserneuerungen regelmäßig übernehmen
if [ "$MODE" = "https" ]; then
  (while :; do sleep 21600; nginx -s reload 2>/dev/null || true; done) &
fi
