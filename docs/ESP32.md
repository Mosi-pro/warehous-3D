# ESP32-S3 Packstation einrichten

Der ESP32-S3 dient als physischer Bestätigungstaster der Packstation. Er meldet nur:
„An Station `packing-01` wurde der Taster gedrückt". Welcher Auftrag bestätigt wird und ob das zulässig ist,
entscheidet ausschließlich das Backend (ältester Auftrag im Status `awaiting_packing` an dieser Station).

> **Hinweis:** Die Firmware wurde gegen die ESP32-Arduino-API entwickelt und syntaktisch geprüft, aber in dieser
> Umgebung nicht auf echter Hardware geflasht. Das HTTP-Protokoll selbst ist per Backend-Tests und `curl` verifiziert.

## Hardware

- ESP32-S3 Dev Module (z. B. ESP32-S3-DevKitC-1). Es wird keine weitere Hardware benötigt.
- Taster: **BOOT** (GPIO 0, aktiv-low, interner Pull-up). Während des Betriebs ist er ein normaler Eingang.
- Status-LED: integrierte RGB-LED (`RGB_BUILTIN`, sonst GPIO 48; bei DevKitC-1 v1.1 GPIO 38 – in `WAREFLOW.ino`
  `STATUS_LED_PIN` anpassen). Ohne LED `USE_STATUS_LED` auf `0` setzen.
- Ein externer Taster kann statt BOOT verwendet werden: `BUTTON_PIN` ändern, Taster gegen GND schalten.

## Software

1. Arduino IDE 2.x installieren.
2. *Datei → Einstellungen → Zusätzliche Boardverwalter-URLs*:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. *Boardverwalter* → **esp32 by Espressif Systems** (Version 3.x empfohlen, 2.0.x funktioniert ebenfalls).
4. Board: **ESP32S3 Dev Module**, *USB CDC On Boot*: **Enabled** (für die serielle Ausgabe über USB).
5. Keine zusätzlichen Bibliotheken nötig (WiFi, HTTPClient, WiFiClientSecure sind im Core enthalten).

## Gerät in WAREFLOW registrieren

**Variante A – Standardgerät aus `.env`:**
`ESP32_DEVICE_ID=packing-station-01` und `ESP32_DEVICE_TOKEN=<mind. 24 Zeichen>`. `install.sh` erzeugt den Token
automatisch. Beim Start legt das Backend das Gerät an der Station `packing-01` an bzw. aktualisiert dessen Token.

```bash
grep ESP32_DEVICE_TOKEN .env
```

**Variante B – über die Oberfläche:** *Verwaltung → Geräte → Gerät registrieren*. Der Token wird **nur einmal**
angezeigt; mit „Token erneuern" wird ein neuer erzeugt und der alte sofort ungültig.

In der Datenbank liegt nur der SHA-256-Hash des Tokens.

## Firmware konfigurieren

```bash
cd esp32
cp secrets.example.h secrets.h     # secrets.h ist in .gitignore – nie einchecken
```

`secrets.h` ausfüllen:

| Konstante | Beispiel | Hinweis |
|---|---|---|
| `WIFI_SSID` / `WIFI_PASSWORD` | | 2,4-GHz-WLAN |
| `BACKEND_URL` | `http://192.168.1.50` | ohne abschließenden `/`; über Nginx (Port 80/443) oder Backend direkt (`:8000`) |
| `DEVICE_ID` | `packing-station-01` | wie registriert |
| `STATION_ID` | `packing-01` | Station des Geräts; das Backend prüft die Zuordnung |
| `DEVICE_TOKEN` | `wfd_…` | Token aus `.env` bzw. Oberfläche |
| `ROOT_CA_PEM` | ISRG Root X1 | nur bei HTTPS, siehe unten |

`WAREFLOW.ino` öffnen, Board und Port wählen, hochladen. Serieller Monitor: **115200 Baud**.

## Verhalten

- **Entprellung:** 40 ms stabiler Pegel, ausgelöst wird beim Drücken (fallende Flanke).
- **Event:** `POST /api/device/events` mit `event: "packing.confirmed"` und einer eindeutigen
  `event_id = <DEVICE_ID>-<Boot-ID>-<Zähler>`.
