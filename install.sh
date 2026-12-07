#!/usr/bin/env bash
# ======================================================================
# WAREFLOW – Installation auf einem Linux-Server (z. B. VPS mit Ubuntu/Debian)
#
#   ./install.sh                                  # HTTP (Server-IP)
#   ./install.sh --domain lager.example.com --email admin@example.com   # HTTPS
#
# Das Skript
#   1. prüft Docker und Docker Compose,
#   2. erzeugt .env aus .env.example mit sicheren Zufallswerten (falls nicht vorhanden),
#   3. baut und startet alle Container,
#   4. richtet optional ein Let's-Encrypt-Zertifikat ein und schaltet auf HTTPS um,
#   5. zeigt die Zugangsdaten für den ersten Login an.
# ======================================================================
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN=""
EMAIL=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --email) EMAIL="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 1 ;;
  esac
done

info() { printf '\033[1;33m[wareflow]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[wareflow] FEHLER:\033[0m %s\n' "$*" >&2; exit 1; }

# --- 1. Voraussetzungen --------------------------------------------------
command -v docker >/dev/null 2>&1 || fail "Docker ist nicht installiert. Siehe https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || fail "Docker Compose Plugin fehlt (docker compose)."
docker info >/dev/null 2>&1 || fail "Docker-Daemon nicht erreichbar (läuft Docker? Rechte für den Benutzer?)."
command -v openssl >/dev/null 2>&1 || fail "openssl wird zum Erzeugen der Zufallswerte benötigt."

rand() { openssl rand -hex "$1"; }

set_env() { # set_env KEY VALUE  – ersetzt oder ergänzt eine Zeile in .env
  local key="$1" value="$2"
  if grep -qE "^${key}=" .env; then
    sed -i.bak "s|^${key}=.*|${key}=${value}|" .env && rm -f .env.bak
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}
get_env() { grep -E "^$1=" .env | head -n1 | cut -d= -f2- ; }

# --- 2. Konfiguration ----------------------------------------------------
if [[ ! -f .env ]]; then
  info "Erzeuge .env mit sicheren Zufallswerten ..."
  cp .env.example .env
  chmod 600 .env
  set_env POSTGRES_PASSWORD "$(rand 24)"
  set_env SECRET_KEY "$(rand 32)"
  set_env ESP32_DEVICE_TOKEN "wfd_$(rand 24)"
else
  info ".env existiert bereits – bestehende Werte werden beibehalten."
  if [[ "$(get_env POSTGRES_PASSWORD)" == "bitte-aendern-vor-produktivbetrieb" ]]; then
    info "Platzhalter-Datenbankpasswort erkannt."
    if docker volume inspect wareflow_pgdata >/dev/null 2>&1; then
      info "Datenbank-Volume existiert bereits – Passwort wird NICHT geändert (siehe docs/DEPLOYMENT.md)."
    else
      set_env POSTGRES_PASSWORD "$(rand 24)"
      info "Zufälliges Datenbankpasswort gesetzt."
    fi
  fi
fi

if [[ -n "$DOMAIN" ]]; then
  [[ -n "$EMAIL" ]] || fail "Für HTTPS bitte --email angeben (Let's-Encrypt-Benachrichtigungen)."
  set_env DOMAIN "$DOMAIN"
fi

# --- 3. Starten ----------------------------------------------------------
info "Baue und starte Container (das kann beim ersten Mal einige Minuten dauern) ..."
docker compose up -d --build

info "Warte, bis das Backend bereit ist ..."
for i in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q backend)" 2>/dev/null || true)"
  [[ "$status" == "healthy" ]] && break
  sleep 3
  [[ $i -eq 60 ]] && fail "Backend wurde nicht 'healthy'. Logs: docker compose logs backend"
done

# --- 4. HTTPS ------------------------------------------------------------
if [[ -n "$DOMAIN" ]]; then
  info "Fordere Let's-Encrypt-Zertifikat für $DOMAIN an (Port 80 muss aus dem Internet erreichbar sein) ..."
  docker compose --profile https run --rm --entrypoint certbot certbot certonly \
    --webroot -w /var/www/certbot -d "$DOMAIN" --email "$EMAIL" --agree-tos --non-interactive --keep-until-expiring \
    || fail "Zertifikat konnte nicht ausgestellt werden. DNS-Eintrag und Firewall (Port 80/443) prüfen."
  set_env NGINX_MODE https
  docker compose --profile https up -d
  info "HTTPS aktiv: https://$DOMAIN"
fi

# --- 5. Zusammenfassung --------------------------------------------------
ADMIN_EMAIL="$(get_env ADMIN_EMAIL)"
ADMIN_PW="$(docker compose exec -T backend sh -c 'sed -n 2p /data/initial-admin-password.txt 2>/dev/null' || true)"
HOST="${DOMAIN:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
SCHEME=$([[ -n "$DOMAIN" ]] && echo https || echo http)

echo
info "Installation abgeschlossen."
echo "  Oberfläche:      ${SCHEME}://${HOST:-localhost}"
echo "  API-Doku:        ${SCHEME}://${HOST:-localhost}/api/docs"
echo "  Admin-Login:     ${ADMIN_EMAIL}"
if [[ -n "$ADMIN_PW" ]]; then
  echo "  Admin-Passwort:  ${ADMIN_PW}   (nach dem ersten Login ändern!)"
  echo "                   Danach löschen: docker compose exec backend rm /data/initial-admin-password.txt"
fi
echo "  ESP32-Token:     siehe ESP32_DEVICE_TOKEN in .env  (Gerät: $(get_env ESP32_DEVICE_ID))"
echo "  Backup:          ./scripts/backup.sh"
