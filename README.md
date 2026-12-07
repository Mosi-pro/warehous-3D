# WAREFLOW – 3D Warehouse Automation System

WAREFLOW ist ein Lagerverwaltungssystem mit interaktivem 3D-Digital-Twin. Mitarbeiter bestellen
über einen integrierten Shop. Das Backend reserviert den Bestand und disponiert einen virtuellen
Transportwagen. Der Auftrag erscheint am Packstationsmonitor und wartet dort auf die
physische Bestätigung per **ESP32-S3**. Danach läuft das Paket über ein Förderband zur Kasse
bzw. zum Versand.

**Jede Bewegung im 3D-Lager ist ein persistierter Backend-Prozesszustand.** Die Prozess-Engine
speichert pro Phase Route, Startzeit und Dauer in `warehouse_tasks`. Die 3D-Ansicht interpoliert
daraus synchron zur Serverzeit. Ohne aktiven Auftrag bewegt sich nichts.

![Ablauf](docs/img/flow.svg)

## Funktionen

| Bereich | Inhalt |
|---|---|
| **Shop** | Produktkatalog mit Bild, Artikelnummer, Preis, verfügbarem Bestand; Warenkorb; Bestellung mit Idempotency-Key (keine Doppelbestellungen); „Meine Bestellungen" |
| **Lagerverwaltung** | 4 Regalreihen × 5 Plätze (konfigurierbar), Kapazität und Status je Platz, Produkte, Lagerplätze und Bestände über die Verwaltung anlegen, Plätze sperren |
| **3D-Digital-Twin** | Regale, Lagerplätze mit Statusfarben (grün belegt / grau leer / orange reserviert / rot Fehler), Produkte, Transportwagen, Förderband, Packstation, Kasse, Versand; Zoom, Rotation, Verschieben, klickbare Plätze, Kamera-Presets, Auftragsübersicht |
| **Prozess-Engine** | Zustandsautomat mit 10 Status, Fahrzeugdisposition (nächster freier Wagen, Übernahme heimkehrender Wagen), FIFO-Packstation, Förderband, Nachholen nach Neustart |
| **Packstation** | Monitor mit Bestellnummer, Produktbild, Name, Artikelnummer, Menge, Lagerplatz, 6-stufigem Bearbeitungsstatus, Warteschlange, ESP32-Verbindungsstatus; virtueller Taster im Entwicklungsmodus |
| **ESP32-S3** | Arduino-Firmware: WLAN, BOOT-Taster (GPIO 0) mit Entprellung, HTTP-POST, Retry mit Backoff und gleicher Event-ID, Event-Verfall, Heartbeat, Status-LED, serielle Diagnose |
| **Kasse & Versand** | Verkauft / Abgeholt / Versand vorbereiten / Versendet; jeder Schritt mit Benutzer und Notiz in der Auftragshistorie |
| **Echtzeit** | WebSocket: Events werden erst **nach dem Datenbank-Commit** verteilt; alle Ansichten aktualisieren sich automatisch |
| **Dashboard** | Produkte, Auslastung, offene / laufende / abgeschlossene Aufträge, freie Plätze, ESP32-Verbindung, Packstation |
| **Sicherheit** | Login (JWT), Rollen Admin/Mitarbeiter, bcrypt, individuelle gehashte Device-Tokens, Eingabevalidierung, Brute-Force-Bremse, keine Zugangsdaten im Repository, HTTPS über Nginx + Let's Encrypt |

## Schnellstart (Docker)

```bash
git clone REPOSITORY_URL wareflow
cd wareflow
./install.sh          # erzeugt .env mit Zufallswerten, baut und startet alles
```

Oder manuell, wie gefordert:

```bash
cp .env.example .env
docker compose up -d --build
```

Danach ist WAREFLOW unter `http://<server-ip>` erreichbar. Das initiale Admin-Passwort
(sofern `ADMIN_PASSWORD` leer ist) wird beim ersten Start zufällig erzeugt:

```bash
docker compose exec backend cat /data/initial-admin-password.txt
```

> Bei `cp .env.example .env` vor dem Produktivbetrieb unbedingt `POSTGRES_PASSWORD` ändern.
> `install.sh` erledigt das automatisch. Der JWT-Schlüssel wird ohne Vorgabe beim ersten Start
> zufällig erzeugt und im Volume gespeichert.

HTTPS mit eigener Domain: `./install.sh --domain lager.example.com --email admin@example.com`.
Details stehen in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Bedienung in 2 Minuten

