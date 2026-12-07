# Implementierungsplan

Dieses Dokument beschreibt den Plan, nach dem WAREFLOW umgesetzt wurde, und den Stand je Phase.

## Leitprinzipien

1. **Backend ist die einzige Quelle der Wahrheit.** Jeder sichtbare Zustand – auch jede Bewegung
   im 3D-Lager – stammt aus persistierten Datensätzen.
2. **Zeitbasierte Prozessphasen statt Animationen.** Eine Lageraufgabe (`warehouse_tasks`) speichert pro Phase
   `route`, `phase_started_at` und `phase_duration_ms`. Die Engine schaltet Phasen exakt zum Phasenende weiter.
   Clients interpolieren mit derselben Serverzeit.
3. **Transaktionssicherheit.** Bestandsbuchungen unter `SELECT … FOR UPDATE` in deterministischer Sperrreihenfolge.
   Zustandsübergänge werden unter Auftragssperre validiert.
4. **Echtzeit nach Commit.** Änderungen werden an der Session registriert und erst nach erfolgreichem Commit verteilt.
5. **Geräte sind nicht vertrauenswürdig.** Der ESP32 meldet nur „Taster gedrückt an Station X". Welcher Auftrag
   betroffen ist und ob der Übergang erlaubt ist, entscheidet das Backend.

## Phasen

| Phase | Inhalt | Ergebnis |
|---|---|---|
| 1 | Projektstruktur, Docker, Datenbank, Backend | FastAPI-App, SQLAlchemy-Modelle (11 Tabellen), Alembic-Migration `0001`, Konfiguration über Umgebung, Logging, Healthcheck |
| 2 | Shop, Produktverwaltung, Bestellsystem | Produkt-/Lagerplatz-/Bestands-API, Bildupload, Bestellung mit Reservierung und Idempotency-Key, eindeutige Bestellnummern `WF-JJJJMMTT-NNNNNN` |
| 3 | 3D-Lager | React-Three-Fiber-Szene: Regale, Plätze mit Statusfarben, Produkte, Stationen, Förderband, Kamera-Steuerung, klickbare Plätze |
| 4 | Auftragslogik, Transportprozesse | Prozess-Engine (`services/simulation.py`), Fahrzeugdisposition, Manhattan-Routing über die Hauptfahrspur, zeitsynchrone Interpolation im Client |
| 5 | Kommissionierstation, ESP32 | Packstationsmonitor, `POST /api/device/events` mit Token, Duplikaterkennung, Firmware `esp32/WAREFLOW.ino` |
| 6 | Kasse, Versand, Historie | Kassenansicht, Aktionen sold / picked_up / prepare_shipping / shipped, `order_history` für jeden Schritt |
| 7 | Dashboard, Sicherheit, Deployment | Kennzahlen, JWT + Rollen, bcrypt, Brute-Force-Bremse, Nginx (HTTP/HTTPS), docker-compose, `install.sh`, Backups |
| 8 | Tests, Dokumentation | 40+ pytest-Tests (SQLite + PostgreSQL), Dokumentation in `docs/` |

## Erweiterungspunkte für reale Lager

- **Echte Fördertechnik / FTS:** `SimulationEngine._advance` ist die einzige Stelle, die Phasen weiterschaltet.
  Für echte Hardware ersetzt man den zeitbasierten Übergang durch Geräte-Events (z. B. `vehicle.arrived`,
  `conveyor.delivered`) über denselben Endpunkt `/api/device/events`. Der Rest des Systems bleibt unverändert.
- **Mehrere Packstationen:** Stationen und Geräte sind bereits n:1 modelliert; Aufträge werden der Station mit der
  geringsten Last zugewiesen.
- **Mehrere Ebenen:** Lagerplätze haben `level`; die 3D-Ansicht rendert Ebenen über die Regalböden.
- **Skalierung:** Für mehrere Backend-Instanzen wird der In-Process-Hub durch PostgreSQL `LISTEN/NOTIFY` oder Redis
  ersetzt und die Engine per Advisory-Lock auf eine Instanz beschränkt (siehe ARCHITECTURE.md).
