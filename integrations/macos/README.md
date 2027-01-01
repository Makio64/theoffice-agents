# The Office in the macOS menu bar

With Node.js 24+ and the Xcode Command Line Tools installed, run this from the repository root.

```sh
npm run tray
```

To start with just the counter, run `npm run tray -- --menu-only`. This keeps your current app in front until you choose **Show Office**, **Open Web View**, or **Show Conversations**.

For the full native drawing, make the `esbuild` executable available on your PATH or set `ESBUILD` to its absolute path before building. The fallback drawing is a compact cutaway. Choose **Open Web View** for the full dashboard in either build. Run `npm run build:history-reader` first if you also want the [optional Rust helpers](../../native/README.md). A fresh checkout uses Node for the dashboard server.

The script builds and locally signs `dist/theoffice-tray/The Office.app`, then launches it through macOS Launch Services. The terminal can close immediately. Use `npm run tray -- --build` to build without opening it. You can also launch this copy from Finder. It uses the Node executable and checkout paths saved at build time. Rerun the script if either moves. There is no Dock icon. Automatic startup is optional.

The menu-bar executable (`Office.m` + `OfficeCore.c` + `OfficeRaster.c` + `OfficeJSC.m` + `OfficeCGView.m`) is pure Objective-C/C (~182 KiB stripped) with zero Swift runtime dylibs and zero `CFNetwork`/`NSURLSession` overhead: it streams `/attention` over a loopback-only POSIX socket driven by GCD `dispatch_source`, keeps only 8 Apple system frameworks/libs linked, and lazily `dlopen`s `JavaScriptCore.framework` (for the default zero-WebKit pixel window), `WebKit.framework` (only when opening **Open Web View** or **Show Conversations**), and `UserNotifications.framework` (when alerts are enabled). Closing or hiding the window releases the `OfficeCGView` buffers, `OfficeJSC` (`JSGarbageCollect`), `WKWebView`, user scripts, `NSWindow`, and main menu.

- **Default zero-WebKit native 2D window (`Show Office`, `--native`):** opens automatically whenever `Contents/Resources/office-engine.js` is bundled (no flag required!). Lazily `dlopen`s macOS `JavaScriptCore.framework` to run the build-time bundled `office-engine.js` (`svg-client.mjs` + `svg-drawlist.mjs`, zero runtime Node, zero WebKit XPC helpers!), streams flat zero-copy `Float32Array` command buffers via `JSObjectGetTypedArrayBytesPtr` (zero per-op `NSDictionary`/`NSArray` bridging!), and renders the **100% real pixel-art Office** (`svg-menu`/`svg-period` console deck, all 6 tabs, `Quiet`/`Zoom`, `Auto`/`Classic`/`Christmas`/`NYE` themes, clickable desks, tooltips, hotkeys `1–6`/`q`/`z`/`t`/`p`/`n`/`c`/`y`/`w`/`m`/`r`) directly through a single `1×` `CALayer` (`kCAFilterNearest`, `drawRect:`) with `CoreGraphics` (`CGPattern` tiles) and `CoreText` inside a smooth `NSScrollView`. Beat updates pause on blur, resignKey, occlusion, hide, Reduce Motion, or Low Power Mode (**0.00% idle CPU**); closing/hiding releases the bitmap and tears down `OfficeJSC`. Falls back to the pure-C `OfficeRaster.c` 360×240 cutaway if `office-engine.js` is absent. Add `--native-sample`, `--native-view <view>`, or `--native-theme <theme>` for deterministic offline preview, or `--webview` to force the optional `WKWebView`.
- **Native daemon (`office-daemon`):** reuses a verified private `dashboard-ready.json` listener if running; otherwise spawns `Contents/Resources/bin/office-daemon`, `Contents/Helpers/office-daemon`, or `<checkout>/plugin/bin/office-daemon` **automatically by default** (non-symlink, owner-checked), detaching it in its own process group with a zero-thread GCD proc reaper and clean Node `dashboard.mjs` fallback when absent. Opt out with `THEOFFICE_NATIVE_DAEMON=0` or `THEOFFICE_JS_DAEMON=1`. `run.sh --install-login` and `--check` package and ad-hoc sign `office-history`, `office-mcp`, and `office-daemon` together via `copyNativeBinaries`. Live and headcount run entirely in Rust. Opening Timelapse starts a short-lived Node process to read recorded sessions using the same collector as the portable dashboard.
- **Browser & Web View menus:** **Open in Browser** launches the validated loopback dashboard URL for Recaps and Month Exports; **Open Web View** and **Show Conversations** lazily load `WKWebView` on demand.
- **Opt-in updates (zero network by default):** **Check for Updates…** runs `office.mjs update --check --json` on demand and shows a native `NSAlert` with the latest version and validated release link (`https://theoffice.makio.io` / `github.com`). **Check for Updates Automatically** (`autoCheckUpdates` preference) is **OFF by default** — zero network calls, zero timers, and zero Node spawns unless explicitly enabled.
- **Companion zero-Node desktop app:** when `dist/ultra/The Office Ultra.app` (or `Contents/Helpers/The Office Ultra.app`) exists, the menu shows **Open Office Ultra (0 Node)**, launching `integrations/ultra/office-desktop/` (`ultra-host --features host-ext` + in-process `office-core` + real 2D pixel-art dirty-rect Canvas 2D; see [`../ultra/README.md`](../ultra/README.md)).

