# Native Rust Workspace

Zero-external-crate Rust workspace (`edition = 2024`, `opt-level = "z"` or `3` for the history reader, fat LTO,
stripped, `panic = "abort"`, `-Wl,-dead_strip` on macOS) powering The Office's
hot and always-on paths without Node.js.

## Crates

- **`office-core`** (`native/office-core/`): reusable library crate with optional features:
  - `labels` (default): titles, linear-time secret redaction, display width, `theoffice/1` `facts` & annual recap builders, compact SVG cards
  - `zstd`: streaming `libzstd` decompression with reusable `ZSTD_DCtx` (16 MiB window cap)
  - `sqlite`: read-only `history-v1.sqlite` (`OHI1`) reader via macOS `libsqlite3` (`trusted_schema=OFF`, `mmap_size=32 MiB`)
  - `watch`: zero-thread macOS GCD `FSEventStreamSetDispatchQueue` watcher + wake-pipe
  - `gzip`: macOS `libz` level-2 compression & bounded `gunzip`
  - `full`: enables all features above
- **`office-history`** (`native/history-reader/`) reads Codex plain + `.jsonl.zst` and Claude transcripts. A Node worker can reuse a single reader across Codex (`OHR2`) or Claude (`OHC2`) batches. Single batches use `OHR1` (up to 8 threads) or `OHC1`. Keeps `ZSTD-LICENSE.txt` alongside `Cargo.toml` for `scripts/package-plugin.mjs`.
- **`office-mcp`** (`native/office-mcp/`, **576K**): standalone MCP stdio JSON-RPC 2.0 server (`default-features = false`, ~1.9 MiB footprint, <5 ms startup, clears inherited `O_NONBLOCK` from Node `process.execve`). Serves `office_status` in-process across all 6 agents and launches/reuses the local dashboard for `open_office`.
- **`office-daemon`** (`native/office-daemon/`, **872K**): loopback HTTP/1.1 + SSE daemon (`ACTIONS_VERSION = "6"`, private `0o600` `dashboard-ready.json`, strict `Host`/`Origin` & constant-time tokens, `panelToken` separation, GCD FSEvents wake-pipe, non-blocking background `GIT_JOBS = 6` git cache, `0o600` symlink-safe `native-hot-v1.txt` dir-mtime walk index, `cache-v1*.json` fallback when `history-v1.sqlite` is absent). Serves:
  - `/` & `/frame` (pixel-art `svg-menu` / `svg-period` console, `conversation-list` drawer, dirty-rect Canvas 2D default with `?renderer=svg`/`#svg` escape hatch, `Your Agent Recap`, hotkeys)
  - `/facts` (`theoffice/1`, gzip + `X-Office-Revision` 204), `/conversations`, `/status`, `/status.svg`, `/waiting`, `/history`, `/recap`, `/export`, `/player`, `/snapshot`, `/events` (SSE), `/attention` (owner-only SSE), `/conversation`, `/preferences`, `/shutdown`
  - `/lib/<allowlisted>.mjs` (45 pure zero-Node modules incl. `svg-client.mjs` and `svg-drawlist.mjs`) + baked `/lib/recap-atlas.json` (`recap-atlas.json.gz`, ETag/304, gzip/`gunzip`)

### Timelapse

When a dashboard requests a replay, `office-daemon` runs `lib/native-replay.mjs` with Node.js 24+ on a background worker. This uses the same collector and public facts as the portable dashboard. Concurrent requests for the same range share a result. Live and headcount continue to run in Rust. The tray and JS launcher pass the installed Node path through `THEOFFICE_NODE`. A standalone daemon can also find Node on `PATH`.

Embedded clients such as Ultra use `office-core` directly. Their replay only shows main sessions with recorded time slots in the local checkpoint files. With no recorded slots, the replay is empty.

## Build & Verify

Requires `rustc`/`cargo` and static `libzstd.a` (set `ZSTD_LIB_DIR` if outside Homebrew paths).

```sh
node scripts/build-history-reader.mjs
cd native && cargo clippy --workspace --all-targets -- -D warnings
cd native && cargo test --workspace && cargo test -p office-core --no-default-features
node --test test/native-history.test.mjs test/native-suite.test.mjs test/native-parity.test.mjs
```

`sharedDashboard()` on macOS prefers trusted `plugin/bin/office-daemon` automatically;
set `THEOFFICE_JS_DAEMON=1` (or `THEOFFICE_NATIVE_DAEMON=0`) to force the JS daemon, and
`THEOFFICE_MCP_JS=1` to force the JS MCP server.

## Safety

- Strictly read-only on agent homes; never opens `auth.json`, OAuth tokens, `.key` files, or DBs inside agent homes.
- Private files (`dashboard-ready.json`, `dashboard-preferences.json`, `native-hot-v1.txt`) use `0o600` atomic writes, symlink checks, and PID-ownership guards on cleanup.
- Zero external crate dependencies; links only Rust `std`, macOS system libraries/frameworks, and static `libzstd.a`.
