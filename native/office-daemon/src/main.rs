//! Ultra-light native HTTP/1.1 + SSE daemon (`office-daemon`).
//!
//! Targets: <5 MiB RSS, <5 ms startup, ~0.0% idle CPU via blocking `poll()`
//! + macOS FSEvents wake-pipe.
//!
//! Matches the exact loopback security contract (`ACTIONS_VERSION = "6"`,
//! private `dashboard-ready.json`, constant-time token auth, strict
//! `Host`/`Origin` validation, `panelToken` separation).
//!
//! Routes:
//! - `HEAD|GET /` (sets `X-Office-Actions: 6`, serves lean status shell)
//! - `GET /status?token=...` (exact `office-status.mjs` JSON contract)
//! - `GET /snapshot?token=...&view=...&range=...&back=...` (redacted live JSON + `X-Office-Revision` 204)
//! - `GET /events?token=...` (SSE `event: change`, `event: bye`, `: ping`)
//! - `GET /attention?token=...` (owner-only SSE raised-hands feed; 403 for panelToken)
//! - `GET|POST /preferences?token=...` (private `dashboard-preferences.json`)
//! - `POST /shutdown?token=...` (owner + matching `Origin` only)
//! - Also provides `--bench-scan [LIMIT]` to measure parallel bounded-memory
//!   Rust scanning throughput across all 6 agent homes (strictly read-only).

use std::collections::{BTreeMap, HashMap};
use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::io::AsRawFd;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use office_core::crypto::{random_token_b64url, sha256_hex, timing_safe_eq};
use office_core::facts::{
    CommitEntry, FactsOptions, FactsSnapshot, build_facts_with_git_cache, build_recap_json,
    resolve_from_iso,
};
use office_core::format::{local_now, now_ms};
use office_core::git::read_repos_parallel;
use office_core::gzip::{gunzip, gzip_level2};
use office_core::homes::{default_cache_dir, discover_homes, enabled_agents, user_home_dir};
use office_core::json::{JsonWriter, Value, parse_json_str};
use office_core::model::{desk_identity, write_public_desk};
use office_core::opener::open_conversation;
use office_core::ready::{
    ACTIONS_VERSION, forget_ready_record, ready_file_path, write_private_atomic, write_ready_record,
};
use office_core::scanner::{
    LiveScannerCache, ScanSnapshot, list_all_transcript_files, scan_files_parallel, scan_live_snapshot,
};
use office_core::svg_status::{render_status_svg, render_waiting_svg};
use office_core::watch::{OfficeWatcher, watch_roots_for_homes};

mod replay;

const RECAP_ATLAS_GZ: &[u8] = include_bytes!("../recap-atlas.json.gz");
const MAX_VERSIONS: usize = 4;

const CACHE_TTL: Duration = Duration::from_secs(5);
const GIT_TTL: Duration = Duration::from_secs(300);
const PING_EVERY: Duration = Duration::from_secs(25);
const MAX_REQ_HEAD: usize = 16 * 1024;
const MAX_REQ_BODY: usize = 4 * 1024;
const MAX_CLIENTS: usize = 64;

static SHUTDOWN_FLAG: AtomicBool = AtomicBool::new(false);

extern "C" fn handle_signal(_sig: i32) {
    SHUTDOWN_FLAG.store(true, Ordering::SeqCst);
}

#[repr(C)]
struct PollFd {
    fd: i32,
    events: i16,
    revents: i16,
}

const POLLIN: i16 = 0x0001;
const SIGINT: i32 = 2;
const SIGTERM: i32 = 15;
const SIGPIPE: i32 = 13;
const SIG_IGN: usize = 1;

unsafe extern "C" {
    fn pipe(fds: *mut i32) -> i32;
    fn read(fd: i32, buf: *mut std::ffi::c_void, count: usize) -> isize;
    fn write(fd: i32, buf: *const std::ffi::c_void, count: usize) -> isize;
    fn close(fd: i32) -> i32;
    fn poll(fds: *mut PollFd, nfds: u32, timeout_ms: i32) -> i32;
    fn signal(sig: i32, handler: usize) -> usize;
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
}

const F_GETFL: i32 = 3;
const F_SETFL: i32 = 4;
const O_NONBLOCK: i32 = 0x0004;

fn set_nonblock(fd: i32) {
    unsafe {
        let flags = fcntl(fd, F_GETFL);
        if flags >= 0 {
            let _ = fcntl(fd, F_SETFL, flags | O_NONBLOCK);
        }
    }
}

struct Config {
    port: u16,
    shared: bool,
    idle_ms: u64,
    localhost_alias: bool,
    print_ready: bool,
    bench_scan: Option<usize>,
    bench_zst: Option<usize>,
    sqlite_info: bool,
    pref_file: PathBuf,
    ready_file: Option<PathBuf>,
}

fn parse_args() -> Result<Config, String> {
    let mut cfg = Config {
        port: 0,
        shared: false,
        idle_ms: 0,
        localhost_alias: false,
        print_ready: true,
        bench_scan: None,
        bench_zst: None,
        sqlite_info: false,
        pref_file: default_cache_dir().join("dashboard-preferences.json"),
        ready_file: None,
    };
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--port" => {
                i += 1;
                cfg.port = args
                    .get(i)
                    .ok_or("--port requires value")?
                    .parse::<u16>()
                    .map_err(|_| "invalid --port")?;
            }
            "--idle" => {
                i += 1;
                let mins = args
                    .get(i)
                    .ok_or("--idle requires minutes")?
                    .parse::<u64>()
                    .map_err(|_| "invalid --idle")?;
                cfg.idle_ms = mins.saturating_mul(60_000);
            }
            "--shared" => cfg.shared = true,
            "--localhost-alias" => cfg.localhost_alias = true,
            "--print-ready" => cfg.print_ready = true,
            "--no-ready-file" => cfg.ready_file = None,
            "--sqlite-info" => cfg.sqlite_info = true,
            "--bench-scan" => {
                let lim = args
                    .get(i + 1)
                    .and_then(|s| s.parse::<usize>().ok())
                    .inspect(|_| {
                        i += 1;
                    })
                    .unwrap_or(512);
                cfg.bench_scan = Some(lim);
            }
            "--bench-zst" => {
                let lim = args
                    .get(i + 1)
                    .and_then(|s| s.parse::<usize>().ok())
                    .inspect(|_| {
                        i += 1;
                    })
                    .unwrap_or(200);
                cfg.bench_zst = Some(lim);
            }
            "--help" | "-h" => {
                println!("Usage: office-daemon [--port N] [--shared] [--idle MIN] [--localhost-alias] [--bench-scan [N]] [--bench-zst [N]] [--sqlite-info]");
                std::process::exit(0);
            }
            other => return Err(format!("unknown option: {other}")),
        }
        i += 1;
    }
    if cfg.shared {
        cfg.ready_file = Some(ready_file_path());
    }
    Ok(cfg)
}

const PURE_LIB_MODULES: &[&str] = &[
    "activity.mjs", "cast.mjs", "conversation-list.mjs", "format.mjs",
    "live-moments.mjs", "model.mjs", "month-player.mjs", "period.mjs",
    "recap-arcade.mjs", "recap-atlas.mjs", "recap-busiest.mjs", "recap-calendar.mjs", "recap-cards.mjs", "recap-deck.mjs",
    "recap-facts.mjs", "recap-film.mjs", "recap-player.mjs", "recap-poster.mjs", "recap-quiz.mjs",
    "recap-scenes.mjs", "recap-set.mjs", "recap-share.mjs", "recap-stage.mjs", "recap-titles.mjs",
    "recap-touch.mjs", "recap-tracks.mjs", "recap-type.mjs", "recap-year.mjs",
    "svg-beat.mjs", "svg-canvas.mjs", "svg-client.mjs", "svg-console.mjs", "svg-cowork.mjs",
    "svg-drawlist.mjs", "svg-festive.mjs", "svg-kit.mjs", "svg-live.mjs", "svg-loading.mjs",
    "svg-menu.mjs", "svg-month.mjs", "svg-period.mjs", "svg-roof.mjs",
    "svg-street.mjs", "svg-timelapse.mjs", "svg-today.mjs", "svg-week.mjs",
    "svg-work.mjs", "svg.mjs", "timelapse-player.mjs",
];

/// The sound of a year's film, in `sounds/` beside `lib/`; the film is silent without it.
const RECAP_SOUND: &str = "recap-year.aac";

const MAX_FACTS_CACHE: usize = 8;

struct CachedAsset {
    etag: String,
    plain: Vec<u8>,
    gzip: Option<Vec<u8>>,
}

#[derive(Clone)]
struct CachedFacts {
    key: (String, String, u32),
    cached_gen: u64,
    at: Instant,
    facts: FactsSnapshot,
    gzip: Option<Vec<u8>>,
}

fn resolve_lib_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let bin = exe.parent()?;
    [bin.join("../lib"), bin.join("../../plugin/lib")]
        .into_iter()
        .find(|p| p.join("svg.mjs").is_file())
}

