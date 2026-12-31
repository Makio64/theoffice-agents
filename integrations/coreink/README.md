# The Office on a CoreInk

This Arduino sketch turns an [M5Stack CoreInk K048](https://docs.m5stack.com/en/core/CoreInk) into a battery-powered status display. Your computer draws a 200 × 200 monochrome snapshot. The device fetches it over 2.4 GHz Wi-Fi and sleeps between checks.

![Sample canvas showing ten desks, two interns, five busy agents, one question, one waiting agent and three idle agents](../../docs/images/coreink.png)

The **12 seats** fill first with agents asking questions, then those reporting errors or stopped work. The four counters cover **all desks**, including those beyond the visible seats. Interns are counted separately. Counts above 999 display as `999+`.

| Counter | Desk monitor | Meaning |
| --- | --- | --- |
| BUSY | `>_` | Working or thinking |
| ASK | `?` and a raised hand | Needs your answer. The counter turns black when anyone asks. |
| WAIT | `…` | Waiting for helpers |
| IDLE | Check mark, mug, `!` or square | Done, on break, error or stopped |

## Preview on your computer

From the repository root with Node.js 24 or newer, run `npm run canvas`. Open the printed **Local preview** link on that computer. The server listens on `127.0.0.1` by default. The browser draws the same bytes as the board, once per page load. **Reload to refresh.** Requests within 15 seconds share the same snapshot.

Press **Ctrl+C** to stop the server before switching to LAN mode.

## Connect a CoreInk

1. Run `npm run canvas -- --lan` from the repository root and leave it running. This listens on all IPv4 interfaces. Use a trusted private network because HTTP carries the token and image unencrypted. Anyone with the link and network access can read the image. It omits project names, session titles and tool details. The canvas server has no dashboard, export or control routes.
2. In the Arduino IDE, follow the [CoreInk setup guide](https://docs.m5stack.com/en/arduino/m5coreink/program) to select `M5CoreInk` and install [M5Unified](https://github.com/m5stack/M5Unified) and [M5GFX](https://github.com/m5stack/M5GFX) with the Library Manager.
3. Open [coreink.ino](coreink.ino). Create a file named `secrets.h` beside it. Enter the Wi-Fi credentials and replace the entire example URL with the printed **device link** for the computer's LAN IPv4 address. Keep the `/canvas` path and its device token. The local preview link only works on the computer.

   ```cpp
   constexpr char WIFI_SSID[] = "your network";
   constexpr char WIFI_PASSWORD[] = "your password";
   constexpr char CANVAS_URL[] = "http://192.168.1.23:3376/canvas?token=replace-me";
   ```

4. Upload over USB. Verify the picture, then unplug USB to check battery sleep and wake. The computer must stay awake and reachable. A DHCP reservation keeps its address stable.

Press **Ctrl+C** to stop serving the canvas. The server saves the token and port in `~/.cache/theoffice/canvas.json` by default and reuses them on restart. To revoke a link, stop the server, run `npm run canvas -- --lan --new-link` and upload the updated configuration. Git ignores `secrets.h`. Keep the compiled firmware private too because it contains those credentials.

## Power and updates

- After drawing a changed picture, the device sleeps for one minute. If the picture is unchanged, it skips the redraw and sleeps for five minutes. Short-lived activity can be missed between checks. The [CoreInk panel](https://docs.m5stack.com/en/core/CoreInk) retains its image without power, so a depleted battery can leave a stale picture. M5Stack recommends at least 15 seconds between updates.
- A failed request displays **Office offline** once. Retries back off to 2, 4, 8 and then 15 minutes. A successful retry fetches a fresh picture. Check that both devices are on the same network and that the host firewall permits the port.
- The [RTC wake timer](https://docs.m5stack.com/en/arduino/m5coreink/wakeup) can power down the ESP32. The sketch saves the ETag and retry count in flash when they change. It switches off Wi-Fi before refreshing the panel. Battery life depends on Wi-Fi connection time, update frequency and the board's sleep current. Measure all three on battery before estimating runtime.

## Canvas format

`GET /canvas?token=…` returns 5,000 raw bytes for a 200 × 200 image. Each row contains 25 bytes, leftmost pixel in the most significant bit, ink = 1, paper = 0. Send the quoted ETag in `If-None-Match` to get an empty `304` when the image is unchanged. The firmware checks the size and reads a complete frame before drawing it.

## Verification

The sketch cross-compiled with PlatformIO `espressif32@6.12.0`, board `m5stack-coreink`, Arduino-ESP32 2.0.17 and M5Unified / M5GFX 0.3.2. Physical panel refresh, battery wake and runtime still need a hardware test. Leave the picture unchanged for a poll, then stop the server. The display should keep the picture on the unchanged poll, switch to **Office offline** on the next failed poll and restore the picture after the server returns.
