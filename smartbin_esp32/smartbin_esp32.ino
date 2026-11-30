/*
 * Smart Bin - ESP32 firmware
 * ---------------------------------
 * Serves the Smart Bin dashboard (index.html / style.css / app.js from LittleFS)
 * and exposes a JSON endpoint at  /api/status
 *
 * Wiring
 *   DHT11/DHT22 data  -> GPIO 4   (3V3, 10k pull-up to 3V3)
 *   HC-SR04 TRIG      -> GPIO 5,  ECHO -> GPIO 18
 *   Lid reed switch   -> GPIO 14  (to GND, uses INPUT_PULLUP)
 *   Servo (manual lid)-> GPIO 13  (optional, USE_SERVO)
 *
 * Libraries (Arduino Library Manager)
 *   DHT sensor library by Adafruit  +  Adafruit Unified Sensor
 *   ArduinoJson by Benoit Blanchon
 *   ESP32Servo by Kevin Harrington (only when USE_SERVO is 1)
 */

#define USE_SERVO 1

#include <WiFi.h>
#include <WebServer.h>
#include <LittleFS.h>
#include <DHT.h>
#include <ArduinoJson.h>
#if USE_SERVO
#include <ESP32Servo.h>
#endif

#define WIFI_SSID     "YOUR_WIFI"
#define WIFI_PASSWORD "YOUR_PASSWORD"

#define DHT_PIN       4
#define DHT_TYPE      DHT22
#define LID_PIN       14

#define USE_ULTRASONIC 1
#define TRIG_PIN      5
#define ECHO_PIN      18
#define LID_DIST_CM   12   // object closer than this = detected -> lid opens
#define DETECT_HYST   3    // cm of hysteresis so the lid does not chatter

#define SERVO_PIN     13
#define SERVO_CLOSED  0
#define SERVO_OPEN    90

DHT dht(DHT_PIN, DHT_TYPE);
WebServer server(80);
#if USE_SERVO
Servo lidServo;
#endif

bool lidOpen = false;
bool objectDetected = false;
bool manualMode = false;
bool manualOpen = false;
unsigned long lastSensor = 0;
const unsigned long SENSOR_INTERVAL = 2000;

String readFile(const char *path) {
  File f = LittleFS.open(path, "r");
  if (!f) return "";
  String s = f.readString();
  f.close();
  return s;
}

float readHumidity() {
  float h = dht.readHumidity();
  if (isnan(h)) return -1;
  return h;
}

float readDistance() {
#if USE_ULTRASONIC
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  long dur = pulseIn(ECHO_PIN, HIGH, 30000);
  if (dur <= 0) return -1;
  return dur / 58.0;
#else
  return -1;
#endif
}

void applyLidPosition() {
#if USE_SERVO
  lidServo.write(lidOpen ? SERVO_OPEN : SERVO_CLOSED);
#endif
}

// Ultrasonic is a presence sensor: an object in front of the bin opens the lid.
void updateDetection() {
#if USE_ULTRASONIC
  float cm = readDistance();
  if (cm < 0) return;  // no echo, keep last state

  if (!objectDetected && cm < LID_DIST_CM) objectDetected = true;
  else if (objectDetected && cm > LID_DIST_CM + DETECT_HYST) objectDetected = false;

  if (!manualMode) {
    lidOpen = objectDetected;
    applyLidPosition();
    if (lidOpen != manualOpen) {
      manualOpen = lidOpen;
      Serial.printf("Object %s -> lid %s\n",
                    objectDetected ? "detected" : "cleared",
                    lidOpen ? "OPEN" : "CLOSED");
    }
  }
#endif
}

bool readLid() {
  if (manualMode) return manualOpen;
#if USE_ULTRASONIC
  return objectDetected;
#else
  // Reed switch: LOW when magnet is near (lid closed)
  return digitalRead(LID_PIN) == HIGH;
#endif
}

void setup() {
  Serial.begin(115200);

  pinMode(LID_PIN, INPUT_PULLUP);
#if USE_ULTRASONIC
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
#endif
  dht.begin();

#if USE_SERVO
  lidServo.setPeriodHertz(50);
  lidServo.attach(SERVO_PIN, 500, 2400);
  applyLidPosition();
#endif

  if (!LittleFS.begin(true)) {
    Serial.println("LittleFS mount failed");
  }

  WiFi.mode(WIFI_AP_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  WiFi.softAP("SmartBin", "smartbin123");

  Serial.print("AP: ");
  Serial.println(WiFi.softAPIP());
  Serial.print("STA: ");
  Serial.println(WiFi.localIP());

  server.on("/api/status", HTTP_GET, []() {
    StaticJsonDocument<256> doc;
    float cm = readDistance();
    doc["humidity"] = readHumidity();
    doc["lidOpen"] = readLid();
    doc["manual"] = manualMode;
    doc["distance"] = cm;
    doc["detected"] = objectDetected;
    doc["uptime"] = millis() / 1000;
    String out;
    serializeJson(doc, out);
    server.sendHeader("Access-Control-Allow-Origin", "*");
    server.send(200, "application/json", out);
  });

  server.on("/api/lid", HTTP_POST, []() {
    String state = server.arg("state");
    bool open = (state == "open");

    manualMode = true;
    manualOpen = open;
    lidOpen = open;
    applyLidPosition();

    StaticJsonDocument<128> doc;
    doc["ok"] = true;
    doc["lidOpen"] = open;
    doc["manual"] = true;
    String out;
    serializeJson(doc, out);
    server.sendHeader("Access-Control-Allow-Origin", "*");
    server.send(200, "application/json", out);
    Serial.printf("Manual lid: %s\n", open ? "OPEN" : "CLOSED");
  });

  server.onNotFound([]() {
    String path = server.uri();
    if (path == "/") path = "/index.html";
    String body = readFile(path.c_str());
    if (body.isEmpty()) {
      server.send(404, "text/plain", "Not found");
      return;
    }
    String mime = "text/plain";
    if (path.endsWith(".html")) mime = "text/html";
    else if (path.endsWith(".css")) mime = "text/css";
    else if (path.endsWith(".js")) mime = "application/javascript";
    server.send(200, mime, body);
  });

  server.begin();
}

void loop() {
  server.handleClient();

  if (millis() - lastSensor >= SENSOR_INTERVAL) {
    lastSensor = millis();
    updateDetection();
  }
}