const DASHBOARD_CSS: &str = r#":root{color-scheme:dark light;--bg:#191919;--ink:#e9e4d8;--muted:#9c968a;--line:#3b3832;--plate:#2a2722;--accent:#f4ce65}
@media(prefers-color-scheme:light){:root{--bg:#f6f4ee;--ink:#2e2a23;--muted:#776f60;--line:#d8d0c0;--plate:#fffdf8;--accent:#ac7b0d}}
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;background:var(--bg);color:var(--ink)}
body{font:13px/19px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
main{max-width:1148px;margin:0 auto;padding:14px 16px 24px}
.console{display:flex;flex-direction:column}
.deck{position:relative;line-height:0}
.deck>img{display:block;width:100%;height:auto;user-select:none;-webkit-user-select:none;-webkit-user-drag:none;pointer-events:none}
.keys{position:absolute;inset:0}
.keys>button{position:absolute;top:0;bottom:0;margin:0;padding:0;border:0;border-radius:6px;background:transparent;color:transparent;font-size:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
.keys>button:focus-visible{outline:2px solid var(--accent);outline-offset:-3px}
.keys>.name{display:none}
.plain .deck>img{display:none}
.plain .keys{position:static;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:3px 0;line-height:19px}
.plain .keys>button{position:static;color:var(--ink);font-size:13px;background:var(--plate);border:1px solid var(--line);border-radius:4px;padding:4px 10px}
.plain .keys>button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:#241c0d;font-weight:700}
.plain .keys>.name{display:inline;color:var(--muted);padding:0 4px}
.studio{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:8px;justify-content:space-between}
.studio label,.studio button{display:inline-flex;align-items:center;gap:8px;font:600 12px/18px ui-monospace,Menlo,monospace;color:var(--ink);border:1px solid var(--line);border-radius:6px;min-height:32px;padding:3px 9px;background:var(--plate)}
.studio select{cursor:pointer;font:inherit;color:inherit;background:var(--plate);border:none;padding:2px 0}
.studio button{cursor:pointer}
.stage{margin-top:10px}
#art{line-height:0;min-height:120px}
#art>svg,#art canvas{display:block;width:100%;height:auto;max-width:100%;image-rendering:pixelated}
#art [data-conversation]{cursor:pointer;touch-action:manipulation;outline:none}
#art button[data-conversation]:focus-visible{outline:2px solid #ffe899;outline-offset:-2px}
#meta{margin-top:8px;color:var(--muted);font-size:11px;display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#meta .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#8a8478;margin-right:6px;vertical-align:1px}
#meta .dot.on{background:#78c27a}
#stop{margin-left:auto;font:inherit;color:inherit;background:none;border:1px solid var(--line);border-radius:5px;padding:2px 8px;cursor:pointer}
#notice:not(:empty){position:fixed;bottom:14px;left:50%;transform:translateX(-50%);width:max-content;max-width:90vw;padding:7px 12px;border:1px solid var(--accent);border-radius:6px;background:var(--plate);color:var(--ink);box-shadow:0 3px 12px #0004;pointer-events:none}
@media(max-width:480px){main{padding:10px 8px 18px}}"#;

const DASHBOARD_JS: &str = r#"import { renderSvg, renderTimelapse, onBeat } from '/lib/svg.mjs';
import { renderMenu } from '/lib/svg-menu.mjs';
import { renderPeriod } from '/lib/svg-period.mjs';
import { pageName } from '/lib/period.mjs';
import { createCanvasRenderer } from '/lib/svg-canvas.mjs';
import { momentSchedule } from '/lib/live-moments.mjs';
import { conversationStyles, mountConversations } from '/lib/conversation-list.mjs';

const convStyle = document.createElement('style');
convStyle.textContent = conversationStyles;
document.head.append(convStyle);

const VIEWS = [['live','Live','Live','live','1'],['today','Today','Today','today','2'],['week','Week','Week','week','3'],['month','Month','Month','month','4'],['work','What they did','Work','work','5'],['timelapse','Timelapse','Lapse','timelapse','6']];
const LAPSES = [['yesterday','Yesterday','y'],['week','Week','w'],['month','Month','m']];
const UNIT = { today: 'day', week: 'week', month: 'month', work: 'week' };
const MAX_BACK = { today: 3660, week: 520, month: 1200 };
const STEP_WORDS = { older: 'Older (p)', newer: 'Newer (n)', 'leap-older': 'Much older', 'leap-newer': 'Much newer', now: 'Now (c)' };
const byId = id => document.getElementById(id);
const q = new URLSearchParams(location.search);
const token = q.get('token') || '';
const useSvg = q.get('renderer') === 'svg' || location.hash === '#svg';
const st = {
  view: VIEWS.some(([id]) => id === q.get('view')) ? q.get('view') : 'live',
  range: LAPSES.some(([id]) => id === q.get('range')) ? q.get('range') : 'week',
  backs: { today: 0, week: 0, month: 0 },
  quiet: q.get('quiet') === '1',
  zoom: q.get('zoom') === '1',
  theme: ['auto','classic','christmas','nye'].includes(q.get('theme')) ? q.get('theme') : 'auto',
};
const initialBack = Number(q.get('back') || 0);
if (UNIT[st.view] && Number.isInteger(initialBack) && initialBack >= 0) {
  st.backs[st.view === 'work' ? 'week' : st.view] = Math.min(MAX_BACK[st.view === 'work' ? 'week' : st.view], initialBack);
}
const pageKey = () => st.view === 'work' ? 'week' : st.view;
const curBack = () => UNIT[st.view] ? st.backs[pageKey()] : 0;
const apiUrl = (route, params = {}) => {
  const u = new URL(route, location.origin);
  u.searchParams.set('token', token);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  return u;
};

let today = '', live = false, stopped = false, nativeVisible = true, reading = false, es = null;
const isVisible = () => nativeVisible && !document.hidden;
let pressed = null, noticeTimer = 0, lastConsoleW = 0, convOpen = false, opening = false;
let page = null, pending = null, again = false, lastStatusText = '', drawnSvg = '';
const deckCache = new Map(), deckShown = new Map(), DECK_CACHE_MAX = 64;
const art = byId('art'), info = byId('info'), dot = byId('dot'), themeSel = byId('theme');
const canvasRenderer = createCanvasRenderer(momentSchedule());
const scheduleDom = momentSchedule();
const conversations = mountConversations(byId('conversations'), openConversation);
byId('conv-toggle').addEventListener('click', toggleConversations);
byId('recap')?.addEventListener('click', async () => {
  try {
    const m = await import('/lib/recap-player.mjs');
    await m.warm().catch(() => {});
    const now = new Date();
    const yr = today ? Number(today.slice(0, 4)) : now.getFullYear();
    const january = today ? today.slice(5, 7) === '01' : now.getMonth() === 0;
    await m.openRecap({ names: { claude: 'Clawd', codex: 'Dex', gemini: 'Gem', cursor: 'Cur', kimi: 'Kim', grok: 'Grk' }, work: {} }, async (year) => {
      const r = await fetch(apiUrl('/recap', { year }));
      if (!r.ok) throw new Error('recap');
      return r.json();
    }, yr, { first: january ? yr - 1 : yr });
  } catch { notice('Could not open the annual recap.'); }
});
themeSel.value = st.theme;
themeSel.addEventListener('change', e => { st.theme = e.target.value; persist(); redraw(); });

function notice(text, ms = 4200) {
  clearTimeout(noticeTimer);
  byId('notice').textContent = text;
  if (text) noticeTimer = setTimeout(() => { byId('notice').textContent = ''; }, ms);
}
function persist() {
  const body = JSON.stringify({
    view: st.view,
    range: st.range,
    quiet: st.quiet,
    zoom: st.zoom,
    backs: st.backs,
    ...(st.theme === 'auto' ? {} : { theme: st.theme }),
  });
  fetch(apiUrl('/preferences'), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: location.origin }, body, keepalive: true }).catch(() => {});
  const u = apiUrl('/', { view: st.view, range: st.range, back: curBack(), quiet: st.quiet ? '1' : '0' });
  if (st.zoom) u.searchParams.set('zoom', '1');
  if (st.theme !== 'auto') u.searchParams.set('theme', st.theme);
  if (useSvg) u.searchParams.set('renderer', 'svg');
  history.replaceState(null, '', u);
  if (window.parent && window.parent !== window) window.parent.postMessage({ type: 'theoffice:changed' }, '*');
}
function consoleWidth() {
  const w = Math.round(byId('console')?.clientWidth || 0);
  return w >= 320 ? Math.min(2400, w) : 960;
}
function tabKeys() {
  return [
    ...VIEWS.map(([id, label, short, icon]) => ({ id, label, short, icon, ...(id === st.view ? { isOn: true } : {}) })),
    { id: 'quiet', label: 'Quiet', short: 'Quiet', icon: 'quiet', isSwitch: true, ...(st.quiet ? { isOn: true } : {}), ...(st.view === 'live' ? {} : { isHidden: true }) },
    { id: 'zoom', label: 'Zoom', short: 'Zoom', icon: 'zoom', isSwitch: true, ...(st.zoom ? { isOn: true } : {}) },
  ];
}
function lapseKeys() {
  return LAPSES.map(([id, label]) => ({ id, label, short: label, icon: id, ...(id === st.range ? { isOn: true, isRepeatable: true } : {}) }));
}
const hotkeyOf = {
  tabs: id => VIEWS.find(([v]) => v === id)?.[4] ?? ({ quiet: 'q', zoom: 'z' })[id],
  lapse: id => LAPSES.find(([v]) => v === id)?.[2] ?? '',
};
function decks() {
  const strip = UNIT[st.view] && today ? { unit: UNIT[st.view], back: curBack(), today, busy: reading, joined: true } : null;
  const list = [{ id: 'tabs', kind: 'menu', keys: tabKeys(), joined: st.view === 'timelapse' || !!strip }];
  if (st.view === 'timelapse') list.push({ id: 'lapse', kind: 'menu', keys: lapseKeys(), under: true });
  if (strip) list.push({ id: 'strip', kind: 'period', props: strip });
  return list;
}
function keyButton(holder, id) {
  let b = [...holder.children].find(c => c.dataset.id === id);
  if (!b) {
    b = document.createElement('button');
    b.type = 'button'; b.dataset.id = id; b.dataset.deck = holder.id;
    b.addEventListener('pointerdown', e => { if (e.button === 0) { pressed = { deck: holder.id, id }; drawConsole(); } });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(ev, () => { if (pressed) { pressed = null; drawConsole(); } });
    b.addEventListener('click', () => press(holder.id, b.dataset.id, b));
    holder.append(b);
  }
  return b;
}
function prune(holder, seen) {
  for (const ch of [...holder.children]) if (!seen.has(ch.dataset.id)) ch.remove();
}
function stripWords(zone, props) {
  if (STEP_WORDS[zone.id]) return STEP_WORDS[zone.id];
  try { return pageName(props.unit, zone.back, props.today); } catch { return 'Page ' + zone.back; }
}
function cachedDeck(deck, w, held) {
  const spec = deck.kind === 'period' ? ['p', w, held, deck.props] : ['m', w, held, deck.keys, deck.joined === true, deck.under === true];
  const ck = JSON.stringify(spec);
  let entry = deckCache.get(ck);
  if (entry) { deckCache.delete(ck); deckCache.set(ck, entry); return { key: ck, entry }; }
  const row = deck.kind === 'period'
    ? renderPeriod({ ...deck.props, width: w, pressed: held })
    : renderMenu({ keys: deck.keys, width: w, joined: deck.joined === true, under: deck.under === true, pressed: held });
  entry = { src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(row.source), W: row.W, alt: row.alt || '', zones: row.zones };
  deckCache.set(ck, entry);
  if (deckCache.size > DECK_CACHE_MAX) deckCache.delete(deckCache.keys().next().value);
  return { key: ck, entry };
}
function drawConsole() {
  if (stopped) return;
  byId('studio').hidden = st.view !== 'live';
  const shown = decks(), ids = new Set(shown.map(d => d.id));
  for (const id of ['tabs', 'lapse', 'strip']) {
    byId('deck-' + id).hidden = !ids.has(id);
    if (!ids.has(id)) { deckShown.delete(id); byId(id).replaceChildren(); }
  }
  const w = consoleWidth(); lastConsoleW = w;
  for (const deck of shown) {
    const holder = byId(deck.id), img = byId('deck-' + deck.id).querySelector('img');
    const held = pressed?.deck === deck.id ? pressed.id : null;
    const { key: ck, entry } = cachedDeck(deck, w, held);
    const prev = deckShown.get(deck.id);
    if (prev?.key === ck) continue;
    if (img.src !== entry.src) img.src = entry.src;
    const lk = JSON.stringify(deck.kind === 'period' ? ['p', w, deck.props] : ['m', w, deck.keys, deck.joined === true, deck.under === true]);
    deckShown.set(deck.id, { key: ck, lk });
    if (prev?.lk === lk) continue;
    byId('deck-' + deck.id).setAttribute('aria-label', entry.alt);
    const seen = new Set();
    for (const z of entry.zones) {
      seen.add(z.id);
      const b = keyButton(holder, z.id);
      b.style.left = (z.x / entry.W * 100) + '%';
      b.style.width = (z.w / entry.W * 100) + '%';
      const k = deck.keys?.find(x => x.id === z.id);
      const words = deck.kind === 'period' ? stripWords(z, deck.props) : k.label + (hotkeyOf[deck.id]?.(z.id) ? ' (' + hotkeyOf[deck.id](z.id) + ')' : '');
      b.title = words; b.setAttribute('aria-label', words); b.textContent = k ? k.label : words;
      if (k?.isSwitch || k?.isOn) b.setAttribute('aria-pressed', String(k.isOn === true)); else b.removeAttribute('aria-pressed');
      if (deck.kind === 'period') { b.dataset.back = String(z.back); b.dataset.step = String(z.step ?? ''); }
    }
    prune(holder, seen);
  }
}
function press(deck, id, btn) {
  if (deck === 'tabs') {
    if (id === 'quiet') toggleQuiet();
    else if (id === 'zoom') toggleZoom();
    else if (VIEWS.some(([v]) => v === id)) choose(id);
    return;
  }
  if (deck === 'lapse') { chooseRange(id); return; }
  if (deck === 'strip') {
    if (id === 'older') return step(1);
    if (id === 'newer') return step(-1);
    if (id === 'now') return turn(0);
    const n = Number(btn?.dataset.step);
    if (btn?.dataset.step && Number.isFinite(n)) return step(n);
    turn(Number(btn?.dataset.back));
  }
}
// Only keep the selected page in memory. A late response for another tab, range
// or calendar page must never replace the new drawing or its desk links.
function selectPage() {
  pending?.abort();
  pending = page = null;
  again = reading = false;
  persist(); drawConsole(); refresh();
}
function choose(id) {
  if (id === st.view && id !== 'timelapse') return;
  st.view = id;
  if (st.view !== 'live') { conversations.update(); convOpen = false; }
  selectPage();
}
function toggleQuiet() { if (st.view !== 'live') return; st.quiet = !st.quiet; persist(); drawConsole(); redraw(); }
function toggleZoom() { st.zoom = !st.zoom; persist(); drawConsole(); redraw(); }
function chooseRange(id) { st.range = id; selectPage(); }
function step(n) { if (UNIT[st.view]) turn(curBack() + n); }
function turn(n) {
  if (!UNIT[st.view] || !Number.isInteger(n)) return;
  const next = Math.max(0, Math.min(MAX_BACK[pageKey()], n));
  if (next === curBack()) return;
  st.backs[pageKey()] = next; selectPage();
}
function toggleConversations() {
  if (st.view !== 'live') { choose('live'); convOpen = true; conversations.expand(); return; }
  const btn = byId('conversations').querySelector('button.summary');
  if (btn) btn.click();
  convOpen = btn?.getAttribute('aria-expanded') === 'true';
}
async function openConversation(target) {
  if (opening || stopped || st.view !== 'live' || !page) return;
  opening = true;
  notice('Opening conversation…', 1800);
  try {
    const r = await fetch(apiUrl('/conversation'), { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: location.origin }, body: JSON.stringify({ key: target }) });
    if (r.status === 403) notice('Allow Accessibility access in System Settings to open Antigravity chats.', 12000);
    else if (r.status === 409) notice('Expand the project in the sidebar, then try again.', 10000);
    else if (r.status === 410) notice('This desk is no longer available.');
    else if (r.status === 429) notice('Another conversation is opening.');
    else if (r.status !== 204) throw new Error('open');
  } catch { notice('Could not open the conversation.'); }
  finally { opening = false; }
}
art.addEventListener('click', e => {
  const key = e.target?.dataset?.conversation;
  if (!key || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  e.preventDefault();
  if (!(e.detail > 1)) openConversation(key);
});
art.addEventListener('keydown', e => {
  const key = e.target?.dataset?.conversation;
  if (key && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (!e.repeat) openConversation(key); }
});
function playDomMoments() {
  const svg = art.querySelector('svg');
  if (!svg || !isVisible() || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const cues = new Map(), keys = new Set(), helpers = [], now = Date.now() / 1000;
  svg.querySelectorAll('[data-cue]').forEach(a => {
    const k = a.getAttribute('data-cue'); keys.add(k);
    if (!cues.has(k)) cues.set(k, []);
    cues.get(k).push(a);
  });
  svg.querySelectorAll('[data-helpers]').forEach(g => { helpers.push(...g.getAttribute('data-helpers').split(' ')); });
  const starts = scheduleDom(keys, helpers, now);
  cues.forEach((list, k) => {
    if (!starts.has(k)) return;
    const delay = starts.get(k) - now;
    list.forEach(a => {
      const at = delay + Number(a.getAttribute('data-lag'));
      if (at + parseFloat(a.getAttribute('dur')) > 0) { try { a.beginElementAt?.(at); } catch {} }
    });
  });
}
function foot() {
  dot.className = live ? 'dot on' : 'dot';
  info.textContent = stopped ? 'Stopped' : lastStatusText || (live ? 'Live · native Rust' : 'Connecting…');
}
const drawingWidth = () => Math.min(1600, Math.max(480, consoleWidth()));
// Live clocks advance themselves. A token append changes the read time and the
// file mtime, but a working desk's duration is measured from its shift start.
// Keep all timing for hands and idle desks, and the drawing's ten-minute tick.
function liveDrawing(facts, keys) {
  const { now, live, range, generated_at, ...rest } = facts;
  const tick = Math.floor(Date.parse(now.iso) / 600000);
  const desks = live.desks.map(d => d.state === 'working' && d.started_at
    ? { ...d, last_seen: undefined, activity: { ...d.activity, since: undefined } } : d);
  return JSON.stringify([keys, tick, { ...now, iso: undefined, local_time: undefined },
    { ...range, to: undefined }, { ...live, desks }, rest]);
}
function redraw() {
  if (!page || stopped || !isVisible()) return;
  const { facts, keys } = page, width = drawingWidth(), scale = st.zoom ? 2.5 : 2;
  const raw = st.view === 'timelapse'
    ? renderTimelapse(facts, { width, card: true, scale })
    : renderSvg(facts, {
        view: st.view === 'live' ? 'all' : st.view, width, card: true, scale, quiet: st.quiet, theme: st.theme, surface: 'browser', liveClock: true,
        conversation: st.view === 'live' ? (d => keys[d.id] ? { key: keys[d.id], agent: d.entrypoint || d.agent } : undefined) : undefined,
      });
  const beat = onBeat(raw, 'to-', st.view === 'live' ? 440000 : undefined);
  if (beat !== drawnSvg || st.view === 'timelapse') {
    const focused = document.activeElement?.dataset?.conversation;
    if (useSvg || !canvasRenderer.mount(art, beat, { paused: !isVisible() })) {
      canvasRenderer.clear(art);
      art.innerHTML = beat;
      playDomMoments();
    }
    drawnSvg = beat;
    if (focused) {
      const escKey = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(focused) : String(focused).replace(/["\\]/g, '\\$&');
      art.querySelector('[data-conversation="' + escKey + '"]')?.focus({ preventScroll: true });
    }
  }
  page.width = width;
}
async function refresh() {
  if (stopped || !isVisible()) return;
  if (pending) { again = true; return; }
  const controller = new AbortController();
  pending = controller;
  const current = () => pending === controller && !stopped && isVisible();
  const read = (url, rev) => fetch(url, {
    signal: controller.signal,
    headers: rev ? { 'X-Office-Revision': rev } : {},
  });
  if (!page && curBack()) { reading = true; drawConsole(); }
  if (!page && st.view === 'timelapse') { lastStatusText = 'Reading the replay…'; foot(); }
  try {
    // Fetch the first desk links in parallel. Subsequent facts tell us whether
    // those links or any rows in the conversation list have actually changed.
    const isLive = st.view === 'live';
    const [response, initial] = await Promise.all([
      read(apiUrl('/facts', { view: st.view, range: st.range, back: curBack() }), page?.rev),
      isLive && !page?.convRev ? read(apiUrl('/conversations')) : null,
    ]);
    if (!current()) return;
    if (!response.ok) throw new Error('facts');
    const changed = response.status !== 204;
    const linksChanged = isLive && response.headers.get('X-Office-Conversations') !== page?.convRev;
    const [facts, links] = await Promise.all([
      changed ? response.json() : page.facts,
      initial || (linksChanged ? read(apiUrl('/conversations'), page.convRev) : null),
    ]);
    if (links && !links.ok) throw new Error('conversations');
    const meta = links?.status === 200 ? await links.json() : null;
    if (!current()) return;
    if (changed || meta) {
      const keys = meta?.keys ?? page?.keys ?? {};
      const signature = isLive ? liveDrawing(facts, keys) : null;
      const repaint = !isLive || signature !== page?.signature;
      page = {
        facts, keys, signature, width: page?.width,
        rev: response.headers.get('X-Office-Revision') || '',
        convRev: meta ? links.headers.get('X-Office-Revision') : page?.convRev,
      };
      if (meta) conversations.update(meta.groups || []);
      if (typeof facts.now?.local_date === 'string') today = facts.now.local_date;
      if (repaint || drawingWidth() !== page.width) {
        redraw();
        drawConsole();
      }
    } else if (drawingWidth() !== page.width) redraw();
    const replay = st.view === 'timelapse' && facts.timeline;
    const c = facts.live.counts;
    const sessions = replay && replay.desks.length + (replay.more || 0);
    const count = replay ? sessions + (sessions === 1 ? ' session' : ' sessions') : c.desks + ' desks';
    const summary = replay ? replay.label + ' · ' + count : facts.range.label + ' · ' + count + ' · ' + c.busy + ' busy · ' + c.waiting + ' asking';
    document.title = 'The Office · ' + count;
    lastStatusText = summary + ' · ' + (useSvg ? 'svg' : 'canvas') + ' · native Rust';
    foot();
  } catch {
    if (current()) {
      lastStatusText = st.view === 'timelapse' ? 'Could not read the replay. Choose a range to retry.' : 'Could not refresh the office.';
      foot();
    }
  } finally {
    if (pending === controller) {
      pending = null;
      if (reading) { reading = false; drawConsole(); }
      if (again) { again = false; refresh(); }
    }
  }
}
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target?.isContentEditable || ['INPUT','SELECT','TEXTAREA'].includes(e.target?.tagName) || stopped || byId('office-recap')?.open) return;
  const k = String(e.key || '').toLowerCase();
  const n = Number(e.key);
  if (n >= 1 && n <= 6) { e.preventDefault(); choose(VIEWS[n - 1][0]); return; }
  if (k === 'q' && st.view === 'live') { e.preventDefault(); toggleQuiet(); return; }
  if (k === 'z') { e.preventDefault(); toggleZoom(); return; }
  if (k === 'e') { e.preventDefault(); toggleConversations(); return; }
  if (k === 'b' || k === 'escape') {
    if (convOpen) { e.preventDefault(); toggleConversations(); return; }
    if (k === 'b' && st.view !== 'live') { e.preventDefault(); choose('live'); return; }
  }
  if (st.view === 'timelapse') {
    const r = LAPSES.find(l => l[2] === k);
    if (r) { e.preventDefault(); chooseRange(r[0]); }
    return;
  }
  if (UNIT[st.view]) {
    if (k === 'p') { e.preventDefault(); step(1); }
    else if (k === 'n') { e.preventDefault(); step(-1); }
    else if (k === 'c') { e.preventDefault(); turn(0); }
  }
});
function connectEvents() {
  if (stopped || es || typeof EventSource !== 'function' || !isVisible()) return;
  const stream = new EventSource(apiUrl('/events').href);
  es = stream;
  stream.addEventListener('open', () => { if (stream !== es) return; live = true; foot(); });
  stream.addEventListener('error', () => { if (stream !== es) return; live = false; foot(); });
  stream.addEventListener('change', () => { if (stream === es && isVisible() && st.view !== 'timelapse' && !curBack()) refresh(); });
  stream.addEventListener('bye', () => { if (stream !== es) return; stopped = true; live = false; disconnectEvents(); foot(); });
}
function disconnectEvents() {
  if (es) { es.close(); es = null; }
  if (live) { live = false; foot(); }
}
function becameVisible() {
  if (isVisible()) {
    canvasRenderer.resume();
    art.querySelector('svg')?.unpauseAnimations?.();
    connectEvents();
    if (st.view !== 'timelapse' || !page) refresh();
    else if (drawingWidth() !== page.width) redraw();
  } else {
    canvasRenderer.pause();
    art.querySelector('svg')?.pauseAnimations?.();
    disconnectEvents();
  }
}
document.addEventListener('visibilitychange', becameVisible);
window.addEventListener('message', event => {
  if (event.source !== parent || event.data?.type !== 'theoffice:visibility' || typeof event.data.visible !== 'boolean' || nativeVisible === event.data.visible) return;
  nativeVisible = event.data.visible;
  becameVisible();
});
window.addEventListener('pagehide', disconnectEvents);
const stop = byId('stop');
if (stop) stop.addEventListener('click', async () => {
  await fetch(apiUrl('/shutdown'), { method: 'POST', headers: { Origin: location.origin } });
  stopped = true; disconnectEvents(); foot();
});
if (typeof ResizeObserver === 'function') {
  let raf = 0, rsz = 0;
  new ResizeObserver(() => {
    if (consoleWidth() === lastConsoleW) return;
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawConsole(); });
    clearTimeout(rsz);
    rsz = setTimeout(() => { if (page && drawingWidth() !== page.width) redraw(); }, 250);
  }).observe(byId('console'));
}

