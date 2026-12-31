//! Parallel bounded-memory scanner for ALL 6 coding agents:
//! Claude, Codex, Gemini (Antigravity + Gemini CLI), Cursor, Kimi, and Grok.
//!
//! Strictly read-only: only lists session directories, stats files, and reads
//! bounded tails or JSONL streams. Never opens credential files (`auth.json`,
//! oauth tokens, `.key` files) or databases inside agent homes.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

use crate::activity::{codex_tool_name, cursor_tool_name, gemini_tool_name, grok_acp_kind, kimi_tool_name, kind_of, label_of};
use crate::codex;
#[cfg(feature = "labels")]
use crate::crypto::md5_hex;
use crate::format::{clip, fnv1a_utf16, iso_ms, local_now, now_ms, parse_ts_ms, parse_ts_val, redact, safe_text, LocalNow};
use crate::homes::{default_cache_dir, discover_homes, enabled_agents, user_home_dir, AgentHome};
use crate::json::{contains_bytes, find_newline, parse_json, parse_json_str, Value};
use crate::model::{DeskActivity, HeadcountReport, LiveDesk};
use crate::ready::{pid_alive, write_private_atomic};

pub const DESK_MS: i64 = 30 * 60 * 1000;
pub const STALL_MS: i64 = 10 * 60 * 1000;
pub const DONE_MS: i64 = 15 * 60 * 1000;
pub const INTERN_FRESH_MS: i64 = 150 * 1000;
pub const MEETING_FRESH_MS: i64 = 180 * 1000;

const MAX_RECORD_BYTES: u64 = 64 * 1024;
const MAX_TAIL_CACHE: usize = 64;
const MAX_WORKERS: usize = 8;
const SCAN_CHUNK: usize = 512 * 1024;

