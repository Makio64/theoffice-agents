// The Office on an M5Stack CoreInk. See README.md for the local secrets.h.
#include <WiFi.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <M5Unified.h>
#include "secrets.h"

constexpr int SIDE = 200;
static uint8_t pixels[SIDE * SIDE / 8];
// The CoreInk RTC can cut power to the ESP32 between polls. Only persist
// the visible revision and bounded retry count, never the image or link.
static struct {
  char tag[19];  // quoted 16-digit hex ETag plus NUL
  uint8_t failures;
} state = {};

static bool fetchCanvas(String &tag) {
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  const uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if (millis() - start >= 8000) return false;
    delay(50);
  }

  WiFiClient client;
  HTTPClient http;
  if (!http.begin(client, CANVAS_URL)) return false;
  http.setReuse(false);
  http.setConnectTimeout(3000);
  http.setTimeout(5000);
  const char *headers[] = {"ETag"};
  http.collectHeaders(headers, 1);
  if (state.tag[0]) http.addHeader("If-None-Match", state.tag);

  const int status = http.GET();
  if (status == 304) return state.tag[0] != 0;
  if (status != 200 || http.getSize() != sizeof pixels) return false;
  tag = http.header("ETag");
  if (tag.length() != 18 || tag[0] != '"' || tag[17] != '"') return false;
  for (int i = 1; i < 17; ++i) if (!isxdigit(tag[i])) return false;

  auto &stream = http.getStream();
  size_t read = 0;
  const uint32_t bodyStart = millis();
  while (read < sizeof pixels && millis() - bodyStart < 5000) {
    const int count = stream.read(pixels + read, sizeof pixels - read);
    if (count > 0) read += count;
    else if (!stream.connected()) break;
    else delay(5);
  }
  return read == sizeof pixels;
}

void setup() {
  auto cfg = M5.config();
  cfg.clear_display = false;  // keep the previous ink on a 304
  cfg.internal_spk = false;
  M5.begin(cfg);
  M5.Display.setAutoDisplay(false);
  Preferences prefs;
  prefs.begin("office", false);
  if (prefs.getBytesLength("state") == sizeof state) prefs.getBytes("state", &state, sizeof state);

  String tag;
  const bool ok = fetchCanvas(tag);
  WiFi.mode(WIFI_OFF);
  int seconds = 300;
  bool redraw = false;
  bool save = false;
  if (!ok) {
    if (!state.failures) {
      M5.Display.fillScreen(TFT_WHITE);
      M5.Display.setTextColor(TFT_BLACK, TFT_WHITE);
      M5.Display.setTextSize(2);
      M5.Display.drawCenterString("Office offline", SIDE / 2, 90);
      state.tag[0] = 0;  // require a full image after showing the warning
      redraw = true;
    }
    if (state.failures < 4) {
      ++state.failures;
      save = true;
    }
    seconds = state.failures >= 4 ? 900 : 60 << state.failures;
  } else if (tag.length() && tag != state.tag) {
    M5.Display.drawBitmap(0, 0, pixels, SIDE, SIDE, TFT_BLACK, TFT_WHITE);
    tag.toCharArray(state.tag, sizeof state.tag);
    state.failures = 0;
    seconds = 60;
    save = redraw = true;
  }
  if (redraw) {
    M5.Display.display();
    M5.Display.waitDisplay();
  }
  if (save) prefs.putBytes("state", &state, sizeof state);
  prefs.end();
  M5.Power.timerSleep(seconds);
  M5.Power.deepSleep(seconds * 1000000ULL, false);  // fallback if RTC sleep failed
}

void loop() {}