async function boot() {
  if (!q.has('view')) {
    try {
      const r = await fetch(apiUrl('/preferences'));
      if (r.ok) {
        const p = await r.json();
        if (p && typeof p === 'object') {
          if (VIEWS.some(([id]) => id === p.view)) st.view = p.view;
          if (LAPSES.some(([id]) => id === p.range)) st.range = p.range;
          if (typeof p.quiet === 'boolean' && !q.has('quiet')) st.quiet = p.quiet;
          if (typeof p.zoom === 'boolean' && !q.has('zoom')) st.zoom = p.zoom;
          if (['auto','classic','christmas','nye'].includes(p.theme) && !q.has('theme')) st.theme = p.theme;
          if (p.backs && typeof p.backs === 'object') {
            for (const [u, m] of Object.entries(MAX_BACK)) {
              const v = p.backs[u];
              if (Number.isInteger(v) && v >= 0 && v <= m) st.backs[u] = v;
            }
          }
          themeSel.value = st.theme;
        }
      }
    } catch {}
  }
  document.body.classList.remove('plain');
  drawConsole();
  connectEvents();
  refresh();
}
boot();"#;

fn dashboard_html(nonce: &str, owner: bool) -> String {
    let (recap_btn, stop_btn) = if owner {
        (
            "<button id=\"recap\" type=\"button\">Your Agent Recap</button> ",
            "<button id=\"stop\" type=\"button\">Stop</button>",
        )
    } else {
        ("", "")
    };
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>The Office</title>\
<style>{DASHBOARD_CSS}</style></head><body class=\"plain\"><main>\
<div class=\"console\" id=\"console\" aria-label=\"The Office menu\">\
<div class=\"deck\" id=\"deck-tabs\"><img alt=\"\" aria-hidden=\"true\"><div class=\"keys\" id=\"tabs\" role=\"toolbar\" aria-label=\"Tabs\"></div></div>\
<div class=\"deck\" id=\"deck-lapse\" hidden><img alt=\"\" aria-hidden=\"true\"><div class=\"keys\" id=\"lapse\" role=\"toolbar\" aria-label=\"Timelapse\"></div></div>\
<div class=\"deck\" id=\"deck-strip\" hidden><img alt=\"\" aria-hidden=\"true\"><div class=\"keys\" id=\"strip\" role=\"toolbar\" aria-label=\"Pages\"></div></div></div>\
<div class=\"studio\" id=\"studio\"><label><select id=\"theme\" aria-label=\"Office style\"><option value=\"auto\">Auto season</option><option value=\"classic\">Classic</option><option value=\"christmas\">Christmas</option><option value=\"nye\">New Year's Eve</option></select></label>\
<div>{recap_btn}<button id=\"conv-toggle\" type=\"button\">Conversations (e)</button></div></div>\
<section id=\"conversations\" aria-label=\"Conversations by project\" hidden></section>\
<div class=\"stage\"><div id=\"art\" role=\"img\" aria-label=\"The Office\"></div></div>\
<div id=\"meta\"><span class=\"dot\" id=\"dot\"></span><span id=\"info\">Opening…</span>{stop_btn}</div>\
<div id=\"notice\" role=\"status\" aria-live=\"polite\"></div></main>\
<script type=\"module\" nonce=\"{nonce}\">{DASHBOARD_JS}</script></body></html>"
    )
}

