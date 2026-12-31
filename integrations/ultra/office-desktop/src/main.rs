//! The Office Desktop — zero-Node, daemon-free native macOS app built on
//! `ultra-host --features host-ext` + in-process `office-core` + macOS FSEvents.
//!
//! - Serves real pixel-art console deck + dirty-rect Canvas 2D UI from mmap'd `.upak` (`ultra://app/`).
//! - Links `office-core` directly in-process: single-pass `scan_live_snapshot` feeds both
//!   `build_facts_from_snapshot` AND grouped `/_ext/conversations` + opaque `open_map`.
//! - Uses native macOS FSEvents wake-pipe + blocking `poll()` (0.0% idle CPU, zero polling timer).
//! - Exposes snapshots over zero-copy `BlobStore` (`ultra://app/_blob/<id>`) and `/_ext/*`,
//!   and pushes instant updates via `host.emit_json("office:update", ...)`.
//! - Never exposes `source_home`, `source_file`, or `source_id` to WebView JS; desk clicks resolve
//!   opaque 22-char keys inside Rust and invoke `office_core::open_conversation` directly.
//! - Set `THEOFFICE_ULTRA_SAMPLE=1` for deterministic sample mode (never touches agent homes).

use std::collections::{BTreeMap, HashMap};
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use office_core::crypto::{random_token_b64url, sha256_hex};
use office_core::facts::build_recap_json;
use office_core::homes::default_cache_dir;
use office_core::json::{JsonWriter, parse_json_str};
use office_core::watch::{OfficeWatcher, watch_roots_for_homes};
use office_core::{
    FactsOptions, LiveDesk, LiveScannerCache, OpenResult, ScanSnapshot,
    build_facts_from_snapshot, desk_class, open_conversation, scan_live_snapshot,
};
use ultra_host::blob_store::BlobId;
use ultra_host::ext::{
    ExtCommandReply, ExtRouteRequest, ExtRouteResponse, HostExtension, HostHandle, RouteResponder,
};

const POLL_IDLE_MS: i32 = 30_000;
const COALESCE_MS: u64 = 150;

unsafe extern "C" {
    fn pipe(fds: *mut i32) -> i32;
    fn read(fd: i32, buf: *mut c_void, count: usize) -> isize;
    fn write(fd: i32, buf: *const c_void, count: usize) -> isize;
    fn close(fd: i32) -> i32;
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    fn poll(fds: *mut PollFd, nfds: u32, timeout: i32) -> i32;
}

#[repr(C)]
#[derive(Clone, Copy)]
struct PollFd {
    fd: i32,
    events: i16,
    revents: i16,
}

const POLLIN: i16 = 0x0001;
const F_GETFL: i32 = 3;
const F_SETFL: i32 = 4;
const F_SETFD: i32 = 2;
const FD_CLOEXEC: i32 = 1;
const O_NONBLOCK: i32 = 0x0004;

struct CachedSnapshot {
    source: &'static str,
    rev: u64,
    today: String,
    blob_id: Option<BlobId>,
    waiting: usize,
    working: usize,
    raw_json: Arc<[u8]>,
}

