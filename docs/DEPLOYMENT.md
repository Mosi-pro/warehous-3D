# Deployment (Linux-VPS)

## Dienste

| Dienst | Image | Aufgabe | Persistenz |
|---|---|---|---|
| `db` | postgres:16-alpine | Datenbank, nur im internen Netz | Volume `pgdata` |
| `backend` | `backend/Dockerfile` | FastAPI, Migrationen beim Start, Prozess-Engine | Volume `appdata` → `/data` (Produktbilder, JWT-Schlüssel, initiales Admin-Passwort) |
| `web` | `frontend/Dockerfile` | Nginx: Frontend, Reverse Proxy für `/api`, `/api/ws`, `/media`, TLS | Volumes `letsencrypt`, `certbot-www` (nur lesend) |
| `certbot` | certbot/certbot | Zertifikatserneuerung alle 12 h (Profil `https`) | Volume `letsencrypt` |

Alle Dienste: `restart: unless-stopped`, Healthchecks, Log-Rotation (json-file, 10 MB × 5).
Nach außen sind nur die Ports 80/443 von `web` offen.

## Voraussetzungen

- Linux-VPS (z. B. Ubuntu 24.04 / Debian 12), 1 vCPU, 2 GB RAM, 10 GB Speicher
- Docker Engine 24+ mit Compose-Plugin:

```bash
curl -fsSL https://get.docker.com | sh
```

- Firewall:

```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable
```

- Für HTTPS: DNS-A-Record (bzw. AAAA) der Domain zeigt auf den Server.

## Installation

```bash
git clone REPOSITORY_URL /opt/wareflow
cd /opt/wareflow
./install.sh                                                   # HTTP
./install.sh --domain lager.example.com --email it@example.com # HTTPS mit Let's Encrypt
```

`install.sh`:

1. prüft Docker und Compose,
2. erzeugt `.env` aus `.env.example` mit zufälligem `POSTGRES_PASSWORD`, `SECRET_KEY` und `ESP32_DEVICE_TOKEN`
   (Dateirechte 600) – eine vorhandene `.env` wird nicht überschrieben,
3. baut und startet die Container und wartet auf den Healthcheck des Backends,
4. bei `--domain`: holt ein Zertifikat per Webroot-Challenge, setzt `NGINX_MODE=https` und startet den Certbot-Dienst,
5. zeigt URL, Admin-Zugang und den Hinweis auf den ESP32-Token.

Manuell (ohne Skript):

```bash
cp .env.example .env
nano .env            # mindestens POSTGRES_PASSWORD ändern
docker compose up -d --build
docker compose exec backend cat /data/initial-admin-password.txt
```

Nach der ersten Anmeldung das Passwort ändern (Benutzermenü → *Passwort ändern*) und die Datei löschen:

```bash
docker compose exec backend rm /data/initial-admin-password.txt
```

> `POSTGRES_PASSWORD` wird nur bei der **ersten** Initialisierung des Volumes `pgdata` übernommen. Später ändern:
> `docker compose exec db psql -U wareflow -c "ALTER USER wareflow PASSWORD 'neu'"`, dann `.env` anpassen und
> `docker compose up -d`.

## HTTPS nachträglich aktivieren

```bash
./install.sh --domain lager.example.com --email it@example.com
```

Das funktioniert auch bei einer laufenden Installation; `.env` bleibt erhalten, nur `NGINX_MODE` und `DOMAIN` werden
gesetzt. Nginx leitet danach HTTP auf HTTPS um (Ausnahme: ACME-Challenge), aktiviert HSTS, TLS 1.2/1.3 und lädt
erneuerte Zertifikate alle 6 Stunden neu. Den ESP32 danach auf `https://` mit Root-Zertifikat umstellen
(siehe [ESP32.md](ESP32.md)).

Wird `NGINX_MODE=https` ohne vorhandenes Zertifikat gesetzt, startet Nginx im HTTP-Modus und meldet das im Log.

