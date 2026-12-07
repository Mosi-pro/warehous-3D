#!/bin/sh
set -e
echo "[wareflow] Warte auf Datenbank und führe Migrationen aus ..."
i=0
until alembic upgrade head; do
  i=$((i+1))
  if [ "$i" -ge 30 ]; then
    echo "[wareflow] Migration fehlgeschlagen – Abbruch" >&2
    exit 1
  fi
  echo "[wareflow] Datenbank noch nicht bereit (Versuch $i/30) – erneuter Versuch in 2 s"
  sleep 2
done
echo "[wareflow] Migrationen aktuell. Starte Anwendung."
exec "$@"