const FRAME_JS: &str = r#"import { renderSvg, onBeat } from '/lib/svg.mjs';
import { createCanvasRenderer } from '/lib/svg-canvas.mjs';
import { momentSchedule } from '/lib/live-moments.mjs';
const q = new URLSearchParams(location.search), token = q.get('token') || '', view = q.get('view') || 'live';
const useSvg = q.get('renderer') === 'svg' || location.hash === '#svg';
const stage = document.getElementById('art');
const canvasRenderer = createCanvasRenderer(momentSchedule());
let rev = '';
function place() {
  const svg = stage.querySelector('svg'), sz = !svg ? canvasRenderer.getSize() : null, el = svg || stage.firstElementChild;
  const box = sz ? { width: sz.w, height: sz.h } : svg?.viewBox?.baseVal;
  if (!el || !box || !box.width || !box.height) return;
  const k = Math.min(window.innerWidth / box.width, window.innerHeight / box.height);
  el.style.width = Math.round(box.width * k) + 'px';
  el.style.height = Math.round(box.height * k) + 'px';
}
async function load() {
  if (document.hidden) return;
  const p = new URLSearchParams({ token, view });
  const r = await fetch('/facts?' + p, { headers: rev ? { 'X-Office-Revision': rev } : {} });
  if (r.status === 204 || !r.ok) return;
  rev = r.headers.get('X-Office-Revision') || '';
  const facts = await r.json();
  const raw = renderSvg(facts, { view: view === 'live' ? 'all' : view, width: Math.max(480, Math.min(2400, window.innerWidth)), skyFill: true, surface: 'browser', liveClock: true });
  const beat = onBeat(raw, 'to-', view === 'live' ? 440000 : undefined);
  if (useSvg || !canvasRenderer.mount(stage, beat, { paused: document.hidden })) {
    canvasRenderer.clear(stage);
    stage.innerHTML = beat;
  }
  place();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { canvasRenderer.pause(); stage.querySelector('svg')?.pauseAnimations?.(); }
  else { canvasRenderer.resume(); stage.querySelector('svg')?.unpauseAnimations?.(); load(); }
});
window.addEventListener('resize', place);
const es = new EventSource('/events?token=' + encodeURIComponent(token));
es.addEventListener('change', load); load();"#;

