/*
 * WAREFLOW – Firmware für die Kommissionierstation (ESP32-S3 Dev Board)
 * ---------------------------------------------------------------------
 * Hardware: nur das Board. Der integrierte BOOT-Taster (GPIO 0) dient als
 * Bestätigungstaster. Die integrierte RGB-LED (falls vorhanden, z. B.
 * ESP32-S3-DevKitC-1: GPIO 48 bzw. 38 je nach Revision) zeigt den Status an.
 *
 * Ablauf:
 *  - WLAN verbinden (automatischer Reconnect)
 *  - "device.boot" an das Backend melden, danach alle 15 s "device.heartbeat"
 *  - Tastendruck (entprellt) -> Event "packing.confirmed" mit eindeutiger event_id
 *    in eine Warteschlange legen und per HTTP POST /api/device/events senden
 *  - Netzwerkfehler / HTTP 5xx / 429 -> erneuter Versuch mit Backoff,
 *    gleiche event_id (Backend erkennt Duplikate)
 *  - HTTP 2xx -> erledigt, 409/4xx -> fachlich abgelehnt, NICHT wiederholen
 *  - Nicht zugestellte Bestätigungen verfallen nach EVENT_MAX_AGE_MS, damit ein
 *    verspäteter Tastendruck nicht einen später eintreffenden Auftrag bestätigt.
 *
 * Wichtig: Das Gerät sendet KEINE Auftragsnummer. Das Backend bestimmt anhand der
 * Station den wartenden Auftrag und validiert den Zustandsübergang.
 *
 * Benötigt: Arduino-ESP32-Core 2.x oder 3.x (Board "ESP32S3 Dev Module").
 * Keine externen Bibliotheken.
 */
#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include "secrets.h"

// ------------------------------------------------------------------ Konfiguration
#define FIRMWARE_VERSION      "1.0.0"
#define BUTTON_PIN            0        // BOOT-Taster des ESP32-S3 Dev Boards
#define BUTTON_ACTIVE_LOW     1
#define DEBOUNCE_MS           40
#define HEARTBEAT_INTERVAL_MS 15000
#define STATE_POLL_MS         3000
#define HTTP_TIMEOUT_MS       5000
#define QUEUE_SIZE            8
#define RETRY_MIN_MS          1000
#define RETRY_MAX_MS          30000
#define EVENT_MAX_AGE_MS      60000    // Bestätigungen älter als 60 s werden verworfen
#define WIFI_RETRY_MS         10000

#ifndef STATUS_LED_PIN
  #ifdef RGB_BUILTIN
    #define STATUS_LED_PIN RGB_BUILTIN
  #else
    #define STATUS_LED_PIN 48           // ESP32-S3-DevKitC-1 v1.0 (v1.1: 38)
  #endif
#endif
#define USE_STATUS_LED 1

// ------------------------------------------------------------------ Status-LED
enum LedState { LED_OFF, LED_WIFI, LED_IDLE, LED_WAITING, LED_SENDING, LED_OK, LED_ERROR };
static LedState ledState = LED_WIFI;
static unsigned long ledFlashUntil = 0;
static LedState ledFlash = LED_OFF;

static void ledWrite(uint8_t r, uint8_t g, uint8_t b) {
#if USE_STATUS_LED
  #if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  rgbLedWrite(STATUS_LED_PIN, r, g, b);
  #else
  neopixelWrite(STATUS_LED_PIN, r, g, b);
  #endif
#endif
}

static void updateLed() {
  unsigned long now = millis();
  LedState s = (now < ledFlashUntil) ? ledFlash : ledState;
  bool blink = (now / 400) % 2;
  switch (s) {
    case LED_WIFI:    ledWrite(0, 0, blink ? 30 : 0); break;      // blau blinkend
    case LED_IDLE:    ledWrite(0, 6, 0); break;                   // grün schwach
    case LED_WAITING: ledWrite(blink ? 40 : 10, blink ? 18 : 4, 0); break; // orange pulsierend
    case LED_SENDING: ledWrite(20, 20, 20); break;                // weiß
    case LED_OK:      ledWrite(0, 50, 0); break;                  // grün hell
    case LED_ERROR:   ledWrite(50, 0, 0); break;                  // rot
    default:          ledWrite(0, 0, 0);
  }
}

