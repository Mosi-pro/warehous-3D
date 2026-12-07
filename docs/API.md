# API

Interaktive, immer aktuelle Dokumentation (OpenAPI): **`/api/docs`** (Swagger UI) und **`/api/redoc`**.
Dieses Dokument gibt einen Überblick.

## Authentifizierung

| Wer | Verfahren |
|---|---|
| Benutzer | `POST /api/auth/login` mit `{"email", "password"}` → `access_token` (JWT). Danach Header `Authorization: Bearer <jwt>` |
| WebSocket | `GET /api/ws?token=<jwt>` |
| ESP32 / Geräte | `Authorization: Bearer <device-token>` oder `X-Device-Token: <device-token>` |

Rollen: `admin` (alles) und `employee` (Shop, Aufträge, Packstation, Kasse, 3D-Lager, Dashboard).
Nach 10 fehlgeschlagenen Logins innerhalb von 5 Minuten antwortet `/api/auth/login` je IP mit `429`.

## Endpunkte

| Methode | Pfad | Rolle | Zweck |
|---|---|---|---|
| POST | `/api/auth/login` | – | Anmeldung |
| GET | `/api/auth/me` | angemeldet | Aktueller Benutzer |
| POST | `/api/auth/password` | angemeldet | Eigenes Passwort ändern |
| GET/POST | `/api/users` | admin | Benutzer auflisten / anlegen |
| PATCH | `/api/users/{id}` | admin | Rolle, Name, Passwort, aktiv |
| GET | `/api/products` | angemeldet | Katalog inkl. `available` (Bestand − Reservierung) |
| GET | `/api/products/{id}` | angemeldet | Einzelprodukt |
| POST / PATCH | `/api/products`, `/api/products/{id}` | admin | Produkt anlegen / ändern |
| POST | `/api/products/{id}/image` | admin | Bild hochladen (PNG/JPEG/WebP, Prüfung per Magic Bytes) |
| GET | `/api/locations` | angemeldet | Lagerplätze mit Bestand und Status |
| POST / PATCH | `/api/locations`, `/api/locations/{id}` | admin | Lagerplatz anlegen / ändern (Kapazität, Sperre) |
| PUT / DELETE | `/api/locations/{id}/stock` | admin | Produkt zuweisen + Bestand setzen / Platz leeren |
| POST | `/api/orders` | angemeldet | Bestellung (Header `Idempotency-Key` empfohlen) |
| GET | `/api/orders` | angemeldet | Aufträge (`?scope=all\|mine\|active`, `?status=a,b`, `?limit=`) |
| GET | `/api/orders/{id}` | angemeldet | Auftrag mit Positionen, Aufgaben, Historie |
| POST | `/api/orders/{id}/cancel` | angemeldet | Storno (nur `reserved` / `awaiting_packing`) |
| GET | `/api/stations` | angemeldet | Stationen |
| GET | `/api/stations/{code}/monitor` | angemeldet | Packstationsmonitor: aktueller Auftrag, Status, Warteschlange, Geräte |
| POST | `/api/stations/{code}/confirm` | angemeldet | Virtueller Knopf – nur wenn `DEV_VIRTUAL_CONFIRM=true` oder `ENVIRONMENT=development`, sonst `403` |
| GET | `/api/checkout/queue` | angemeldet | Aufträge auf dem Band / an der Kasse / Versand vorbereitet |
| GET | `/api/checkout/completed` | angemeldet | Zuletzt abgeschlossene Aufträge |
| POST | `/api/checkout/orders/{id}/action` | angemeldet | `{"action": "sold" \| "picked_up" \| "prepare_shipping" \| "shipped", "note"}` |
| GET | `/api/warehouse/state` | angemeldet | Snapshot für den 3D-Twin (Plätze, Fahrzeuge, aktive Aufgaben/Aufträge, Stationen, Geräte, Serverzeit) |
| GET | `/api/dashboard` | angemeldet | Kennzahlen |
| GET | `/api/config` | – | Öffentliche Client-Konfiguration (z. B. ob der virtuelle Knopf aktiv ist) |
| GET | `/api/health` | – | Healthcheck inkl. Datenbankverbindung |
| POST | `/api/device/events` | Gerät | Geräte-Event (siehe unten) |
| GET | `/api/device/station-state` | Gerät | Wartet an meiner Station ein Auftrag? (Status-LED) |
| GET / POST | `/api/devices` | admin | Geräte auflisten / registrieren (Token wird **einmalig** angezeigt) |
| PATCH | `/api/devices/{id}` | admin | Name, Station, aktiv |
| POST | `/api/devices/{id}/rotate-token` | admin | Neuen Token erzeugen (alter wird sofort ungültig) |
| GET | `/api/devices/events` | admin | Letzte Geräte-Events |
| WS | `/api/ws?token=<jwt>` | angemeldet | Echtzeit-Events |

