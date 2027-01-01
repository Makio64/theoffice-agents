//! Timelapse requires the original per-session buckets. Serialize those reads on
//! a temporary worker so a cold Month cannot stall Live, /status or the tray.

use super::{
    CACHE_TTL, CachedFacts, FactsSnapshot, HttpReply, MAX_FACTS_CACHE, SHUTDOWN_FLAG, State,
    gzip_level2, parse_json_str, remember_version, send_plain, send_reply, sha256_hex,
};
use std::env;
use std::fs;
use std::io::Read;
use std::net::TcpStream;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, atomic::Ordering};
use std::thread;
use std::time::{Duration, Instant};

const MAX_REQUESTS: usize = 12;
const MAX_BYTES: u64 = 4 * 1024 * 1024;

pub(super) struct Request {
    pub stream: TcpStream,
    pub range: String,
    pub wants_gz: bool,
    pub head_only: bool,
    pub revision: Option<String>,
}

impl Request {
    fn reply(mut self, entry: Option<&CachedFacts>) {
        let Some(entry) = entry else {
            send_plain(&mut self.stream, "", 503, "Unavailable", self.head_only, b"Could not read the replay");
            return;
        };
        let rev = entry.facts.revision.as_str();
        let unchanged = self.revision.as_deref() == Some(rev);
        let mut headers = vec![("X-Office-Facts", "theoffice/1"), ("X-Office-Revision", rev), ("Vary", "Accept-Encoding")];
        let body = if unchanged {
            &[][..]
        } else if self.wants_gz && let Some(gz) = &entry.gzip {
            headers.push(("Content-Encoding", "gzip"));
            gz.as_slice()
        } else {
            entry.facts.json.as_bytes()
        };
        send_reply(&mut self.stream, "", HttpReply {
            status: if unchanged { 204 } else { 200 },
            reason: if unchanged { "No Content" } else { "OK" },
            content_type: "application/json; charset=utf-8",
            head_only: self.head_only,
            extra: &headers,
            body,
        });
    }
}

pub(super) fn serve(shared: &Arc<Mutex<State>>, request: Request) {
    let mut state = shared.lock().unwrap();
    if let Some(hit) = state.facts_cache.iter().find(|e| {
        e.key.0 == "timelapse" && e.key.1 == request.range && e.at.elapsed() < CACHE_TTL
    }) {
        let entry = hit.clone();
        remember_version(&mut state.versions, &entry.facts);
        drop(state);
        request.reply(Some(&entry));
        return;
    }
    if state.replay_requests.len() >= MAX_REQUESTS {
        drop(state);
        request.reply(None);
        return;
    }
    state.replay_requests.push(request);
    if state.replay_requests.len() == 1 {
        // The first request stays queued until the answer is ready. All other
        // windows asking for the same range receive that exact revision.
        let shared = Arc::clone(shared);
        let lib = state.lib_dir.clone();
        if thread::Builder::new().spawn(move || run(shared, lib)).is_err() {
            let request = state.replay_requests.pop().unwrap();
            drop(state);
            request.reply(None);
        }
    }
}

fn run(shared: Arc<Mutex<State>>, lib: Option<PathBuf>) {
    while !SHUTDOWN_FLAG.load(Ordering::Acquire) {
        let range = shared.lock().unwrap().replay_requests[0].range.clone();
        let result = lib.as_deref().and_then(|dir| read(dir, &range));
        let mut state = shared.lock().unwrap();
        if let Some(entry) = &result {
            remember_version(&mut state.versions, &entry.facts);
            state.facts_cache.retain(|old| old.key != entry.key);
            if state.facts_cache.len() >= MAX_FACTS_CACHE {
                state.facts_cache.remove(0);
            }
            state.facts_cache.push(entry.clone());
        }
        let waiting: Vec<_> = state.replay_requests.extract_if(.., |req| req.range == range).collect();
        let done = state.replay_requests.is_empty();
        drop(state);
        for req in waiting {
            req.reply(result.as_ref());
        }
        if done {
            break;
        }
    }
}

// The app can supply an absolute Node path for login items with a stripped PATH.
// Resolve package-manager links, then check ownership of the executable and its
// containing directory. No request can select either the executable or script.
fn trusted(path: &Path, executable: bool) -> bool {
    unsafe extern "C" {
        fn geteuid() -> u32;
    }
    let uid = unsafe { geteuid() };
    let owned = |m: &fs::Metadata| (m.uid() == uid || m.uid() == 0) && m.mode() & 0o022 == 0;
    path.is_absolute()
        && path.parent().and_then(|p| p.symlink_metadata().ok()).is_some_and(|m| m.is_dir() && owned(&m))
        && path.symlink_metadata().is_ok_and(|m| m.is_file() && owned(&m) && (!executable || m.mode() & 0o111 != 0))
}

fn node() -> Option<PathBuf> {
    let path = env::var_os("PATH").unwrap_or_default();
    env::var_os("THEOFFICE_NODE").map(PathBuf::from).into_iter()
        .chain(env::split_paths(&path).map(|d| d.join("node")))
        .filter(|p| p.is_absolute() && p.file_name().is_some_and(|n| n == "node"))
        .filter_map(|p| p.canonicalize().ok())
        .find(|p| trusted(p, true))
}

fn read(lib: &Path, range: &str) -> Option<CachedFacts> {
    let script = lib.join("native-replay.mjs");
    if !trusted(&script, false) {
        return None;
    }
    let mut child = Command::new(node()?)
        .env_remove("NODE_OPTIONS")
        .arg(script).arg(range)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().ok()?;
    let output = child.stdout.take()?;
    let reader = thread::spawn(move || {
        let mut json = String::new();
        let size = output.take(MAX_BYTES + 1).read_to_string(&mut json).ok()?;
        (size <= MAX_BYTES as usize).then_some(json)
    });
    let deadline = Instant::now() + Duration::from_secs(600);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return None,
            Ok(None) if Instant::now() < deadline && !SHUTDOWN_FLAG.load(Ordering::Acquire) => {
                thread::sleep(Duration::from_millis(20));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let json = reader.join().ok()??;
    let data = parse_json_str(&json)?;
    let timeline = data.get("timeline")?;
    if data.get_str("spec") != Some("theoffice/1") || timeline.get_str("kind") != Some(range) {
        return None;
    }
    Some(CachedFacts {
        key: ("timelapse".into(), range.into(), 0),
        cached_gen: 0,
        at: Instant::now(),
        gzip: gzip_level2(json.as_bytes()),
        facts: FactsSnapshot {
            revision: sha256_hex(json.as_bytes())[..16].to_string(),
            view: "timelapse".into(),
            label: timeline.get_str("label")?.to_string(),
            today: data.get("now")?.get_str("local_date")?.to_string(),
            json,
        },
    })
}