static void flash(LedState s, unsigned long ms) {
  ledFlash = s;
  ledFlashUntil = millis() + ms;
}

// ------------------------------------------------------------------ Event-Warteschlange
struct PendingEvent {
  bool used;
  char eventId[64];
  char event[32];
  unsigned long createdAt;
  unsigned long nextAttempt;
  uint32_t retryDelay;
  uint16_t attempts;
};

static PendingEvent queue[QUEUE_SIZE];
static uint32_t bootId = 0;
static uint32_t eventCounter = 0;

static bool enqueue(const char *eventName) {
  for (auto &e : queue) {
    if (!e.used) {
      e.used = true;
      snprintf(e.eventId, sizeof(e.eventId), "%s-%08lx-%lu", DEVICE_ID, (unsigned long)bootId, (unsigned long)++eventCounter);
      strncpy(e.event, eventName, sizeof(e.event) - 1);
      e.event[sizeof(e.event) - 1] = 0;
      e.createdAt = millis();
      e.nextAttempt = 0;
      e.retryDelay = RETRY_MIN_MS;
      e.attempts = 0;
      Serial.printf("[QUEUE] %s eingereiht (id=%s)\n", e.event, e.eventId);
      return true;
    }
  }
  Serial.println("[QUEUE] Warteschlange voll – Event verworfen");
  return false;
}

// ------------------------------------------------------------------ HTTP
struct HttpResult {
  int code;      // HTTP-Status, <0 = Transportfehler
  String body;
};

static bool isHttps() { return strncmp(BACKEND_URL, "https://", 8) == 0; }

static HttpResult httpRequest(const char *method, const char *path, const String &payload) {
  HttpResult res{-1, ""};
  if (WiFi.status() != WL_CONNECTED) {
    res.code = -100;
    return res;
  }
  String url = String(BACKEND_URL) + path;
  HTTPClient http;
  WiFiClient plain;
  WiFiClientSecure secure;
  bool ok;
  if (isHttps()) {
#if defined(ROOT_CA_PEM)
    secure.setCACert(ROOT_CA_PEM);
#elif defined(ALLOW_INSECURE_TLS)
    secure.setInsecure();
#else
    Serial.println("[HTTP] HTTPS ohne ROOT_CA_PEM ist deaktiviert (siehe secrets.h)");
    res.code = -101;
    return res;
#endif
    ok = http.begin(secure, url);
  } else {
    ok = http.begin(plain, url);
  }
  if (!ok) {
    res.code = -102;
    return res;
  }
  http.setTimeout(HTTP_TIMEOUT_MS);
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.addHeader("Authorization", String("Bearer ") + DEVICE_TOKEN);
  http.addHeader("Accept", "application/json");
  if (strcmp(method, "POST") == 0) {
    http.addHeader("Content-Type", "application/json");
    res.code = http.POST(payload);
  } else {
    res.code = http.GET();
  }
  if (res.code > 0) res.body = http.getString();
  http.end();
  return res;
}

// Minimaler JSON-Feldleser (nur flache String-Felder, keine Bibliothek nötig)
static String jsonField(const String &json, const char *key) {
  String k = String("\"") + key + "\"";
  int i = json.indexOf(k);
  if (i < 0) return "";
  i = json.indexOf(':', i + k.length());
  if (i < 0) return "";
  i++;
  while (i < (int)json.length() && json[i] == ' ') i++;
  if (i >= (int)json.length()) return "";
  if (json[i] == 'n') return "";  // null
  if (json[i] != '"') {
    int e = i;
    while (e < (int)json.length() && json[e] != ',' && json[e] != '}') e++;
    return json.substring(i, e);
  }
  String out;
  for (int j = i + 1; j < (int)json.length(); j++) {
    char c = json[j];
    if (c == '\\' && j + 1 < (int)json.length()) { out += json[++j]; continue; }
    if (c == '"') break;
    out += c;
  }
  return out;
}