## Start the counter at login

Quit any running copy of The Office, then install it for your macOS account.

```sh
npm run tray -- --install-login
```

To request notification permission at the same time, add `--enable-notifications` to that command. The permission request runs once during installation. Future logins honor your saved choice.

The installer copies the app and its dashboard into `~/Applications/The Office.app`. This copy uses the Node executable found at installation and works independently of the checkout. Rerun the installer to update the app or after moving Node. It refuses to replace unrelated files.

Your LaunchAgent at `~/Library/LaunchAgents/io.makio.theoffice.menubar.plist` opens the counter immediately and once at each graphical login with `--menu-only`. It never forces the app to reopen after you quit. No administrator privileges are needed.

Run `npm run tray -- --remove-login` to stop automatic startup. This leaves the app, its preferences and the current session alone.

## Idle chat connections

The installed app includes a signed helper called `OfficeWait`. Codex and Antigravity may keep a plugin connection open per chat. After five seconds of inactivity during discovery, the portable Office plugin replaces its Node runtime with the helper. The helper sleeps on the same input pipe until a request arrives. It reads no messages, keeps no timer and starts no server. The first request after sleep pays for starting Node again. Tool calls and app opens keep that connection warm for a minute.

Without the installed helper the plugin keeps using Node. Set `THEOFFICE_MCP_KEEPALIVE=1` in the host environment to keep Node running for every connection. Already-open chats pick up an updated plugin when the host reloads its tools.

## What runs with the dashboard closed

With only the menu bar connected, the shared server follows local session changes through macOS file events. It batches writes to active sessions and checks their file sizes and timestamps. For Codex and Antigravity, the menu bar and Live floor share the last completed line and a small activity summary per session. A file replacement, rewrite or large gap triggers a fresh read.

The server rechecks the watched files every 15 seconds in case an event was missed. If it cannot watch all the session folders, it falls back to checking every 1.5 seconds. Opening a dashboard restores the normal Live refresh schedule.

The shared Mac server starts one temporary history reader when a dashboard needs data. The reader has no listening port. All windows share it. Menu-only startup, alerts and status checks run independently of it.

After the last dashboard disconnects, the server keeps drawings for eight seconds so a quick tab switch can reuse them. Then it closes the reader to release the memory used for history, clears drawings and cached recaps, and compacts large export revisions in memory. An abandoned rebuild can resume from saved checkpoints. The counter and alerts keep running.

## Loading history

Live, Week and Work share a seven-day collection. Each view still draws its own layout. Historical charts reuse current totals for up to 30 seconds. Live continues to follow session changes. Today, Month, replays and different calendar pages keep their own date ranges.

While a dashboard is visible, the server can reuse directory listings and older file metadata for up to a minute. Native file events invalidate changed paths, and recently written transcripts are checked on every collection. Closing the last view releases this in-memory index after the same eight-second grace period.

The private cache file `walks-v1-folders.json` remembers directory identifiers and timestamps for Claude project folders without session records. It contains no project names or transcript text. Opening an uncached month can still take time to decompress archived sessions. The menu bar can check for waiting agents during that work.

The visible reader keeps the validated recent checkpoint in memory across views. It checks the file identity before reuse and drops the copy when another process replaces the checkpoint. A deferred append still counts toward the next save.