## Bestellung

```http
POST /api/orders
Authorization: Bearer <jwt>
Idempotency-Key: 3f0c8a52-5c1e-4c0f-9c55-8a3f0e1c2b7d
Content-Type: application/json

{"items": [{"product_id": 1, "quantity": 2}], "note": ""}
```

- `201` neuer Auftrag; derselbe `Idempotency-Key` erneut → `200` mit demselben Auftrag (keine Doppelbestellung).
- `409` Bestand nicht ausreichend (`code: insufficient_stock`, Liste `shortages`), `422` ungültige Eingabe.
- Doppelte Positionen desselben Produkts werden zusammengefasst.

## Geräte-API (ESP32)

```http
POST /api/device/events
Authorization: Bearer <device-token>
Content-Type: application/json

{
  "device_id": "packing-station-01",
  "station_id": "packing-01",
  "event": "packing.confirmed",
  "source": "esp32",
  "event_id": "packing-station-01-a1b2c3-17",
  "firmware": "1.0.0"
}
```

| Event | Wirkung |
|---|---|
| `packing.confirmed` | Bestätigt den **ältesten an dieser Station wartenden** Auftrag (Status `awaiting_packing`). Das Gerät kann keine Auftragsnummer vorgeben. |
| `device.heartbeat` | Aktualisiert „zuletzt gesehen" (Online-Anzeige) |
| `device.boot` | Wie Heartbeat, protokolliert Firmware-Version |

Antworten (`{"status", "event", "message", "order_number", "order_status"}`):

| HTTP | `status` | Bedeutung | Firmware-Verhalten |
|---|---|---|---|
| 200 | `accepted` | Auftrag bestätigt | fertig |
| 200 | `duplicate` | `event_id` war bereits verarbeitet (Retry) – Ergebnis des ersten Versuchs | fertig |
| 200 | `ignored` | Event ohne `event_id` innerhalb von 2 s nach einer Bestätigung (Prellen) | fertig |
| 409 | `rejected` | Kein Auftrag wartet an der Station (`no_waiting_order`) | nicht wiederholen |
| 401 / 403 | – bzw. `rejected` | Token fehlt/falsch, Gerät deaktiviert (Format `{"detail","code"}`); `device_id`/`station_id` passt nicht zum Gerät (`rejected`, protokolliert) | nicht wiederholen |
| 422 | – | Ungültige Nutzlast | nicht wiederholen |
| 5xx / Netzwerk | – | Temporärer Fehler | mit **derselben** `event_id` wiederholen |

Jedes authentifizierte Event – auch abgelehnte – wird in `device_events` protokolliert und in der Verwaltung angezeigt.

## WebSocket

```json
{"type": "order.updated", "data": { "...": "OrderOut" }, "server_time": "2026-01-01T12:00:00.000Z"}
```

Typen: `order.updated`, `task.updated`, `location.updated`, `vehicle.updated`, `product.updated`,
`device.updated`, `device_event.updated`. Nach dem Verbindungsaufbau sendet der Server `hello`; auf die Textnachricht
`ping` antwortet er mit `pong`. Nach einem Verbindungsabbruch lädt der Client einen neuen Snapshot.

## Fehlerformat

```json
{"detail": "Nicht genügend Bestand: Kabelbinder 200 mm", "code": "insufficient_stock", "shortages": [...]}
```

| Code | Bedeutung |
|---|---|
| 401 | Nicht angemeldet / Token ungültig |
| 403 | Keine Berechtigung |
| 404 | Nicht gefunden |
| 409 | Fachlicher Konflikt (Bestand, unzulässiger Zustandsübergang, Eindeutigkeit) |
| 422 | Validierungsfehler |
| 429 | Zu viele Login-Versuche |
| 503 | `/api/health`: Datenbank nicht erreichbar |
