# Architektur

```
Browser (React, R3F)  ──HTTP/WS──▶  Nginx (web)  ──▶  FastAPI (backend)  ──▶  PostgreSQL (db)
                                         ▲                 │  ├─ REST-API
ESP32-S3 ──HTTP(S) POST /api/device/events┘                 │  ├─ WebSocket-Hub
                                                           │  └─ Prozess-Engine (Tick 200 ms)
```

## Komponenten

| Komponente | Datei(en) | Aufgabe |
|---|---|---|
| Auftragsdienst | `backend/app/services/orders.py` | Anlage inkl. Reservierung, Zustandsübergänge (`transition`), Packbestätigung, Kasse, Abschluss |
| Prozess-Engine | `backend/app/services/simulation.py` | Schaltet Lageraufgaben phasenweise weiter, disponiert Fahrzeuge |
| Routing | `backend/app/services/layout.py` | Lagergeometrie, Manhattan-Routen über die Hauptfahrspur, Positionsinterpolation |
| Geräte | `backend/app/services/devices.py` | Token-Prüfung, Stationsprüfung, Duplikaterkennung, Event-Protokoll |
| Echtzeit | `backend/app/services/realtime.py` | Session-Hooks: serialisieren vor dem Commit, senden nach dem Commit |
| 3D-Szene | `frontend/src/three/WarehouseScene.tsx` | Rendert ausschließlich Zustände aus dem Live-Store |
| Live-Store | `frontend/src/store/live.ts` | Snapshot + WebSocket-Events, Serverzeit-Abgleich, automatischer Reconnect |

## Auftragszustände

```
reserved ──(Wagen disponiert)──▶ picking ──(alle Wagen an Station)──▶ arrived
   │                                                                  │ (entladen)
   │ storno                                                           ▼
   ▼                                                          awaiting_packing ──storno──▶ cancelled
cancelled                                                             │ ESP32 packing.confirmed
                                                                      ▼
                                       conveying ◀──(auf Band gesetzt)── packing_confirmed
                                           │ (Bandende)
                                           ▼
                                      at_checkout ──sold / picked_up──▶ completed
                                           │ prepare_shipping
                                           ▼
                                   shipping_prepared ──shipped──▶ completed
```

