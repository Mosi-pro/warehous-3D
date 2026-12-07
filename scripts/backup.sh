#!/usr/bin/env bash
# Sichert Datenbank (pg_dump) und Anwendungsdaten (Produktbilder, Schlüssel) nach ./backups/
#   ./scripts/backup.sh            -> backups/wareflow-YYYYmmdd-HHMMSS.{sql.gz,data.tar.gz}
# Für tägliche Sicherungen per cron, z. B.:
#   15 3 * * * cd /opt/wareflow && ./scripts/backup.sh >> backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."

KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p backups
chmod 700 backups

DB_USER="$(grep -E '^POSTGRES_USER=' .env | cut -d= -f2- || true)"; DB_USER="${DB_USER:-wareflow}"
DB_NAME="$(grep -E '^POSTGRES_DB=' .env | cut -d= -f2- || true)"; DB_NAME="${DB_NAME:-wareflow}"

echo "[backup] Datenbank ${DB_NAME} ..."
docker compose exec -T db pg_dump -U "$DB_USER" -d "$DB_NAME" --clean --if-exists --no-owner \
  | gzip -9 > "backups/wareflow-${STAMP}.sql.gz"

echo "[backup] Anwendungsdaten (/data) ..."
docker compose exec -T backend tar -C /data -czf - . > "backups/wareflow-${STAMP}.data.tar.gz"

# Plausibilitätsprüfung
gzip -t "backups/wareflow-${STAMP}.sql.gz"
tar -tzf "backups/wareflow-${STAMP}.data.tar.gz" > /dev/null

echo "[backup] Entferne Sicherungen älter als ${KEEP_DAYS} Tage ..."
find backups -maxdepth 1 -name 'wareflow-*.gz' -mtime +"${KEEP_DAYS}" -print -delete

ls -lh "backups/wareflow-${STAMP}".*
echo "[backup] fertig."