fn frame_html(nonce: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>The Office Frame</title>\
<style>html,body{{margin:0;height:100%;background:#14120f;display:flex;align-items:center;justify-content:center;overflow:hidden}}#art{{line-height:0}}#art>svg,#art canvas{{display:block;max-width:100vw;max-height:100vh;width:auto;height:auto;image-rendering:pixelated}}</style></head><body>\
<div id=\"art\"></div><script type=\"module\" nonce=\"{nonce}\">{FRAME_JS}</script></body></html>"
    )
}

struct SseClient {
    stream: TcpStream,
    alerts_only: bool,
    last_hands: String,
}

struct GitCacheState {
    entries: HashMap<(String, String), (Instant, Vec<CommitEntry>)>, // (repo_path, from_day)
    inflight: bool,
    dirty: bool,
}

struct State {
    owner_token: String,
    panel_token: Option<String>,
    localhost_alias: bool,
    port: u16,
    pref_file: PathBuf,
    generation: u64,
    last_seen: Instant,
    cached_snap: Option<(Instant, u64, ScanSnapshot, String, String)>, // (at, gen, snap, revision, status_json)
    cached_conversations: Option<(String, String)>, // (revision, public desk keys and grouped rows)
    facts_cache: Vec<CachedFacts>,
    replay_requests: Vec<replay::Request>,
    versions: Vec<(String, String, String)>, // (revision, view, json) bounded ring for /export & /player
    git_cache: Arc<Mutex<GitCacheState>>,
    lib_cache: HashMap<String, CachedAsset>,
    lib_dir: Option<PathBuf>,
    scan_cache: LiveScannerCache,
    desk_keys: HashMap<String, String>,
    open_targets: HashMap<String, (&'static str, String)>,
    opening: bool,
    clients: Vec<SseClient>,
    watcher: Option<OfficeWatcher>,
    wake_write_fd: i32,
    wake_tx: Arc<Mutex<Option<i32>>>,
}

// A cached month can outlive the export history. Keep the version we just
// served available even on a conditional hit, without copying it again.
fn remember_version(versions: &mut Vec<(String, String, String)>, facts: &FactsSnapshot) {
    if !matches!(facts.view.as_str(), "timelapse" | "month") {
        return;
    }
    if let Some(pos) = versions.iter().position(|(rev, _, _)| rev == &facts.revision) {
        versions[pos..].rotate_left(1);
        return;
    }
    if versions.len() >= MAX_VERSIONS {
        versions.remove(0);
    }
    versions.push((facts.revision.clone(), facts.view.clone(), facts.json.clone()));
}

impl State {
    fn allowed_origin(&self, host: &str) -> Option<String> {
        let primary = format!("127.0.0.1:{}", self.port);
        if host.eq_ignore_ascii_case(&primary) {
            return Some(format!("http://{primary}"));
        }
        if self.localhost_alias {
            let alt = format!("localhost:{}", self.port);
            if host.eq_ignore_ascii_case(&alt) {
                return Some(format!("http://{alt}"));
            }
        }
        None
    }

    fn ensure_snapshot(&mut self) -> &(Instant, u64, ScanSnapshot, String, String) {
        let fresh = self
            .cached_snap
            .as_ref()
            .is_some_and(|(at, cached_gen, _, _, _)| *cached_gen == self.generation && at.elapsed() < CACHE_TTL);
        if !fresh {
            let snap = scan_live_snapshot(&mut self.scan_cache);
            let status_json = snap.headcount.to_json();
            // Deterministic revision hash from public status + desks count/states.
            let mut sig = String::with_capacity(256);
            sig.push_str(&status_json);
            for d in &snap.desks {
                sig.push('|');
                sig.push_str(&d.id);
                sig.push(':');
                sig.push_str(d.state);
                sig.push(':');
                sig.push_str(d.activity.kind.as_str());
            }
            let revision = sha256_hex(sig.as_bytes())[..16].to_string();
            // Refresh random capability keys for openable/asking desks.
            let mut next_keys = HashMap::new();
            let mut next_targets = HashMap::new();
            for d in &snap.desks {
                if d.openable || d.state == "asking" {
                    let ident = desk_identity(d);
                    let key = self
                        .desk_keys
                        .remove(&ident)
                        .unwrap_or_else(|| random_token_b64url(16));
                    if d.openable {
                        let agent = d.app.unwrap_or(d.agent);
                        next_targets.insert(key.clone(), (agent, d.source_id.clone()));
                    }
                    next_keys.insert(ident, key);
                }
            }
            self.desk_keys = next_keys;
            self.open_targets = next_targets;
            self.cached_conversations = None;
            self.cached_snap = Some((Instant::now(), self.generation, snap, revision, status_json));
        }
        self.cached_snap.as_ref().unwrap()
    }

    fn hands_json(&mut self) -> Option<String> {
        let _ = self.ensure_snapshot();
        let snap = &self.cached_snap.as_ref()?.2;
        // Match dashboard.mjs:687: keep previous hands instead of sending a bogus all-clear if unreadable.
        if snap.notes.iter().any(|n| n.contains("unreadable")) {
            return None;
        }
        let mut entries: Vec<(String, &'static str, bool)> = Vec::new();
        for d in &snap.desks {
            if d.state != "asking" {
                continue;
            }
            let ident = desk_identity(d);
            let Some(key) = self.desk_keys.get(&ident) else {
                continue;
            };
            let agent = d.app.unwrap_or(d.agent);
            entries.push((key.clone(), agent, d.openable));
        }
        entries.sort_by(|a, b| a.0.cmp(&b.0));
        let mut w = JsonWriter::with_capacity(entries.len() * 64 + 8);
        w.raw("[");
        for (i, (key, agent, openable)) in entries.iter().enumerate() {
            if i > 0 {
                w.raw(",");
            }
            w.raw("{\"key\":");
            w.write_str(key);
            w.raw(",\"agent\":");
            w.write_str(agent);
            w.raw(",\"openable\":");
            w.write_bool(*openable);
            w.raw("}");
        }
        w.raw("]");
        Some(w.finish())
    }

    fn conversations_json(&mut self) -> &(String, String) {
        self.ensure_snapshot();
        if self.cached_conversations.is_none() {
            // The headcount revision misses title and open-target changes.
            // Derive the validator from the exact rows the user can interact with.
            let body = self.conversation_rows();
            let rev = sha256_hex(body.as_bytes())[..16].to_string();
            self.cached_conversations = Some((rev, body));
        }
        self.cached_conversations.as_ref().unwrap()
    }

    fn conversation_rows(&self) -> String {
        let (_, _, snap, _, _) = self.cached_snap.as_ref().unwrap();
        // Map openable desk IDs -> opaque 22-char capability keys (never paths or session IDs).
        let mut w = JsonWriter::with_capacity(snap.desks.len() * 256 + 256);
        w.raw("{\"keys\":{");
        let mut first_key = true;
        for d in &snap.desks {
            if !d.openable {
                continue;
            }
            let ident = desk_identity(d);
            let Some(k) = self.desk_keys.get(&ident) else {
                continue;
            };
            if !first_key {
                w.raw(",");
            }
            first_key = false;
            w.write_str(&d.id);
            w.raw(":");
            w.write_str(k);
        }
        w.raw("},\"groups\":[");

        // Group desks by folder key (or project name), disambiguating duplicate basenames without paths.
        let mut by_folder: BTreeMap<String, (String, Vec<usize>, bool)> = BTreeMap::new();
        for (idx, d) in snap.desks.iter().enumerate() {
            let folder = if d.project_path.is_empty() {
                d.project.clone()
            } else {
                d.project_path.clone()
            };
            let entry = by_folder
                .entry(folder)
                .or_insert_with(|| (if d.project.is_empty() { "Unknown project".to_string() } else { d.project.clone() }, Vec::new(), false));
            if d.state == "asking" {
                entry.2 = true;
            }
            entry.1.push(idx);
        }
        let mut groups: Vec<(String, String, Vec<usize>, bool)> = by_folder
            .into_iter()
            .map(|(folder, (name, idxs, waiting))| (folder, name, idxs, waiting))
            .collect();
        let mut name_counts: HashMap<String, usize> = HashMap::new();
        for (_, name, _, _) in &groups {
            *name_counts.entry(name.clone()).or_default() += 1;
        }
        let mut name_seen: HashMap<String, usize> = HashMap::new();
        for (_, name, _, _) in &mut groups {
            if name_counts.get(name.as_str()).copied().unwrap_or(0) > 1 {
                let n = name_seen.entry(name.clone()).or_default();
                *n += 1;
                *name = format!("{name} · {n}");
            }
        }
        groups.sort_by(|a, b| b.3.cmp(&a.3).then_with(|| a.1.cmp(&b.1)));

        for (gi, (folder, name, mut idxs, _)) in groups.into_iter().enumerate() {
            if gi > 0 {
                w.raw(",");
            }
            idxs.sort_by(|&a, &b| {
                let da = &snap.desks[a];
                let db = &snap.desks[b];
                (db.state == "asking")
                    .cmp(&(da.state == "asking"))
                    .then_with(|| da.title.cmp(&db.title))
                    .then_with(|| da.id.cmp(&db.id))
            });
            let gid = &sha256_hex(folder.as_bytes())[..10];
            w.raw("{\"id\":");
            w.write_str(gid);
            w.raw(",\"name\":");
            w.write_str(&name);
            w.raw(",\"conversations\":[");
            for (ci, di) in idxs.into_iter().enumerate() {
                if ci > 0 {
                    w.raw(",");
                }
                let d = &snap.desks[di];
                let agent = d.app.unwrap_or(d.agent);
                let state = if d.state == "idle"
                    && matches!(d.idle_reason, Some("error" | "stopped" | "break"))
                {
                    d.idle_reason.unwrap()
                } else {
                    d.state
                };
                let ident = desk_identity(d);
                let key = d.openable.then(|| self.desk_keys.get(&ident).map(String::as_str)).flatten();
                w.raw("{\"id\":");
                w.write_str(&d.id);
                w.raw(",\"agent\":");
                w.write_str(agent);
                if let Some(ref acct) = d.account {
                    w.raw(",\"account\":");
                    w.write_str(acct);
                }
                w.raw(",\"title\":");
                w.write_str(if d.title.is_empty() { &name } else { &d.title });
                w.raw(",\"state\":");
                w.write_str(state);
                if let Some(k) = key {
                    w.raw(",\"key\":");
                    w.write_str(k);
                }
                w.raw(",\"children\":[]}");
            }
            w.raw("]}");
        }
        w.raw("]}");
        w.finish()
    }

    fn spawn_git_fetch(&self, from_iso: String, from_day: String, repos: Vec<PathBuf>) {
        if repos.is_empty() || SHUTDOWN_FLAG.load(Ordering::Acquire) {
            return;
        }
        let git_cache = Arc::clone(&self.git_cache);
        {
            let mut gc = git_cache.lock().unwrap();
            if gc.inflight {
                return;
            }
            gc.inflight = true;
        }
        let wake_tx = Arc::clone(&self.wake_tx);
        thread::spawn(move || {
            struct InflightGuard(Arc<Mutex<GitCacheState>>);
            impl Drop for InflightGuard {
                fn drop(&mut self) {
                    if let Ok(mut gc) = self.0.lock() {
                        gc.inflight = false;
                    }
                }
            }
            let _guard = InflightGuard(Arc::clone(&git_cache));
            let results = read_repos_parallel(&repos, &from_iso, 30);
            let now = Instant::now();
            let mut any_new = false;
            {
                let mut gc = git_cache.lock().unwrap();
                gc.entries.retain(|_, (at, _)| at.elapsed() < GIT_TTL);
                for (repo, commits) in results {
                    if !commits.is_empty() {
                        any_new = true;
                    }
                    gc.entries
                        .insert((repo.to_string_lossy().into_owned(), from_day.clone()), (now, commits));
                }
                gc.inflight = false;
                if any_new {
                    gc.dirty = true;
                }
            }
            if any_new && !SHUTDOWN_FLAG.load(Ordering::Acquire) {
                let guard = wake_tx.lock().unwrap();
                if let Some(fd) = *guard {
                    let b = b'g';
                    unsafe {
                        let _ = write(fd, (&b as *const u8).cast(), 1);
                    }
                }
            }
        });
    }

    fn get_or_build_facts(&mut self, view: &str, range: &str, back: u32, wants_gz: bool) -> (String, Vec<u8>, bool) {
        let is_now = back == 0;
        let cur_gen = self.generation;
        if let Some(pos) = self.facts_cache.iter().position(|e| {
            e.key.0 == view
                && e.key.1 == range
                && e.key.2 == back
                && (!is_now || (e.cached_gen == cur_gen && e.at.elapsed() < CACHE_TTL))
        }) {
            let entry = &mut self.facts_cache[pos];
            remember_version(&mut self.versions, &entry.facts);
            if wants_gz && entry.gzip.is_none() {
                entry.gzip = gzip_level2(entry.facts.json.as_bytes());
            }
            if wants_gz && let Some(ref gz) = entry.gzip {
                return (entry.facts.revision.clone(), gz.clone(), true);
            }
            return (entry.facts.revision.clone(), entry.facts.json.as_bytes().to_vec(), false);
        }
        let with_git = std::env::var("THEOFFICE_NO_GIT").as_deref() != Ok("1");
        let opts = FactsOptions {
            view: view.to_string(),
            range: range.to_string(),
            back,
            with_git,
            cache_dir: None,
        };
        let git_cache = Arc::clone(&self.git_cache);
        let built = {
            let (_, _, snap, _, _) = self.ensure_snapshot();
            if with_git {
                let from_iso = resolve_from_iso(&opts, snap);
                let from_day = from_iso.get(..10).unwrap_or("").to_string();
                let cached_map: HashMap<String, Vec<CommitEntry>> = {
                    let mut gc = git_cache.lock().unwrap();
                    gc.entries.retain(|_, (at, _)| at.elapsed() < GIT_TTL);
                    gc.entries
                        .iter()
                        .filter(|((_, d), _)| d == &from_day)
                        .map(|((p, _), (_, c))| (p.clone(), c.clone()))
                        .collect()
                };
                build_facts_with_git_cache(&opts, snap, Some(&cached_map))
            } else {
                build_facts_with_git_cache(&opts, snap, Some(&HashMap::new()))
            }
        };
        if with_git && !built.missing_repos.is_empty() {
            let from_day = built.from_iso.get(..10).unwrap_or("").to_string();
            self.spawn_git_fetch(built.from_iso, from_day, built.missing_repos);
        }
        let facts = built.snapshot;
        let gz = if wants_gz {
            gzip_level2(facts.json.as_bytes())
        } else {
            None
        };
        let rev = facts.revision.clone();
        remember_version(&mut self.versions, &facts);
        let (out_bytes, used_gz) = match gz.as_ref() {
            Some(g) if wants_gz => (g.clone(), true),
            _ => (facts.json.as_bytes().to_vec(), false),
        };
        if self.facts_cache.len() >= MAX_FACTS_CACHE {
            self.facts_cache.remove(0);
        }
        self.facts_cache.push(CachedFacts {
            key: (view.to_string(), range.to_string(), back),
            cached_gen: cur_gen,
            at: Instant::now(),
            facts,
            gzip: gz,
        });
        (rev, out_bytes, used_gz)
    }

    fn load_lib_asset(&mut self, name: &str) -> Option<&CachedAsset> {
        let is_sound = name == RECAP_SOUND;
        if !is_sound && !PURE_LIB_MODULES.contains(&name) {
            return None;
        }
        if !self.lib_cache.contains_key(name) {
            let dir = self.lib_dir.as_ref()?;
            let path = if is_sound { dir.parent()?.join("sounds").join(name) } else { dir.join(name) };
            let meta = std::fs::symlink_metadata(&path).ok()?;
            if !meta.file_type().is_file() || meta.len() > 2 * 1024 * 1024 {
                return None;
            }
            let plain = std::fs::read(&path).ok()?;
            let etag = format!("W/\"{}\"", &sha256_hex(&plain)[..22]);
            let gzip = if is_sound { None } else { gzip_level2(&plain) };
            self.lib_cache.insert(name.to_string(), CachedAsset { etag, plain, gzip });
        }
        self.lib_cache.get(name)
    }

    fn snapshot_json(&mut self) -> (String, String) {
        let _ = self.ensure_snapshot();
        let (_, _, snap, rev, _) = self.cached_snap.as_ref().unwrap();
        let rev = rev.clone();
        let mut w = JsonWriter::with_capacity(snap.desks.len() * 256 + 512);
        w.raw("{\"revision\":");
        w.write_str(&rev);
        w.raw(",\"label\":\"The Office\",\"status\":");
        w.write_str(snap.headcount.text.lines().next().unwrap_or(""));
        w.raw(",\"generatedAt\":");
        w.write_str(&snap.now.iso);
        w.raw(",\"today\":");
        w.write_str(&snap.now.local_date);
        w.raw(",\"counts\":");
        snap.headcount.counts.write_json(&mut w);
        w.raw(",\"live\":{\"desks\":[");
        for (i, d) in snap.desks.iter().enumerate() {
            if i > 0 {
                w.raw(",");
            }
            write_public_desk(&mut w, d);
        }
        w.raw("]}}");
        (rev, w.finish())
    }

    fn ensure_watcher(&mut self) {
        if self.watcher.is_some() || self.clients.is_empty() {
            return;
        }
        let root = user_home_dir();
        let agents = enabled_agents();
        let homes = discover_homes(root.as_deref(), &agents);
        let roots = watch_roots_for_homes(&homes);
        if let Ok(w) = OfficeWatcher::start(roots, self.wake_write_fd) {
            self.watcher = Some(w);
        }
    }

    fn maybe_stop_watcher(&mut self) {
        if self.clients.is_empty()
            && let Some(w) = self.watcher.take()
        {
            w.stop();
        }
    }

    fn broadcast_change(&mut self, why: &str) {
        self.generation += 1;
        if why == "git" {
            self.facts_cache.clear();
        } else {
            self.scan_cache.invalidate_inventory();
            self.facts_cache.retain(|e| e.key.0 == "timelapse" || e.key.2 > 0);
        }
        let frame = format!("event: change\ndata: {{\"why\":\"{why}\"}}\n\n");
        let mut alive = Vec::with_capacity(self.clients.len());
        let has_alerts = why != "git" && self.clients.iter().any(|c| c.alerts_only);
        let hands = if has_alerts { self.hands_json() } else { None };
        for mut client in self.clients.drain(..) {
            let ok = if client.alerts_only {
                match hands.as_deref() {
                    Some(h) if h != client.last_hands => {
                        let msg = format!("data: {h}\n\n");
                        if client.stream.write_all(msg.as_bytes()).is_ok() {
                            client.last_hands = h.to_string();
                            true
                        } else {
                            false
                        }
                    }
                    _ => true,
                }
            } else {
                client.stream.write_all(frame.as_bytes()).is_ok()
            };
            if ok {
                alive.push(client);
            }
        }
        self.clients = alive;
        self.maybe_stop_watcher();
    }

    fn broadcast_ping(&mut self) {
        let mut alive = Vec::with_capacity(self.clients.len());
        for mut client in self.clients.drain(..) {
            if client.stream.write_all(b": ping\n\n").is_ok() {
                alive.push(client);
            }
        }
        self.clients = alive;
        self.maybe_stop_watcher();
    }

    fn broadcast_bye(&mut self) {
        for mut client in self.clients.drain(..) {
            if !client.alerts_only {
                let _ = client.stream.write_all(b"event: bye\ndata: {}\n\n");
            }
            let _ = client.stream.flush();
        }
        self.maybe_stop_watcher();
    }
}

struct HttpReq {
    method: String,
    path: String,
    query: Vec<(String, String)>,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hi = *b.get(i + 1)?;
            let lo = *b.get(i + 2)?;
            let hex = |c: u8| match c {
                b'0'..=b'9' => Some(c - b'0'),
                b'a'..=b'f' => Some(c - b'a' + 10),
                b'A'..=b'F' => Some(c - b'A' + 10),
                _ => None,
            };
            out.push((hex(hi)? << 4) | hex(lo)?);
            i += 3;
        } else if b[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn read_http_request(stream: &mut TcpStream) -> Option<HttpReq> {
    let deadline = Instant::now() + Duration::from_millis(1500);
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let update_read_timeout = |s: &mut TcpStream| -> bool {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        s.set_read_timeout(Some(left.max(Duration::from_millis(10)))).is_ok()
    };
    let mut buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 2048];
    let split = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() >= MAX_REQ_HEAD || !update_read_timeout(stream) {
            return None;
        }
        match stream.read(&mut tmp) {
            Ok(0) => return None,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(_) => return None,
        }
    };
    let head_str = std::str::from_utf8(&buf[..split]).ok()?;
    let mut lines = head_str.split("\r\n");
    let req_line = lines.next()?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_string();
    let raw_target = parts.next()?;
    // Reject absolute-form URI targeting foreign hosts.
    if raw_target.starts_with("http://") || raw_target.starts_with("https://") || !raw_target.starts_with('/') {
        return None;
    }
    let (path_raw, q_raw) = match raw_target.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (raw_target, None),
    };
    let path = percent_decode(path_raw)?;
    let mut query = Vec::new();
    if let Some(q) = q_raw {
        for pair in q.split('&') {
            if pair.is_empty() {
                continue;
            }
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            query.push((percent_decode(k)?, percent_decode(v)?));
        }
    }
    let mut headers = BTreeMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let name = k.trim().to_ascii_lowercase();
            // Reject duplicate security-sensitive headers (RFC 9112).
            if matches!(name.as_str(), "host" | "origin" | "content-length" | "transfer-encoding")
                && headers.contains_key(&name)
            {
                return None;
            }
            headers.insert(name, v.trim().to_string());
        }
    }
    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    // Reject ambiguous requests containing both Transfer-Encoding and Content-Length.
    if is_chunked && headers.contains_key("content-length") {
        return None;
    }
    let body = if is_chunked {
        let mut raw = buf[split + 4..].to_vec();
        let mut decoded = Vec::new();
        let mut i = 0usize;
        loop {
            while !raw[i..].windows(2).any(|w| w == b"\r\n") {
                if raw.len() > MAX_REQ_BODY + 512 || !update_read_timeout(stream) {
                    return None;
                }
                match stream.read(&mut tmp) {
                    Ok(0) => return None,
                    Ok(n) => raw.extend_from_slice(&tmp[..n]),
                    Err(_) => return None,
                }
            }
            let crlf = raw[i..].windows(2).position(|w| w == b"\r\n")?;
            let sz_str = std::str::from_utf8(&raw[i..i + crlf]).ok()?.split(';').next()?.trim();
            let sz = usize::from_str_radix(sz_str, 16).ok()?;
            i += crlf + 2;
            if sz == 0 {
                break;
            }
            if sz > MAX_REQ_BODY || decoded.len().saturating_add(sz) > MAX_REQ_BODY {
                return None;
            }
            let end = i.checked_add(sz)?;
            let next = end.checked_add(2)?;
            while raw.len() < next {
                if raw.len() > MAX_REQ_BODY + 512 || !update_read_timeout(stream) {
                    return None;
                }
                match stream.read(&mut tmp) {
                    Ok(0) => return None,
                    Ok(n) => raw.extend_from_slice(&tmp[..n]),
                    Err(_) => return None,
                }
            }
            if &raw[end..next] != b"\r\n" {
                return None;
            }
            decoded.extend_from_slice(&raw[i..end]);
            i = next;
        }
        decoded
    } else {
        let cl = match headers.get("content-length") {
            Some(s) => s.parse::<usize>().ok()?,
            None => 0,
        };
        if cl > MAX_REQ_BODY {
            return None;
        }
        let mut b = buf[split + 4..].to_vec();
        while b.len() < cl {
            if !update_read_timeout(stream) {
                return None;
            }
            let need = (cl - b.len()).min(tmp.len());
            match stream.read(&mut tmp[..need]) {
                Ok(0) => return None,
                Ok(n) => b.extend_from_slice(&tmp[..n]),
                Err(_) => return None,
            }
        }
        b.truncate(cl);
        b
    };
    Some(HttpReq {
        method,
        path,
        query,
        headers,
        body,
    })
}

struct HttpReply<'a> {
    status: u16,
    reason: &'a str,
    content_type: &'a str,
    extra: &'a [(&'a str, &'a str)],
    head_only: bool,
    body: &'a [u8],
}