struct SharedState {
    snapshot: Mutex<CachedSnapshot>,
    view_cache: Mutex<HashMap<(String, String, u32), CachedSnapshot>>,
    last_snap: Mutex<Option<ScanSnapshot>>,
    conversations_json: Mutex<Arc<[u8]>>,
    scanner: Mutex<LiveScannerCache>,
    key_salt: String,
    open_map: Mutex<HashMap<String, (&'static str, String)>>,
    rev_counter: AtomicU64,
    stop: AtomicBool,
    wake_fd: Mutex<i32>,
    watcher: Mutex<Option<OfficeWatcher>>,
    sample_only: bool,
}

impl SharedState {
    fn signal_wake(&self) {
        let guard = self.wake_fd.lock().unwrap_or_else(|e| e.into_inner());
        let fd = *guard;
        if fd >= 0 {
            let b: u8 = 1;
            let _ = unsafe { write(fd, (&b as *const u8).cast(), 1) };
        }
    }
}

struct OfficeDesktopExt {
    state: Arc<SharedState>,
    started: bool,
}

impl OfficeDesktopExt {
    fn new() -> Self {
        let sample_only = std::env::var("THEOFFICE_ULTRA_SAMPLE").as_deref() == Ok("1");
        let sample = sample_snapshot_json();
        let initial = CachedSnapshot {
            source: "sample",
            rev: 1,
            today: "2026-10-26".to_string(),
            blob_id: None,
            waiting: 1,
            working: 5,
            raw_json: Arc::from(sample.into_bytes()),
        };
        Self {
            state: Arc::new(SharedState {
                snapshot: Mutex::new(initial),
                view_cache: Mutex::new(HashMap::new()),
                last_snap: Mutex::new(None),
                conversations_json: Mutex::new(Arc::from(br#"{"keys":{},"groups":[]}"#.as_slice())),
                scanner: Mutex::new(LiveScannerCache::default()),
                key_salt: random_token_b64url(24),
                open_map: Mutex::new(HashMap::new()),
                rev_counter: AtomicU64::new(1),
                stop: AtomicBool::new(false),
                wake_fd: Mutex::new(-1),
                watcher: Mutex::new(None),
                sample_only,
            }),
            started: false,
        }
    }
}

impl Drop for OfficeDesktopExt {
    fn drop(&mut self) {
        self.state.stop.store(true, Ordering::Relaxed);
        self.state.signal_wake();
        let _ = self.state.watcher.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
}

impl HostExtension for OfficeDesktopExt {
    fn on_start(&mut self, host: HostHandle) {
        if self.started {
            return;
        }
        self.started = true;
        refresh_and_publish(&self.state, &host, false);

        if self.state.sample_only {
            return;
        }

        // Open POSIX wake pipe driven by native macOS FSEvents (0.0% idle CPU).
        let mut fds = [-1i32; 2];
        if unsafe { pipe(fds.as_mut_ptr()) } != 0 {
            return;
        }
        let (read_fd, write_fd) = (fds[0], fds[1]);
        unsafe {
            let _ = fcntl(read_fd, F_SETFD, FD_CLOEXEC);
            let _ = fcntl(write_fd, F_SETFD, FD_CLOEXEC);
            let rflags = fcntl(read_fd, F_GETFL, 0);
            if rflags >= 0 {
                let _ = fcntl(read_fd, F_SETFL, rflags | O_NONBLOCK);
            }
            let wflags = fcntl(write_fd, F_GETFL, 0);
            if wflags >= 0 {
                let _ = fcntl(write_fd, F_SETFL, wflags | O_NONBLOCK);
            }
        }
        *self.state.wake_fd.lock().unwrap_or_else(|e| e.into_inner()) = write_fd;

        let roots = {
            let agents = office_core::enabled_agents();
            let home = office_core::user_home_dir();
            let homes = office_core::discover_homes(home.as_deref(), &agents);
            watch_roots_for_homes(&homes)
        };
        if let Ok(watcher) = OfficeWatcher::start(roots, write_fd) {
            *self.state.watcher.lock().unwrap_or_else(|e| e.into_inner()) = Some(watcher);
        }

        let state = Arc::clone(&self.state);
        thread::Builder::new()
            .name("office-fsevents".to_string())
            .spawn(move || {
                let mut drain = [0u8; 64];
                let mut last_sig = String::new();
                while !state.stop.load(Ordering::Relaxed) {
                    let mut pfd = PollFd {
                        fd: read_fd,
                        events: POLLIN,
                        revents: 0,
                    };
                    let _ = unsafe { poll(&mut pfd, 1, POLL_IDLE_MS) };
                    if state.stop.load(Ordering::Relaxed) {
                        break;
                    }
                    while unsafe { read(read_fd, drain.as_mut_ptr().cast(), drain.len()) } > 0 {}
                    thread::sleep(Duration::from_millis(COALESCE_MS));
                    while unsafe { read(read_fd, drain.as_mut_ptr().cast(), drain.len()) } > 0 {}
                    if state.stop.load(Ordering::Relaxed) {
                        break;
                    }
                    let (meta, sig) = scan_live_and_build(&state, &host);
                    if sig != last_sig {
                        last_sig = sig;
                        host.emit_json("office:update", &meta);
                    }
                }
                let _ = state.watcher.lock().unwrap_or_else(|e| e.into_inner()).take();
                {
                    let mut wguard = state.wake_fd.lock().unwrap_or_else(|e| e.into_inner());
                    let wfd = *wguard;
                    *wguard = -1;
                    if wfd >= 0 {
                        unsafe {
                            let _ = close(wfd);
                        }
                    }
                }
                unsafe {
                    let _ = close(read_fd);
                }
            })
            .ok();
    }

    fn handle_route(
        &self,
        req: &ExtRouteRequest,
        host: &HostHandle,
        responder: RouteResponder,
    ) -> bool {
        match req.path.as_str() {
            "/_ext/status" => {
                let snap = self.state.snapshot.lock().unwrap_or_else(|e| e.into_inner());
                let mut w = JsonWriter::with_capacity(224);
                w.raw("{\"ok\":true,\"source\":");
                w.write_str(snap.source);
                w.raw(",\"rev\":");
                w.write_u64(snap.rev);
                w.raw(",\"waiting\":");
                w.write_u64(snap.waiting as u64);
                w.raw(",\"working\":");
                w.write_u64(snap.working as u64);
                w.raw(",\"blob_url\":");
                match snap.blob_id {
                    Some(b) => w.write_str(&b.to_url()),
                    None => w.raw("null"),
                }
                w.raw(",\"node_process\":false,\"office_core\":true,\"rss_kib\":");
                w.write_u64(ultra_host::os_posix::current_rss_kib().unwrap_or(0));
                w.raw("}");
                responder.respond(
                    ExtRouteResponse::bytes(200, "application/json; charset=utf-8", w.finish().into_bytes())
                        .with_header("Cache-Control", "no-store"),
                );
                true
            }
            "/_ext/conversations" => {
                let raw = Arc::clone(&self.state.conversations_json.lock().unwrap_or_else(|e| e.into_inner()));
                responder.respond(
                    ExtRouteResponse::bytes(200, "application/json; charset=utf-8", raw.to_vec())
                        .with_header("Cache-Control", "no-store"),
                );
                true
            }
            "/_ext/recap" => {
                let year = query_param(req.query.as_deref(), "year")
                    .and_then(|y| y.parse::<i64>().ok())
                    .filter(|&y| (2000..=2099).contains(&y))
                    .unwrap_or(2026);
                let body = if self.state.sample_only {
                    sample_recap_json(year)
                } else {
                    let now_ms = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    build_recap_json(&default_cache_dir(), year, now_ms)
                };
                responder.respond(
                    ExtRouteResponse::bytes(200, "application/json; charset=utf-8", body.into_bytes())
                        .with_header("Cache-Control", "no-store"),
                );
                true
            }
            "/_ext/snapshot" | "/_ext/facts" => {
                let view = query_param(req.query.as_deref(), "view")
                    .filter(|v| matches!(v.as_str(), "live" | "today" | "week" | "month" | "work" | "timelapse"))
                    .unwrap_or_else(|| "live".to_string());
                let range = query_param(req.query.as_deref(), "range")
                    .filter(|r| matches!(r.as_str(), "yesterday" | "week" | "month"))
                    .unwrap_or_else(|| "week".to_string());
                let back = query_param(req.query.as_deref(), "back")
                    .and_then(|b| b.parse::<u32>().ok())
                    .unwrap_or(0)
                    .min(3660);
                let (source, rev, today, waiting, working, bytes, blob_url) = if self.state.sample_only {
                    let snap = self.state.snapshot.lock().unwrap_or_else(|e| e.into_inner());
                    let url = match snap.blob_id {
                        Some(b) => b.to_url(),
                        None => match host
                            .blobs()
                            .insert_shared(Arc::clone(&snap.raw_json), "application/json")
                        {
                            Ok(b) => b.to_url(),
                            Err(e) => {
                                responder.respond(ExtRouteResponse::bytes(
                                    500,
                                    "text/plain; charset=utf-8",
                                    e.to_string().into_bytes(),
                                ));
                                return true;
                            }
                        },
                    };
                    (snap.source, snap.rev, snap.today.clone(), snap.waiting, snap.working, snap.raw_json.len(), url)
                } else {
                    let key = (view.clone(), range.clone(), back);
                    let cached = self
                        .state
                        .view_cache
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .get(&key)
                        .map(|c| (c.source, c.rev, c.today.clone(), c.waiting, c.working, c.raw_json.len(), c.blob_id));
                    if let Some((s, r, tday, w, wk, blen, Some(bid))) = cached {
                        (s, r, tday, w, wk, blen, bid.to_url())
                    } else {
                        let opts = FactsOptions {
                            view,
                            range,
                            back,
                            ..FactsOptions::default()
                        };
                        let live_snap = self.state.last_snap.lock().unwrap_or_else(|e| e.into_inner()).clone();
                        let facts = match live_snap {
                            Some(s) => build_facts_from_snapshot(&opts, &s),
                            None => {
                                let fresh = {
                                    let mut cache = self.state.scanner.lock().unwrap_or_else(|e| e.into_inner());
                                    scan_live_snapshot(&mut cache)
                                };
                                update_open_and_conversations(&self.state, &fresh);
                                let f = build_facts_from_snapshot(&opts, &fresh);
                                *self.state.last_snap.lock().unwrap_or_else(|e| e.into_inner()) = Some(fresh);
                                f
                            }
                        };
                        let tday = facts.today.clone();
                        let raw: Arc<[u8]> = Arc::from(facts.json.into_bytes());
                        let raw_str = String::from_utf8_lossy(&raw);
                        let waiting = json_u64_in_counts(&raw_str, "waiting").unwrap_or(0) as usize;
                        let working = json_u64_in_counts(&raw_str, "busy").unwrap_or(0) as usize;
                        drop(raw_str);
                        let Ok(bid) = host.blobs().insert_shared(Arc::clone(&raw), "application/json") else {
                            responder.respond(ExtRouteResponse::bytes(500, "text/plain", b"blob quota".to_vec()));
                            return true;
                        };
                        let rev = self.state.rev_counter.fetch_add(1, Ordering::Relaxed) + 1;
                        let len = raw.len();
                        let entry = CachedSnapshot {
                            source: "office-core",
                            rev,
                            today: tday.clone(),
                            blob_id: Some(bid),
                            waiting,
                            working,
                            raw_json: raw,
                        };
                        let mut vc = self.state.view_cache.lock().unwrap_or_else(|e| e.into_inner());
                        if !vc.contains_key(&key) && vc.len() >= 8
                            && let Some(evict_key) = vc.keys().next().cloned()
                            && let Some(evicted) = vc.remove(&evict_key)
                            && let Some(ob) = evicted.blob_id
                        {
                            host.blobs().release(ob);
                        }
                        if let Some(old) = vc.insert(key, entry) {
                            if let Some(ob) = old.blob_id {
                                host.blobs().release(ob);
                            }
                        }
                        ("office-core", rev, tday, waiting, working, len, bid.to_url())
                    }
                };
                let mut w = JsonWriter::with_capacity(256);
                w.raw("{\"ok\":true,\"source\":");
                w.write_str(source);
                w.raw(",\"rev\":");
                w.write_u64(rev);
                w.raw(",\"today\":");
                w.write_str(&today);
                w.raw(",\"waiting\":");
                w.write_u64(waiting as u64);
                w.raw(",\"working\":");
                w.write_u64(working as u64);
                w.raw(",\"bytes\":");
                w.write_u64(bytes as u64);
                w.raw(",\"blob_url\":");
                w.write_str(&blob_url);
                w.raw("}");
                responder.respond(
                    ExtRouteResponse::bytes(200, "application/json; charset=utf-8", w.finish().into_bytes())
                        .with_header("Cache-Control", "no-store")
                        .with_header("X-Office-Facts", "theoffice/1"),
                );
                true
            }
            _ => false,
        }
    }

    fn handle_command(
        &mut self,
        id: u64,
        cmd: &str,
        payload: Option<&str>,
        host: &HostHandle,
    ) -> Option<ExtCommandReply> {
        match cmd {
            "ext:ping" => Some(ExtCommandReply::Immediate(Ok(
                r#"{"pong":true,"node":false,"office_core":true}"#.to_string(),
            ))),
            "ext:office_info" => {
                let snap = self.state.snapshot.lock().unwrap_or_else(|e| e.into_inner());
                let rss = ultra_host::os_posix::current_rss_kib().unwrap_or(0);
                let open_recap = std::env::var("THEOFFICE_ULTRA_OPEN_RECAP").as_deref() == Ok("1");
                let mut w = JsonWriter::with_capacity(224);
                w.raw("{\"engine\":\"ultra-host + office-core\",\"node_process\":false,\"source\":");
                w.write_str(snap.source);
                w.raw(",\"rev\":");
                w.write_u64(snap.rev);
                w.raw(",\"blob_url\":");
                match snap.blob_id {
                    Some(b) => w.write_str(&b.to_url()),
                    None => w.raw("null"),
                }
                w.raw(",\"rss_kib\":");
                w.write_u64(rss);
                w.raw(",\"open_recap\":");
                w.write_bool(open_recap);
                w.raw("}");
                Some(ExtCommandReply::Immediate(Ok(w.finish())))
            }
            "ext:refresh" => {
                let state = Arc::clone(&self.state);
                let h_work = host.clone();
                let h_done = host.clone();
                if host
                    .pool()
                    .submit_isolated(
                        move || refresh_and_publish(&state, &h_work, false),
                        move |res| match res {
                            Ok(meta) => h_done.resolve(id, &meta),
                            Err(msg) => h_done.reject(id, "refresh_panic", &msg),
                        },
                    )
                    .is_err()
                {
                    return Some(ExtCommandReply::Immediate(Err((
                        "pool_full".to_string(),
                        "worker queue full".to_string(),
                    ))));
                }
                Some(ExtCommandReply::Deferred)
            }
            "ext:open_conversation" => {
                let key = payload
                    .and_then(parse_json_str)
                    .and_then(|v| {
                        let obj = v.as_object()?;
                        if obj.len() != 1 {
                            return None;
                        }
                        let k = obj.get("key")?.as_str()?;
                        (k.len() == 22 && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
                            .then(|| k.to_string())
                    });
                let Some(key) = key else {
                    return Some(ExtCommandReply::Immediate(Err((
                        "invalid_request".to_string(),
                        "missing desk key".to_string(),
                    ))));
                };
                let target = self
                    .state
                    .open_map
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(&key)
                    .cloned();
                let Some((agent, source_id)) = target else {
                    return Some(ExtCommandReply::Immediate(Ok(
                        r#"{"opened":false,"reason":"unavailable"}"#.to_string(),
                    )));
                };
                let res = open_conversation(agent, &source_id);
                let opened = res == OpenResult::Opened;
                Some(ExtCommandReply::Immediate(Ok(format!(
                    "{{\"opened\":{opened},\"status\":{}}}",
                    res.http_status()
                ))))
            }
            _ => None,
        }
    }

    fn on_close_requested(&mut self, _host: &HostHandle) -> bool {
        self.state.stop.store(true, Ordering::Relaxed);
        self.state.signal_wake();
        true
    }
}

fn sample_snapshot_json() -> String {
    r##"{"spec":"theoffice/1","source":"sample"}"##.to_string()
}

fn sample_recap_json(year: i64) -> String {
    let mut monthly = [0i64; 12];
    for (i, v) in [180, 240, 310, 420, 380, 510, 460, 590, 620, 740, 680, 520].iter().enumerate() {
        monthly[i] = *v;
    }
    let mut hours = [0i64; 24];
    for (i, v) in [10, 4, 0, 0, 0, 0, 12, 48, 120, 260, 340, 290, 210, 380, 440, 490, 410, 280, 180, 140, 110, 90, 60, 25].iter().enumerate() {
        hours[i] = *v;
    }
    let mut daily = String::from("[");
    for d in 0..365 {
        if d > 0 { daily.push(','); }
        let mins = if d % 7 == 6 { 0 } else { 15 + ((d * 17) % 95) };
        daily.push_str(&mins.to_string());
    }
    daily.push(']');
    format!(
        r#"{{"year":{year},"sample":true,"partial":false,"remaining":0,"notes":[],"totals":{{"agent_minutes":5650,"desk_minutes":3920,"sessions":142,"subagents":38,"workflows":6,"prompts":418,"tool_calls":19200,"files_edited":614,"commits":184,"projects":4,"teams":2,"active_days":313}},"agents":[{{"agent":"claude","minutes":2620,"percent":46.4,"sessions":64,"subagents":20}},{{"agent":"codex","minutes":1640,"percent":29.0,"sessions":42,"subagents":12}},{{"agent":"antigravity","minutes":890,"percent":15.8,"sessions":24,"subagents":6}},{{"agent":"gemini","minutes":500,"percent":8.8,"sessions":12,"subagents":0}}],"projects":[{{"name":"island-tour-3d","minutes":2340,"percent":41.4,"sessions":58,"subagents":18,"agents":["claude","codex"],"overlap_days":42}},{{"name":"glyph-atlas-webgpu","minutes":1680,"percent":29.7,"sessions":44,"subagents":14,"agents":["claude","antigravity"],"overlap_days":28}},{{"name":"theoffice-agents","minutes":1120,"percent":19.8,"sessions":28,"subagents":6,"agents":["claude","codex","gemini"],"overlap_days":19}},{{"name":"md2epub","minutes":510,"percent":9.1,"sessions":12,"subagents":0,"agents":["codex"],"overlap_days":0}}],"teams":[],"activities":[{{"kind":"coding","calls":8400,"percent":43.8}},{{"kind":"reading","calls":4600,"percent":24.0}},{{"kind":"terminal","calls":3800,"percent":19.8}},{{"kind":"tests","calls":2400,"percent":12.4}}],"monthly":{monthly:?},"hours":{hours:?},"daily":{daily},"longest_streak":27,"longest_session":null,"longest_prompt":null,"prompts_measured":418,"busiest_day":{{"day":"{year}-10-14","minutes":109}},"busiest_hour":{{"hour":15,"minutes":490}}}}"#
    )
}

fn desk_open_key(salt: &str, d: &LiveDesk) -> String {
    let raw = format!("{salt}\0{}\0{}\0{}", d.agent, d.source_home, d.source_id);
    sha256_hex(raw.as_bytes())[..22].to_string()
}

fn update_open_and_conversations(state: &SharedState, snap: &ScanSnapshot) {
    let mut open_map = HashMap::new();
    let mut grouped: BTreeMap<String, Vec<&LiveDesk>> = BTreeMap::new();
    let mut keys_writer = JsonWriter::with_capacity(256);
    keys_writer.raw("{");
    let mut first_key = true;

    for d in &snap.desks {
        if d.openable {
            let k = desk_open_key(&state.key_salt, d);
            if !first_key {
                keys_writer.raw(",");
            }
            first_key = false;
            keys_writer.write_str(&d.id);
            keys_writer.raw(":");
            keys_writer.write_str(&k);
            let target_agent = d.app.unwrap_or(d.agent);
            open_map.insert(k, (target_agent, d.source_id.clone()));
        }
        grouped.entry(d.project.clone()).or_default().push(d);
    }
    keys_writer.raw("}");

    let mut w = JsonWriter::with_capacity(1024);
    w.raw("{\"keys\":");
    w.raw(&keys_writer.finish());
    w.raw(",\"groups\":[");
    for (gi, (project, mut desks)) in grouped.into_iter().enumerate() {
        desks.sort_by_key(|d| {
            let rank = match desk_class(d, snap.now_ms) {
                "asking" => 0,
                "error" => 1,
                "working" | "thinking" => 2,
                "waiting" => 3,
                _ => 4,
            };
            (rank, d.title.as_str())
        });
        if gi > 0 {
            w.raw(",");
        }
        let gid = &sha256_hex(project.as_bytes())[..12];
        w.raw("{\"id\":");
        w.write_str(gid);
        w.raw(",\"name\":");
        w.write_str(&project);
        w.raw(",\"conversations\":[");
        for (di, d) in desks.iter().enumerate() {
            if di > 0 {
                w.raw(",");
            }
            let st = desk_class(d, snap.now_ms);
            w.raw("{\"id\":");
            w.write_str(&d.id);
            w.raw(",\"key\":");
            if d.openable {
                w.write_str(&desk_open_key(&state.key_salt, d));
            } else {
                w.raw("null");
            }
            w.raw(",\"agent\":");
            w.write_str(d.agent);
            w.raw(",\"account\":");
            w.write_opt_str(d.account.as_deref());
            w.raw(",\"title\":");
            w.write_str(&d.title);
            w.raw(",\"state\":");
            w.write_str(if st == "thinking" { "working" } else if st == "waiting" { "waiting_on_agents" } else { st });
            w.raw(",\"children\":[]}");
        }
        w.raw("]}");
    }
    w.raw("]}");

    *state.open_map.lock().unwrap_or_else(|e| e.into_inner()) = open_map;
    *state.conversations_json.lock().unwrap_or_else(|e| e.into_inner()) = Arc::from(w.finish().into_bytes());
}

fn scan_live_and_build(state: &Arc<SharedState>, host: &HostHandle) -> (String, String) {
    let (source, today, waiting, working, raw_json, sig) = if state.sample_only {
        let sample = sample_snapshot_json();
        ("sample", "2026-10-26".to_string(), 1, 5, Arc::from(sample.into_bytes()), "sample".to_string())
    } else {
        let snap = {
            let mut cache = state.scanner.lock().unwrap_or_else(|e| e.into_inner());
            scan_live_snapshot(&mut cache)
        };
        update_open_and_conversations(state, &snap);
        let opts = FactsOptions {
            view: "live".to_string(),
            ..FactsOptions::default()
        };
        let facts = build_facts_from_snapshot(&opts, &snap);
        *state.last_snap.lock().unwrap_or_else(|e| e.into_inner()) = Some(snap);

        let waiting = json_u64_in_counts(&facts.json, "waiting").unwrap_or(0) as usize;
        let working = json_u64_in_counts(&facts.json, "busy").unwrap_or(0) as usize;
        let sig = facts.revision.clone();
        let tday = facts.today.clone();
        // Invalidate cached non-live views on FSEvents changes so tabs stay fresh.
        let mut vc = state.view_cache.lock().unwrap_or_else(|e| e.into_inner());
        for (_, old) in vc.drain() {
            if let Some(ob) = old.blob_id {
                host.blobs().release(ob);
            }
        }
        ("office-core", tday, waiting, working, Arc::from(facts.json.into_bytes()), sig)
    };

    let new_blob = host
        .blobs()
        .insert_shared(Arc::clone(&raw_json), "application/json")
        .ok();
    let rev = state.rev_counter.fetch_add(1, Ordering::Relaxed) + 1;
    let old_blob = {
        let mut guard = state.snapshot.lock().unwrap_or_else(|e| e.into_inner());
        let prev = guard.blob_id;
        *guard = CachedSnapshot {
            source,
            rev,
            today: today.clone(),
            blob_id: new_blob,
            waiting,
            working,
            raw_json: Arc::clone(&raw_json),
        };
        prev
    };
    if let Some(old) = old_blob {
        host.blobs().release(old);
    }
    let mut mw = JsonWriter::with_capacity(224);
    mw.raw("{\"ok\":true,\"source\":");
    mw.write_str(source);
    mw.raw(",\"rev\":");
    mw.write_u64(rev);
    mw.raw(",\"today\":");
    mw.write_str(&today);
    mw.raw(",\"waiting\":");
    mw.write_u64(waiting as u64);
    mw.raw(",\"working\":");
    mw.write_u64(working as u64);
    mw.raw(",\"bytes\":");
    mw.write_u64(raw_json.len() as u64);
    mw.raw(",\"blob_url\":");
    match new_blob {
        Some(b) => mw.write_str(&b.to_url()),
        None => mw.raw("null"),
    }
    mw.raw("}");
    (mw.finish(), sig)
}

fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    for pair in query?.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == name && !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn json_u64(src: &str, key: &str) -> Option<u64> {
    let rest = find_json_val(src, key)?;
    let n = rest.bytes().take_while(u8::is_ascii_digit).count();
    if n == 0 { None } else { rest[..n].parse().ok() }
}

fn json_u64_in_counts(src: &str, key: &str) -> Option<u64> {
    let scope = find_json_val(src, "counts").unwrap_or(src);
    let end = scope.find('}').map(|i| i + 1).unwrap_or(scope.len());
    json_u64(&scope[..end], key).or_else(|| json_u64(src, key))
}

fn refresh_and_publish(state: &Arc<SharedState>, host: &HostHandle, emit: bool) -> String {
    let (meta, _) = scan_live_and_build(state, host);
    if emit {
        host.emit_json("office:update", &meta);
    }
    meta
}

fn find_json_val<'a>(src: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("\"{key}\"");
    let bytes = src.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'"' {
            let start = i;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(bytes.len());
                } else if bytes[i] == b'"' {
                    i += 1;
                    break;
                } else {
                    i += 1;
                }
            }
            if src.get(start..i) == Some(needle.as_str()) {
                while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                if bytes.get(i) == Some(&b':') {
                    i += 1;
                    while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                        i += 1;
                    }
                    return src.get(i..);
                }
            }
        } else {
            i += 1;
        }
    }
    None
}

fn main() {
    let ext = OfficeDesktopExt::new();
    if let Err(err) = ultra_host::run_with_extension(ext) {
        eprintln!("office-desktop error: {err}");
        std::process::exit(1);
    }
}
