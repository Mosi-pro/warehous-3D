// Vorlage – kopieren nach "secrets.h" und Werte eintragen.
// secrets.h ist in .gitignore eingetragen und darf NIE eingecheckt werden.
#pragma once

#define WIFI_SSID      "MeinWLAN"
#define WIFI_PASSWORD  "MeinWLANPasswort"

// Basis-URL des Backends, OHNE abschließenden Schrägstrich.
// Lokal:        "http://192.168.1.50"        (Nginx auf Port 80)
// Entwicklung:  "http://192.168.1.50:8000"   (Backend direkt)
// VPS:          "https://lager.example.com"
#define BACKEND_URL    "http://192.168.1.50"

// Muss exakt zum in WAREFLOW registrierten Gerät passen
#define DEVICE_ID      "packing-station-01"
#define STATION_ID     "packing-01"
#define DEVICE_TOKEN   "hier-den-device-token-eintragen"

// Für HTTPS: Root-Zertifikat der Zertifizierungsstelle (z. B. ISRG Root X1 für Let's Encrypt).
// Ohne Zertifikat verweigert die Firmware HTTPS-Verbindungen, außer ALLOW_INSECURE_TLS ist gesetzt.
// #define ROOT_CA_PEM R"PEM(
// -----BEGIN CERTIFICATE-----
// ...
// -----END CERTIFICATE-----
// )PEM"
// #define ALLOW_INSECURE_TLS 1   // NUR für Tests!