fn send_reply(stream: &mut TcpStream, nonce: &str, reply: HttpReply<'_>) {
    let csp = if nonce.is_empty() {
        "default-src 'none'; frame-ancestors 'none'".to_string()
    } else if let Some(rest) = nonce.strip_prefix("raw:") {
        rest.to_string()
    } else {
        format!("default-src 'none'; script-src 'nonce-{nonce}' 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'")
    };
    let mut head = format!(
        "HTTP/1.1 {} {}\r\n\
Content-Type: {}\r\n\
Content-Length: {}\r\n\
Connection: close\r\n\
Cache-Control: no-store\r\n\
Content-Security-Policy: {csp}\r\n\
Referrer-Policy: no-referrer\r\n\
X-Content-Type-Options: nosniff\r\n\
Cross-Origin-Resource-Policy: same-origin\r\n\
X-Office-Native: 1\r\n",
        reply.status,
        reply.reason,
        reply.content_type,
        reply.body.len()
    );
    for (k, v) in reply.extra {
        head.push_str(k);
        head.push_str(": ");
        head.push_str(v);
        head.push_str("\r\n");
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    if !reply.head_only && !reply.body.is_empty() {
        let _ = stream.write_all(reply.body);
    }
    let _ = stream.flush();
}

struct AssetView<'a> {
    content_type: &'a str,
    etag: &'a str,
    plain: &'a [u8],
    gzip: Option<&'a [u8]>,
}

fn send_cached_asset(
    stream: &mut TcpStream,
    nonce: &str,
    inm: Option<&str>,
    wants_gz: bool,
    head_only: bool,
    asset: AssetView<'_>,
) {
    if inm.is_some_and(|v| v == "*" || v.contains(asset.etag.trim_start_matches("W/"))) {
        send_reply(
            stream,
            nonce,
            HttpReply {
                status: 304,
                reason: "Not Modified",
                content_type: asset.content_type,
                extra: &[("ETag", asset.etag), ("Vary", "Accept-Encoding")],
                head_only: true,
                body: &[],
            },
        );
        return;
    }
    let (body, extra): (&[u8], &[(&str, &str)]) = match asset.gzip {
        Some(gz) if wants_gz => (gz, &[("ETag", asset.etag), ("Content-Encoding", "gzip"), ("Vary", "Accept-Encoding")]),
        _ => (asset.plain, &[("ETag", asset.etag), ("Vary", "Accept-Encoding")]),
    };
    send_reply(
        stream,
        nonce,
        HttpReply {
            status: 200,
            reason: "OK",
            content_type: asset.content_type,
            extra,
            head_only,
            body,
        },
    );
}

fn send_plain(stream: &mut TcpStream, nonce: &str, status: u16, reason: &str, head_only: bool, body: &[u8]) {
    send_reply(
        stream,
        nonce,
        HttpReply {
            status,
            reason,
            content_type: "text/plain; charset=utf-8",
            extra: &[],
            head_only,
            body,
        },
    );
}

fn query_single<'a>(query: &'a [(String, String)], key: &str) -> Result<Option<&'a str>, ()> {
    let mut found = None;
    for (k, v) in query {
        if k == key {
            if found.is_some() {
                return Err(());
            }
            found = Some(v.as_str());
        }
    }
    Ok(found)
}

fn validate_preferences(val: &Value) -> Option<String> {
    let obj = val.as_object()?;
    for k in obj.keys() {
        if !matches!(k.as_str(), "view" | "range" | "quiet" | "zoom" | "theme" | "backs") {
            return None;
        }
    }
    let view = obj.get("view")?.as_str()?;
    if !matches!(view, "live" | "today" | "week" | "month" | "work" | "timelapse") {
        return None;
    }
    let range = obj.get("range")?.as_str()?;
    if !matches!(range, "yesterday" | "week" | "month") {
        return None;
    }
    let quiet = obj.get("quiet")?.as_bool()?;
    let zoom = match obj.get("zoom") {
        Some(v) => Some(v.as_bool()?),
        None => None,
    };
    let theme = match obj.get("theme") {
        Some(v) => {
            let t = v.as_str()?;
            if !matches!(t, "auto" | "classic" | "christmas" | "nye") {
                return None;
            }
            Some(t)
        }
        None => None,
    };
    let backs = obj.get("backs")?.as_object()?;
    if backs.len() != 3 {
        return None;
    }
    let bt = backs.get("today")?.as_u64().filter(|&n| n <= 3660)?;
    let bw = backs.get("week")?.as_u64().filter(|&n| n <= 520)?;
    let bm = backs.get("month")?.as_u64().filter(|&n| n <= 1200)?;
    let mut w = JsonWriter::with_capacity(160);
    w.raw("{\"view\":");
    w.write_str(view);
    w.raw(",\"range\":");
    w.write_str(range);
    w.raw(",\"quiet\":");
    w.write_bool(quiet);
    if let Some(t) = theme {
        w.raw(",\"theme\":");
        w.write_str(t);
    }
    if let Some(z) = zoom {
        w.raw(",\"zoom\":");
        w.write_bool(z);
    }
    w.raw(",\"backs\":{\"today\":");
    w.write_u64(bt);
    w.raw(",\"week\":");
    w.write_u64(bw);
    w.raw(",\"month\":");
    w.write_u64(bm);
    w.raw("}}\n");
    Some(w.finish())
}