- **Retry:** Netzwerkfehler und HTTP 5xx werden mit exponentiellem Backoff (1 s … 30 s) und **derselben**
  `event_id` wiederholt. Kommt die erste Anfrage doch an, antwortet das Backend auf den Retry mit `duplicate`,
  der Auftrag wird nicht doppelt bestätigt.
- **Verfall:** Eine Bestätigung, die 60 s lang nicht zugestellt werden konnte, wird verworfen (LED rot).
  So bestätigt ein verspätetes Paket nach einem Netzausfall nicht unbemerkt einen *späteren* Auftrag.
- **Endgültige Antworten:** 409 (kein wartender Auftrag), 401/403 (Token, Geräte-/Stationszuordnung), 404, 422 werden nicht wiederholt.
- **Warteschlange:** bis zu 8 Tastendrücke werden gepuffert.
- **Heartbeat:** `device.boot` beim Start, danach `device.heartbeat` alle 15 s. Das Backend zeigt das Gerät als
  online an, solange die letzte Meldung höchstens 45 s zurückliegt.
- **Stationsstatus:** alle 3 s `GET /api/device/station-state` für die LED.

### LED

| Farbe | Bedeutung |
|---|---|
| blau blinkend | WLAN wird verbunden |
| grün schwach | bereit, kein Auftrag wartet |
| orange pulsierend | Auftrag wartet auf Verpackungsbestätigung – jetzt drücken |
| weiß | Event wird gesendet |
| grün hell (1,5 s) | Bestätigung angenommen |
| rot (1,5 s) | abgelehnt, Authentifizierungsfehler oder Event verfallen |

### Serielle Ausgabe (Beispiel)

```
[WLAN] verbunden: Lager-WLAN  IP 192.168.1.77  RSSI -58 dBm
[BACKEND] erreichbar (HTTP 200)
[STATION] Auftrag WF-20260101-000042 wartet auf Verpackung – BOOT-Taster drücken
[TASTER] BOOT-Taster gedrückt -> packing.confirmed
[QUEUE] packing.confirmed eingereiht (id=packing-station-01-5f3a91-1)
[SEND] packing-station-01-5f3a91-1 Versuch 1 ...
[OK] accepted: Verpackung bestätigt WF-20260101-000042
```

## Ohne Hardware testen (curl)

```bash
TOKEN=$(grep ^ESP32_DEVICE_TOKEN= .env | cut -d= -f2-)
curl -s -X POST http://localhost/api/device/events \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"device_id":"packing-station-01","station_id":"packing-01","event":"packing.confirmed","source":"esp32","event_id":"test-1"}'
```

Denselben Befehl erneut senden → `"status": "duplicate"`. Mit neuer `event_id`, aber ohne wartenden Auftrag
→ HTTP 409 `rejected`.

## HTTPS

Bei `BACKEND_URL` mit `https://` verlangt die Firmware ein Root-Zertifikat. Für Let's Encrypt ist das
**ISRG Root X1** (https://letsencrypt.org/certs/isrgrootx1.pem). Den PEM-Inhalt als `ROOT_CA_PEM` in `secrets.h`
eintragen (Vorlage siehe `secrets.example.h`). `ALLOW_INSECURE_TLS` nur für Tests verwenden.

## Fehlersuche

| Symptom | Ursache / Lösung |
|---|---|
| `[BACKEND] Authentifizierung abgelehnt` | Token falsch oder Gerät deaktiviert → Token prüfen / erneuern |
| `[ABGELEHNT] HTTP 403 … zugeordnet` | `STATION_ID` bzw. `DEVICE_ID` passt nicht zum registrierten Gerät |
| `[ABGELEHNT] HTTP 409 … kein Auftrag` | Kein Auftrag im Status „Verpackung ausstehend" an der Station |
| `[BACKEND] NICHT erreichbar` | URL/Port falsch, Firewall, oder Gerät nicht im selben Netz |
| Gerät in WAREFLOW „offline" | Kein Heartbeat seit 45 s – WLAN, Stromversorgung, URL prüfen |
| Keine serielle Ausgabe | *USB CDC On Boot* aktivieren, 115200 Baud |
| Upload schlägt fehl | BOOT gedrückt halten, RESET kurz drücken, BOOT loslassen, erneut hochladen |