#[derive(Debug, Clone)]
pub struct ScanSnapshot {
    pub now_ms: i64,
    pub now: LocalNow,
    pub desks: Vec<LiveDesk>,
    pub headcount: HeadcountReport,
    pub watch_files: Vec<PathBuf>,
    pub homes: Vec<AgentHome>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct CachedTail {
    dev: u64,
    ino: u64,
    size: u64,
    mtime_ms: i64,
    ctime_ns: i64,
    asking: bool,
    open: bool,
    over: bool,
    end: Option<&'static str>,
    last_ts: Option<i64>,
    model: Option<String>,
    pending_name: Option<String>,
    pending_kind: Option<String>,
    pending_label: Option<String>,
    pending_ts: Option<i64>,
    async_ask_id: Option<String>,
    async_ask_ts: Option<i64>,
    sub: bool,
}

const INVENTORY_TTL: Duration = Duration::from_secs(300);
const HOT_INDEX_TTL_MS: i64 = 300_000;
const HOT_FILE_MAX_AGE_MS: i64 = 72 * 3600 * 1000;
const MAX_HOT_INDEX_BYTES: u64 = 512 * 1024;

type CodexInvEntry = (PathBuf, String);
type AgInvEntry = (PathBuf, &'static str, String);

/// Symlink-safe private (`0o600`) dir-mtime + hot-file index stored strictly
/// in `default_cache_dir()/native-hot-v1.txt` (never inside agent homes).
#[derive(Debug, Clone, Default)]
struct HotIndex {
    dirs: HashMap<PathBuf, i64>,
    codex_hot: Vec<(PathBuf, PathBuf, String)>,            // (home, path, sid)
    ag_hot: Vec<(PathBuf, PathBuf, &'static str, String)>, // (home, path, app, sid)
    cursor_hot: Vec<(PathBuf, String, PathBuf, String)>,   // (home, proj, path, sid)
    dirty: bool,
}

fn dir_mtime_ns(path: &Path) -> Option<i64> {
    let m = fs::metadata(path).ok()?;
    m.is_dir().then(|| m.mtime().saturating_mul(1_000_000_000).saturating_add(m.mtime_nsec()))
}

fn hot_index_path() -> PathBuf {
    default_cache_dir().join("native-hot-v1.txt")
}

fn load_hot_index(now: i64) -> HotIndex {
    let path = hot_index_path();
    let Ok(meta) = fs::symlink_metadata(&path) else {
        return HotIndex::default();
    };
    if !meta.file_type().is_file() || meta.len() > MAX_HOT_INDEX_BYTES {
        return HotIndex::default();
    }
    // Enforce private owner-only file mode (`0o600` or stricter) and current uid.
    #[cfg(unix)]
    {
        unsafe extern "C" {
            fn geteuid() -> u32;
        }
        if meta.uid() != unsafe { geteuid() } || (meta.mode() & 0o077) != 0 {
            return HotIndex::default();
        }
    }
    let Some(text) = read_small_text(&path, MAX_HOT_INDEX_BYTES) else {
        return HotIndex::default();
    };
    let mut lines = text.lines();
    let Some(head) = lines.next() else {
        return HotIndex::default();
    };
    let Some(ts_str) = head.strip_prefix("NHI1\t") else {
        return HotIndex::default();
    };
    let Ok(saved_ms) = ts_str.parse::<i64>() else {
        return HotIndex::default();
    };
    if now < saved_ms || now - saved_ms > HOT_INDEX_TTL_MS {
        return HotIndex::default();
    }
    let mut idx = HotIndex::default();
    for line in lines {
        let mut p = line.splitn(5, '\t');
        match p.next() {
            Some("D") => {
                if let (Some(ms), Some(dp)) = (p.next(), p.next())
                    && let Ok(mt) = ms.parse::<i64>()
                {
                    idx.dirs.insert(PathBuf::from(dp), mt);
                }
            }
            Some("C") => {
                if let (Some(home), Some(fp), Some(sid)) = (p.next(), p.next(), p.next()) {
                    idx.codex_hot.push((PathBuf::from(home), PathBuf::from(fp), sid.to_string()));
                }
            }
            Some("G") => {
                if let (Some(home), Some(app), Some(fp), Some(sid)) = (p.next(), p.next(), p.next(), p.next()) {
                    let app_s: &'static str = match app {
                        "antigravity" => "antigravity",
                        "antigravity-cli" => "antigravity-cli",
                        "antigravity-ide" => "antigravity-ide",
                        _ => continue,
                    };
                    idx.ag_hot.push((PathBuf::from(home), PathBuf::from(fp), app_s, sid.to_string()));
                }
            }
            Some("U") => {
                if let (Some(home), Some(proj), Some(fp), Some(sid)) = (p.next(), p.next(), p.next(), p.next()) {
                    idx.cursor_hot.push((PathBuf::from(home), proj.to_string(), PathBuf::from(fp), sid.to_string()));
                }
            }
            _ => {}
        }
    }
    idx
}

fn save_hot_index(now: i64, idx: &HotIndex) {
    if !idx.dirty {
        return;
    }
    let mut out = String::with_capacity(4096);
    out.push_str(&format!("NHI1\t{now}\n"));
    let bad = |s: &str| s.contains('\t') || s.contains('\n');
    for (p, mt) in &idx.dirs {
        let s = p.to_string_lossy();
        if !bad(&s) {
            out.push_str(&format!("D\t{mt}\t{s}\n"));
        }
    }
    for (h, p, sid) in &idx.codex_hot {
        let (hs, ps) = (h.to_string_lossy(), p.to_string_lossy());
        if !bad(&hs) && !bad(&ps) && !bad(sid) {
            out.push_str(&format!("C\t{hs}\t{ps}\t{sid}\n"));
        }
    }
    for (h, p, app, sid) in &idx.ag_hot {
        let (hs, ps) = (h.to_string_lossy(), p.to_string_lossy());
        if !bad(&hs) && !bad(&ps) && !bad(sid) {
            out.push_str(&format!("G\t{hs}\t{app}\t{ps}\t{sid}\n"));
        }
    }
    for (h, proj, p, sid) in &idx.cursor_hot {
        let (hs, ps) = (h.to_string_lossy(), p.to_string_lossy());
        if !bad(&hs) && !bad(proj) && !bad(&ps) && !bad(sid) {
            out.push_str(&format!("U\t{hs}\t{proj}\t{ps}\t{sid}\n"));
        }
    }
    if out.len() as u64 <= MAX_HOT_INDEX_BYTES {
        let _ = write_private_atomic(&hot_index_path(), out.as_bytes());
    }
}

/// Reusable incremental state across scans (bounded to 64 live transcripts
/// plus a 5-minute directory inventory invalidated on FSEvents wakes).
#[derive(Debug, Default)]
pub struct LiveScannerCache {
    tails: HashMap<PathBuf, CachedTail>,
    codex_inv: HashMap<PathBuf, (Instant, Vec<CodexInvEntry>)>,
    ag_inv: HashMap<PathBuf, (Instant, Vec<AgInvEntry>)>,
    hot_loaded: bool,
    hot: HotIndex,
}

impl LiveScannerCache {
    pub fn clear(&mut self) {
        self.tails.clear();
        self.invalidate_inventory();
    }

    pub fn invalidate_inventory(&mut self) {
        self.codex_inv.clear();
        self.ag_inv.clear();
        self.hot_loaded = false;
        self.hot = HotIndex::default();
    }

    pub fn len(&self) -> usize {
        self.tails.len()
    }

    pub fn is_empty(&self) -> bool {
        self.tails.is_empty()
    }

    fn prune(&mut self) {
        if self.tails.len() > MAX_TAIL_CACHE {
            let excess = self.tails.len() - MAX_TAIL_CACHE;
            let drop_keys: Vec<PathBuf> = self.tails.keys().take(excess).cloned().collect();
            for k in drop_keys {
                self.tails.remove(&k);
            }
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct FileStat {
    pub dev: u64,
    pub ino: u64,
    pub size: u64,
    pub mtime_ms: i64,
    pub ctime_ns: i64,
    pub birth_ms: i64,
}

pub fn file_stat(path: &Path) -> Option<FileStat> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() {
        return None;
    }
    let mtime_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let birth_ms = meta
        .created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(mtime_ms);
    let ctime_ns = meta.ctime().saturating_mul(1_000_000_000).saturating_add(meta.ctime_nsec());
    Some(FileStat {
        dev: meta.dev(),
        ino: meta.ino(),
        size: meta.len(),
        mtime_ms,
        ctime_ns,
        birth_ms,
    })
}

fn short_id(agent: &str, sid: &str) -> String {
    format!("{:08x}", fnv1a_utf16(&format!("{agent}:{sid}")))
}

fn enc_project_dir(cwd: &str) -> String {
    cwd.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

fn project_name_from_path(cwd: &str) -> String {
    if cwd.is_empty() {
        return "workspace".to_string();
    }
    let trimmed = cwd.trim_end_matches(['/', '\\']);
    trimmed
        .rsplit(['/', '\\'])
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("workspace")
        .to_string()
}

fn is_digits_json(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_digit())
}

fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (i, &c) in b.iter().enumerate() {
        if matches!(i, 8 | 13 | 18 | 23) {
            if c != b'-' {
                return false;
            }
        } else if !c.is_ascii_digit() && !(b'a'..=b'f').contains(&c) {
            return false;
        }
    }
    true
}

fn is_rollout_name(name: &str) -> Option<&str> {
    let rest = name.strip_prefix("rollout-")?;
    let stem = rest
        .strip_suffix(".jsonl.zst")
        .or_else(|| rest.strip_suffix(".jsonl"))?;
    if stem.len() < 37 {
        return None;
    }
    let sid = &stem[stem.len() - 36..];
    if stem.as_bytes().get(stem.len() - 37) == Some(&b'-') && is_uuid(sid) {
        Some(sid)
    } else {
        None
    }
}

fn open_regular_nofollow(path: &Path) -> Option<(File, fs::Metadata)> {
    use std::os::unix::fs::OpenOptionsExt;
    const O_NOFOLLOW: i32 = 0x0100;
    const O_NONBLOCK: i32 = 0x0004;
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() {
        return None;
    }
    let f = fs::OpenOptions::new()
        .read(true)
        .custom_flags(O_NOFOLLOW | O_NONBLOCK)
        .open(path)
        .ok()?;
    let fmeta = f.metadata().ok()?;
    if !fmeta.is_file() {
        return None;
    }
    Some((f, fmeta))
}

fn read_small_text(path: &Path, max_bytes: u64) -> Option<String> {
    let (mut f, meta) = open_regular_nofollow(path)?;
    if meta.len() > max_bytes {
        return None;
    }
    let cap = (meta.len() as usize).min(max_bytes as usize);
    let mut buf = Vec::with_capacity(cap);
    let mut chunk = [0u8; 8192];
    while let Ok(n) = f.read(&mut chunk) {
        if n == 0 {
            break;
        }
        if buf.len().saturating_add(n) > max_bytes as usize {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    String::from_utf8(buf).ok()
}

fn read_small_json(path: &Path, max_bytes: u64) -> Option<Value> {
    let (mut f, meta) = open_regular_nofollow(path)?;
    if meta.len() > max_bytes {
        return None;
    }
    let cap = (meta.len() as usize).min(max_bytes as usize);
    let mut bytes = Vec::with_capacity(cap);
    let mut chunk = [0u8; 8192];
    while let Ok(n) = f.read(&mut chunk) {
        if n == 0 {
            break;
        }
        if bytes.len().saturating_add(n) > max_bytes as usize {
            return None;
        }
        bytes.extend_from_slice(&chunk[..n]);
    }
    parse_json(&bytes)
}

/// Read the tail of a file, widening 64 KiB -> 524 KiB -> 4 MiB only when needed.
fn read_tail_lines(path: &Path, size: u64) -> Vec<Vec<u8>> {
    let Some((mut f, _)) = open_regular_nofollow(path) else {
        return Vec::new();
    };
    for &window in &[65_536u64, 524_288u64, 4_194_304u64] {
        let start = size.saturating_sub(window);
        if f.seek(SeekFrom::Start(start)).is_err() {
            return Vec::new();
        }
        let to_read = (size - start) as usize;
        let mut buf = vec![0u8; to_read];
        let mut filled = 0;
        while filled < to_read {
            match f.read(&mut buf[filled..]) {
                Ok(0) => break,
                Ok(n) => filled += n,
                Err(_) => break,
            }
        }
        buf.truncate(filled);
        let slice = if start > 0 {
            match find_newline(&buf) {
                Some(nl) => &buf[nl + 1..],
                None => &[][..],
            }
        } else {
            &buf[..]
        };
        let mut lines = Vec::new();
        let mut rem = slice;
        while !rem.is_empty() {
            let (line, rest) = match find_newline(rem) {
                Some(nl) => (&rem[..nl], &rem[nl + 1..]),
                None => (rem, &[][..]),
            };
            if line.first() == Some(&b'{') {
                lines.push(line.to_vec());
            }
            rem = rest;
        }
        if lines.len() > 2 || start == 0 || window == 4_194_304 {
            return lines;
        }
    }
    Vec::new()
}

fn live_state_from_tail(tail: &CachedTail, st: &FileStat, now: i64) -> (&'static str, &'static str, Option<&'static str>, DeskActivity) {
    let last_ts = tail.last_ts.unwrap_or(st.mtime_ms);
    let stalled = now - st.mtime_ms > STALL_MS;
    if (tail.async_ask_id.is_some() || tail.asking) && !stalled {
        let tool = tail.pending_name.clone().unwrap_or_else(|| "AskUserQuestion".to_string());
        let label = tail.pending_label.clone().filter(|s| !s.is_empty()).or_else(|| Some("question".to_string()));
        let since = iso_ms(tail.async_ask_ts.or(tail.pending_ts).unwrap_or(last_ts));
        return (
            "asking",
            "waiting",
            None,
            DeskActivity {
                kind: "talking".to_string(),
                tool: Some(tool),
                label,
                since: Some(since),
            },
        );
    }
    if !tail.open || stalled {
        let reason = if tail.open {
            "stalled"
        } else {
            tail.end.unwrap_or("done")
        };
        return (
            "idle",
            "idle",
            Some(reason),
            DeskActivity {
                kind: "idle".to_string(),
                tool: None,
                label: None,
                since: Some(iso_ms(last_ts)),
            },
        );
    }
    if let Some(ref name) = tail.pending_name {
        return (
            "working",
            "busy",
            None,
            DeskActivity {
                kind: tail.pending_kind.clone().unwrap_or_else(|| "tools".to_string()),
                tool: Some(name.clone()),
                label: tail.pending_label.clone(),
                since: Some(iso_ms(tail.pending_ts.unwrap_or(last_ts))),
            },
        );
    }
    (
        "working",
        "busy",
        None,
        DeskActivity {
            kind: "thinking".to_string(),
            tool: None,
            label: None,
            since: Some(iso_ms(last_ts)),
        },
    )
}

fn is_human_prompt(v: &Value) -> bool {
    if v.get_str("type") != Some("user") {
        return false;
    }
    if v.get_bool("isSidechain") == Some(true)
        || v.get_bool("isMeta") == Some(true)
        || v.get_bool("isCompactSummary") == Some(true)
    {
        return false;
    }
    let content = v.get("message").and_then(|m| m.get("content"));
    let text = match content {
        Some(Value::String(s)) => s.as_str(),
        Some(Value::Array(arr)) => {
            if arr.iter().any(|x| x.get_str("type") == Some("tool_result")) {
                return false;
            }
            arr.iter()
                .find(|x| x.get_str("type") == Some("text"))
                .and_then(|x| x.get_str("text"))
                .unwrap_or("")
        }
        _ => "",
    };
    if let Some(origin) = v.get("origin").and_then(Value::as_object) {
        return origin.get("kind").and_then(Value::as_str) == Some("human");
    }
    !text.is_empty() && !text.starts_with('<') && !text.starts_with('[')
}

fn parse_claude_tail(path: &Path, st: &FileStat) -> CachedTail {
    let lines = read_tail_lines(path, st.size);
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    let mut pending: BTreeMap<String, (String, String, String, Option<i64>)> = BTreeMap::new();
    let mut last_kind = "";
    let mut end: Option<&'static str> = None;
    let mut model: Option<String> = None;

    for raw in lines {
        if raw.starts_with(br#"{"type":"bridge-session""#) {
            continue;
        }
        let Some(v) = parse_json(&raw) else {
            continue;
        };
        let rtype = v.get_str("type").unwrap_or("");
        if rtype == "custom-title" || rtype == "ai-title" {
            continue;
        }
        let ts = v.get_str("timestamp").and_then(parse_ts_ms);
        if rtype == "system" {
            if v.get_str("subtype") == Some("stop_hook_summary") {
                last_kind = "stop";
                end.get_or_insert("done");
                pending.clear();
                if let Some(ms) = ts
                    && ms > t.last_ts.unwrap_or(0)
                {
                    t.last_ts = Some(ms);
                }
            }
            continue;
        }
        if rtype != "user" && rtype != "assistant" {
            continue;
        }
        if let Some(ms) = ts
            && ms > t.last_ts.unwrap_or(0)
        {
            t.last_ts = Some(ms);
        }
        let msg = v.get("message");
        let content = msg.and_then(|m| m.get("content"));
        if rtype == "assistant" {
            if let Some(m) = msg.and_then(|m| m.get_str("model"))
                && m != "<synthetic>"
            {
                model = Some(m.to_string());
            }
            if let Some(arr) = content.and_then(Value::as_array) {
                for item in arr {
                    match item.get_str("type") {
                        Some("tool_use") => {
                            let id = item.get_str("id").unwrap_or("").to_string();
                            let name = item.get_str("name").unwrap_or("").to_string();
                            let input = item.get("input");
                            let cmd = input.and_then(|i| i.get_str("command"));
                            let desc = input.and_then(|i| i.get_str("description"));
                            let kind = kind_of(&name, cmd, desc).to_string();
                            let label = label_of(&name, input);
                            pending.insert(id, (name, kind, label, ts));
                            last_kind = "tool_use";
                            end = None;
                        }
                        Some("text") => {
                            let sr = msg.and_then(|m| m.get_str("stop_reason"));
                            let ended = matches!(sr, Some("end_turn" | "stop_sequence"));
                            last_kind = if ended { "end" } else { "text" };
                            end = if v.get_bool("isApiErrorMessage") == Some(true) {
                                Some("error")
                            } else if ended {
                                Some("done")
                            } else {
                                None
                            };
                        }
                        Some("thinking" | "redacted_thinking") => {
                            last_kind = "thinking";
                            end = None;
                        }
                        _ => {}
                    }
                }
            }
            continue;
        }
        if let Some(arr) = content.and_then(Value::as_array)
            && arr.iter().any(|c| c.get_str("type") == Some("tool_result"))
        {
            for c in arr {
                if c.get_str("type") == Some("tool_result")
                    && let Some(id) = c.get_str("tool_use_id")
                {
                    pending.remove(id);
                }
            }
            last_kind = "tool_result";
            end = None;
            continue;
        }
        let text = match content {
            Some(Value::String(s)) => s.as_str(),
            Some(Value::Array(arr)) => arr
                .iter()
                .find(|x| x.get_str("type") == Some("text"))
                .and_then(|x| x.get_str("text"))
                .unwrap_or(""),
            _ => "",
        };
        if text.starts_with("[Request interrupted by user") {
            end = Some("stopped");
            continue;
        }
        if is_human_prompt(&v) {
            last_kind = "human";
            end = None;
        }
    }

    if let Some((_, (name, kind, label, ts))) = pending.into_iter().next_back() {
        t.asking = name == "AskUserQuestion";
        t.pending_name = Some(name);
        t.pending_kind = Some(kind);
        t.pending_label = (!label.is_empty()).then_some(label);
        t.pending_ts = ts;
    }
    t.open = !matches!(last_kind, "stop" | "end");
    t.end = end;
    t.model = model;
    t
}

fn find_claude_transcript(projects_dir: &Path, cwd: &str, sid: &str) -> Option<(PathBuf, FileStat, String)> {
    let fname = format!("{sid}.jsonl");
    if !cwd.is_empty() {
        let pd = enc_project_dir(cwd);
        let p = projects_dir.join(&pd).join(&fname);
        if let Some(st) = file_stat(&p) {
            return Some((p, st, pd));
        }
    }
    let rd = fs::read_dir(projects_dir).ok()?;
    for ent in rd.flatten() {
        if !ent.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
            continue;
        }
        let p = ent.path().join(&fname);
        if let Some(st) = file_stat(&p) {
            return Some((p, st, ent.file_name().to_string_lossy().into_owned()));
        }
    }
    None
}

fn scan_claude_home(home: &AgentHome, now: i64, skip_pid: bool, cache: &mut LiveScannerCache) -> Vec<LiveDesk> {
    let sess_dir = home.dir.join("sessions");
    let projects_dir = home.dir.join("projects");
    let Ok(rd) = fs::read_dir(&sess_dir) else {
        return Vec::new();
    };
    let mut by_sid: HashMap<String, (u32, Value)> = HashMap::new();
    for ent in rd.flatten() {
        let name = ent.file_name();
        let name_str = name.to_string_lossy();
        // Strictly read <pid>.json; never touch <pid>.<hash>.key files.
        if !is_digits_json(&name_str) {
            continue;
        }
        let Some(rec) = read_small_json(&ent.path(), MAX_RECORD_BYTES) else {
            continue;
        };
        let Some(pid) = rec.get("pid").and_then(Value::as_u64).filter(|&p| p > 0 && p <= i32::MAX as u64) else {
            continue;
        };
        let Some(sid) = rec.get_str("sessionId").filter(|s| !s.is_empty()) else {
            continue;
        };
        if !skip_pid && !pid_alive(pid as u32) {
            continue;
        }
        let updated = rec.get_f64("updatedAt").unwrap_or(0.0);
        let replace = match by_sid.get(sid) {
            None => true,
            Some((_, prev)) => updated > prev.get_f64("updatedAt").unwrap_or(0.0),
        };
        if replace {
            by_sid.insert(sid.to_string(), (pid as u32, rec));
        }
    }

    let mut desks = Vec::new();
    for (sid, (pid, rec)) in by_sid {
        let cwd = rec.get_str("cwd").unwrap_or("");
        let status_raw = rec.get_str("status").unwrap_or("idle");
        let status = match status_raw {
            "busy" => "busy",
            "waiting" => "waiting",
            "shell" => "shell",
            _ => "idle",
        };
        let tr = find_claude_transcript(&projects_dir, cwd, &sid);
        let mut interns = 0usize;
        let mut meetings = 0usize;
        let mut meeting_agents = 0usize;
        let mut tail = CachedTail::default();
        let mut last_seen_ms = rec.get_f64("updatedAt").map(|v| v as i64).unwrap_or(now);

        if let Some((ref tr_path, ref st, ref pd)) = tr {
            last_seen_ms = st.mtime_ms;
            let cached = cache.tails.get(tr_path);
            let same = cached.is_some_and(|c| c.dev == st.dev && c.ino == st.ino && c.size == st.size && c.mtime_ms == st.mtime_ms && c.ctime_ns == st.ctime_ns);
            tail = if same && let Some(c) = cached {
                c.clone()
            } else {
                let parsed = parse_claude_tail(tr_path, st);
                cache.tails.insert(tr_path.clone(), parsed.clone());
                parsed
            };
            // Count fresh interns & active workflow meetings.
            let s_abs = projects_dir.join(pd).join(&sid);
            if let Ok(sub_rd) = fs::read_dir(s_abs.join("subagents")) {
                for ent in sub_rd.flatten() {
                    let n = ent.file_name();
                    let ns = n.to_string_lossy();
                    if ns.starts_with("agent-") && ns.ends_with(".jsonl")
                        && let Some(sst) = file_stat(&ent.path())
                        && now - sst.mtime_ms <= INTERN_FRESH_MS
                    {
                        interns += 1;
                    }
                }
            }
            if let Ok(wf_rd) = fs::read_dir(s_abs.join("subagents").join("workflows")) {
                for ent in wf_rd.flatten() {
                    let n = ent.file_name();
                    let ns = n.to_string_lossy();
                    if !ns.starts_with("wf_") {
                        continue;
                    }
                    if s_abs.join("workflows").join(format!("{ns}.json")).exists() {
                        continue;
                    }
                    if let Some(jst) = file_stat(&ent.path().join("journal.jsonl"))
                        && now - jst.mtime_ms <= MEETING_FRESH_MS
                    {
                        meetings += 1;
                        meeting_agents += count_running_workflow(&ent.path().join("journal.jsonl"));
                    }
                }
            }
        }

        let helpers = interns > 0 || meetings > 0;
        let state = if status == "idle" {
            if helpers { "waiting_on_agents" } else { "idle" }
        } else if status == "waiting" || tail.asking {
            "asking"
        } else if !tail.open && helpers {
            "waiting_on_agents"
        } else {
            "working"
        };

        let last_ts = tail.last_ts.unwrap_or(last_seen_ms);
        let (idle_reason, activity) = if state == "idle" {
            let reason = tail.end.unwrap_or("done");
            (
                Some(reason),
                DeskActivity {
                    kind: "idle".to_string(),
                    tool: None,
                    label: None,
                    since: Some(iso_ms(last_ts)),
                },
            )
        } else if state == "asking" {
            let lbl = tail
                .pending_label
                .clone()
                .filter(|s| !s.is_empty())
                .or_else(|| rec.get_str("waitingFor").map(|s| clip(&redact(s), 40)).filter(|s| !s.is_empty()))
                .or_else(|| Some("question".to_string()));
            (
                None,
                DeskActivity {
                    kind: "talking".to_string(),
                    tool: tail.pending_name.clone(),
                    label: lbl,
                    since: Some(iso_ms(tail.pending_ts.unwrap_or(last_ts))),
                },
            )
        } else if state == "waiting_on_agents" {
            (
                None,
                DeskActivity {
                    kind: "delegating".to_string(),
                    tool: None,
                    label: None,
                    since: Some(iso_ms(last_ts)),
                },
            )
        } else if let Some(ref name) = tail.pending_name {
            (
                None,
                DeskActivity {
                    kind: tail.pending_kind.clone().unwrap_or_else(|| "tools".to_string()),
                    tool: Some(name.clone()),
                    label: tail.pending_label.clone(),
                    since: Some(iso_ms(tail.pending_ts.unwrap_or(last_ts))),
                },
            )
        } else {
            (
                None,
                DeskActivity {
                    kind: "thinking".to_string(),
                    tool: None,
                    label: None,
                    since: Some(iso_ms(last_ts)),
                },
            )
        };

        // Match collect.mjs: done desks idle >= DONE_MS leave the floor.
        if idle_reason == Some("done") && now - last_ts >= DONE_MS {
            continue;
        }
        let proj_name = clip(&project_name_from_path(cwd), 60);
        let raw_title = rec
            .get_str("name")
            .filter(|s| !s.is_empty() && rec.get_str("nameSource") != Some("derived"))
            .or_else(|| rec.get_str("name").filter(|s| !s.is_empty()))
            .unwrap_or(&proj_name);
        let started_at = rec
            .get_f64("startedAt")
            .map(|v| iso_ms(v as i64))
            .or_else(|| tr.as_ref().map(|(_, st, _)| iso_ms(st.birth_ms)));

        desks.push(LiveDesk {
            id: sid.chars().take(8).collect(),
            pid: Some(pid),
            agent: "claude",
            app: None,
            account: home.label.clone(),
            title: clip(&redact(raw_title), 60),
            project: proj_name,
            project_path: safe_text(cwd),
            state,
            status,
            idle_reason,
            activity,
            model: tail.model.map(|m| clip(&m, 40)),
            started_at,
            last_seen: Some(iso_ms(last_seen_ms)),
            interns,
            meetings,
            meeting_agents,
            source_home: home.dir.to_string_lossy().into_owned(),
            source_id: sid,
            source_file: tr.map(|(p, _, _)| p.to_string_lossy().into_owned()),
            openable: false,
        });
    }
    desks
}

fn count_running_workflow(journal: &Path) -> usize {
    let Some(text) = read_small_text(journal, 512 * 1024) else {
        return 0;
    };
    let mut started = HashSet::new();
    let mut finished = HashSet::new();
    for line in text.lines() {
        let Some(v) = parse_json_str(line) else {
            continue;
        };
        let Some(aid) = v.get_str("agentId") else {
            continue;
        };
        match v.get_str("type") {
            Some("started") => {
                started.insert(aid.to_string());
            }
            Some("result" | "failed") => {
                finished.insert(aid.to_string());
            }
            _ => {}
        }
    }
    started.difference(&finished).count()
}

fn codex_question(tail: &mut CachedTail, p: &Value, ts: Option<i64>) {
    let pt = p.get_str("type").unwrap_or("");
    if pt == "function_call" && p.get_str("name") == Some("request_user_input_async") {
        tail.async_ask_id = p.get_str("call_id").map(ToOwned::to_owned);
        tail.async_ask_ts = ts;
    } else if pt == "function_call_output"
        && tail.async_ask_id.is_some()
        && p.get_str("call_id") == tail.async_ask_id.as_deref()
    {
        let accepted = match p.get("output") {
            Some(Value::Object(m)) => m.get("accepted").and_then(Value::as_bool) == Some(true),
            Some(Value::String(s)) => s.contains("\"accepted\":true") || s.contains("\"accepted\": true"),
            _ => false,
        };
        if !accepted {
            tail.async_ask_id = None;
            tail.async_ask_ts = None;
        }
    } else if matches!(pt, "task_started" | "task_complete" | "turn_aborted" | "user_message")
        || (pt == "message" && p.get_str("role") == Some("user"))
    {
        tail.async_ask_id = None;
        tail.async_ask_ts = None;
    }
}

fn parse_codex_tail(path: &Path, st: &FileStat) -> CachedTail {
    let lines = read_tail_lines(path, st.size);
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    let mut calls: BTreeMap<String, (String, String, String, Option<i64>, bool)> = BTreeMap::new();
    for raw in lines {
        // Fast skip for huge ignored outputs unless asyncAsk is active.
        if raw.len() > codex::HEADER && codex::timestamp_only(&raw, t.async_ask_id.is_some()).is_some() {
            let h = codex::parse_head(&raw);
            if let Some(ms) = h.ts
                && ms > t.last_ts.unwrap_or(0)
            {
                t.last_ts = Some(ms);
            }
            continue;
        }
        let Some(v) = parse_json(&raw) else {
            continue;
        };
        let ts = v.get("timestamp").and_then(parse_ts_val);
        if let Some(ms) = ts
            && ms > t.last_ts.unwrap_or(0)
        {
            t.last_ts = Some(ms);
        }
        let Some(p) = v.get("payload") else {
            continue;
        };
        let rtype = v.get_str("type").unwrap_or("");
        if rtype == "session_meta" {
            if p.get("source")
                .and_then(|s| s.get("subagent"))
                .and_then(|s| s.get("thread_spawn"))
                .and_then(|s| s.get_str("parent_thread_id"))
                .is_some()
                || p.get_str("parent_thread_id").is_some()
                || p.get_str("thread_source") == Some("subagent")
            {
                t.sub = true;
            }
            continue;
        }
        codex_question(&mut t, p, ts);
        if rtype == "turn_context" {
            if let Some(m) = p.get_str("model") {
                t.model = Some(m.to_string());
            }
        } else if rtype == "event_msg" {
            match p.get_str("type") {
                Some("task_started") => {
                    t.open = true;
                    calls.clear();
                }
                Some("task_complete") => {
                    t.open = false;
                    t.end = Some("done");
                    calls.clear();
                }
                Some("turn_aborted") => {
                    t.open = false;
                    t.end = Some("stopped");
                    calls.clear();
                }
                _ => {}
            }
        } else if rtype == "response_item" {
            let pt = p.get_str("type").unwrap_or("");
            if matches!(pt, "function_call" | "custom_tool_call" | "local_shell_call" | "web_search_call") {
                let raw_name = p.get_str("name").unwrap_or(match pt {
                    "local_shell_call" => "local_shell",
                    "web_search_call" => "web_search_call",
                    _ => "tool",
                });
                let mapped = codex_tool_name(raw_name);
                let asking = mapped == "AskUserQuestion";
                let key = p
                    .get_str("call_id")
                    .or_else(|| p.get_str("id"))
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| calls.len().to_string());
                let kind = kind_of(mapped, None, None).to_string();
                let label = label_of(mapped, p.get("arguments"));
                calls.insert(key, (mapped.to_string(), kind, label, ts, asking));
                t.open = true;
            } else if matches!(pt, "function_call_output" | "custom_tool_call_output")
                && let Some(cid) = p.get_str("call_id")
            {
                calls.remove(cid);
            }
        }
    }
    let chosen = calls
        .values()
        .find(|c| c.4)
        .or_else(|| calls.values().next_back())
        .cloned();
    if let Some((name, kind, label, ts, asking)) = chosen {
        t.pending_name = Some(name);
        t.pending_kind = Some(kind);
        t.pending_label = (!label.is_empty()).then_some(label);
        t.pending_ts = ts;
        t.asking = asking;
    }
    if t.async_ask_id.is_some() {
        t.asking = true;
    }
    t
}

fn read_codex_titles(_home: &Path) -> HashMap<String, String> {
    #[cfg(not(feature = "labels"))]
    {
        HashMap::new()
    }
    #[cfg(feature = "labels")]
    {
    let mut map = HashMap::new();
    let idx = _home.join("session_index.jsonl");
    let Ok(meta) = fs::metadata(&idx) else {
        return map;
    };
    if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
        return map;
    }
    let Ok(text) = fs::read_to_string(&idx) else {
        return map;
    };
    for line in text.lines() {
        if let Some(v) = parse_json_str(line)
            && let (Some(id), Some(name)) = (v.get_str("id"), v.get_str("thread_name"))
        {
            map.insert(id.to_string(), name.to_string());
        }
    }
    map
    }
}

fn read_first_meta(path: &Path) -> (String, bool, Option<String>) {
    let Ok(mut f) = File::open(path) else {
        return (String::new(), false, None);
    };
    let mut buf = [0u8; 16 * 1024];
    let Ok(n) = f.read(&mut buf) else {
        return (String::new(), false, None);
    };
    let slice = &buf[..n];
    let nl = find_newline(slice).unwrap_or(n);
    let Some(v) = parse_json(&slice[..nl]) else {
        return (String::new(), false, None);
    };
    let Some(p) = v.get("payload") else {
        return (String::new(), false, None);
    };
    let cwd = if cfg!(feature = "labels") {
        p.get_str("cwd").unwrap_or("").to_string()
    } else {
        String::new()
    };
    let parent_id = p
        .get("source")
        .and_then(|s| s.get("subagent"))
        .and_then(|s| s.get("thread_spawn"))
        .and_then(|s| s.get_str("parent_thread_id"))
        .or_else(|| p.get_str("parent_thread_id"))
        .map(ToOwned::to_owned);
    let is_sub = parent_id.is_some() || p.get_str("thread_source") == Some("subagent");
    (cwd, is_sub, parent_id)
}

fn parallel_collect<T: Sync, R: Send, F: Fn(&T) -> Option<R> + Sync>(items: &[T], max_workers: usize, f: F) -> Vec<R> {
    if items.is_empty() {
        return Vec::new();
    }
    let workers = max_workers.min(items.len().div_ceil(32)).max(1);
    if workers <= 1 {
        return items.iter().filter_map(f).collect();
    }
    let chunk = items.len().div_ceil(workers);
    let parts: Vec<Vec<R>> = std::thread::scope(|s| {
        let handles: Vec<_> = items
            .chunks(chunk)
            .map(|part| s.spawn(|| part.iter().filter_map(&f).collect::<Vec<R>>()))
            .collect();
        handles.into_iter().map(|h| h.join().unwrap()).collect()
    });
    let mut out = Vec::new();
    for mut p in parts {
        out.append(&mut p);
    }
    out
}

fn scan_codex_home(home: &AgentHome, now: i64, cache: &mut LiveScannerCache, watch: &mut Vec<PathBuf>) -> Vec<LiveDesk> {
    let mut recent: Vec<(PathBuf, FileStat, String)> = Vec::new();
    let cutoff = now - DESK_MS;
    let use_cached = cache
        .codex_inv
        .get(&home.dir)
        .is_some_and(|(at, _)| at.elapsed() < INVENTORY_TTL);
    if !use_cached {
        let sessions_dir = home.dir.join("sessions");
        let mut day_dirs: Vec<(PathBuf, i64)> = Vec::new();
        let mut hot_match = false;
        if let Ok(years) = fs::read_dir(&sessions_dir) {
            for y in years.flatten() {
                let yn = y.file_name();
                let ys = yn.to_string_lossy();
                if ys.len() != 4 || !ys.bytes().all(|b| b.is_ascii_digit()) {
                    continue;
                }
                let Ok(months) = fs::read_dir(y.path()) else {
                    continue;
                };
                for mo in months.flatten() {
                    let mn = mo.file_name();
                    let ms = mn.to_string_lossy();
                    if ms.len() != 2 || !ms.bytes().all(|b| b.is_ascii_digit()) {
                        continue;
                    }
                    let Ok(days) = fs::read_dir(mo.path()) else {
                        continue;
                    };
                    for d in days.flatten() {
                        let dn = d.file_name();
                        let ds = dn.to_string_lossy();
                        if ds.len() != 2 || !ds.bytes().all(|b| b.is_ascii_digit()) {
                            continue;
                        }
                        let dp = d.path();
                        if let Some(mt) = dir_mtime_ns(&dp) {
                            day_dirs.push((dp, mt));
                        }
                    }
                }
            }
        }
        if !day_dirs.is_empty() && !cache.hot.dirs.is_empty() {
            hot_match = day_dirs
                .iter()
                .all(|(dp, mt)| cache.hot.dirs.get(dp) == Some(mt));
        }
        if hot_match {
            let hot_cands: Vec<(PathBuf, String)> = cache
                .hot
                .codex_hot
                .iter()
                .filter(|(h, _, _)| h == &home.dir)
                .map(|(_, p, sid)| (p.clone(), sid.clone()))
                .collect();
            let found = parallel_collect(&hot_cands, 4, |(p, sid)| {
                let st = file_stat(p)?;
                (st.mtime_ms > cutoff && st.mtime_ms - now < 60_000).then(|| (p.clone(), st, sid.clone()))
            });
            let inv: Vec<CodexInvEntry> = hot_cands;
            cache.codex_inv.insert(home.dir.clone(), (Instant::now(), inv));
            recent = found;
        } else {
            let mut candidates: Vec<(PathBuf, String)> = Vec::new();
            for (dp, _) in &day_dirs {
                let Ok(files) = fs::read_dir(dp) else {
                    continue;
                };
                for f in files.flatten() {
                    let fnm = f.file_name();
                    let fs_name = fnm.to_string_lossy();
                    let Some(sid) = is_rollout_name(&fs_name) else {
                        continue;
                    };
                    if fs_name.ends_with(".zst") {
                        continue;
                    }
                    candidates.push((f.path(), sid.to_string()));
                }
            }
            let warm_cutoff = now - HOT_FILE_MAX_AGE_MS;
            let all_recent = parallel_collect(&candidates, 6, |(p, sid)| {
                let st = file_stat(p)?;
                (st.mtime_ms > warm_cutoff && st.mtime_ms - now < 60_000).then(|| (p.clone(), st, sid.clone()))
            });
            for (dp, mt) in day_dirs {
                cache.hot.dirs.insert(dp, mt);
            }
            cache.hot.codex_hot.retain(|(h, _, _)| h != &home.dir);
            let mut inv = Vec::new();
            for (p, st, sid) in all_recent {
                cache.hot.codex_hot.push((home.dir.clone(), p.clone(), sid.clone()));
                inv.push((p.clone(), sid.clone()));
                if st.mtime_ms > cutoff {
                    recent.push((p, st, sid));
                }
            }
            cache.hot.dirty = true;
            cache.codex_inv.insert(home.dir.clone(), (Instant::now(), inv));
        }
    } else if let Some((_, inv)) = cache.codex_inv.get(&home.dir) {
        recent = parallel_collect(inv, 4, |(p, sid)| {
            let st = file_stat(p)?;
            (st.mtime_ms > cutoff && st.mtime_ms - now < 60_000).then(|| (p.clone(), st, sid.clone()))
        });
    }
    if recent.is_empty() {
        return Vec::new();
    }
    let titles = read_codex_titles(&home.dir);
    let mut desks = Vec::new();
    let mut intern_counts: HashMap<String, usize> = HashMap::new();
    for (p, st, sid) in recent {
        let same = cache
            .tails
            .get(&p)
            .is_some_and(|c| c.dev == st.dev && c.ino == st.ino && c.size == st.size && c.mtime_ms == st.mtime_ms && c.ctime_ns == st.ctime_ns);
        let tail = if same {
            cache.tails[&p].clone()
        } else {
            let parsed = parse_codex_tail(&p, &st);
            cache.tails.insert(p.clone(), parsed.clone());
            parsed
        };
        let (cwd, meta_sub, parent_id) = read_first_meta(&p);
        if tail.sub || meta_sub {
            if let Some(pid) = parent_id
                && st.mtime_ms > now - INTERN_FRESH_MS
            {
                *intern_counts.entry(pid).or_default() += 1;
            }
            continue;
        }
        let proj = clip(&project_name_from_path(&cwd), 60);
        let title = clip(&redact(titles.get(&sid).map(String::as_str).unwrap_or(&proj)), 60);
        let (state, status, idle_reason, activity) = live_state_from_tail(&tail, &st, now);
        watch.push(p.clone());
        desks.push(LiveDesk {
            id: short_id("codex", &sid),
            pid: None,
            agent: "codex",
            app: None,
            account: home.label.clone(),
            title,
            project: proj,
            project_path: safe_text(&cwd),
            state,
            status,
            idle_reason,
            activity,
            model: tail.model.map(|m| clip(&m, 40)),
            started_at: Some(iso_ms(st.birth_ms)),
            last_seen: Some(iso_ms(st.mtime_ms)),
            interns: 0,
            meetings: 0,
            meeting_agents: 0,
            source_home: home.dir.to_string_lossy().into_owned(),
            source_id: sid,
            source_file: Some(p.to_string_lossy().into_owned()),
            openable: true,
        });
    }
    for d in &mut desks {
        if let Some(&cnt) = intern_counts.get(&d.source_id) {
            d.interns = cnt;
            if cnt > 0
                && d.state == "working"
                && (d.activity.tool.is_none()
                    || matches!(d.activity.tool.as_deref(), Some("wait_agent" | "spawn_agent" | "wait")))
            {
                d.state = "waiting_on_agents";
                d.status = "busy";
                d.activity.kind = "delegating".to_string();
                d.activity.tool = None;
                d.activity.label = None;
            }
        }
    }
    desks
}

#[cfg(feature = "labels")]
fn pbtxt_string(text: &str, field: &str) -> Option<String> {
    let needle = format!("{field}:");
    let mut from = 0;
    while let Some(pos) = text[from..].find(&needle) {
        let abs = from + pos;
        let prev_ok = abs == 0 || matches!(text.as_bytes()[abs - 1], b' ' | b'\t' | b'\n' | b'\r' | b'{');
        from = abs + needle.len();
        if !prev_ok {
            continue;
        }
        let rest = text[from..].trim_start();
        let Some(after_q) = rest.strip_prefix('"') else {
            continue;
        };
        let mut bytes = Vec::new();
        let b = after_q.as_bytes();
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'"' {
                return String::from_utf8(bytes).ok();
            }
            if b[i] == b'\\' && i + 1 < b.len() {
                i += 1;
                if b[i].is_ascii_digit() && b[i] < b'8' {
                    let mut val = (b[i] - b'0') as u16;
                    let mut count = 1;
                    while count < 3 && i + 1 < b.len() && (b'0'..=b'7').contains(&b[i + 1]) {
                        i += 1;
                        val = val * 8 + (b[i] - b'0') as u16;
                        count += 1;
                    }
                    bytes.push(val as u8);
                } else {
                    bytes.push(match b[i] {
                        b'n' => b'\n',
                        b't' => b'\t',
                        b'r' => b'\r',
                        other => other,
                    });
                }
            } else {
                bytes.push(b[i]);
            }
            i += 1;
        }
    }
    None
}

fn parse_antigravity_tail(path: &Path, st: &FileStat) -> CachedTail {
    let lines = read_tail_lines(path, st.size);
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    for raw in lines {
        let Some(v) = parse_json(&raw) else {
            continue;
        };
        let ts = v.get("created_at").and_then(parse_ts_val);
        if let Some(ms) = ts
            && ms > t.last_ts.unwrap_or(0)
        {
            t.last_ts = Some(ms);
        }
        match v.get_str("type") {
            Some("USER_INPUT") => {
                t.open = true;
                t.pending_name = None;
                t.pending_label = None;
                t.asking = false;
                t.over = false;
            }
            _ if t.over => continue,
            Some("PLANNER_RESPONSE") => {
                let calls = v.get("tool_calls").and_then(Value::as_array).unwrap_or(&[]);
                t.open = !calls.is_empty() || v.get_str("status") == Some("RUNNING");
                if calls.iter().any(|c| c.get_str("name") == Some("finish")) {
                    t.open = false;
                    t.pending_name = None;
                    t.asking = false;
                    t.end = Some("done");
                    t.over = true;
                } else if let Some(call) = calls
                    .iter()
                    .find(|c| gemini_tool_name(c.get_str("name").unwrap_or("")) == "AskUserQuestion")
                    .or_else(|| calls.last())
                {
                    let mapped = gemini_tool_name(call.get_str("name").unwrap_or("tool"));
                    t.asking = mapped == "AskUserQuestion";
                    t.pending_name = Some(mapped.to_string());
                    t.pending_kind = Some(kind_of(mapped, None, None).to_string());
                    t.pending_label = call
                        .get("args")
                        .and_then(|a| a.get_str("toolSummary"))
                        .map(|s| clip(&redact(s), 40));
                    t.pending_ts = ts;
                } else {
                    t.pending_name = None;
                    t.asking = false;
                }
            }
            Some("GENERIC") => {
                if v.get_str("status") == Some("RUNNING") {
                    t.open = true;
                } else if !t.asking {
                    t.pending_name = None;
                }
            }
            Some("CHECKPOINT" | "ERROR_MESSAGE") => {
                t.open = false;
                t.pending_name = None;
                t.asking = false;
                t.end = if v.get_str("type") == Some("ERROR_MESSAGE") {
                    Some("error")
                } else {
                    Some("done")
                };
            }
            _ => {}
        }
    }
    t
}

fn scan_gemini_home(home: &AgentHome, now: i64, cache: &mut LiveScannerCache, watch: &mut Vec<PathBuf>) -> Vec<LiveDesk> {
    let cutoff = now - DESK_MS;
    let mut desks = Vec::new();
    let use_ag_cache = cache
        .ag_inv
        .get(&home.dir)
        .is_some_and(|(at, _)| at.elapsed() < INVENTORY_TTL);
    let ag_candidates: Vec<(PathBuf, FileStat, &'static str, String)> = if use_ag_cache {
        parallel_collect(&cache.ag_inv[&home.dir].1, 4, |(tr, app, sid)| {
            let st = file_stat(tr)?;
            (st.mtime_ms > cutoff && st.mtime_ms - now < 60_000).then(|| (tr.clone(), st, *app, sid.clone()))
        })
    } else {
        let mut brain_dirs: Vec<(&'static str, PathBuf, i64)> = Vec::new();
        for app in ["antigravity", "antigravity-cli", "antigravity-ide"] {
            let brain = home.dir.join(app).join("brain");
            if let Some(mt) = dir_mtime_ns(&brain) {
                brain_dirs.push((app, brain, mt));
            }
        }
        let hot_match = !brain_dirs.is_empty()
            && !cache.hot.dirs.is_empty()
            && brain_dirs.iter().all(|(_, b, mt)| cache.hot.dirs.get(b) == Some(mt));
        if hot_match {
            let hot_cands: Vec<AgInvEntry> = cache
                .hot
                .ag_hot
                .iter()
                .filter(|(h, _, _, _)| h == &home.dir)
                .map(|(_, tr, app, sid)| (tr.clone(), *app, sid.clone()))
                .collect();
            let found = parallel_collect(&hot_cands, 4, |(tr, app, sid)| {
                let st = file_stat(tr)?;
                (st.mtime_ms > cutoff && st.mtime_ms - now < 60_000).then(|| (tr.clone(), st, *app, sid.clone()))
            });
            cache.ag_inv.insert(home.dir.clone(), (Instant::now(), hot_cands));
            found
        } else {
            let mut raw_paths: Vec<AgInvEntry> = Vec::new();
            for (app, brain, _) in &brain_dirs {
                let Ok(rd) = fs::read_dir(brain) else {
                    continue;
                };
                for ent in rd.flatten() {
                    let sid_os = ent.file_name();
                    let sid = sid_os.to_string_lossy();
                    if !is_uuid(&sid) {
                        continue;
                    }
                    let tr = ent.path().join(".system_generated").join("logs").join("transcript.jsonl");
                    raw_paths.push((tr, app, sid.into_owned()));
                }
            }
            let warm_cutoff = now - HOT_FILE_MAX_AGE_MS;
            let all_recent = parallel_collect(&raw_paths, 8, |(tr, app, sid)| {
                let st = file_stat(tr)?;
                (st.mtime_ms > warm_cutoff && st.mtime_ms - now < 60_000).then(|| (tr.clone(), st, *app, sid.clone()))
            });
            for (_, brain, mt) in brain_dirs {
                cache.hot.dirs.insert(brain, mt);
            }
            cache.hot.ag_hot.retain(|(h, _, _, _)| h != &home.dir);
            let mut inv = Vec::new();
            let mut found = Vec::new();
            for (tr, st, app, sid) in all_recent {
                cache.hot.ag_hot.push((home.dir.clone(), tr.clone(), app, sid.clone()));
                inv.push((tr.clone(), app, sid.clone()));
                if st.mtime_ms > cutoff {
                    found.push((tr, st, app, sid));
                }
            }
            cache.hot.dirty = true;
            cache.ag_inv.insert(home.dir.clone(), (Instant::now(), inv));
            found
        }
    };
    let mut ws_by_app: HashMap<&'static str, HashMap<String, String>> = HashMap::new();
    for (tr, st, app, sid) in ag_candidates {
        let same = cache
            .tails
            .get(&tr)
            .is_some_and(|c| c.dev == st.dev && c.ino == st.ino && c.size == st.size && c.mtime_ms == st.mtime_ms && c.ctime_ns == st.ctime_ns);
        let tail = if same {
            cache.tails[&tr].clone()
        } else {
            let parsed = parse_antigravity_tail(&tr, &st);
            cache.tails.insert(tr.clone(), parsed.clone());
            parsed
        };
        if tail.over {
            continue;
        }
        #[cfg(feature = "labels")]
        let (cwd, proj, title) = {
            let workspaces = ws_by_app.entry(app).or_insert_with(|| {
                let mut m = HashMap::new();
                let f = home.dir.join(app).join("cache").join("last_conversations.json");
                if let Some(Value::Object(obj)) = read_small_json(&f, 1024 * 1024) {
                    for (dir, v) in obj {
                        if dir.starts_with('/')
                            && let Some(s) = v.as_str()
                        {
                            m.entry(s.to_string()).or_insert(dir);
                        }
                    }
                }
                m
            });
            let cwd = workspaces.get(&sid).cloned().unwrap_or_default();
            let proj = clip(&project_name_from_path(&cwd), 60);
            let ann = home.dir.join(app).join("annotations").join(format!("{sid}.pbtxt"));
            let title = read_small_text(&ann, 256 * 1024)
                .and_then(|txt| pbtxt_string(&txt, "title"))
                .map(|t| clip(&redact(&t), 60))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| proj.clone());
            (cwd, proj, title)
        };
        #[cfg(not(feature = "labels"))]
        let (cwd, proj, title) = {
            let _ = &mut ws_by_app;
            (String::new(), String::new(), String::new())
        };
        let (state, status, idle_reason, activity) = live_state_from_tail(&tail, &st, now);
        watch.push(tr.clone());
        desks.push(LiveDesk {
            id: short_id("gemini", &sid),
            pid: None,
            agent: "gemini",
            app: Some(app),
            account: home.label.clone(),
            title,
            project: proj,
            project_path: safe_text(&cwd),
            state,
            status,
            idle_reason,
            activity,
            model: None,
            started_at: Some(iso_ms(st.birth_ms)),
            last_seen: Some(iso_ms(st.mtime_ms)),
            interns: 0,
            meetings: 0,
            meeting_agents: 0,
            source_home: home.dir.to_string_lossy().into_owned(),
            source_id: sid,
            source_file: Some(tr.to_string_lossy().into_owned()),
            openable: true,
        });
    }

    // Gemini CLI: tmp/<project>/chats/session-*.jsonl?
    let tmp_dir = home.dir.join("tmp");
    if let Ok(projs) = fs::read_dir(&tmp_dir) {
        for p_ent in projs.flatten() {
            let chats = p_ent.path().join("chats");
            let Ok(crd) = fs::read_dir(&chats) else {
                continue;
            };
            let proj_root = read_small_text(&p_ent.path().join(".project_root"), 16 * 1024)
                .map(|s| s.trim().to_string())
                .unwrap_or_default();
            for c in crd.flatten() {
                let cn = c.file_name();
                let cs = cn.to_string_lossy();
                if !cs.starts_with("session-") || !(cs.ends_with(".jsonl") || cs.ends_with(".json")) {
                    continue;
                }
                let Some(st) = file_stat(&c.path()) else {
                    continue;
                };
                if st.mtime_ms <= cutoff || st.mtime_ms - now >= 60_000 {
                    continue;
                }
                let sid = cs
                    .strip_suffix(".jsonl")
                    .or_else(|| cs.strip_suffix(".json"))
                    .unwrap_or(&cs)
                    .to_string();
                let tail = parse_gemini_cli_tail(&c.path(), &st, cs.ends_with(".json"));
                let (state, status, idle_reason, activity) = live_state_from_tail(&tail, &st, now);
                let proj = clip(&project_name_from_path(&proj_root), 60);
                watch.push(c.path());
                desks.push(LiveDesk {
                    id: short_id("gemini", &sid),
                    pid: None,
                    agent: "gemini",
                    app: None,
                    account: home.label.clone(),
                    title: proj.clone(),
                    project: proj,
                    project_path: safe_text(&proj_root),
                    state,
                    status,
                    idle_reason,
                    activity,
                    model: None,
                    started_at: Some(iso_ms(st.birth_ms)),
                    last_seen: Some(iso_ms(st.mtime_ms)),
                    interns: 0,
                    meetings: 0,
                    meeting_agents: 0,
                    source_home: home.dir.to_string_lossy().into_owned(),
                    source_id: sid,
                    source_file: Some(c.path().to_string_lossy().into_owned()),
                    openable: false,
                });
            }
        }
    }
    desks
}

fn parse_gemini_cli_tail(path: &Path, st: &FileStat, whole: bool) -> CachedTail {
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    let records: Vec<Value> = if whole {
        match read_small_json(path, 8 * 1024 * 1024) {
            Some(v) => v
                .get("messages")
                .and_then(Value::as_array)
                .map(|a| a.iter().rev().take(40).rev().cloned().collect())
                .unwrap_or_default(),
            None => Vec::new(),
        }
    } else {
        read_tail_lines(path, st.size)
            .into_iter()
            .filter_map(|raw| parse_json(&raw))
            .filter(|v| v.get("type").is_some())
            .collect()
    };
    for m in records {
        let ts = m.get("timestamp").and_then(parse_ts_val);
        if let Some(ms) = ts
            && ms > t.last_ts.unwrap_or(0)
        {
            t.last_ts = Some(ms);
        }
        match m.get_str("type") {
            Some("user") => t.open = true,
            Some("gemini" | "model") => {
                let calls = m.get("toolCalls").and_then(Value::as_array).unwrap_or(&[]);
                let live: Vec<&Value> = calls
                    .iter()
                    .filter(|c| match c.get_str("status") {
                        None => true,
                        Some(s) => {
                            let l = s.to_ascii_lowercase();
                            l.starts_with("executing")
                                || l.starts_with("scheduled")
                                || l.starts_with("awaiting")
                                || l.starts_with("validating")
                                || l.starts_with("pending")
                        }
                    })
                    .collect();
                t.open = !live.is_empty();
                if let Some(last) = live.last() {
                    let mapped = gemini_tool_name(last.get_str("name").unwrap_or("tool"));
                    let awaiting = last
                        .get_str("status")
                        .is_some_and(|s| s.to_ascii_lowercase().contains("awaiting"));
                    t.asking = awaiting || mapped == "AskUserQuestion";
                    t.pending_name = Some(mapped.to_string());
                    t.pending_kind = Some(kind_of(mapped, None, None).to_string());
                    t.pending_ts = ts;
                } else {
                    t.pending_name = None;
                    t.asking = false;
                }
            }
            _ => {}
        }
    }
    t
}

fn parse_cursor_tail(path: &Path, st: &FileStat) -> CachedTail {
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    for raw in read_tail_lines(path, st.size) {
        let Some(v) = parse_json(&raw) else {
            continue;
        };
        if v.get_str("type") == Some("turn_ended") {
            t.open = false;
            t.pending_name = None;
            t.asking = false;
            continue;
        }
        match v.get_str("role") {
            Some("user") => {
                t.open = true;
                if let Some(arr) = v.get("message").and_then(|m| m.get("content")).and_then(Value::as_array)
                    && arr.iter().any(|x| x.get_str("type") == Some("tool_result"))
                {
                    t.pending_name = None;
                    t.asking = false;
                }
            }
            Some("assistant") => {
                t.open = true;
                let last_use = v
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(Value::as_array)
                    .and_then(|arr| arr.iter().rfind(|x| x.get_str("type") == Some("tool_use")));
                if let Some(u) = last_use {
                    let mapped = cursor_tool_name(u.get_str("name").unwrap_or("tool"));
                    t.asking = mapped == "AskUserQuestion";
                    t.pending_name = Some(mapped.to_string());
                    t.pending_kind = Some(kind_of(mapped, None, None).to_string());
                    t.pending_label = Some(label_of(mapped, u.get("input")));
                } else {
                    t.pending_name = None;
                    t.asking = false;
                }
            }
            _ => {}
        }
    }
    t
}

fn scan_cursor_home(home: &AgentHome, now: i64, cache: &mut LiveScannerCache, watch: &mut Vec<PathBuf>) -> Vec<LiveDesk> {
    let cutoff = now - DESK_MS;
    let mut desks = Vec::new();
    let projs_dir = home.dir.join("projects");
    let Some(projs_mt) = dir_mtime_ns(&projs_dir) else {
        return desks;
    };
    let Ok(projs) = fs::read_dir(&projs_dir) else {
        return desks;
    };
    let mut tdirs: Vec<(String, PathBuf, i64)> = Vec::new();
    for p_ent in projs.flatten() {
        let proj_name_raw = p_ent.file_name().to_string_lossy().into_owned();
        let tdir = p_ent.path().join("agent-transcripts");
        if let Some(mt) = dir_mtime_ns(&tdir) {
            tdirs.push((proj_name_raw, tdir, mt));
        }
    }
    let hot_match = !cache.hot.dirs.is_empty()
        && cache.hot.dirs.get(&projs_dir) == Some(&projs_mt)
        && tdirs.iter().all(|(_, td, mt)| cache.hot.dirs.get(td) == Some(mt));
    let recent = if hot_match {
        let hot_cands: Vec<(String, PathBuf, String)> = cache
            .hot
            .cursor_hot
            .iter()
            .filter(|(h, _, _, _)| h == &home.dir)
            .map(|(_, proj, p, sid)| (proj.clone(), p.clone(), sid.clone()))
            .collect();
        parallel_collect(&hot_cands, 4, |(proj_name_raw, path, sid)| {
            let st = file_stat(path)?;
            (st.mtime_ms > cutoff && st.mtime_ms - now < 60_000).then(|| (proj_name_raw.clone(), path.clone(), sid.clone(), st))
        })
    } else {
        let mut raw_entries: Vec<(String, PathBuf, String)> = Vec::new();
        for (proj_name_raw, tdir, _) in &tdirs {
            let Ok(rd) = fs::read_dir(tdir) else {
                continue;
            };
            for ent in rd.flatten() {
                let name = ent.file_name().to_string_lossy().into_owned();
                let (path, sid) = if let Some(stem) = name.strip_suffix(".jsonl") {
                    (ent.path(), stem.to_string())
                } else if is_uuid(&name) {
                    (ent.path().join(format!("{name}.jsonl")), name)
                } else {
                    continue;
                };
                raw_entries.push((proj_name_raw.clone(), path, sid));
            }
        }
        let warm_cutoff = now - HOT_FILE_MAX_AGE_MS;
        let all_recent = parallel_collect(&raw_entries, 6, |(proj_name_raw, path, sid)| {
            let st = file_stat(path)?;
            (st.mtime_ms > warm_cutoff && st.mtime_ms - now < 60_000).then(|| (proj_name_raw.clone(), path.clone(), sid.clone(), st))
        });
        cache.hot.dirs.insert(projs_dir, projs_mt);
        for (_, td, mt) in tdirs {
            cache.hot.dirs.insert(td, mt);
        }
        cache.hot.cursor_hot.retain(|(h, _, _, _)| h != &home.dir);
        let mut out = Vec::new();
        for (proj, path, sid, st) in all_recent {
            cache.hot.cursor_hot.push((home.dir.clone(), proj.clone(), path.clone(), sid.clone()));
            if st.mtime_ms > cutoff {
                out.push((proj, path, sid, st));
            }
        }
        cache.hot.dirty = true;
        out
    };
    for (proj_name_raw, path, sid, st) in recent {
            let tail = parse_cursor_tail(&path, &st);
            let (state, status, idle_reason, activity) = live_state_from_tail(&tail, &st, now);
            let proj = clip(&proj_name_raw, 60);
            watch.push(path.clone());
            desks.push(LiveDesk {
                id: short_id("cursor", &sid),
                pid: None,
                agent: "cursor",
                app: None,
                account: home.label.clone(),
                title: proj.clone(),
                project: proj,
                project_path: safe_text(&proj_name_raw),
                state,
                status,
                idle_reason,
                activity,
                model: None,
                started_at: Some(iso_ms(st.birth_ms)),
                last_seen: Some(iso_ms(st.mtime_ms)),
                interns: 0,
                meetings: 0,
                meeting_agents: 0,
                source_home: home.dir.to_string_lossy().into_owned(),
                source_id: sid,
                source_file: Some(path.to_string_lossy().into_owned()),
                openable: false,
            });
    }
    desks
}

fn parse_kimi_tail(path: &Path, st: &FileStat) -> CachedTail {
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    let mut calls: BTreeMap<String, (String, String, Option<i64>)> = BTreeMap::new();
    for raw in read_tail_lines(path, st.size) {
        let Some(v) = parse_json(&raw) else {
            continue;
        };
        let ts = v
            .get("time")
            .or_else(|| v.get("timestamp"))
            .and_then(parse_ts_val);
        if let Some(ms) = ts
            && ms > t.last_ts.unwrap_or(0)
        {
            t.last_ts = Some(ms);
        }
        let kind = v
            .get_str("type")
            .or_else(|| v.get("message").and_then(|m| m.get_str("type")))
            .unwrap_or("");
        match kind {
            "turn.prompt" | "TurnBegin" => t.open = true,
            "turn.end" | "TurnEnd" => {
                t.open = false;
                calls.clear();
            }
            "context.append_loop_event" => {
                let Some(ev) = v.get("event") else {
                    continue;
                };
                match ev.get_str("type") {
                    Some("step.end") => {
                        let fr = ev.get_str("finishReason").unwrap_or("");
                        if fr.contains("stop") || fr.contains("end_turn") {
                            t.open = false;
                            calls.clear();
                        }
                    }
                    Some("tool.call") => {
                        let mapped = kimi_tool_name(ev.get_str("name").unwrap_or("tool"));
                        let cid = ev
                            .get_str("toolCallId")
                            .map(ToOwned::to_owned)
                            .unwrap_or_else(|| calls.len().to_string());
                        calls.insert(cid, (mapped.to_string(), kind_of(mapped, None, None).to_string(), ts));
                        t.open = true;
                    }
                    Some("tool.result") => {
                        if let Some(cid) = ev.get_str("toolCallId") {
                            calls.remove(cid);
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }
    if let Some((_, (name, kind, ts))) = calls.into_iter().next_back() {
        t.pending_name = Some(name);
        t.pending_kind = Some(kind);
        t.pending_ts = ts;
    }
    t
}

fn scan_kimi_home(home: &AgentHome, now: i64, watch: &mut Vec<PathBuf>) -> Vec<LiveDesk> {
    let cutoff = now - DESK_MS;
    let mut desks = Vec::new();
    #[cfg(feature = "labels")]
    let mut md5_cwd: HashMap<String, String> = HashMap::new();
    #[cfg(feature = "labels")]
    if let Some(cfg) = read_small_json(&home.dir.join("kimi.json"), 1024 * 1024)
        && let Some(arr) = cfg.get("work_dirs").and_then(Value::as_array)
    {
        for w in arr {
            if let Some(p) = w.get_str("path") {
                md5_cwd.insert(md5_hex(p.as_bytes()), p.to_string());
            }
        }
    }
    let Ok(buckets) = fs::read_dir(home.dir.join("sessions")) else {
        return desks;
    };
    for b in buckets.flatten() {
        #[cfg(feature = "labels")]
        let fallback_cwd = {
            let bname = b.file_name().to_string_lossy().into_owned();
            let bucket_hash = bname.rsplit('_').next().unwrap_or("");
            md5_cwd.get(bucket_hash).cloned().unwrap_or_default()
        };
        #[cfg(not(feature = "labels"))]
        let fallback_cwd = String::new();
        let Ok(sessions) = fs::read_dir(b.path()) else {
            continue;
        };
        for s in sessions.flatten() {
            let sid = s.file_name().to_string_lossy().into_owned();
            if sid.starts_with("ctitle-") {
                continue;
            }
            let main_wire = {
                let nested = s.path().join("agents").join("main").join("wire.jsonl");
                if nested.is_file() {
                    nested
                } else {
                    s.path().join("wire.jsonl")
                }
            };
            let Some(st) = file_stat(&main_wire) else {
                continue;
            };
            if st.mtime_ms <= cutoff || st.mtime_ms - now >= 60_000 {
                continue;
            }
            #[cfg(feature = "labels")]
            let (cwd, proj, title) = {
                let state_json = read_small_json(&s.path().join("state.json"), 128 * 1024);
                let cwd = state_json
                    .as_ref()
                    .and_then(|v| v.get_str("workDir").or_else(|| v.get_str("cwd")))
                    .unwrap_or(&fallback_cwd)
                    .to_string();
                let proj = clip(&project_name_from_path(&cwd), 60);
                let title = state_json
                    .as_ref()
                    .and_then(|v| v.get_str("title").or_else(|| v.get_str("custom_title")))
                    .filter(|t| !t.is_empty())
                    .map(|t| clip(&redact(t), 60))
                    .unwrap_or_else(|| proj.clone());
                (cwd, proj, title)
            };
            #[cfg(not(feature = "labels"))]
            let (cwd, proj, title) = {
                let _ = &fallback_cwd;
                (String::new(), String::new(), String::new())
            };
            let tail = parse_kimi_tail(&main_wire, &st);
            let (state, status, idle_reason, activity) = live_state_from_tail(&tail, &st, now);
            watch.push(main_wire.clone());
            desks.push(LiveDesk {
                id: short_id("kimi", &sid),
                pid: None,
                agent: "kimi",
                app: None,
                account: home.label.clone(),
                title,
                project: proj,
                project_path: safe_text(&cwd),
                state,
                status,
                idle_reason,
                activity,
                model: None,
                started_at: Some(iso_ms(st.birth_ms)),
                last_seen: Some(iso_ms(st.mtime_ms)),
                interns: 0,
                meetings: 0,
                meeting_agents: 0,
                source_home: home.dir.to_string_lossy().into_owned(),
                source_id: sid,
                source_file: Some(main_wire.to_string_lossy().into_owned()),
                openable: false,
            });
        }
    }
    desks
}

fn parse_grok_tail(path: &Path, st: &FileStat) -> CachedTail {
    let mut t = CachedTail {
        dev: st.dev,
        ino: st.ino,
        size: st.size,
        mtime_ms: st.mtime_ms,
        ctime_ns: st.ctime_ns,
        ..Default::default()
    };
    let mut calls: BTreeMap<String, (String, String, Option<i64>, bool)> = BTreeMap::new();
    for raw in read_tail_lines(path, st.size) {
        let Some(v) = parse_json(&raw) else {
            continue;
        };
        let u = v
            .get("update")
            .or_else(|| v.get("params").and_then(|p| p.get("update")))
            .unwrap_or(&v);
        let ts = v
            .get("timestamp")
            .or_else(|| v.get("ts"))
            .or_else(|| v.get("time"))
            .or_else(|| u.get("timestamp"))
            .and_then(parse_ts_val);
        if let Some(ms) = ts
            && ms > t.last_ts.unwrap_or(0)
        {
            t.last_ts = Some(ms);
        }
        match u.get_str("sessionUpdate") {
            Some("turn_completed") => {
                t.open = false;
                calls.clear();
            }
            Some("tool_call") => {
                let kind_raw = u.get_str("kind").unwrap_or("");
                let title_raw = u.get_str("title").unwrap_or("");
                let mapped = grok_acp_kind(kind_raw).unwrap_or_else(|| {
                    let l = title_raw.to_ascii_lowercase();
                    if l.contains("question") || l.contains("ask") {
                        "AskUserQuestion"
                    } else {
                        "mcp__grok__tool"
                    }
                });
                let cid = u
                    .get_str("toolCallId")
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| calls.len().to_string());
                calls.insert(
                    cid,
                    (
                        mapped.to_string(),
                        kind_of(mapped, None, None).to_string(),
                        ts,
                        mapped == "AskUserQuestion",
                    ),
                );
                t.open = true;
            }
            Some("tool_call_update") => {
                let st_raw = u.get_str("status").unwrap_or("").to_ascii_lowercase();
                if (st_raw.contains("completed") || st_raw.contains("failed") || st_raw.contains("cancel"))
                    && let Some(cid) = u.get_str("toolCallId")
                {
                    calls.remove(cid);
                }
            }
            Some(_) => t.open = true,
            None => {}
        }
    }
    if let Some((_, (name, kind, ts, asking))) = calls.into_iter().next_back() {
        t.pending_name = Some(name);
        t.pending_kind = Some(kind);
        t.pending_ts = ts;
        t.asking = asking;
    }
    t
}

fn scan_grok_home(home: &AgentHome, now: i64, watch: &mut Vec<PathBuf>) -> Vec<LiveDesk> {
    let cutoff = now - DESK_MS;
    let mut desks = Vec::new();
    let Ok(cwds) = fs::read_dir(home.dir.join("sessions")) else {
        return desks;
    };
    for cw in cwds.flatten() {
        let cwd_fallback = read_small_text(&cw.path().join(".cwd"), 4096)
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let Ok(sessions) = fs::read_dir(cw.path()) else {
            continue;
        };
        for s in sessions.flatten() {
            let sid = s.file_name().to_string_lossy().into_owned();
            let updates = s.path().join("updates.jsonl");
            let Some(st) = file_stat(&updates) else {
                continue;
            };
            if st.mtime_ms <= cutoff || st.mtime_ms - now >= 60_000 {
                continue;
            }
            let sum = read_small_json(&s.path().join("summary.json"), 256 * 1024);
            let cwd = sum
                .as_ref()
                .and_then(|v| v.get("info"))
                .and_then(|i| {
                    i.get_str("cwd")
                        .or_else(|| i.get_str("working_directory"))
                        .or_else(|| i.get_str("workingDirectory"))
                })
                .unwrap_or(&cwd_fallback);
            let proj = clip(&project_name_from_path(cwd), 60);
            let title = sum
                .as_ref()
                .and_then(|v| v.get_str("generated_title").or_else(|| v.get_str("session_summary")))
                .filter(|t| !t.is_empty())
                .map(|t| clip(&redact(t), 60))
                .unwrap_or_else(|| proj.clone());
            let model = sum
                .as_ref()
                .and_then(|v| v.get_str("current_model_id"))
                .map(|m| clip(m, 40));
            let tail = parse_grok_tail(&updates, &st);
            let (state, status, idle_reason, activity) = live_state_from_tail(&tail, &st, now);
            watch.push(updates.clone());
            desks.push(LiveDesk {
                id: short_id("grok", &sid),
                pid: None,
                agent: "grok",
                app: None,
                account: home.label.clone(),
                title,
                project: proj,
                project_path: safe_text(cwd),
                state,
                status,
                idle_reason,
                activity,
                model,
                started_at: Some(iso_ms(st.birth_ms)),
                last_seen: Some(iso_ms(st.mtime_ms)),
                interns: 0,
                meetings: 0,
                meeting_agents: 0,
                source_home: home.dir.to_string_lossy().into_owned(),
                source_id: sid,
                source_file: Some(updates.to_string_lossy().into_owned()),
                openable: false,
            });
        }
    }
    desks
}

/// Fast live-only snapshot across ALL 6 agents. Zero Node, zero history cache load.
pub fn scan_live_snapshot(cache: &mut LiveScannerCache) -> ScanSnapshot {
    let now = now_ms();
    let root = user_home_dir();
    let agents = enabled_agents();
    let homes = discover_homes(root.as_deref(), &agents);
    scan_live_homes(&homes, now, false, cache)
}

pub fn scan_live_homes(homes: &[AgentHome], now: i64, skip_pid: bool, cache: &mut LiveScannerCache) -> ScanSnapshot {
    if !cache.hot_loaded {
        cache.hot = load_hot_index(now);
        cache.hot_loaded = true;
    }
    let mut desks = Vec::new();
    let mut watch_files = Vec::new();
    let mut notes = Vec::new();
    let scan_one = |home: &AgentHome, local_cache: &mut LiveScannerCache| {
        let mut local_watch = Vec::new();
        let mut found = match home.agent {
            "claude" => scan_claude_home(home, now, skip_pid, local_cache),
            "codex" => scan_codex_home(home, now, local_cache, &mut local_watch),
            "gemini" => scan_gemini_home(home, now, local_cache, &mut local_watch),
            "cursor" => scan_cursor_home(home, now, local_cache, &mut local_watch),
            "kimi" => scan_kimi_home(home, now, &mut local_watch),
            "grok" => scan_grok_home(home, now, &mut local_watch),
            _ => Vec::new(),
        };
        let note = if found.len() > 256 {
            found.truncate(256);
            Some(format!("{} desks truncated", home.agent))
        } else {
            None
        };
        (found, local_watch, note)
    };
    if homes.len() <= 1 || !cache.codex_inv.is_empty() || !cache.ag_inv.is_empty() {
        // Warm cache path or single home: zero thread-spawn overhead.
        for home in homes {
            let (mut found, mut lw, note) = scan_one(home, cache);
            desks.append(&mut found);
            watch_files.append(&mut lw);
            if let Some(n) = note {
                notes.push(n);
            }
        }
    } else {
        // Cold multi-home path: scan all agent homes concurrently, seeding each with shared HotIndex snapshot.
        let shared_hot = cache.hot.clone();
        let results: Vec<_> = std::thread::scope(|s| {
            let handles: Vec<_> = homes
                .iter()
                .map(|home| {
                    let hot_seed = shared_hot.clone();
                    s.spawn(move || {
                        let mut local_cache = LiveScannerCache {
                            hot_loaded: true,
                            hot: hot_seed,
                            ..Default::default()
                        };
                        let res = scan_one(home, &mut local_cache);
                        (home.agent, home.dir.clone(), res, local_cache)
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        for (agent, home_dir, (mut found, mut lw, note), local_cache) in results {
            desks.append(&mut found);
            watch_files.append(&mut lw);
            if let Some(n) = note {
                notes.push(n);
            }
            cache.tails.extend(local_cache.tails);
            cache.codex_inv.extend(local_cache.codex_inv);
            cache.ag_inv.extend(local_cache.ag_inv);
            if local_cache.hot.dirty {
                cache.hot.dirs.extend(local_cache.hot.dirs);
                match agent {
                    "codex" => {
                        cache.hot.codex_hot.retain(|(h, _, _)| h != &home_dir);
                        cache
                            .hot
                            .codex_hot
                            .extend(local_cache.hot.codex_hot.into_iter().filter(|(h, _, _)| h == &home_dir));
                    }
                    "gemini" => {
                        cache.hot.ag_hot.retain(|(h, _, _, _)| h != &home_dir);
                        cache
                            .hot
                            .ag_hot
                            .extend(local_cache.hot.ag_hot.into_iter().filter(|(h, _, _, _)| h == &home_dir));
                    }
                    "cursor" => {
                        cache.hot.cursor_hot.retain(|(h, _, _, _)| h != &home_dir);
                        cache
                            .hot
                            .cursor_hot
                            .extend(local_cache.hot.cursor_hot.into_iter().filter(|(h, _, _, _)| h == &home_dir));
                    }
                    _ => {}
                }
                cache.hot.dirty = true;
            }
        }
    }
    if cache.hot.dirty {
        save_hot_index(now, &cache.hot);
        cache.hot.dirty = false;
    }
    cache.prune();
    desks.sort_by(|a, b| a.agent.cmp(b.agent).then_with(|| a.id.cmp(&b.id)));
    watch_files.truncate(32);
    let headcount = HeadcountReport::from_desks(&desks, now);
    ScanSnapshot {
        now_ms: now,
        now: local_now(now),
        desks,
        headcount,
        watch_files,
        homes: homes.to_vec(),
        notes,
    }
}

/// Statistics returned by parallel bounded-memory archive/transcript batch scanning.
#[derive(Debug, Clone, Default)]
pub struct BatchScanStats {
    pub files_scanned: usize,
    pub files_failed: usize,
    pub compressed_files: usize,
    pub raw_bytes: u64,
    pub decoded_bytes: u64,
    pub lines: u64,
    pub abbreviated_lines: u64,
}

/// Parallel bounded-memory batch scanner across plain `.jsonl` and (with `zstd` feature)
/// `.jsonl.zst` files. Caps worker threads to `min(cpus, 8)` and uses fixed 512 KiB
/// per-worker buffers to keep RSS tiny even across thousands of rollouts.
pub fn scan_files_parallel(paths: &[PathBuf]) -> BatchScanStats {
    let total = Arc::new(Mutex::new(BatchScanStats::default()));
    let next = Arc::new(AtomicUsize::new(0));
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2)
        .clamp(1, MAX_WORKERS);
    let workers = cpus.min(paths.len().max(1));

    let work = || {
        let mut local = BatchScanStats::default();
        let mut in_buf = vec![0u8; SCAN_CHUNK];
        #[cfg(feature = "zstd")]
        let mut out_buf = vec![0u8; SCAN_CHUNK];
        #[cfg(feature = "zstd")]
        let mut decoder: Option<crate::zstd::Decoder> = None;

        loop {
            let idx = next.fetch_add(1, Ordering::Relaxed);
            let Some(path) = paths.get(idx) else {
                break;
            };
            let is_zst = path.extension().and_then(|e| e.to_str()) == Some("zst");
            let res = if is_zst {
                #[cfg(feature = "zstd")]
                {
                    local.compressed_files += 1;
                    scan_zst_stats(path, &mut decoder, &mut in_buf, &mut out_buf, &mut local)
                }
                #[cfg(not(feature = "zstd"))]
                {
                    Err(io::Error::new(io::ErrorKind::Unsupported, "zstd disabled"))
                }
            } else {
                scan_plain_stats(path, &mut in_buf, &mut local)
            };
            match res {
                Ok(()) => local.files_scanned += 1,
                Err(_) => local.files_failed += 1,
            }
        }
        let mut cur = total.lock().unwrap();
        cur.files_scanned += local.files_scanned;
        cur.files_failed += local.files_failed;
        cur.compressed_files += local.compressed_files;
        cur.raw_bytes += local.raw_bytes;
        cur.decoded_bytes += local.decoded_bytes;
        cur.lines += local.lines;
        cur.abbreviated_lines += local.abbreviated_lines;
    };

    if workers <= 1 {
        work();
    } else {
        std::thread::scope(|s| {
            let handles: Vec<_> = (1..workers).map(|_| s.spawn(work)).collect();
            work();
            for h in handles {
                let _ = h.join();
            }
        });
    }
    total.lock().unwrap().clone()
}

fn scan_plain_stats(path: &Path, buf: &mut [u8], stats: &mut BatchScanStats) -> io::Result<()> {
    let mut f = File::open(path)?;
    let mut line_len = 0usize;
    let mut head = [0u8; 256];
    let mut head_len = 0usize;
    loop {
        let n = f.read(buf)?;
        if n == 0 {
            break;
        }
        stats.raw_bytes += n as u64;
        stats.decoded_bytes += n as u64;
        count_chunk_lines(&buf[..n], &mut line_len, &mut head, &mut head_len, stats);
    }
    if line_len > 0 {
        stats.lines += 1;
    }
    Ok(())
}

#[cfg(feature = "zstd")]
fn scan_zst_stats(
    path: &Path,
    decoder: &mut Option<crate::zstd::Decoder>,
    in_buf: &mut [u8],
    out_buf: &mut [u8],
    stats: &mut BatchScanStats,
) -> io::Result<()> {
    let mut dec = match decoder.take() {
        Some(d) => d,
        None => crate::zstd::Decoder::new()?,
    };
    let Some((mut f, _)) = open_regular_nofollow(path) else {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "untrusted zstd path"));
    };
    const MAX_ZST_FILE_DECODED: u64 = 512 * 1024 * 1024;
    let mut file_decoded = 0u64;
    let mut line_len = 0usize;
    let mut head = [0u8; 256];
    let mut head_len = 0usize;
    let mut done = false;
    loop {
        let n = f.read(in_buf)?;
        if n == 0 {
            break;
        }
        stats.raw_bytes += n as u64;
        done = dec.decode(&in_buf[..n], out_buf, |chunk| {
            file_decoded = file_decoded.saturating_add(chunk.len() as u64);
            if file_decoded > MAX_ZST_FILE_DECODED {
                return Err(io::Error::new(io::ErrorKind::InvalidData, "zstd decoded size exceeds cap"));
            }
            stats.decoded_bytes += chunk.len() as u64;
            count_chunk_lines(chunk, &mut line_len, &mut head, &mut head_len, stats);
            Ok(())
        })?;
    }
    // Reuse decoder allocation across archives after a clean frame boundary.
    if done && dec.reset().is_ok() {
        *decoder = Some(dec);
    }
    if !done {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "truncated zstd frame"));
    }
    if line_len > 0 {
        stats.lines += 1;
    }
    Ok(())
}

fn count_chunk_lines(
    mut slice: &[u8],
    line_len: &mut usize,
    head: &mut [u8; 256],
    head_len: &mut usize,
    stats: &mut BatchScanStats,
) {
    while let Some(nl) = find_newline(slice) {
        let seg = &slice[..nl];
        if *head_len < head.len() {
            let take = (head.len() - *head_len).min(seg.len());
            head[*head_len..*head_len + take].copy_from_slice(&seg[..take]);
            *head_len += take;
        }
        *line_len += seg.len();
        stats.lines += 1;
        if *line_len >= codex::HEADER && contains_bytes(&head[..*head_len], br#"function_call_output""#) {
            stats.abbreviated_lines += 1;
        }
        *line_len = 0;
        *head_len = 0;
        slice = &slice[nl + 1..];
    }
    if *head_len < head.len() {
        let take = (head.len() - *head_len).min(slice.len());
        head[*head_len..*head_len + take].copy_from_slice(&slice[..take]);
        *head_len += take;
    }
    *line_len += slice.len();
}

/// Discover all rollout/transcript JSONL files across all 6 agents (read-only).
pub fn list_all_transcript_files(homes: &[AgentHome], limit: usize) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for home in homes {
        match home.agent {
            "codex" => {
                walk_ext(&home.dir.join("sessions"), &["jsonl"], limit, &mut out);
                walk_ext(&home.dir.join("archived_sessions"), &["jsonl", "zst"], limit, &mut out);
            }
            "claude" | "cursor" => {
                walk_ext(&home.dir.join("projects"), &["jsonl"], limit, &mut out);
            }
            "gemini" => {
                for app in ["antigravity", "antigravity-cli", "antigravity-ide"] {
                    walk_ext(&home.dir.join(app).join("brain"), &["jsonl"], limit, &mut out);
                }
                walk_ext(&home.dir.join("tmp"), &["jsonl"], limit, &mut out);
            }
            "kimi" | "grok" => {
                walk_ext(&home.dir.join("sessions"), &["jsonl"], limit, &mut out);
            }
            _ => {}
        }
        if out.len() >= limit {
            out.truncate(limit);
            break;
        }
    }
    out
}

fn walk_ext(dir: &Path, exts: &[&str], limit: usize, out: &mut Vec<PathBuf>) {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(cur) = stack.pop() {
        if out.len() >= limit {
            return;
        }
        let Ok(rd) = fs::read_dir(&cur) else {
            continue;
        };
        for ent in rd.flatten() {
            if out.len() >= limit {
                return;
            }
            let Ok(ft) = ent.file_type() else {
                continue;
            };
            if ft.is_dir() {
                stack.push(ent.path());
            } else if ft.is_file() {
                let p = ent.path();
                if let Some(ext) = p.extension().and_then(|e| e.to_str())
                    && exts.contains(&ext)
                {
                    out.push(p);
                }
            }
        }
    }
}