Jeder Übergang (und jeder Zwischenschritt wie „Produkt aufgenommen") erzeugt einen Eintrag in `order_history`
mit Akteur (`user`, `device`, `system`).

Abbildung auf die Status der Packstation:

| Auftragsstatus | Packstation |
|---|---|
| reserved, picking | Wartet auf Produkt |
| arrived | Produkt angekommen |
| awaiting_packing | Verpackung ausstehend |
| packing_confirmed | Verpackung bestätigt |
| conveying | Weitertransport |
| at_checkout und später | Abgeschlossen |

## Lageraufgaben und Phasen

| Typ | Phasen | Wirkung am Phasenende |
|---|---|---|
| `pick` | `to_location` → `loading` → `to_station` → `unloading` → `returning` | Fahrzeugposition, Auftragsstatus (`picking`, `arrived`, `awaiting_packing`), Historie |
| `convey` | `placing` → `conveying` | `conveying`, `at_checkout` |

- Jede Phase speichert `route` (Liste von [x, z]), `phase_started_at` und `phase_duration_ms`.
  Die Dauer ergibt sich aus Routenlänge ÷ Geschwindigkeit (`VEHICLE_SPEED`, `CONVEYOR_SPEED`).
- Die Engine bucht den Übergang auf das **exakte Phasenende**, nicht auf den Tick-Zeitpunkt. Nach einem Neustart
  werden verpasste Übergänge deterministisch nachgeholt.
- Ein heimkehrender Wagen (`returning`) kann sofort einen neuen Auftrag übernehmen. Seine aktuelle Position wird
  aus der Route interpoliert, also mit derselben Funktion, die auch der Client verwendet.
- Der Client berechnet `position = route(fortschritt)` mit `fortschritt = (serverNow − phase_started_at) / dauer`.
  `serverNow` wird bei jeder WebSocket-Nachricht aus `server_time` abgeglichen.

## Bestandsführung

- `inventory.quantity` = physischer Bestand, `inventory.reserved_quantity` = für Aufträge reserviert.
  Datenbank-Constraints sichern `0 ≤ reserved ≤ quantity`.
- **Bestellung:** Sperre aller Bestandszeilen der bestellten Produkte (`FOR UPDATE`, sortiert nach ID). Allokation auf
  nicht gesperrte Plätze mit dem größten verfügbaren Bestand, ggf. auf mehrere Plätze verteilt (eine Pick-Aufgabe je Platz).
- **Abschluss** (verkauft / abgeholt / versendet): `quantity −= n`, `reserved −= n`. Das ist die endgültige Buchung.
- **Storno** (nur vor Transportbeginn oder an der Packstation): Reservierung wird freigegeben.
- Lagerplatzstatus: `error` bei Sperre, sonst `reserved` wenn reserviert, `occupied` wenn Bestand > 0, sonst `empty`.

## Duplikatschutz

| Fall | Mechanismus |
|---|---|
| Doppelte Bestellung (Doppelklick, Netzwerk-Retry) | Header `Idempotency-Key`, Unique-Constraint `(user_id, idempotency_key)` |
| Doppelte Geräte-Events (ESP32-Retry) | `event_id` pro Tastendruck, Unique-Constraint `(device_pk, event_uid)` in `device_events` |
| Events ohne `event_id` | Entprellung: zweite Bestätigung innerhalb von 2 s wird verworfen |
| Parallele Packbestätigung | Auftragszeile wird gesperrt und der Status erneut geprüft |

## Echtzeit

1. Services rufen `emit(db, kind, obj)` auf.
2. `before_commit`: flush, Serialisierung aller vorgemerkten Entitäten.
3. `after_commit`: Versand über den Hub an alle WebSocket-Clients; bei `after_rollback` werden die Events verworfen.
4. Clients laden nach jedem (Re-)Connect einen vollständigen Snapshot (`/api/warehouse/state`) und wenden danach Events an.

Nachrichtenformat: `{"type": "order.updated", "data": {...}, "server_time": "2025-…Z"}`.
Typen: `order`, `task`, `location`, `vehicle`, `product`, `device`, `device_event`.

## Datenmodell

| Tabelle | Inhalt |
|---|---|
| `users` | Benutzer, Rolle (`admin`/`employee`), bcrypt-Hash |
| `products` | Artikelnummer, Name, Beschreibung, Preis, Bild, aktiv |
| `warehouse_locations` | Code (`R1-S01`), Reihe, Platz, Ebene, x/y/z, Kapazität, Status, Sperre |
| `inventory` | Produkt ↔ Lagerplatz (1 Produkt je Platz), Menge, reservierte Menge |
| `orders` | Bestellnummer, Status, Fulfillment, Packstation, Idempotency-Key, Summe, Zeitstempel |
| `order_items` | Positionen mit Preis- und Namens-Snapshot |
| `warehouse_tasks` | Pick-/Förderaufgaben, Phase, Route, Zeitstempel, Fahrzeug, Menge |
| `vehicles` | Transportwagen, Status, Position, Parkposition |
| `stations` | Packstation, Kasse, Versand |
| `devices` | ESP32-Geräte, Station, Token-Hash (SHA-256), letzte Meldung, IP, Firmware |
| `device_events` | Protokoll aller Bestätigungs-Events inkl. Ergebnis, eindeutig je Gerät + Event-ID |
| `order_history` | Vollständige Auftragshistorie mit Akteur |

## Betriebshinweise

- Das Backend läuft bewusst mit **einem** Uvicorn-Worker: Prozess-Engine und WebSocket-Hub leben im Prozess.
  Für horizontale Skalierung: Hub auf PostgreSQL `LISTEN/NOTIFY` oder Redis umstellen und die Engine per
  `pg_try_advisory_lock` auf eine Instanz begrenzen.
- Die Engine-Logik ist synchron und vollständig testbar (`SimulationEngine.tick(db, now)`).
