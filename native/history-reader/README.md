# Native Rust Workspace (`office-core`, `office-history`, `office-mcp`, `office-daemon`)

Zero external crate dependencies (`opt-level = 3` for the history reader, fat LTO, stripped, `panic = "abort"`).
`ZSTD-LICENSE.txt` remains here for `scripts/package-plugin.mjs`.

## Build and check

Requires a recent `rustc`/`cargo` and a static Zstandard library (`libzstd.a`).
Set `ZSTD_LIB_DIR` if installed outside the standard Homebrew paths.

```sh
node scripts/build-history-reader.mjs
node --test test/native-history.test.mjs test/native-suite.test.mjs test/native-parity.test.mjs
cd native && cargo test --workspace && cargo clippy --workspace --all-targets -- -D warnings
plugin/bin/office-history --license
```

`scripts/build-history-reader.mjs` bakes `native/office-daemon/recap-atlas.json.gz`, builds
all three binaries from `native/`, and atomically installs them into `plugin/bin/`:
- `office-history` — Codex plain + `.zst` and Claude readers, with one native reader per Node worker on large scans
- `office-mcp` — standalone MCP stdio server (`default-features = false`, counts-only in-process `office_status`, zero Node spawn)
- `office-daemon` — loopback HTTP/1.1 + SSE daemon (`ACTIONS_VERSION = "6"`, GCD FSEvents watcher, `libsqlite3` read-only `history-v1.sqlite` with `cache-v1*.json` fallback, `/facts`, `/conversations`, `/status`, `/status.svg`, `/waiting`, `/recap`, `/export`, `/player`, `/snapshot`, `/events`, `/attention`, `/conversation`, `/preferences`, `/shutdown`, `/lib/*`, and `/lib/recap-atlas.json`)

See [../README.md](../README.md) for full workspace architecture and safety invariants.

## Reader contract

Wire format: `"OHR1"`, then `[path_len: u32, expected_size: u64, utf8_abs_path]` until EOF.
Output: `"OHR1"`, then `[file_id: u32, len: u32, bytes]` (all little-endian).
Length `0` carries a `u64` complete-line offset. Length `u32::MAX` invalidates that file.
`native/office-core/src/codex.rs` must stay in sync with `codexLines` and `needsCodexBody`
in `plugin/lib/agents.mjs`.

Claude batches use the same framing with `OHC1` in both directions. They accept plain
`.jsonl` files only. The scanner in `claude.rs` skips irrelevant rows and reduces tool
results to their first timestamp. Retained rows still pass through `lineHandler` in
`plugin/lib/collect.mjs`. Node retries files the helper rejects, including oversized
envelopes, and handles appends from the last complete newline.

For multiple batches on one pipe, both ends send `OHC2` (Claude) or `OHR2` (Codex)
once. Each request starts with a little-endian `u32` file count (1 to 4096) followed
by the same file records as `OHC1` or `OHR1`. Each reply restarts file IDs at zero and ends with
`[u32::MAX, 0]` without an offset. The worker waits for this marker before accepting
the results or sending another request. Closing stdin ends the reader.

The Codex pool uses up to five Node workers. Each has its own JavaScript parser and
a single-threaded Rust reader with a reusable Zstandard decoder. A rejected archive
goes to the streaming fallback. Files with existing checkpoints stay on the
incremental path. Smaller batches can still use the multithreaded `OHR1` reader.