static String buildEvent(const char *eventName, const char *eventId) {
  char buf[384];
  if (eventId) {
    snprintf(buf, sizeof(buf),
             "{\"device_id\":\"%s\",\"station_id\":\"%s\",\"event\":\"%s\",\"source\":\"esp32\","
             "\"event_id\":\"%s\",\"firmware\":\"%s\",\"timestamp_ms\":%lu}",
             DEVICE_ID, STATION_ID, eventName, eventId, FIRMWARE_VERSION, (unsigned long)millis());
  } else {
    snprintf(buf, sizeof(buf),
             "{\"device_id\":\"%s\",\"station_id\":\"%s\",\"event\":\"%s\",\"source\":\"esp32\","
             "\"firmware\":\"%s\",\"timestamp_ms\":%lu}",
             DEVICE_ID, STATION_ID, eventName, FIRMWARE_VERSION, (unsigned long)millis());
  }
  return String(buf);
}

static bool backendReachable = false;
static bool bootReported = false;

static void sendSimple(const char *eventName) {
  HttpResult r = httpRequest("POST", "/api/device/events", buildEvent(eventName, nullptr));
  bool ok = r.code >= 200 && r.code < 300;
  if (ok != backendReachable) {
    Serial.printf("[BACKEND] %s (HTTP %d)\n", ok ? "erreichbar" : "NICHT erreichbar", r.code);
  }
  backendReachable = ok;
  if (r.code == 401 || r.code == 403) {
    Serial.printf("[BACKEND] Authentifizierung abgelehnt: %s\n", jsonField(r.body, "detail").c_str());
  }
  if (ok && strcmp(eventName, "device.boot") == 0) bootReported = true;
}

// Verarbeitet die Warteschlange: höchstens ein Versuch pro Aufruf
static void processQueue() {
  unsigned long now = millis();
  for (auto &e : queue) {
    if (!e.used) continue;
    if (now - e.createdAt > EVENT_MAX_AGE_MS) {
      Serial.printf("[QUEUE] %s verfallen nach %u Versuchen – bitte Taster erneut drücken\n", e.eventId, e.attempts);
      e.used = false;
      flash(LED_ERROR, 1500);
      continue;
    }
    if (now < e.nextAttempt) continue;

    e.attempts++;
    ledState = LED_SENDING;
    updateLed();
    Serial.printf("[SEND] %s Versuch %u ...\n", e.eventId, e.attempts);
    HttpResult r = httpRequest("POST", "/api/device/events", buildEvent(e.event, e.eventId));
    String status = jsonField(r.body, "status");
    String message = jsonField(r.body, "message");
    if (message.length() == 0) message = jsonField(r.body, "detail");

    if (r.code >= 200 && r.code < 300) {
      backendReachable = true;
      String order = jsonField(r.body, "order_number");
      Serial.printf("[OK] %s: %s %s\n", status.c_str(), message.c_str(), order.c_str());
      e.used = false;
      flash(LED_OK, 1500);
    } else if (r.code == 409 || r.code == 422 || r.code == 401 || r.code == 403 || r.code == 404) {
      // Fachliche oder Berechtigungs-Ablehnung: Wiederholen wäre sinnlos
      backendReachable = true;
      Serial.printf("[ABGELEHNT] HTTP %d: %s\n", r.code, message.c_str());
      e.used = false;
      flash(LED_ERROR, 2000);
    } else {
      backendReachable = r.code > 0;
      e.nextAttempt = now + e.retryDelay;
      Serial.printf("[FEHLER] Übertragung fehlgeschlagen (Code %d) – neuer Versuch in %lu ms\n", r.code, (unsigned long)e.retryDelay);
      e.retryDelay = min<uint32_t>(e.retryDelay * 2, RETRY_MAX_MS);
      flash(LED_ERROR, 300);
    }
    return;  // ein Request pro Loop-Durchlauf, damit der Taster reaktiv bleibt
  }
}

