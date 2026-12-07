#!/usr/bin/env bash
# Stellt eine Sicherung wieder her.
#   ./scripts/restore.sh backups/wareflow-20250101-031500
# (ohne Endung; es werden .sql.gz und – falls vorhanden – .data.tar.gz eingespielt)
set -euo pipefail
cd "$(dirname "$0")/.."

BASE="${1:-}"
[[ -n "$BASE" && -f "${BASE}.sql.gz" ]] || { echo "Aufruf: $0 backups/wareflow-<zeitstempel>"; exit 1; }

DB_USER="$(grep -E '^POSTGRES_USER=' .env | cut -d= -f2- || true)"; DB_USER="${DB_USER:-wareflow}"
DB_NAME="$(grep -E '^POSTGRES_DB=' .env | cut -d= -f2- || true)"; DB_NAME="${DB_NAME:-wareflow}"

read -r -p "Aktuelle Daten werden überschrieben. Fortfahren? [j/N] " ok
[[ "$ok" == "j" || "$ok" == "J" ]] || exit 1

echo "[restore] Stoppe Backend und Webserver ..."
docker compose stop web backend

echo "[restore] Spiele Datenbank ein ..."
gunzip -c "${BASE}.sql.gz" | docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U "$DB_USER" -d "$DB_NAME"

if [[ -f "${BASE}.data.tar.gz" ]]; then
  echo "[restore] Spiele Anwendungsdaten ein ..."
  docker compose run --rm --no-deps -T --entrypoint sh backend -c 'tar -C /data -xzf -' < "${BASE}.data.tar.gz"
fi

echo "[restore] Starte Dienste ..."
docker compose up -d
echo "[restore] fertig."