1. Als Admin anmelden → **Shop** → Produkte in den Warenkorb → *Jetzt bestellen*.
2. **3D-Lager** öffnen: Ein Transportwagen fährt zum Lagerplatz, nimmt die Ware auf und bringt sie zur Kommissionierstation.
3. **Packstation**: Der Auftrag steht auf „Verpackung ausstehend". Den **BOOT-Taster am ESP32** drücken
   (im Entwicklungsmodus geht auch der virtuelle Knopf).
4. Das Paket läuft über das Förderband zur **Kasse**: *Verkauft*, *Abgeholt* oder *Versand vorbereiten* → *Versendet*.
5. Der Auftrag ist abgeschlossen, der Bestand endgültig gebucht und die vollständige Historie unter **Aufträge** einsehbar.

Ohne ESP32 lässt sich die Bestätigung per `curl` simulieren (siehe [docs/ESP32.md](docs/ESP32.md)).

## Projektstruktur

```
wareflow/
├── backend/                 FastAPI · SQLAlchemy · Alembic · Pydantic
│   ├── app/
│   │   ├── api/             REST-Router + WebSocket (/api/ws)
│   │   ├── core/            Konfiguration, Sicherheit, Logging
│   │   ├── services/        orders (Zustandsautomat), simulation (Prozess-Engine),
│   │   │                    devices (ESP32), inventory, layout (Routing), realtime, seed
│   │   ├── models.py        Datenmodell (11 Tabellen)
│   │   ├── schemas.py       Ein-/Ausgabeschemas
│   │   └── main.py
│   ├── alembic/             Datenbankmigrationen
│   ├── tests/               pytest: Workflow, Geräte, Auth, Realtime, Nebenläufigkeit
│   └── Dockerfile
├── frontend/                React · TypeScript · Vite · Three.js / React Three Fiber · Tailwind
│   ├── src/pages/           Dashboard, Shop, Orders, Warehouse (3D), Station, Checkout, Admin
│   ├── src/three/           3D-Szene und Routen-Interpolation
│   ├── src/store/           Live-Zustand (WebSocket) und Anmeldung
│   └── Dockerfile           Build + Nginx-Auslieferung
├── nginx/                   Nginx-Konfiguration (HTTP/HTTPS, Reverse Proxy, WebSocket)
├── esp32/WAREFLOW.ino       Firmware für ESP32-S3 (+ secrets.example.h)
├── scripts/                 backup.sh, restore.sh
├── tools/product-renders/   erzeugt die Produktfotos der Demo-Artikel (three.js, Playwright)
├── docs/                    Architektur, API, ESP32, Deployment, Implementierungsplan
├── docker-compose.yml
├── .env.example
└── install.sh
```

## Lokale Entwicklung

Voraussetzungen: Python 3.12+, Node 20+, PostgreSQL 16 (oder Docker für die DB).

```bash
# Datenbank
docker run -d --name wf-db -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=wareflow -p 5432:5432 postgres:16-alpine

# Backend
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
export DATABASE_URL=postgresql+psycopg://postgres:dev@localhost:5432/wareflow
export ENVIRONMENT=development ADMIN_EMAIL=admin@wareflow.local ADMIN_PASSWORD=admin-dev-12345
export ESP32_DEVICE_TOKEN=dev-device-token-abcdefghijklmnop MEDIA_DIR=./media DATA_DIR=./data
alembic upgrade head
uvicorn app.main:app --reload --port 8000

# Frontend (zweites Terminal) – Vite leitet /api, /api/ws und /media an :8000 weiter
cd frontend
npm install
npm run dev        # http://localhost:5173
```

Im Modus `ENVIRONMENT=development` ist der virtuelle Bestätigungsknopf aktiv.

### Tests

```bash
cd backend
pytest                                   # SQLite, schnell
TEST_DATABASE_URL=postgresql+psycopg://postgres:dev@localhost:5432/wareflow_test pytest   # inkl. Nebenläufigkeitstest
cd ../frontend && npm run typecheck && npm run build
```

Die Tests treiben die Prozess-Engine mit einer kontrollierten Uhr. So laufen alle 15 Schritte des
Bestellprozesses in Sekunden ab, darunter die ESP32-Bestätigung, Retry-Duplikate, Stornierung,
Versand, die FIFO-Warteschlange an der Packstation und parallele Bestellungen ohne Überverkauf.

## Dokumentation

- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md): Implementierungsplan und Phasen
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): Architektur, Zustandsautomat, Datenmodell, Echtzeit
- [docs/API.md](docs/API.md): API-Übersicht (interaktiv: `/api/docs`, `/api/redoc`)
- [docs/ESP32.md](docs/ESP32.md): ESP32-S3-Einrichtung
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): VPS, HTTPS, Logs, Updates, Backup & Restore