## Betrieb

```bash
docker compose ps                         # Status inkl. Health
docker compose logs -f backend            # Logs (auch: web, db)
docker compose logs --since 1h backend | grep -i error
docker compose restart backend
docker compose down                       # stoppt alles, Daten bleiben in den Volumes
```

Backend-Logs enthalten Zeitstempel, Logger und Ereignisse wie Auftragsanlage, Zustandsübergänge, Geräte-Events und
abgelehnte Logins. `LOG_LEVEL=DEBUG` in `.env` liefert mehr Details.

### Updates

```bash
cd /opt/wareflow
./scripts/backup.sh
git pull
docker compose up -d --build
```

Datenbankmigrationen (Alembic) laufen beim Start des Backends automatisch (`alembic upgrade head`).

## Backup & Restore

```bash
./scripts/backup.sh                                   # → backups/wareflow-<zeit>.sql.gz + .data.tar.gz
./scripts/restore.sh backups/wareflow-20260101-031500 # ohne Dateiendung
```

- `backup.sh` sichert die Datenbank (`pg_dump`) und `/data` (Bilder, Schlüssel), prüft die Archive und löscht
  Sicherungen, die älter als `KEEP_DAYS` (Standard 14) Tage sind.
- `restore.sh` fragt nach, stoppt Backend und Web, spielt Datenbank und Daten ein und startet die Dienste.
- Täglich per cron (`crontab -e`):

```
15 3 * * * cd /opt/wareflow && ./scripts/backup.sh >> backups/backup.log 2>&1
```

- Sicherungen zusätzlich außerhalb des Servers ablegen (z. B. `rsync`/`restic` auf einen Backup-Speicher).
- Ebenfalls sichern: die Datei `.env` (enthält Passwörter, nicht im Repository!).

## Sicherheit

- Keine Zugangsdaten im Repository: `.env`, `esp32/secrets.h` und `backups/` stehen in `.gitignore`.
- Passwörter: bcrypt. Device-Tokens: nur SHA-256-Hash in der Datenbank. JWT-Signatur: HS256 mit 256-bit-Schlüssel.
- Die Datenbank hat keinen nach außen veröffentlichten Port.
- Backend-Container laufen als unprivilegierter Benutzer.
- `DEV_VIRTUAL_CONFIRM` im Produktivbetrieb auf `false` lassen.
- Für den Zugriff aus dem Internet HTTPS verwenden; im lokalen Lagernetz ist HTTP zulässig.

## Fehlersuche

| Problem | Lösung |
|---|---|
| `backend` unhealthy | `docker compose logs backend` – meist Datenbank-Zugang (`POSTGRES_PASSWORD` geändert nach Erstinitialisierung, siehe oben) |
| Seite lädt, Live-Status „offline" | WebSocket wird blockiert – bei vorgeschaltetem Proxy `Upgrade`/`Connection`-Header durchreichen |
| Zertifikat wird nicht ausgestellt | DNS prüfen, Port 80 muss von außen erreichbar sein |
| Admin-Passwort vergessen | Ein anderer Admin setzt es unter *Verwaltung → Benutzer* neu, sonst siehe unten (`ADMIN_PASSWORD` wirkt nur, solange noch kein Admin existiert) |

### Admin-Passwort zurücksetzen

```bash
read -rp "E-Mail: " WF_EMAIL; read -rsp "Neues Passwort (min. 10 Zeichen): " WF_PW; echo
docker compose exec -T -e WF_EMAIL="$WF_EMAIL" -e WF_PW="$WF_PW" backend python -c '
import os
from sqlalchemy import select
from app.db import SessionLocal
from app.models import User
from app.core.security import hash_password
db = SessionLocal()
u = db.scalars(select(User).where(User.email == os.environ["WF_EMAIL"].strip().lower())).one()
u.password_hash = hash_password(os.environ["WF_PW"]); db.commit(); print("Passwort gesetzt für", u.email)'
unset WF_PW
```
