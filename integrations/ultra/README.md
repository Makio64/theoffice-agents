# The Office Ultra Desktop (`ultra-host` + `office-core`)

Companion zero-Node macOS desktop bundle built on `../ultra-app`'s `ultra-host` (`--features host-ext`) and the in-process Rust `office-core` crate, packaging the real 2D pixel-art Office UI (console deck, dirty-rect Canvas 2D, Conversations drawer, Your Agent Recap, and Month Exports) inside a Zstd-19 `.upak` bundle with zero runtime Node.js.

## Build & Verify

Requires macOS, Rust (`cargo`), Node.js 24+ (build-time asset packing only), and a built `ultra` CLI at `../ultra-app/target/release/ultra` (or override via `ULTRA_APP_ROOT`).

```sh
integrations/ultra/build.sh desktop
```

This runs:
1. `cargo build --release` for `integrations/ultra/office-desktop` (target dir `dist/ultra-target/`).
2. `node integrations/ultra/office-desktop/pack-assets.mjs` (stages the 43 pure ES modules + baked `recap-atlas.json` into `dist/ultra/desktop-stage/`).
3. `ultra pack --mode max --level 19` → `dist/ultra/office-desktop.upak` (~509 KiB Zstd-19).
4. Generates `Contents/Resources/app.icns` from `plugin/assets/icon.png` (`sips` + `iconutil`), writes `Info.plist`, ad-hoc signs `dist/ultra/The Office Ultra.app`, and runs:

```sh
../ultra-app/target/release/ultra verify-bundle "dist/ultra/The Office Ultra.app" --json
```

Expected result: **10 pass / 0 warn / 0 fail**.

## Runtime Flags

- `THEOFFICE_ULTRA_SAMPLE=1`: loads deterministic bundled sample facts and recap (`"notes":[]`) without reading local agent history.
- `THEOFFICE_ULTRA_OPEN_RECAP=1`: opens the **Your Agent Recap** modal on launch.

`The Office.app` surfaces this bundle automatically under **Open Office Ultra (0 Node)** when `dist/ultra/The Office Ultra.app` or `Contents/Helpers/The Office Ultra.app` is present.

## Opt-In Signed `.udiff` Updates

`../ultra-app` ships a built-in Ed25519-signed `.udiff` delta updater with A/B rollback (`max_boot_failures = 2`). It is **disabled by default** (zero network calls) — see the commented `[updater]` block in [`office-desktop/ultra.toml`](office-desktop/ultra.toml).

Use [`release.sh`](release.sh) to manage keys, publish delta releases, and verify signatures (never commit private keys; supply `ULTRA_UPDATE_SIGNING_KEY` via environment variable):

```sh
# 1. Generate an Ed25519 keypair outside the repository
integrations/ultra/release.sh keygen ~/private/theoffice-ultra-keys

# 2. Build signed patch.udiff + manifest.json + manifest.json.sig
ULTRA_UPDATE_SIGNING_KEY=~/private/theoffice-ultra-keys/ultra-update.key \
  integrations/ultra/release.sh release old.upak new.upak 2.0.0 20000 \
  https://theoffice.makio.io/ultra/stable dist/ultra-release

# 3. Verify manifest signature (and optional delta chain)
integrations/ultra/release.sh verify \
  dist/ultra-release/manifest.json \
  dist/ultra-release/manifest.json.sig \
  ~/private/theoffice-ultra-keys/ultra-update.pub \
  old.upak dist/ultra-release/patch.udiff
```

## Trade-off vs Default `Office.app`

Because `ultra-host` embeds macOS `WKWebView`, its OS process tree includes WebKit's XPC helpers (`WebKit.GPU`, `WebContent`, `Networking`: ~419 MiB combined tree, `0.0%` CPU blurred). The default `integrations/macos/Office.app` window runs the exact same real 2D pixel-art engine inside lazily `dlopen`ed `JavaScriptCore` + `CoreGraphics` + single `1×` `CALayer` with **0 WebKit XPC helpers** and **0 Node** (~47–55 MiB total including `office-daemon`, ~8–9× smaller total RAM and ~26× smaller graphics memory).