fn csv_cell(raw: &str) -> String {
    let mut s: String = raw
        .chars()
        .filter(|&c| {
            let cp = c as u32;
            !(cp <= 0x08 || cp == 0x0b || cp == 0x0c || (0x0e..=0x1f).contains(&cp) || cp == 0x7f)
        })
        .collect();
    if s.starts_with(['=', '+', '-', '@', '|', '\t', '\r', '\n']) {
        s.insert(0, '\'');
    }
    if s.contains([',', '"', '\r', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

fn read_validated_preferences(path: &std::path::Path) -> String {
    use std::os::unix::fs::MetadataExt;
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return "null".to_string();
    };
    if !meta.file_type().is_file()
        || meta.len() > 4096
        || meta.uid() != office_core::ready::current_uid()
        || (meta.mode() & 0o077) != 0
    {
        return "null".to_string();
    }
    std::fs::read_to_string(path)
        .ok()
        .and_then(|t| parse_json_str(&t))
        .and_then(|v| validate_preferences(&v))
        .map(|s| s.trim_end().to_string())
        .unwrap_or_else(|| "null".to_string())
}

fn handle_client(mut stream: TcpStream, shared: &Arc<Mutex<State>>) {
    let Some(req) = read_http_request(&mut stream) else {
        return;
    };
    let mut guard = shared.lock().unwrap();
    let state = &mut *guard;
    let nonce = String::new();
    let head_only = req.method == "HEAD";
    let Some(host) = req.headers.get("host") else {
        send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
        return;
    };
    let Some(here) = state.allowed_origin(host) else {
        send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
        return;
    };
    if let Some(origin) = req.headers.get("origin")
        && origin != &here
    {
        send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
        return;
    }

    // Silence browser favicon probes without exposing anything or logging 403 noise.
    if req.path == "/favicon.ico" && matches!(req.method.as_str(), "GET" | "HEAD") {
        send_reply(
            &mut stream,
            &nonce,
            HttpReply {
                status: 204,
                reason: "No Content",
                content_type: "image/x-icon",
                extra: &[],
                head_only: true,
                body: &[],
            },
        );
        return;
    }

    // Serve strictly allowlisted pure zero-Node client ES modules & baked sprite atlas (public, no token).
    if let Some(lib_name) = req.path.strip_prefix("/lib/") {
        if !matches!(req.method.as_str(), "GET" | "HEAD") {
            send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
            return;
        }
        if !req.query.is_empty() || lib_name.contains('/') || lib_name.contains("..") {
            send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
            return;
        }
        let wants_gz = req
            .headers
            .get("accept-encoding")
            .is_some_and(|v| v.to_ascii_lowercase().contains("gzip"));
        let inm = req.headers.get("if-none-match").cloned();
        if lib_name == "recap-atlas.json" {
            let etag = format!("W/\"{}\"", &sha256_hex(RECAP_ATLAS_GZ)[..22]);
            let plain = if wants_gz { None } else { gunzip(RECAP_ATLAS_GZ, 512 * 1024) };
            if !wants_gz && plain.is_none() {
                send_plain(&mut stream, &nonce, 500, "Internal Server Error", head_only, b"Atlas error");
                return;
            }
            send_cached_asset(
                &mut stream,
                &nonce,
                inm.as_deref(),
                wants_gz,
                head_only,
                AssetView {
                    content_type: "application/json; charset=utf-8",
                    etag: &etag,
                    plain: plain.as_deref().unwrap_or(&[]),
                    gzip: Some(RECAP_ATLAS_GZ),
                },
            );
            return;
        }
        let Some(asset) = state.load_lib_asset(lib_name) else {
            send_plain(&mut stream, &nonce, 404, "Not Found", head_only, b"Not found");
            return;
        };
        send_cached_asset(
            &mut stream,
            &nonce,
            inm.as_deref(),
            wants_gz,
            head_only,
            AssetView {
                content_type: if lib_name == RECAP_SOUND { "audio/aac" } else { "text/javascript; charset=utf-8" },
                etag: &asset.etag,
                plain: &asset.plain,
                gzip: asset.gzip.as_deref(),
            },
        );
        return;
    }

    let Ok(Some(given)) = query_single(&req.query, "token") else {
        send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
        return;
    };
    let is_panel = state
        .panel_token
        .as_deref()
        .is_some_and(|pt| timing_safe_eq(given.as_bytes(), pt.as_bytes()));
    let is_owner = timing_safe_eq(given.as_bytes(), state.owner_token.as_bytes());
    if !is_owner && !is_panel {
        send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
        return;
    }

    state.last_seen = Instant::now();

    if is_panel && matches!(req.path.as_str(), "/attention" | "/shutdown" | "/stop" | "/restart" | "/recap" | "/export" | "/player") {
        send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
        return;
    }

    match req.path.as_str() {
        "/" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            let page_nonce = random_token_b64url(18);
            let html = if head_only {
                String::new()
            } else {
                dashboard_html(&page_nonce, !is_panel)
            };
            send_reply(
                &mut stream,
                &page_nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "text/html; charset=utf-8",
                    extra: &[("X-Office-Actions", ACTIONS_VERSION)],
                    head_only,
                    body: html.as_bytes(),
                },
            );
        }
        "/waiting" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            let view = query_single(&req.query, "view").ok().flatten().unwrap_or("week");
            let back = query_single(&req.query, "back")
                .ok()
                .flatten()
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(0);
            let kind = if back > 0 {
                "past"
            } else if view == "today" {
                "today"
            } else if view == "month" {
                "month"
            } else {
                "week"
            };
            let night = state.cached_snap.as_ref().is_some_and(|(_, _, s, _, _)| s.now.is_night);
            let svg = render_waiting_svg(kind, night);
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "image/svg+xml; charset=utf-8",
                    extra: &[],
                    head_only,
                    body: svg.as_bytes(),
                },
            );
        }
        "/recap" => {
            if req.method != "GET" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", false, b"Method not allowed");
                return;
            }
            let year_opt = query_single(&req.query, "year").ok().flatten();
            if req.query.len() != 2 || year_opt.is_none() {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid recap year");
                return;
            }
            let Some(raw) = year_opt else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid recap year");
                return;
            };
            let now = now_ms();
            let max_year = local_now(now).local_date.get(..4).and_then(|s| s.parse::<i64>().ok()).unwrap_or(2026);
            let Ok(year) = raw.parse::<i64>() else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid recap year");
                return;
            };
            if raw.len() != 4 || year < 2000 || year > max_year {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid recap year");
                return;
            }
            let body = build_recap_json(&default_cache_dir(), year, now);
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &[],
                    head_only: false,
                    body: body.as_bytes(),
                },
            );
        }
        "/player" | "/export" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            let is_player = req.path == "/player";
            let allowed_keys: &[&str] = if is_player {
                &["token", "revision"]
            } else {
                &["token", "revision", "part", "format"]
            };
            if req.query.iter().any(|(k, _)| !allowed_keys.contains(&k.as_str())) {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            let Ok(Some(rev)) = query_single(&req.query, "revision") else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid revision");
                return;
            };
            if rev.len() != 16 || !rev.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid revision");
                return;
            }
            let Some((_, saved_view, saved_json)) = state.versions.iter().find(|(r, _, _)| r == rev).cloned() else {
                send_plain(&mut stream, &nonce, 410, "Gone", head_only, b"This drawing is no longer available. Refresh The Office and try again.");
                return;
            };
            let embedded = saved_json
                .replace('<', "\\u003c")
                .replace('>', "\\u003e")
                .replace('&', "\\u0026")
                .replace('\u{2028}', "\\u2028")
                .replace('\u{2029}', "\\u2029");
            let page_nonce = random_token_b64url(18);
            let export_csp = format!(
                "raw:default-src 'none'; script-src 'nonce-{page_nonce}' 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
            );
            if is_player {
                if saved_view != "timelapse" {
                    send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"This drawing has no replay");
                    return;
                }
                let html = format!(
                    "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"generator\" content=\"theoffice\"><title>The Office · Replay</title>\
<style>body{{margin:0;background:#171512;color:#ece2cd;font:13px ui-monospace,Menlo,monospace;padding:16px}}#stage svg{{max-width:100%;height:auto;image-rendering:pixelated}}</style></head><body>\
<div id=\"stage\"></div><script type=\"module\" nonce=\"{page_nonce}\">import {{ renderTimelapse }} from '/lib/svg.mjs';\
const facts={embedded};document.getElementById('stage').innerHTML=renderTimelapse(facts,{{width:960}});</script></body></html>"
                );
                send_reply(
                    &mut stream,
                    &export_csp,
                    HttpReply {
                        status: 200,
                        reason: "OK",
                        content_type: "text/html; charset=utf-8",
                        extra: &[],
                        head_only,
                        body: html.as_bytes(),
                    },
                );
                return;
            }
            let part = query_single(&req.query, "part").ok().flatten().unwrap_or("whole");
            let format = query_single(&req.query, "format").ok().flatten().unwrap_or("html");
            let valid_part = matches!(part, "whole" | "calendar" | "directory" | "stats");
            let valid_fmt = if part == "stats" {
                matches!(format, "html" | "csv" | "json")
            } else {
                matches!(format, "html" | "svg" | "png" | "gif" | "video")
            };
            if !valid_part || !valid_fmt {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid export");
                return;
            }
            if part == "stats" && format == "json" {
                let disp = "attachment; filename=\"theoffice-month-stats.json\"";
                send_reply(
                    &mut stream,
                    &nonce,
                    HttpReply {
                        status: 200,
                        reason: "OK",
                        content_type: "application/json; charset=utf-8",
                        extra: &[("Content-Disposition", disp)],
                        head_only,
                        body: saved_json.as_bytes(),
                    },
                );
                return;
            }
            if part == "stats" && format == "csv" {
                let mut csv = String::from("project,sessions,subagents,agent_minutes,desk_minutes,prompts,tool_calls,files_edited,commits\n");
                if let Some(val) = parse_json_str(&saved_json)
                    && let Some(ps) = val.get("projects").and_then(Value::as_array)
                {
                    for p in ps {
                        let cell = csv_cell(p.get_str("name").unwrap_or(""));
                        let n = |k: &str| p.get(k).and_then(Value::as_i64).unwrap_or(0);
                        csv.push_str(&format!(
                            "{cell},{},{},{},{},{},{},{},{}\n",
                            n("sessions"), n("subagents"), n("agent_minutes"), n("desk_minutes"),
                            n("prompts"), n("tool_calls"), n("files_edited"), n("commits")
                        ));
                    }
                }
                let disp = "attachment; filename=\"theoffice-month-stats.csv\"";
                send_reply(
                    &mut stream,
                    &nonce,
                    HttpReply {
                        status: 200,
                        reason: "OK",
                        content_type: "text/csv; charset=utf-8",
                        extra: &[("Content-Disposition", disp)],
                        head_only,
                        body: csv.as_bytes(),
                    },
                );
                return;
            }
            let view_expr = if saved_view == "live" { "all" } else { saved_view.as_str() };
            let html = format!(
                "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"generator\" content=\"theoffice\"><title>The Office · Export</title>\
<style>body{{margin:0;background:#171512;color:#ece2cd;font:13px ui-monospace,Menlo,monospace;padding:16px}}#stage svg{{max-width:100%;height:auto;image-rendering:pixelated}}</style></head><body>\
<div id=\"stage\"></div><script type=\"module\" nonce=\"{page_nonce}\">import {{ renderSvg, cropRoom }} from '/lib/svg.mjs';\
const facts={embedded},part='{part}',view='{view_expr}';const whole=renderSvg(facts,{{view,width:960,rooms:part!=='whole'&&part!=='stats'}});\
const svg=(part==='calendar'||part==='directory')?(cropRoom(whole,part,'The Office')||whole):whole;\
document.getElementById('stage').innerHTML=svg;</script></body></html>"
            );
            send_reply(
                &mut stream,
                &export_csp,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "text/html; charset=utf-8",
                    extra: &[],
                    head_only,
                    body: html.as_bytes(),
                },
            );
        }
        "/frame" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            let page_nonce = random_token_b64url(18);
            let frame_csp = format!(
                "raw:default-src 'none'; script-src 'nonce-{page_nonce}' 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
            );
            let html = if head_only { String::new() } else { frame_html(&page_nonce) };
            send_reply(
                &mut stream,
                &frame_csp,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "text/html; charset=utf-8",
                    extra: &[],
                    head_only,
                    body: html.as_bytes(),
                },
            );
        }
        "/status" => {
            if req.method != "GET" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            if req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            let json = state.ensure_snapshot().4.clone();
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &[],
                    head_only: false,
                    body: json.as_bytes(),
                },
            );
        }
        "/status.svg" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            if req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            let svg = {
                let (_, _, snap, _, _) = state.ensure_snapshot();
                render_status_svg(&snap.headcount, &snap.now.local_time)
            };
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "image/svg+xml; charset=utf-8",
                    extra: &[],
                    head_only,
                    body: svg.as_bytes(),
                },
            );
        }
        "/history" => {
            if req.method != "GET" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", false, b"Method not allowed");
                return;
            }
            if req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid query");
                return;
            }
            let db_path = default_cache_dir().join("history-v1.sqlite");
            let mut w = JsonWriter::with_capacity(512);
            match office_core::sqlite::HistoryIndex::open_readonly(&db_path) {
                Some(idx) => {
                    let info = idx.info();
                    let latest_win = info.windows.last().cloned().unwrap_or_default();
                    let projects = if latest_win.is_empty() {
                        Vec::new()
                    } else {
                        idx.projects_summary(&latest_win, 12)
                    };
                    w.raw("{\"ok\":true,\"projectsCount\":");
                    w.write_i64(info.project_rows);
                    w.raw(",\"batchesCount\":");
                    w.write_i64(info.batch_rows);
                    w.raw(",\"topProjects\":[");
                    for (i, p) in projects.iter().enumerate() {
                        if i > 0 {
                            w.raw(",");
                        }
                        w.raw("{\"name\":");
                        w.write_str(&p.name);
                        w.raw(",\"agentMs\":");
                        w.write_i64(p.agent_ms);
                        w.raw(",\"prompts\":");
                        w.write_i64(p.prompts);
                        w.raw(",\"tools\":");
                        w.write_i64(p.tools);
                        w.raw(",\"tokIn\":");
                        w.write_i64(p.tok_in);
                        w.raw(",\"tokOut\":");
                        w.write_i64(p.tok_out);
                        w.raw("}");
                    }
                    w.raw("]}");
                }
                None => w.raw("{\"ok\":false,\"projectsCount\":0,\"batchesCount\":0,\"topProjects\":[]}"),
            }
            let body = w.finish();
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &[],
                    head_only: false,
                    body: body.as_bytes(),
                },
            );
        }
        "/facts" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            let Ok(view_opt) = query_single(&req.query, "view") else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            };
            let Ok(range_opt) = query_single(&req.query, "range") else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            };
            let Ok(back_opt) = query_single(&req.query, "back") else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            };
            if req.query.iter().any(|(k, _)| !matches!(k.as_str(), "token" | "view" | "range" | "back" | "quiet" | "zoom" | "width" | "screen" | "smooth" | "theme" | "renderer")) {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            if let Ok(Some(renderer)) = query_single(&req.query, "renderer")
                && !matches!(renderer, "svg" | "canvas")
            {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid renderer");
                return;
            }
            let view = view_opt.unwrap_or("live");
            if !matches!(view, "live" | "today" | "week" | "month" | "work" | "timelapse") {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid view");
                return;
            }
            let range = range_opt.unwrap_or("week");
            if !matches!(range, "yesterday" | "week" | "month") {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid range");
                return;
            }
            let back: u32 = match back_opt {
                None => 0,
                Some(raw) => match raw.parse::<u32>() {
                    Ok(n) => {
                        let max = match view {
                            "month" => 1200,
                            "today" => 3660,
                            "live" | "timelapse" => 0,
                            _ => 520,
                        };
                        if n > max {
                            send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid back");
                            return;
                        }
                        n
                    }
                    Err(_) => {
                        send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid back");
                        return;
                    }
                },
            };
            let wants_gz = req
                .headers
                .get("accept-encoding")
                .is_some_and(|v| v.to_ascii_lowercase().contains("gzip"));
            if view == "timelapse" {
                let request = replay::Request {
                    stream, range: range.to_string(), wants_gz, head_only,
                    revision: req.headers.get("x-office-revision").cloned(),
                };
                drop(guard);
                replay::serve(shared, request);
                return;
            }
            let (rev, body, used_gz) = state.get_or_build_facts(view, range, back, wants_gz);
            let mut extra = vec![("X-Office-Facts", "theoffice/1"), ("X-Office-Revision", rev.as_str())];
            if view == "live" {
                extra.push(("X-Office-Conversations", state.conversations_json().0.as_str()));
            }
            if req.headers.get("x-office-revision").map(String::as_str) == Some(rev.as_str()) {
                send_reply(
                    &mut stream,
                    &nonce,
                    HttpReply {
                        status: 204,
                        reason: "No Content",
                        content_type: "application/json; charset=utf-8",
                        extra: &extra,
                        head_only: true,
                        body: &[],
                    },
                );
                return;
            }
            if used_gz {
                extra.push(("Content-Encoding", "gzip"));
            }
            extra.push(("Vary", "Accept-Encoding"));
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &extra,
                    head_only,
                    body: &body,
                },
            );
        }
        "/conversations" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            if req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            let (rev, body) = state.conversations_json();
            if req.headers.get("x-office-revision").map(String::as_str) == Some(rev.as_str()) {
                send_reply(
                    &mut stream,
                    &nonce,
                    HttpReply {
                        status: 204,
                        reason: "No Content",
                        content_type: "application/json; charset=utf-8",
                        extra: &[("X-Office-Revision", rev)],
                        head_only: true,
                        body: &[],
                    },
                );
                return;
            }
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &[("X-Office-Revision", rev)],
                    head_only,
                    body: body.as_bytes(),
                },
            );
        }
        "/snapshot" => {
            if !matches!(req.method.as_str(), "GET" | "HEAD") {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            let (rev, json) = state.snapshot_json();
            if req.headers.get("x-office-revision").map(String::as_str) == Some(rev.as_str()) {
                send_reply(
                    &mut stream,
                    &nonce,
                    HttpReply {
                        status: 204,
                        reason: "No Content",
                        content_type: "application/json; charset=utf-8",
                        extra: &[],
                        head_only: true,
                        body: &[],
                    },
                );
                return;
            }
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &[],
                    head_only,
                    body: json.as_bytes(),
                },
            );
        }
        "/events" | "/attention" => {
            if req.method != "GET" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", head_only, b"Method not allowed");
                return;
            }
            if req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            if state.clients.len() >= MAX_CLIENTS {
                send_plain(&mut stream, &nonce, 503, "Service Unavailable", false, b"Too many listeners");
                return;
            }
            let alerts_only = req.path == "/attention";
            if alerts_only
                && let Some(sfs) = req.headers.get("sec-fetch-site")
                && !matches!(sfs.as_str(), "same-origin" | "none")
            {
                send_plain(&mut stream, &nonce, 403, "Forbidden", head_only, b"Forbidden");
                return;
            }
            const SSE_HEAD: &[u8] = b"HTTP/1.1 200 OK\r\n\
Content-Type: text/event-stream; charset=utf-8\r\n\
Cache-Control: no-store\r\n\
Connection: keep-alive\r\n\
X-Accel-Buffering: no\r\n\
Referrer-Policy: no-referrer\r\n\
X-Content-Type-Options: nosniff\r\n\
Cross-Origin-Resource-Policy: same-origin\r\n\
X-Office-Native: 1\r\n\r\nretry: 3000\n\n";
            if stream.write_all(SSE_HEAD).is_err() {
                return;
            }
            let mut last_hands = String::new();
            if alerts_only && let Some(hands) = state.hands_json() {
                let msg = format!("data: {hands}\n\n");
                if stream.write_all(msg.as_bytes()).is_err() {
                    return;
                }
                last_hands = hands;
            }
            let _ = stream.flush();
            let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
            state.clients.push(SseClient {
                stream,
                alerts_only,
                last_hands,
            });
            state.ensure_watcher();
        }
        "/preferences" => {
            if req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", head_only, b"Invalid query");
                return;
            }
            if req.method == "GET" {
                let body = read_validated_preferences(&state.pref_file);
                send_reply(
                    &mut stream,
                    &nonce,
                    HttpReply {
                        status: 200,
                        reason: "OK",
                        content_type: "application/json; charset=utf-8",
                        extra: &[],
                        head_only: false,
                        body: body.as_bytes(),
                    },
                );
                return;
            }
            if req.method != "POST" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", false, b"Method not allowed");
                return;
            }
            if req.headers.get("origin").map(String::as_str) != Some(here.as_str()) {
                send_plain(&mut stream, &nonce, 403, "Forbidden", false, b"Forbidden");
                return;
            }
            let Ok(text) = std::str::from_utf8(&req.body) else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid preferences");
                return;
            };
            let Some(encoded) = parse_json_str(text).and_then(|v| validate_preferences(&v)) else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid preferences");
                return;
            };
            if write_private_atomic(&state.pref_file, encoded.as_bytes()).is_err() {
                send_plain(&mut stream, &nonce, 500, "Internal Server Error", false, b"Failed to save preferences");
                return;
            }
            send_reply(
                &mut stream,
                &nonce,
                HttpReply {
                    status: 200,
                    reason: "OK",
                    content_type: "application/json; charset=utf-8",
                    extra: &[],
                    head_only: false,
                    body: encoded.as_bytes(),
                },
            );
        }
        "/conversation" => {
            if req.method != "POST" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", false, b"Method not allowed");
                return;
            }
            if req.headers.get("origin").map(String::as_str) != Some(here.as_str()) {
                send_plain(&mut stream, &nonce, 403, "Forbidden", false, b"Forbidden");
                return;
            }
            let is_json = req
                .headers
                .get("content-type")
                .is_some_and(|ct| ct.to_ascii_lowercase().starts_with("application/json"));
            if !is_json || req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid request");
                return;
            }
            let key = std::str::from_utf8(&req.body)
                .ok()
                .and_then(parse_json_str)
                .and_then(|v| {
                    let obj = v.as_object()?;
                    if obj.len() != 1 {
                        return None;
                    }
                    let k = obj.get("key")?.as_str()?;
                    let ok = k.len() == 22 && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
                    ok.then(|| k.to_string())
                });
            let Some(key) = key else {
                send_plain(&mut stream, &nonce, 400, "Bad Request", false, b"Invalid desk");
                return;
            };
            let _ = state.ensure_snapshot();
            let Some((agent, sid)) = state.open_targets.get(&key).cloned() else {
                send_plain(&mut stream, &nonce, 410, "Gone", false, b"Gone");
                return;
            };
            if state.opening {
                send_plain(&mut stream, &nonce, 429, "Too Many Requests", false, b"Busy");
                return;
            }
            state.opening = true;
            let status = open_conversation(agent, &sid).http_status();
            state.opening = false;
            let reason = match status {
                204 => "No Content",
                403 => "Forbidden",
                409 => "Conflict",
                _ => "Bad Gateway",
            };
            send_plain(&mut stream, &nonce, status, reason, status == 204, b"");
        }
        "/shutdown" => {
            if req.method != "POST" {
                send_plain(&mut stream, &nonce, 405, "Method Not Allowed", false, b"Method not allowed");
                return;
            }
            if req.headers.get("origin").map(String::as_str) != Some(here.as_str()) || req.query.len() != 1 {
                send_plain(&mut stream, &nonce, 403, "Forbidden", false, b"Forbidden");
                return;
            }
            send_plain(&mut stream, &nonce, 200, "OK", false, b"The Office is stopped");
            SHUTDOWN_FLAG.store(true, Ordering::SeqCst);
        }
        _ => {
            send_plain(&mut stream, &nonce, 404, "Not Found", head_only, b"Not found");
        }
    }
}