The dashboard reads validated history directly from the private index at `~/.cache/theoffice/history-v1.sqlite`. The first read of each tier imports its existing JSON checkpoint. Later opens check the file's identity and read SQLite pages of up to 128 entries. Older pages use Zstandard compression. Session dates and active time are available without decoding detailed tool, edit and hourly records for every day. When a session resumes, the reader restores those details before applying any new lines.

The original JSON checkpoints remain compatible with command-line clients and preserve sessions whose transcripts have been removed. If another client replaces a checkpoint, the dashboard reimports that tier. A locked, unreadable or damaged index falls back to those files. The reader verifies each page and the ordered set of pages before accepting it. The index can contain local paths, session titles and cached Git metadata. The menu and notifications never open it.

For Month and historical pages, the index retains up to six date ranges. Projects with at least 32 transcript records use ordered batches of 64 session contributions. On an append the reader recomputes the changed session, updates its batch and combines batch totals in order. A removal or reorder can shift later batches. The reader reuses the individual contributions it can still match. Live desks, workflows and Git activity are applied separately.

The reader streams large records and decodes at most two uncached Codex archives at once. For at least four uncached Claude files totaling 128 MiB or more, it can use up to three temporary parsing threads. Only the reader writes checkpoints. Previously indexed files continue to use incremental reads.

Run `npm run build:history-reader` before packaging to include the [optional Rust helper](../../native/history-reader/README.md) for this Mac. It runs only for batches of at least 8 MiB of missing, inactive Codex history. It streams plain and Zstandard-compressed files over private pipes, exits after each batch and leaves statistics to the same JavaScript handlers. With no suitable binary or an incomplete result, Node handles the remaining files. No Rust toolchain is needed on the target Mac.

## Read the menu bar

The pixel robot shows how many agents need your input. A raised hand stays visible while anyone is waiting. **0** means everyone is clear, **…** means the first count is loading, and **—** means the app is reconnecting. Agents waiting for their own helpers do not count.

The robot waves when the count rises or you open its menu. It lowers its hand when the count reaches zero. Five cached poses play for under a second, with no animation timer between events. The poses stay still with Reduce Motion or Low Power Mode enabled.

Choose **Show Conversations** to open the grouped conversation list on the Live floor. **Show Office** reopens the dashboard normally.

## Get notified when an agent needs you

Open the robot’s menu and choose **Notify When Agents Need Me**. The first time, allow notifications in the macOS prompt. The Office remembers your choice. To turn alerts off, deselect the same menu item. If you previously denied permission, allow The Office in **System Settings → Notifications** and enable the menu item again.

- Agents already waiting when you connect stay quiet. Each new request for input produces one notification. When the agent stops waiting, The Office clears its notification.
- Click the alert to open the conversation when supported. For other agents or unavailable conversations, clicking shows the grouped list with waiting branches expanded.
- Banners use the agent name only. Project names, conversation titles and message content stay out of Notification Center.
- Alerts are off by default. The live count works without notification permission. The counter and alerts share one local event stream even with the window hidden. It uses the dashboard server and reconnects automatically after an interruption.

You can also click a Codex or Antigravity App desk on the Live floor. Codex opens its thread directly. Antigravity requires a visible conversation in its sidebar. Expand the project and allow the app running the dashboard under **System Settings → Privacy & Security → Accessibility** if needed. The Office matches the conversation ID, so two chats with the same title stay distinct.

## Window controls

- Closing, hiding or minimizing the window releases its WebKit page and page event stream. Reopening loads the dashboard again, so playback and scroll position reset.
- **Reload Office** reconnects after a server restart. The app calls `dashboard.mjs --reuse --detach` and shares one loopback dashboard with local browser launches and the Codex and Antigravity plugins. Each plugin connection uses a separate panel credential from the menu bar. It never enables LAN sharing or changes the separate tablet Frame server.
- **Quit The Office** stops alerts, clears notifications and leaves the shared dashboard available to other clients. A dashboard this wrapper starts exits after 30 idle minutes.
- Use the regular browser dashboard for file downloads. This lightweight viewer has no native download handler.

Run `npm run tray -- --check` to verify the signed bundle, menu poses, motion settings, live counts, notification transitions and click requests with synthetic data. It tests login setup in a disposable home with simulated launch commands. The check never launches the app, changes login items, requests permission or reads agent activity.