static bool hasPending() {
  for (auto &e : queue) if (e.used) return true;
  return false;
}

static void pollStationState() {
  HttpResult r = httpRequest("GET", "/api/device/station-state", "");
  if (r.code == 200) {
    backendReachable = true;
    String waiting = jsonField(r.body, "waiting_order");
    static String lastWaiting = "";
    if (waiting != lastWaiting) {
      if (waiting.length()) Serial.printf("[STATION] Auftrag %s wartet auf Verpackung – BOOT-Taster drücken\n", waiting.c_str());
      else Serial.println("[STATION] Kein Auftrag wartet");
      lastWaiting = waiting;
    }
    ledState = waiting.length() ? LED_WAITING : LED_IDLE;
  } else {
    backendReachable = false;
    ledState = LED_ERROR;
  }
}

// ------------------------------------------------------------------ WLAN
static unsigned long lastWifiAttempt = 0;

static void ensureWifi() {
  static wl_status_t last = WL_IDLE_STATUS;
  wl_status_t st = WiFi.status();
  if (st != last) {
    if (st == WL_CONNECTED) {
      Serial.printf("[WLAN] verbunden: %s  IP %s  RSSI %d dBm\n", WIFI_SSID, WiFi.localIP().toString().c_str(), WiFi.RSSI());
      bootReported = false;
    } else if (last == WL_CONNECTED) {
      Serial.println("[WLAN] Verbindung verloren");
    }
    last = st;
  }
  if (st == WL_CONNECTED) return;
  ledState = LED_WIFI;
  if (millis() - lastWifiAttempt > WIFI_RETRY_MS || lastWifiAttempt == 0) {
    lastWifiAttempt = millis();
    Serial.printf("[WLAN] verbinde mit %s ...\n", WIFI_SSID);
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
}

// ------------------------------------------------------------------ Taster (entprellt)
static int lastReading = HIGH;
static int stableState = HIGH;
static unsigned long lastChange = 0;

static bool buttonPressed() {
  int reading = digitalRead(BUTTON_PIN);
  bool pressedEdge = false;
  if (reading != lastReading) {
    lastChange = millis();
    lastReading = reading;
  }
  if (millis() - lastChange > DEBOUNCE_MS && reading != stableState) {
    stableState = reading;
    bool isDown = BUTTON_ACTIVE_LOW ? (stableState == LOW) : (stableState == HIGH);
    if (isDown) pressedEdge = true;
  }
  return pressedEdge;
}

// ------------------------------------------------------------------ Setup / Loop
void setup() {
  Serial.begin(115200);
  delay(300);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  bootId = esp_random();
  Serial.println();
  Serial.println("==============================================");
  Serial.printf(" WAREFLOW Packstation  FW %s\n", FIRMWARE_VERSION);
  Serial.printf(" Gerät %s  Station %s\n", DEVICE_ID, STATION_ID);
  Serial.printf(" Backend %s\n", BACKEND_URL);
  Serial.println("==============================================");
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  ensureWifi();
}

void loop() {
  static unsigned long lastHeartbeat = 0;
  static unsigned long lastPoll = 0;
  unsigned long now = millis();

  ensureWifi();

  if (buttonPressed()) {
    Serial.println("[TASTER] BOOT-Taster gedrückt -> packing.confirmed");
    if (enqueue("packing.confirmed")) flash(LED_SENDING, 200);
  }

  if (WiFi.status() == WL_CONNECTED) {
    if (!bootReported) {
      sendSimple("device.boot");
      lastHeartbeat = now;
    }
    if (hasPending()) {
      processQueue();
    } else {
      if (now - lastHeartbeat > HEARTBEAT_INTERVAL_MS) {
        sendSimple("device.heartbeat");
        lastHeartbeat = now;
      }
      if (now - lastPoll > STATE_POLL_MS) {
        pollStationState();
        lastPoll = now;
      }
    }
  } else if (hasPending()) {
    processQueue();  // lässt verfallene Events ablaufen
  }

  updateLed();
  delay(5);
}