fn run_bench_scan(limit: usize) {
    let t0 = Instant::now();
    let root = user_home_dir();
    let agents = enabled_agents();
    let homes = discover_homes(root.as_deref(), &agents);
    let mut cache = LiveScannerCache::default();
    let live = scan_live_snapshot(&mut cache);
    let live_ms = t0.elapsed().as_secs_f64() * 1000.0;

    let t1 = Instant::now();
    let files = list_all_transcript_files(&homes, limit);
    let list_ms = t1.elapsed().as_secs_f64() * 1000.0;

    let t2 = Instant::now();
    let stats = scan_files_parallel(&files);
    let scan_ms = t2.elapsed().as_secs_f64() * 1000.0;

    let mut w = JsonWriter::with_capacity(512);
    w.raw("{\"homes\":");
    w.write_u64(homes.len() as u64);
    w.raw(",\"liveDesks\":");
    w.write_u64(live.desks.len() as u64);
    w.raw(",\"liveScanMs\":");
    w.raw(&format!("{live_ms:.2}"));
    w.raw(",\"listMs\":");
    w.raw(&format!("{list_ms:.2}"));
    w.raw(",\"scanMs\":");
    w.raw(&format!("{scan_ms:.2}"));
    w.raw(",\"filesScanned\":");
    w.write_u64(stats.files_scanned as u64);
    w.raw(",\"filesFailed\":");
    w.write_u64(stats.files_failed as u64);
    w.raw(",\"compressedFiles\":");
    w.write_u64(stats.compressed_files as u64);
    w.raw(",\"rawBytes\":");
    w.write_u64(stats.raw_bytes);
    w.raw(",\"decodedBytes\":");
    w.write_u64(stats.decoded_bytes);
    w.raw(",\"lines\":");
    w.write_u64(stats.lines);
    w.raw(",\"abbreviatedLines\":");
    w.write_u64(stats.abbreviated_lines);
    w.raw("}");
    println!("{}", w.finish());
}

fn run_bench_zst(limit: usize) {
    let root = user_home_dir();
    let homes = discover_homes(root.as_deref(), &["codex"]);
    let mut zst_files = Vec::new();
    for home in &homes {
        if let Ok(rd) = std::fs::read_dir(home.dir.join("archived_sessions")) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.extension().and_then(|e| e.to_str()) == Some("zst") {
                    zst_files.push(p);
                    if zst_files.len() >= limit {
                        break;
                    }
                }
            }
        }
    }
    let t0 = Instant::now();
    let stats = scan_files_parallel(&zst_files);
    let ms = t0.elapsed().as_secs_f64() * 1000.0;
    let mb_s = if ms > 0.0 {
        (stats.raw_bytes as f64 / 1e6) / (ms / 1000.0)
    } else {
        0.0
    };
    println!(
        "{{\"files\":{},\"failed\":{},\"rawBytes\":{},\"decodedBytes\":{},\"lines\":{},\"ms\":{ms:.2},\"mbPerSecCompressed\":{mb_s:.1}}}",
        stats.files_scanned, stats.files_failed, stats.raw_bytes, stats.decoded_bytes, stats.lines
    );
}

fn run_sqlite_info() {
    let db_path = default_cache_dir().join("history-v1.sqlite");
    match office_core::sqlite::HistoryIndex::open_readonly(&db_path) {
        Some(idx) => {
            let info = idx.info();
            let mut w = JsonWriter::with_capacity(256);
            w.raw("{\"ok\":true,\"applicationId\":");
            w.write_i64(info.application_id);
            w.raw(",\"projects\":");
            w.write_i64(info.project_rows);
            w.raw(",\"batches\":");
            w.write_i64(info.batch_rows);
            w.raw(",\"windows\":[");
            for (i, win) in info.windows.iter().enumerate() {
                if i > 0 {
                    w.raw(",");
                }
                w.write_str(win);
            }
            w.raw("]}");
            println!("{}", w.finish());
        }
        None => println!("{{\"ok\":false}}"),
    }
}

fn main() {
    let cfg = match parse_args() {
        Ok(c) => c,
        Err(e) => {
            let _ = io::stderr().write_all(format!("office-daemon: {e}\n").as_bytes());
            std::process::exit(1);
        }
    };
    if let Some(limit) = cfg.bench_scan {
        run_bench_scan(limit);
        return;
    }
    if let Some(limit) = cfg.bench_zst {
        run_bench_zst(limit);
        return;
    }
    if cfg.sqlite_info {
        run_sqlite_info();
        return;
    }

    unsafe {
        signal(SIGINT, handle_signal as *const () as usize);
        signal(SIGTERM, handle_signal as *const () as usize);
        signal(SIGPIPE, SIG_IGN);
    }

    let listener = match TcpListener::bind(("127.0.0.1", cfg.port)) {
        Ok(l) => l,
        Err(e) => {
            let _ = io::stderr().write_all(format!("office-daemon: bind failed: {e}\n").as_bytes());
            std::process::exit(1);
        }
    };
    let port = match listener.local_addr() {
        Ok(addr) => addr.port(),
        Err(e) => {
            let _ = io::stderr().write_all(format!("office-daemon: local_addr failed: {e}\n").as_bytes());
            std::process::exit(1);
        }
    };
    set_nonblock(listener.as_raw_fd());

    let mut fds = [0i32; 2];
    if unsafe { pipe(fds.as_mut_ptr()) } != 0 {
        std::process::exit(1);
    }
    let wake_read_fd = fds[0];
    let wake_write_fd = fds[1];
    set_nonblock(wake_read_fd);
    set_nonblock(wake_write_fd);

    let owner_token = random_token_b64url(24);
    let panel_token = cfg.shared.then(|| random_token_b64url(24));
    let pid = std::process::id();

    if let Some(ref file) = cfg.ready_file {
        let pt = panel_token.as_deref().unwrap_or("");
        if let Err(e) = write_ready_record(file, port, pid, &owner_token, pt) {
            let _ = io::stderr().write_all(format!("office-daemon: ready file failed: {e}\n").as_bytes());
            std::process::exit(1);
        }
    }

    let url = format!("http://127.0.0.1:{port}/?token={owner_token}");
    if cfg.print_ready {
        let mut out = io::stdout().lock();
        let _ = writeln!(out, "{url}");
        let _ = out.flush();
    }

    let git_cache = Arc::new(Mutex::new(GitCacheState {
        entries: HashMap::new(),
        inflight: false,
        dirty: false,
    }));
    let wake_tx = Arc::new(Mutex::new(Some(wake_write_fd)));

    let shared_state = Arc::new(Mutex::new(State {
        owner_token,
        panel_token,
        localhost_alias: cfg.localhost_alias,
        port,
        pref_file: cfg.pref_file,
        generation: 0,
        last_seen: Instant::now(),
        cached_snap: None,
        cached_conversations: None,
        facts_cache: Vec::new(),
        replay_requests: Vec::new(),
        versions: Vec::new(),
        git_cache,
        lib_cache: HashMap::new(),
        lib_dir: resolve_lib_dir(),
        scan_cache: LiveScannerCache::default(),
        desk_keys: HashMap::new(),
        open_targets: HashMap::new(),
        opening: false,
        clients: Vec::new(),
        watcher: None,
        wake_write_fd,
        wake_tx: Arc::clone(&wake_tx),
    }));

    let mut last_ping = Instant::now();
    let mut drain = [0u8; 256];
    let _ = now_ms();

    while !SHUTDOWN_FLAG.load(Ordering::Acquire) {
        let timeout_ms = {
            let st = shared_state.lock().unwrap();
            if !st.clients.is_empty() {
                let left = PING_EVERY.saturating_sub(last_ping.elapsed());
                left.as_millis().clamp(100, 25_000) as i32
            } else if cfg.idle_ms > 0 {
                let elapsed = st.last_seen.elapsed().as_millis() as u64;
                if elapsed >= cfg.idle_ms {
                    break;
                }
                (cfg.idle_ms - elapsed).min(1_000) as i32
            } else {
                // Check shutdown signal once per second with negligible wakeup cost.
                1_000
            }
        };

        let mut pollfds = [
            PollFd {
                fd: listener.as_raw_fd(),
                events: POLLIN,
                revents: 0,
            },
            PollFd {
                fd: wake_read_fd,
                events: POLLIN,
                revents: 0,
            },
        ];
        let rc = unsafe { poll(pollfds.as_mut_ptr(), 2, timeout_ms) };
        if SHUTDOWN_FLAG.load(Ordering::Acquire) {
            break;
        }
        if rc > 0 {
            if (pollfds[0].revents & POLLIN) != 0 {
                while let Ok((stream, _)) = listener.accept() {
                    let _ = stream.set_nonblocking(false);
                    let _ = stream.set_nodelay(true);
                    handle_client(stream, &shared_state);
                    if SHUTDOWN_FLAG.load(Ordering::Acquire) {
                        break;
                    }
                }
            }
            if (pollfds[1].revents & POLLIN) != 0 {
                let mut saw_git = false;
                let mut saw_fs = false;
                loop {
                    let n = unsafe { read(wake_read_fd, drain.as_mut_ptr().cast(), drain.len()) };
                    if n <= 0 {
                        break;
                    }
                    for &b in &drain[..n as usize] {
                        if b == b'g' {
                            saw_git = true;
                        } else {
                            saw_fs = true;
                        }
                    }
                }
                let mut st = shared_state.lock().unwrap();
                let git_dirty = {
                    let mut gc = st.git_cache.lock().unwrap();
                    let d = gc.dirty;
                    gc.dirty = false;
                    d
                };
                if saw_fs {
                    st.broadcast_change("state");
                } else if saw_git || git_dirty {
                    st.broadcast_change("git");
                }
            }
        }
        if last_ping.elapsed() >= PING_EVERY {
            last_ping = Instant::now();
            let mut st = shared_state.lock().unwrap();
            if !st.clients.is_empty() {
                st.broadcast_ping();
            }
        }
    }

    {
        let mut st = shared_state.lock().unwrap();
        st.broadcast_bye();
    }
    if let Some(ref file) = cfg.ready_file {
        forget_ready_record(file, pid);
    }
    {
        let mut guard = wake_tx.lock().unwrap();
        if let Some(wfd) = guard.take() {
            unsafe {
                close(wfd);
            }
        }
    }
    unsafe {
        close(wake_read_fd);
    }
    thread::yield_now();
}
