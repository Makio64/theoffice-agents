//! Reusable zero-dependency native Rust core for The Office.
//!
//! Cargo features:
//! - `labels` (default): title/label reading, linear-time secret redaction, display width, Kimi MD5 cwd map
//! - `zstd`: streaming `libzstd` decompression for `.jsonl.zst` archives (16 MiB window cap)
//! - `sqlite`: read-only `history-v1.sqlite` (`OHI1`) reader via macOS `libsqlite3`
//! - `watch`: native macOS FSEvents watcher with wake-pipe signaling (`CoreServices`)
//! - `full`: enables `labels`, `zstd`, `sqlite`, and `watch`

pub mod activity;
pub mod codex;
pub mod crypto;
pub mod format;
pub mod git;
pub mod homes;
pub mod json;
pub mod model;
pub mod opener;
pub mod ready;
pub mod scanner;

#[cfg(feature = "labels")]
pub mod facts;
#[cfg(feature = "gzip")]
pub mod gzip;
#[cfg(feature = "sqlite")]
pub mod sqlite;
#[cfg(feature = "labels")]
pub mod svg_status;
#[cfg(feature = "watch")]
pub mod watch;
#[cfg(feature = "zstd")]
pub mod zstd;

#[cfg(feature = "labels")]
pub use facts::{build_facts_from_snapshot, collect_facts, FactsOptions, FactsSnapshot};
pub use homes::{discover_homes, enabled_agents, user_home_dir, AgentHome};
pub use model::{desk_class, DeskActivity, HeadcountCounts, HeadcountReport, LiveDesk};
pub use opener::{open_conversation, OpenResult};
pub use ready::{ACTIONS_VERSION, ReadyRecord};
pub use scanner::{scan_live_homes, scan_live_snapshot, LiveScannerCache, ScanSnapshot};
