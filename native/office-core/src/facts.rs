//! Full `theoffice/1` `facts` builder matching `plugin/lib/collect.mjs` & `model.mjs`.
//!
//! Combines:
//! - Live desks from all 6 coding agents (`scan_live_snapshot`)
//! - Historical project rollups from `history-v1.sqlite` (when `sqlite` enabled)
//! - Optional bounded parallel `git log` commits (`with_git`)
//! - Per-session checkpoints for embedded Timelapse views
//!
//! Strictly read-only on agent homes; zero secret/transcript leakage.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use crate::activity::KINDS;
use crate::crypto::sha256_hex;
use crate::format::{civil_from_days, clip, days_from_civil, iso_ms, redact, safe_text};
pub use crate::git::CommitEntry;
use crate::git::read_repos_parallel;
use crate::homes::default_cache_dir;
use crate::json::{JsonWriter, Value, parse_json_str};
use crate::model::LiveDesk;
use crate::scanner::{LiveScannerCache, ScanSnapshot, scan_live_snapshot};

const DOW: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PROJECT_CAP: usize = 40;

#[derive(Debug, Clone)]
pub struct FactsOptions {
    pub view: String,   // "live" | "today" | "week" | "month" | "work" | "timelapse"
    pub range: String,  // "yesterday" | "week" | "month"
    pub back: u32,
    pub with_git: bool,
    pub cache_dir: Option<PathBuf>,
}

impl Default for FactsOptions {
    fn default() -> Self {
        Self {
            view: "live".to_string(),
            range: "week".to_string(),
            back: 0,
            with_git: std::env::var("THEOFFICE_NO_GIT").as_deref() != Ok("1"),
            cache_dir: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct FactsSnapshot {
    pub revision: String,
    pub json: String,
    pub view: String,
    pub label: String,
    pub today: String,
}

#[derive(Debug, Clone, Default)]
struct DayAgg {
    minutes: i64,
    desk_minutes: i64,
    sessions: i64,
    subagents: i64,
    workflows: i64,
    prompts: i64,
    commits: i64,
}

#[derive(Debug, Clone, Default)]
struct LiveCounts {
    desks: i64,
    busy: i64,
    idle: i64,
    waiting: i64,
    interns: i64,
    meetings: i64,
}

#[derive(Debug, Clone, Default)]
struct ProjectFacts {
    name: String,
    path: String,
    worktrees: Vec<String>,
    live: LiveCounts,
    sessions: i64,
    subagents: i64,
    workflows: i64,
    desk_minutes: i64,
    agent_minutes: i64,
    prompts: i64,
    tool_calls: i64,
    files_edited: i64,
    commits: i64,
    additions: i64,
    deletions: i64,
    activity: [i64; 10],
    intern_types: BTreeMap<String, i64>,
    models: BTreeMap<String, i64>,
    agents: BTreeMap<String, i64>,
    per_day: BTreeMap<String, DayAgg>,
    per_hour: [i64; 24],
    titles: Vec<String>,
    top_commits: Vec<(String, String, String)>, // (sha, subject, iso)
}

fn day_label_ymd(ymd: &str) -> String {
    let parts: Vec<i64> = ymd.split('-').filter_map(|p| p.parse().ok()).collect();
    if parts.len() != 3 {
        return ymd.to_string();
    }
    let days = days_from_civil(parts[0], parts[1] as u32, parts[2] as u32);
    // 1970-01-01 was Thursday (4).
    let wday = (days + 4).rem_euclid(7) as usize;
    let mon = (parts[1].clamp(1, 12) - 1) as usize;
    format!("{} {} {}", DOW[wday], parts[2], MON[mon])
}

fn add_days_ymd(ymd: &str, delta: i64) -> String {
    let parts: Vec<i64> = ymd.split('-').filter_map(|p| p.parse().ok()).collect();
    if parts.len() != 3 {
        return ymd.to_string();
    }
    let z = days_from_civil(parts[0], parts[1] as u32, parts[2] as u32) + delta;
    let (y, m, d) = civil_from_days(z);
    format!("{y:04}-{m:02}-{d:02}")
}

const MON_LONG: [&str; 12] = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
];
const MAX_CACHE_JSON: u64 = 32 * 1024 * 1024;

fn parse_ymd(ymd: &str) -> Option<(i64, u32, u32)> {
    let mut it = ymd.split('-');
    let y: i64 = it.next()?.parse().ok()?;
    let m: u32 = it.next()?.parse().ok()?;
    let d: u32 = it.next()?.parse().ok()?;
    (it.next().is_none() && (1..=12).contains(&m) && (1..=31).contains(&d)).then_some((y, m, d))
}

fn monday_of_ymd(ymd: &str) -> String {
    let Some((y, m, d)) = parse_ymd(ymd) else {
        return ymd.to_string();
    };
    let days = days_from_civil(y, m, d);
    // 1970-01-01 was Thursday (dow=4 in Sun=0..Sat=6). Monday offset = (dow + 6) % 7.
    let dow = (days + 4).rem_euclid(7);
    let back = (dow + 6).rem_euclid(7);
    let (my, mm, md) = civil_from_days(days - back);
    format!("{my:04}-{mm:02}-{md:02}")
}

fn month_first_last(y: i64, m_1based: i64) -> (i64, u32, u32) {
    let total_m = y * 12 + (m_1based - 1);
    let ny = total_m.div_euclid(12);
    let nm = (total_m.rem_euclid(12) + 1) as u32;
    let next_m = total_m + 1;
    let nny = next_m.div_euclid(12);
    let nnm = (next_m.rem_euclid(12) + 1) as u32;
    let len = (days_from_civil(nny, nnm, 1) - days_from_civil(ny, nm, 1)) as u32;
    (ny, nm, len)
}

fn resolve_range(opts: &FactsOptions, snap: &ScanSnapshot) -> (String, String, String, Vec<String>, String) {
    let today = &snap.now.local_date;
    // Match JS collect.mjs: `live` ("all") uses `week` as its range kind.
    let kind = if opts.view == "timelapse" {
        opts.range.as_str()
    } else if matches!(opts.view.as_str(), "today" | "month") {
        opts.view.as_str()
    } else {
        "week"
    };
    let n = opts.back as i64;
    // Page labels (period.mjs) include the year outside the current year.
    let page_day = |day: &str| {
        let label = day_label_ymd(day);
        if n > 0 && day.get(..4) != today.get(..4) {
            format!("{label} {}", day.get(..4).unwrap_or(""))
        } else {
            label
        }
    };
    let mut days = Vec::new();
    let label = match kind {
        "yesterday" => {
            let d = add_days_ymd(today, -1);
            let l = day_label_ymd(&d);
            days.push(d);
            l
        }
        "today" => {
            let d = add_days_ymd(today, -n);
            let l = page_day(&d);
            days.push(d);
            l
        }
        "month" => {
            if opts.view == "timelapse" {
                // Timelapse month replays the last 30 days ending today, matching collect.mjs resolveRange({ lapse: true }).
                for i in (0..30).rev() {
                    days.push(add_days_ymd(today, -i));
                }
                format!("{} → {}", day_label_ymd(&days[0]), day_label_ymd(days.last().map(String::as_str).unwrap_or("")))
            } else {
                let (ty, tm, _) = parse_ymd(today).unwrap_or((2026, 1, 1));
                if n == 0 {
                    // Page 0 runs from the 1st of last month through today (29..62 days), matching period.mjs.
                    let (sy, sm, _) = month_first_last(ty, tm as i64 - 1);
                    let start = days_from_civil(sy, sm, 1);
                    let end = days_from_civil(ty, tm, parse_ymd(today).map(|p| p.2).unwrap_or(1));
                    for z in start..=end {
                        let (y, m, d) = civil_from_days(z);
                        days.push(format!("{y:04}-{m:02}-{d:02}"));
                    }
                    format!("{} → {}", day_label_ymd(&days[0]), day_label_ymd(days.last().map(String::as_str).unwrap_or("")))
                } else {
                    let (my, mm, len) = month_first_last(ty, tm as i64 - n);
                    for d in 1..=len {
                        days.push(format!("{my:04}-{mm:02}-{d:02}"));
                    }
                    format!("{} {my}", MON_LONG[(mm - 1) as usize])
                }
            }
        }
        _ => {
            // Week: page 0 is last 7 days ending today; page N >= 1 is Monday-to-Sunday N weeks ago.
            let start = if n == 0 {
                add_days_ymd(today, -6)
            } else {
                add_days_ymd(&monday_of_ymd(today), -7 * n)
            };
            for i in 0..7 {
                days.push(add_days_ymd(&start, i));
            }
            format!("{} → {}", page_day(&days[0]), page_day(&days[6]))
        }
    };
    let from_ms = parse_ymd(&days[0])
        .map(|(y, m, d)| days_from_civil(y, m, d) * 86_400_000)
        .unwrap_or(snap.now_ms - (days.len() as i64) * 86_400_000);
    let to_ms = snap.now_ms;
    (kind.to_string(), iso_ms(from_ms), iso_ms(to_ms), days, label)
}

fn kind_index(k: &str) -> Option<usize> {
    KINDS.iter().position(|&x| x == k)
}

fn read_cache_json_safe(path: &Path) -> Option<Value> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.file_type().is_file() || meta.len() > MAX_CACHE_JSON {
        return None;
    }
    let text = std::fs::read_to_string(path).ok()?;
    parse_json_str(&text)
}

fn cache_json_files(cache_dir: &Path, include_older: bool) -> Vec<PathBuf> {
    let mut out = vec![cache_dir.join("cache-v1.json")];
    if include_older {
        out.push(cache_dir.join("cache-v1-cold.json"));
        out.push(cache_dir.join("cache-v1-archive.json"));
    }
    out
}

// Embedded clients (Ultra) have no collector process. Only replay main sessions
// with actual per-slot checkpoints. A project total or live desk cannot prove
// that a session worked at a particular time.
#[derive(Default)]
struct RecordedDesk {
    project: String,
    slots: BTreeSet<usize>,
}

type RecordedDesks = BTreeMap<(&'static str, String), RecordedDesk>;

fn recorded_slots(day: &Value, slot_min: usize) -> impl Iterator<Item = usize> {
    let quarters = slot_min == 15;
    let mut ms = [0i64; 96];
    if let Some(buckets) = day.get(if quarters { "q" } else { "h" }).and_then(Value::as_object) {
        for (k, value) in buckets {
            if let Ok(index) = k.parse::<usize>()
                && index < if quarters { 96 } else { 24 }
            {
                let slot = if quarters { index } else { index * 60 / slot_min };
                ms[slot] = ms[slot].saturating_add(value.as_i64().unwrap_or(0).max(0));
            }
        }
    }
    // Same threshold as collect.mjs workedSlots, a twentieth of a slot or one minute.
    let minimum = (slot_min as i64 * 3_000).max(60_000);
    ms.into_iter().enumerate().filter_map(move |(i, v)| (v >= minimum).then_some(i))
}

fn load_cache_json_projects(
    cache_dir: &Path,
    days: &[String],
    out: &mut BTreeMap<String, ProjectFacts>,
    mut replay: Option<(usize, &mut RecordedDesks)>,
) -> bool {
    let day_set: std::collections::HashSet<&str> = days.iter().map(String::as_str).collect();
    let include_older = days.len() > 8;
    let mut loaded_any = false;
    let mut seen_sessions: std::collections::HashMap<String, std::collections::HashSet<String>> =
        std::collections::HashMap::new();
    let mut seen_edits: std::collections::HashMap<String, std::collections::HashSet<String>> =
        std::collections::HashMap::new();
    for file in cache_json_files(cache_dir, include_older) {
        let Some(root) = read_cache_json_safe(&file) else {
            continue;
        };
        let Some(files) = root.get("files").and_then(Value::as_object) else {
            continue;
        };
        loaded_any = true;
        for entry in files.values() {
            let Some(ds) = entry.get("days").and_then(Value::as_object) else {
                continue;
            };
            let mut top_cwd = "";
            let mut top_n = 0i64;
            if let Some(cwds) = entry.get("cwds").and_then(Value::as_object) {
                for (c, v) in cwds {
                    let n = v.as_i64().unwrap_or(0);
                    if n > top_n || (n == top_n && top_cwd.is_empty()) {
                        top_n = n;
                        top_cwd = c.as_str();
                    }
                }
            }
            let base_name = if top_cwd.is_empty() {
                "project"
            } else {
                top_cwd.rsplit(['/', '\\']).next().filter(|s| !s.is_empty()).unwrap_or("project")
            };
            let name = clip(&redact(base_name), 60);
            let key = if top_cwd.is_empty() { name.clone() } else { top_cwd.to_string() };
            let agent = entry.get_str("ag").unwrap_or("claude");
            let is_sub = entry.get_str("kind") == Some("sub");
            let sid = entry.get_str("sid").unwrap_or("");
            let mut matched = false;
            for (d, dv) in ds {
                if !day_set.contains(d.as_str()) {
                    continue;
                }
                if let Some((slot_min, desks)) = &mut replay
                    && entry.get_str("kind") == Some("main") && !sid.is_empty()
                    && let Ok(day) = days.binary_search(d)
                {
                    let base = day * (1440 / *slot_min);
                    let mut slots = recorded_slots(dv, *slot_min).peekable();
                    if slots.peek().is_some() {
                        let key = (crate::activity::agent_id(agent), sid.to_string());
                        let desk = desks.entry(key).or_insert_with(|| RecordedDesk {
                            project: name.clone(), ..Default::default()
                        });
                        desk.slots.extend(slots.map(|s| base + s));
                    }
                }
                matched = true;
                let pf = out.entry(key.clone()).or_insert_with(|| ProjectFacts {
                    name: name.clone(),
                    path: redact(&safe_text(top_cwd)),
                    ..Default::default()
                });
                let ms = dv.get("a").and_then(Value::as_i64).unwrap_or(0);
                let prompts = dv.get("p").and_then(Value::as_i64).unwrap_or(0);
                let tools = dv.get("t").and_then(Value::as_i64).unwrap_or(0);
                let mins = ms / 60_000;
                pf.agent_minutes += mins;
                pf.desk_minutes += if is_sub { 0 } else { mins };
                pf.prompts += prompts;
                pf.tool_calls += tools;
                if mins > 0 {
                    *pf.agents.entry(agent.to_string()).or_default() += mins;
                }
                let day_agg = pf.per_day.entry(d.clone()).or_default();
                day_agg.minutes += mins;
                if !is_sub {
                    day_agg.desk_minutes += mins;
                    day_agg.sessions += 1;
                } else {
                    day_agg.subagents += 1;
                }
                day_agg.prompts += prompts;
                if let Some(kmap) = dv.get("k").and_then(Value::as_object) {
                    for (k, val) in kmap {
                        if let Some(i) = kind_index(k) {
                            pf.activity[i] += val.as_i64().unwrap_or(0);
                        }
                    }
                }
                if let Some(hrs) = dv.get("h").and_then(Value::as_object) {
                    for (hk, val) in hrs {
                        if let Ok(h) = hk.parse::<usize>()
                            && h < 24
                        {
                            pf.per_hour[h] += (val.as_f64().unwrap_or(0.0) / 60_000.0).round() as i64;
                        }
                    }
                }
                if let Some(eds) = dv.get("e").and_then(Value::as_array) {
                    let set = seen_edits.entry(key.clone()).or_default();
                    for ep in eds {
                        if let Some(s) = ep.as_str() {
                            set.insert(s.to_string());
                        }
                    }
                }
            }
            if matched
                && let Some(pf) = out.get_mut(&key)
            {
                if is_sub {
                    pf.subagents += 1;
                } else if !sid.is_empty() {
                    seen_sessions.entry(key.clone()).or_default().insert(sid.to_string());
                } else {
                    pf.sessions += 1;
                }
                if let Some(ms) = entry.get("models").and_then(Value::as_object) {
                    for (m, v) in ms {
                        *pf.models.entry(clip(m, 40)).or_default() += v.as_i64().unwrap_or(0);
                    }
                }
            }
        }
    }
    for (k, set) in seen_sessions {
        if let Some(pf) = out.get_mut(&k) {
            pf.sessions = pf.sessions.max(set.len() as i64);
        }
    }
    for (k, set) in seen_edits {
        if let Some(pf) = out.get_mut(&k) {
            pf.files_edited = pf.files_edited.max(set.len() as i64);
        }
    }
    loaded_any
}

fn load_sqlite_projects(_cache_dir: &Path, _days: &[String], _out: &mut BTreeMap<String, ProjectFacts>) -> bool {
    #[cfg(feature = "sqlite")]
    {
        let db_path = _cache_dir.join("history-v1.sqlite");
        let Some(idx) = crate::sqlite::HistoryIndex::open_readonly(&db_path) else {
            return false;
        };
        let info = idx.info();
        let Some(first_day) = _days.first() else {
            return true;
        };
        // Pick the closest window containing `first_day`, else the latest window.
        let win = info
            .windows
            .iter()
            .rev()
            .find(|w| w.contains(first_day))
            .or_else(|| info.windows.last())
            .cloned();
        let Some(window) = win else {
            return true;
        };
        let day_set: std::collections::HashSet<&str> = _days.iter().map(String::as_str).collect();
        for raw in idx.window_summaries(&window, 128) {
            let Some(v) = parse_json_str(&raw) else {
                continue;
            };
            let path = v.get_str("path").unwrap_or("").to_string();
            let name = clip(&redact(v.get_str("name").unwrap_or("project")), 60);
            let key = if path.is_empty() { name.clone() } else { path.clone() };
            let pf = _out.entry(key).or_insert_with(|| ProjectFacts {
                name,
                path: safe_text(&path),
                ..Default::default()
            });
            if let Some(wts) = v.get("worktrees").and_then(Value::as_array) {
                for w in wts.iter().take(6) {
                    if let Some(s) = w.as_str() {
                        pf.worktrees.push(clip(&redact(s), 40));
                    }
                }
            }
            if let Some(ss) = v.get("sessions").and_then(Value::as_array) {
                pf.sessions = ss.len() as i64;
            }
            if let Some(eds) = v.get("edits").and_then(Value::as_array) {
                pf.files_edited = eds.len() as i64;
            }
            pf.subagents = v.get("subagents").and_then(Value::as_i64).unwrap_or(0);
            pf.tool_calls += v.get("tools").and_then(Value::as_i64).unwrap_or(0);
            pf.prompts = v.get("prompts").and_then(Value::as_i64).unwrap_or(0);
            if let Some(act) = v.get("activity").and_then(Value::as_object) {
                for (k, val) in act {
                    if let Some(i) = kind_index(k) {
                        pf.activity[i] += val.as_i64().unwrap_or(0);
                    }
                }
            }
            if let Some(it) = v.get("intern_types").and_then(Value::as_object) {
                for (k, val) in it {
                    *pf.intern_types.entry(clip(&redact(k), 40)).or_default() += val.as_i64().unwrap_or(0);
                }
            }
            if let Some(ms) = v.get("models").and_then(Value::as_object) {
                for (k, val) in ms {
                    *pf.models.entry(clip(k, 40)).or_default() += val.as_i64().unwrap_or(0);
                }
            }
            if let Some(ag) = v.get("byAgent").and_then(Value::as_object) {
                for (k, val) in ag {
                    let mins = (val.as_f64().unwrap_or(0.0) / 60_000.0).round() as i64;
                    if mins > 0 {
                        *pf.agents.entry(k.clone()).or_default() += mins;
                    }
                }
            }
            if let Some(hrs) = v.get("hours").and_then(Value::as_object) {
                for (hk, val) in hrs {
                    if let Ok(h) = hk.parse::<usize>()
                        && h < 24
                    {
                        pf.per_hour[h] += (val.as_f64().unwrap_or(0.0) / 60_000.0).round() as i64;
                    }
                }
            }
            if let Some(ts) = v.get("titles").and_then(Value::as_array) {
                for pair in ts.iter().take(5) {
                    if let Some(arr) = pair.as_array()
                        && let Some(title) = arr.first().and_then(Value::as_str)
                    {
                        pf.titles.push(clip(&redact(title), 60));
                    }
                }
            }
            let mut sum_agent_ms = 0i64;
            let mut sum_desk_ms = 0i64;
            let mut sum_sessions = 0i64;
            let mut sum_subagents = 0i64;
            let mut sum_prompts = 0i64;
            let mut filtered_any = false;
            if let Some(ds) = v.get("days").and_then(Value::as_object) {
                for (d, dv) in ds {
                    if !day_set.contains(d.as_str()) {
                        continue;
                    }
                    filtered_any = true;
                    let ms = dv.get("ms").and_then(Value::as_i64).unwrap_or(0);
                    let dms = dv.get("deskMs").and_then(Value::as_i64).unwrap_or(0);
                    let ses = dv.get("sessions").and_then(Value::as_i64).unwrap_or(0);
                    let sub = dv.get("subagents").and_then(Value::as_i64).unwrap_or(0);
                    let prm = dv.get("prompts").and_then(Value::as_i64).unwrap_or(0);
                    sum_agent_ms += ms;
                    sum_desk_ms += dms;
                    sum_sessions += ses;
                    sum_subagents += sub;
                    sum_prompts += prm;
                    let entry = pf.per_day.entry(d.clone()).or_default();
                    entry.minutes += ms / 60_000;
                    entry.desk_minutes += dms / 60_000;
                    entry.sessions += ses;
                    entry.subagents += sub;
                    entry.prompts += prm;
                }
            }
            if filtered_any {
                pf.agent_minutes += sum_agent_ms / 60_000;
                pf.desk_minutes += sum_desk_ms / 60_000;
                if pf.sessions == 0 {
                    pf.sessions = sum_sessions;
                }
                if pf.subagents == 0 {
                    pf.subagents = sum_subagents;
                }
                if pf.prompts == 0 {
                    pf.prompts = sum_prompts;
                }
            } else {
                pf.agent_minutes += v.get("agentMs").and_then(Value::as_i64).unwrap_or(0) / 60_000;
                pf.desk_minutes += v.get("deskMs").and_then(Value::as_i64).unwrap_or(0) / 60_000;
            }
        }
        true
    }
    #[cfg(not(feature = "sqlite"))]
    false
}



fn write_activity_map(w: &mut JsonWriter, act: &[i64; 10]) {
    w.raw("{");
    for (i, k) in KINDS.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.write_str(k);
        w.raw(":");
        w.write_i64(act[i]);
    }
    w.raw("}");
}

fn write_i64_map(w: &mut JsonWriter, m: &BTreeMap<String, i64>) {
    w.raw("{");
    for (i, (k, v)) in m.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.write_str(k);
        w.raw(":");
        w.write_i64(*v);
    }
    w.raw("}");
}

fn write_desk_full(w: &mut JsonWriter, d: &LiveDesk) {
    w.raw("{\"id\":");
    w.write_str(&d.id);
    w.raw(",\"agent\":");
    w.write_str(d.agent);
    w.raw(",\"account\":");
    w.write_opt_str(d.account.as_deref());
    w.raw(",\"title\":");
    w.write_str(&d.title);
    w.raw(",\"project\":");
    w.write_str(&d.project);
    w.raw(",\"worktree\":null,\"branch\":null,\"status\":");
    w.write_str(d.status);
    w.raw(",\"state\":");
    w.write_str(d.state);
    w.raw(",\"idle_reason\":");
    w.write_opt_str(d.idle_reason);
    w.raw(",\"activity\":{\"kind\":");
    w.write_str(&d.activity.kind);
    w.raw(",\"tool\":");
    w.write_opt_str(d.activity.tool.as_deref());
    w.raw(",\"label\":");
    w.write_opt_str(d.activity.label.as_deref());
    w.raw(",\"since\":");
    w.write_opt_str(d.activity.since.as_deref());
    w.raw("},\"model\":");
    w.write_opt_str(d.model.as_deref());
    w.raw(",\"started_at\":");
    w.write_opt_str(d.started_at.as_deref());
    w.raw(",\"last_seen\":");
    w.write_opt_str(d.last_seen.as_deref());
    w.raw(",\"entrypoint\":");
    w.write_str(d.app.unwrap_or(d.agent));
    w.raw(",\"interns\":[");
    for i in 0..d.interns {
        if i > 0 {
            w.raw(",");
        }
        w.raw("{\"id\":\"i");
        w.write_u64(i as u64);
        w.raw("\",\"type\":\"general-purpose\",\"description\":\"\",\"started_at\":");
        w.write_opt_str(d.last_seen.as_deref());
        w.raw(",\"last_seen\":");
        w.write_opt_str(d.last_seen.as_deref());
        w.raw("}");
    }
    w.raw("],\"meetings\":[");
    for i in 0..d.meetings {
        if i > 0 {
            w.raw(",");
        }
        let running = if i == 0 { d.meeting_agents } else { 0 };
        w.raw("{\"id\":\"wf_");
        w.write_u64(i as u64);
        w.raw("\",\"name\":\"workflow\",\"phase\":null,\"agents_running\":");
        w.write_u64(running as u64);
        w.raw(",\"agents_done\":0,\"agents_failed\":0,\"agents_total\":");
        w.write_u64(running as u64);
        w.raw(",\"started_at\":");
        w.write_opt_str(d.last_seen.as_deref());
        w.raw(",\"labels\":[]}");
    }
    w.raw("]}");
}

pub struct FactsBuild {
    pub snapshot: FactsSnapshot,
    pub from_iso: String,
    pub missing_repos: Vec<PathBuf>,
}

/// Return the ISO start timestamp (`from_iso`) for a given `FactsOptions` and snapshot.
pub fn resolve_from_iso(opts: &FactsOptions, snap: &ScanSnapshot) -> String {
    resolve_range(opts, snap).1
}

/// Collect full `theoffice/1` `facts` JSON natively (zero Node).
pub fn collect_facts(opts: &FactsOptions, cache: &mut LiveScannerCache) -> FactsSnapshot {
    let snap = scan_live_snapshot(cache);
    build_facts_from_snapshot(opts, &snap)
}

pub fn build_facts_from_snapshot(opts: &FactsOptions, snap: &ScanSnapshot) -> FactsSnapshot {
    build_facts_with_git_cache(opts, snap, None).snapshot
}

/// Build `theoffice/1` facts using an optional pre-fetched git commit map
/// (`repo_path -> commits`). When `cached_git` is `Some`, no `git` subprocess
/// is spawned on the caller's thread; any `.git` repos absent from the map are
/// returned in `missing_repos` so the daemon can fetch them asynchronously.
pub fn build_facts_with_git_cache(
    opts: &FactsOptions,
    snap: &ScanSnapshot,
    cached_git: Option<&HashMap<String, Vec<CommitEntry>>>,
) -> FactsBuild {
    let (kind, from_iso, to_iso, days, label) = resolve_range(opts, snap);
    let cache_dir = opts.cache_dir.clone().unwrap_or_else(default_cache_dir);
    let mut projects_map: BTreeMap<String, ProjectFacts> = BTreeMap::new();
    let mut missing_repos = Vec::new();

    let slot_min = match kind.as_str() {
        "yesterday" => 15,
        "month" => 240,
        _ => 60,
    };
    let mut recorded = RecordedDesks::new();
    if opts.view == "timelapse" {
        load_cache_json_projects(&cache_dir, &days, &mut projects_map, Some((slot_min, &mut recorded)));
        if projects_map.is_empty() {
            load_sqlite_projects(&cache_dir, &days, &mut projects_map);
        }
    } else if !load_sqlite_projects(&cache_dir, &days, &mut projects_map) {
        load_cache_json_projects(&cache_dir, &days, &mut projects_map, None);
    }

    // Merge live desks into project rollups & compute live.counts.
    let (mut busy, mut idle, mut waiting, mut interns_total, mut meetings_total, mut meeting_agents_total) =
        (0i64, 0i64, 0i64, 0i64, 0i64, 0i64);
    for d in &snap.desks {
        let key = if d.project_path.is_empty() {
            d.project.clone()
        } else {
            d.project_path.clone()
        };
        let pf = projects_map.entry(key).or_insert_with(|| ProjectFacts {
            name: d.project.clone(),
            path: d.project_path.clone(),
            ..Default::default()
        });
        pf.live.desks += 1;
        pf.live.interns += d.interns as i64;
        pf.live.meetings += d.meetings as i64;
        interns_total += d.interns as i64;
        meetings_total += d.meetings as i64;
        meeting_agents_total += d.meeting_agents as i64;
        if d.state == "asking" {
            waiting += 1;
            pf.live.waiting += 1;
        } else if d.state == "idle" {
            idle += 1;
            pf.live.idle += 1;
        } else {
            busy += 1;
            pf.live.busy += 1;
        }
    }

    // Optional bounded parallel git log enrichment (only existing repos with .git).
    if opts.with_git {
        let repos: Vec<PathBuf> = projects_map
            .values()
            .filter(|p| !p.path.is_empty())
            .map(|p| PathBuf::from(&p.path))
            .filter(|p| p.is_absolute() && std::fs::symlink_metadata(p.join(".git")).is_ok())
            .take(16)
            .collect();
        if !repos.is_empty() {
            let apply_commits = |projects_map: &mut BTreeMap<String, ProjectFacts>, by_repo: &HashMap<String, Vec<CommitEntry>>| {
                for pf in projects_map.values_mut() {
                    if let Some(commits) = by_repo.get(&pf.path) {
                        pf.commits = commits.len() as i64;
                        for cm in commits.iter().take(5) {
                            pf.top_commits
                                .push((cm.short.clone(), cm.subject.clone(), iso_ms(cm.ms)));
                        }
                        for cm in commits {
                            let day = crate::format::local_now(cm.ms).local_date;
                            if let Some(d) = pf.per_day.get_mut(&day) {
                                d.commits += 1;
                            }
                        }
                    }
                }
            };
            if let Some(by_repo) = cached_git {
                for repo in &repos {
                    if !by_repo.contains_key(repo.to_string_lossy().as_ref()) {
                        missing_repos.push(repo.clone());
                    }
                }
                apply_commits(&mut projects_map, by_repo);
            } else {
                let results = read_repos_parallel(&repos, &from_iso, 30);
                let by_repo: HashMap<String, Vec<CommitEntry>> = results
                    .into_iter()
                    .map(|(p, c)| (p.to_string_lossy().into_owned(), c))
                    .collect();
                apply_commits(&mut projects_map, &by_repo);
            }
        }
    }

    let mut projects: Vec<ProjectFacts> = projects_map.into_values().collect();
    projects.sort_by_key(|p| std::cmp::Reverse((p.live.desks, p.agent_minutes)));
    let total_projects = projects.len();
    let projects_more = total_projects.saturating_sub(PROJECT_CAP);
    projects.truncate(PROJECT_CAP);

    // Aggregate totals, per_day, per_hour across included projects.
    let mut per_day: BTreeMap<String, DayAgg> = BTreeMap::new();
    for d in &days {
        per_day.insert(d.clone(), DayAgg::default());
    }
    let mut per_hour = [0i64; 24];
    let mut tot_act = [0i64; 10];
    let mut tot_interns: BTreeMap<String, i64> = BTreeMap::new();
    let mut tot_models: BTreeMap<String, i64> = BTreeMap::new();
    let mut tot_agents: BTreeMap<String, i64> = BTreeMap::new();
    let (mut t_ses, mut t_sub, mut t_wf, mut t_dm, mut t_am, mut t_pr, mut t_tc, mut t_ed, mut t_cm) =
        (0i64, 0i64, 0i64, 0i64, 0i64, 0i64, 0i64, 0i64, 0i64);

    for p in &projects {
        t_ses += p.sessions;
        t_sub += p.subagents;
        t_wf += p.workflows;
        t_dm += p.desk_minutes;
        t_am += p.agent_minutes;
        t_pr += p.prompts;
        t_tc += p.tool_calls;
        t_ed += p.files_edited;
        t_cm += p.commits;
        for (slot, &val) in tot_act.iter_mut().zip(p.activity.iter()) {
            *slot += val;
        }
        for (k, v) in &p.intern_types {
            *tot_interns.entry(k.clone()).or_default() += *v;
        }
        for (k, v) in &p.models {
            *tot_models.entry(k.clone()).or_default() += *v;
        }
        for (k, v) in &p.agents {
            *tot_agents.entry(k.clone()).or_default() += *v;
        }
        for (slot, &val) in per_hour.iter_mut().zip(p.per_hour.iter()) {
            *slot += val;
        }
        for (d, agg) in &p.per_day {
            if let Some(slot) = per_day.get_mut(d) {
                slot.minutes += agg.minutes;
                slot.desk_minutes += agg.desk_minutes;
                slot.sessions += agg.sessions;
                slot.subagents += agg.subagents;
                slot.workflows += agg.workflows;
                slot.prompts += agg.prompts;
                slot.commits += agg.commits;
            }
        }
    }

    let mut w = JsonWriter::with_capacity(projects.len() * 640 + snap.desks.len() * 320 + 2048);
    w.raw("{\"spec\":\"theoffice/1\",\"generated_at\":");
    w.write_str(&snap.now.iso);
    w.raw(",\"range\":{\"kind\":");
    w.write_str(&kind);
    if opts.back > 0 {
        w.raw(",\"back\":");
        w.write_u64(opts.back as u64);
    }
    w.raw(",\"from\":");
    w.write_str(&from_iso);
    w.raw(",\"to\":");
    w.write_str(&to_iso);
    w.raw(",\"days\":[");
    for (i, d) in days.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.write_str(d);
    }
    w.raw("],\"label\":");
    w.write_str(&label);
    w.raw("},\"now\":{\"iso\":");
    w.write_str(&snap.now.iso);
    w.raw(",\"local_date\":");
    w.write_str(&snap.now.local_date);
    w.raw(",\"local_time\":");
    w.write_str(&snap.now.local_time);
    w.raw(",\"hour\":");
    w.write_u64(snap.now.hour as u64);
    w.raw(",\"weekday\":");
    w.write_str(snap.now.weekday);
    w.raw(",\"is_night\":");
    w.write_bool(snap.now.is_night);
    w.raw("},\"live\":{\"counts\":{\"desks\":");
    w.write_u64(snap.desks.len() as u64);
    w.raw(",\"busy\":");
    w.write_i64(busy);
    w.raw(",\"idle\":");
    w.write_i64(idle);
    w.raw(",\"waiting\":");
    w.write_i64(waiting);
    w.raw(",\"interns\":");
    w.write_i64(interns_total);
    w.raw(",\"meetings\":");
    w.write_i64(meetings_total);
    w.raw(",\"meeting_agents\":");
    w.write_i64(meeting_agents_total);
    w.raw("},\"desks\":[");
    for (i, d) in snap.desks.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        write_desk_full(&mut w, d);
    }
    w.raw("],\"recently_left\":[]},\"projects\":[");
    for (i, p) in projects.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.raw("{\"name\":");
        w.write_str(&p.name);
        w.raw(",\"worktrees\":[");
        w.raw("],\"worktrees_more\":0,\"live\":{\"desks\":");
        w.write_i64(p.live.desks);
        w.raw(",\"busy\":");
        w.write_i64(p.live.busy);
        w.raw(",\"idle\":");
        w.write_i64(p.live.idle);
        w.raw(",\"waiting\":");
        w.write_i64(p.live.waiting);
        w.raw(",\"interns\":");
        w.write_i64(p.live.interns);
        w.raw(",\"meetings\":");
        w.write_i64(p.live.meetings);
        w.raw("},\"sessions\":");
        w.write_i64(p.sessions);
        w.raw(",\"subagents\":");
        w.write_i64(p.subagents);
        w.raw(",\"workflows\":");
        w.write_i64(p.workflows);
        w.raw(",\"desk_minutes\":");
        w.write_i64(p.desk_minutes);
        w.raw(",\"agent_minutes\":");
        w.write_i64(p.agent_minutes);
        w.raw(",\"prompts\":");
        w.write_i64(p.prompts);
        w.raw(",\"tool_calls\":");
        w.write_i64(p.tool_calls);
        w.raw(",\"files_edited\":");
        w.write_i64(p.files_edited);
        w.raw(",\"commits\":");
        w.write_i64(p.commits);
        w.raw(",\"additions\":");
        w.write_i64(p.additions);
        w.raw(",\"deletions\":");
        w.write_i64(p.deletions);
        w.raw(",\"activity\":");
        write_activity_map(&mut w, &p.activity);
        w.raw(",\"intern_types\":");
        write_i64_map(&mut w, &p.intern_types);
        w.raw(",\"models\":");
        write_i64_map(&mut w, &p.models);
        if !p.agents.is_empty() {
            w.raw(",\"agents\":");
            write_i64_map(&mut w, &p.agents);
        }
        w.raw(",\"per_day\":{");
        for (di, d) in days.iter().enumerate() {
            if di > 0 {
                w.raw(",");
            }
            let agg = p.per_day.get(d).cloned().unwrap_or_default();
            w.write_str(d);
            w.raw(":{\"minutes\":");
            w.write_i64(agg.minutes);
            w.raw(",\"desk_minutes\":");
            w.write_i64(agg.desk_minutes);
            w.raw(",\"sessions\":");
            w.write_i64(agg.sessions);
            w.raw(",\"subagents\":");
            w.write_i64(agg.subagents);
            w.raw(",\"prompts\":");
            w.write_i64(agg.prompts);
            w.raw(",\"commits\":");
            w.write_i64(agg.commits);
            w.raw("}");
        }
        w.raw("},\"per_hour\":[");
        for (hi, hv) in p.per_hour.iter().enumerate() {
            if hi > 0 {
                w.raw(",");
            }
            w.write_i64(*hv);
        }
        w.raw("],\"titles\":[");
        for (ti, t) in p.titles.iter().enumerate() {
            if ti > 0 {
                w.raw(",");
            }
            w.write_str(t);
        }
        w.raw("],\"top_commits\":[");
        for (ci, (sha, subj, time)) in p.top_commits.iter().enumerate() {
            if ci > 0 {
                w.raw(",");
            }
            w.raw("{\"sha\":");
            w.write_str(sha);
            w.raw(",\"subject\":");
            w.write_str(subj);
            w.raw(",\"time\":");
            w.write_str(time);
            w.raw("}");
        }
        w.raw("]}");
    }
    w.raw("],\"projects_more\":");
    w.write_u64(projects_more as u64);
    w.raw(",\"contractors\":[],\"totals\":{\"projects\":");
    w.write_u64(total_projects as u64);
    w.raw(",\"sessions\":");
    w.write_i64(t_ses);
    w.raw(",\"subagents\":");
    w.write_i64(t_sub);
    w.raw(",\"workflows\":");
    w.write_i64(t_wf);
    w.raw(",\"desk_minutes\":");
    w.write_i64(t_dm);
    w.raw(",\"agent_minutes\":");
    w.write_i64(t_am);
    w.raw(",\"prompts\":");
    w.write_i64(t_pr);
    w.raw(",\"tool_calls\":");
    w.write_i64(t_tc);
    w.raw(",\"files_edited\":");
    w.write_i64(t_ed);
    w.raw(",\"commits\":");
    w.write_i64(t_cm);
    w.raw(",\"additions\":0,\"deletions\":0,\"activity\":");
    write_activity_map(&mut w, &tot_act);
    w.raw(",\"intern_types\":");
    write_i64_map(&mut w, &tot_interns);
    w.raw(",\"models\":");
    write_i64_map(&mut w, &tot_models);
    if !tot_agents.is_empty() {
        w.raw(",\"agents\":");
        write_i64_map(&mut w, &tot_agents);
    }
    w.raw("},\"per_day\":{");
    for (di, d) in days.iter().enumerate() {
        if di > 0 {
            w.raw(",");
        }
        let agg = per_day.get(d).cloned().unwrap_or_default();
        w.write_str(d);
        w.raw(":{\"minutes\":");
        w.write_i64(agg.minutes);
        w.raw(",\"desk_minutes\":");
        w.write_i64(agg.desk_minutes);
        w.raw(",\"sessions\":");
        w.write_i64(agg.sessions);
        w.raw(",\"subagents\":");
        w.write_i64(agg.subagents);
        w.raw(",\"workflows\":");
        w.write_i64(agg.workflows);
        w.raw(",\"prompts\":");
        w.write_i64(agg.prompts);
        w.raw(",\"commits\":");
        w.write_i64(agg.commits);
        w.raw("}");
    }
    w.raw("},\"per_hour\":[");
    for (hi, hv) in per_hour.iter().enumerate() {
        if hi > 0 {
            w.raw(",");
        }
        w.write_i64(*hv);
    }
    w.raw("]");

    if opts.view == "timelapse" {
        let per_day_slots = 1440 / slot_min;
        let now_min = (snap.now.hour as usize) * 60
            + snap
                .now
                .local_time
                .get(3..5)
                .and_then(|s| s.parse::<usize>().ok())
                .unwrap_or(0);
        let now_slot = now_min / slot_min;
        let slots = if kind == "yesterday" {
            per_day_slots
        } else {
            days.len().saturating_sub(1) * per_day_slots + now_slot + 1
        };
        w.raw(",\"timeline\":{\"kind\":");
        w.write_str(&kind);
        w.raw(",\"label\":");
        w.write_str(&label);
        w.raw(",\"days\":[");
        for (i, d) in days.iter().enumerate() {
            if i > 0 {
                w.raw(",");
            }
            w.write_str(d);
        }
        w.raw("],\"slot_min\":");
        w.write_u64(slot_min as u64);
        w.raw(",\"per_day\":");
        w.write_u64(per_day_slots as u64);
        w.raw(",\"slots\":");
        w.write_u64(slots as u64);
        w.raw(",\"desks\":[");
        for desk in recorded.values_mut() {
            desk.slots.retain(|s| *s < slots);
        }
        let mut desks: Vec<_> = recorded.into_iter().filter(|(_, d)| !d.slots.is_empty()).collect();
        desks.sort_by_key(|(_, d)| (std::cmp::Reverse(d.slots.len()), d.slots.first().copied()));
        let more = desks.len().saturating_sub(600);
        desks.truncate(600);
        desks.sort_by_key(|(_, d)| d.slots.first().copied());
        for (di, ((agent, sid), d)) in desks.into_iter().enumerate() {
            if di > 0 {
                w.raw(",");
            }
            let id = crate::format::fnv1a_utf16(&format!("{agent}:{sid}"));
            w.raw("{\"id\":");
            w.write_str(&format!("{id:08x}"));
            w.raw(",\"project\":");
            w.write_str(&d.project);
            w.raw(",\"agent\":");
            w.write_str(agent);
            w.raw(",\"runs\":[");
            let mut iter = d.slots.into_iter().peekable();
            while let Some(start) = iter.next() {
                let mut end = start + 1;
                while iter.next_if_eq(&end).is_some() {
                    end += 1;
                }
                w.raw(&format!("[{start},{end}]"));
                if iter.peek().is_some() {
                    w.raw(",");
                }
            }
            w.raw("]}");
        }
        w.raw("],\"meetings\":[],\"commits\":[],\"more\":");
        w.write_u64(more as u64);
        w.raw("}");
    }

    w.raw(",\"accounts\":[");
    {
        let mut accts: BTreeMap<(String, Option<String>), (i64, i64, i64)> = BTreeMap::new();
        for d in &snap.desks {
            let k = (d.agent.to_string(), d.account.clone());
            accts.entry(k).or_default().2 += 1;
        }
        for (agent, mins) in &tot_agents {
            let e = accts.entry((agent.clone(), None)).or_default();
            e.0 += *mins;
        }
        for (i, ((agent, label), (mins, ses, live))) in accts.into_iter().enumerate() {
            if i > 0 {
                w.raw(",");
            }
            w.raw("{\"agent\":");
            w.write_str(&agent);
            w.raw(",\"label\":");
            w.write_opt_str(label.as_deref());
            w.raw(",\"minutes\":");
            w.write_i64(mins);
            w.raw(",\"sessions\":");
            w.write_i64(ses);
            w.raw(",\"live\":");
            w.write_i64(live);
            w.raw("}");
        }
    }
    w.raw("],\"sources\":{\"native\":true},\"notes\":");
    w.raw("[");
    for (i, n) in snap.notes.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.write_str(n);
    }
    if opts.view == "timelapse" {
        if !snap.notes.is_empty() {
            w.raw(",");
        }
        w.write_str("Embedded replay shows only sessions with cached time slots.");
    }
    w.raw("]}");

    let json = w.finish();
    let revision = sha256_hex(json.as_bytes())[..16].to_string();
    FactsBuild {
        snapshot: FactsSnapshot {
            revision,
            json,
            view: opts.view.clone(),
            label,
            today: snap.now.local_date.clone(),
        },
        from_iso,
        missing_repos,
    }
}

/// Build an annual recap JSON object from `history-v1.sqlite` (falling back to
/// `cache-v1*.json` checkpoints when SQLite is absent) matching `recap-player.mjs`.
pub fn build_recap_json(cache_dir: &Path, year: i64, _now_ms: i64) -> String {
    let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let year_days_count = if leap { 366usize } else { 365usize };
    let year_start = days_from_civil(year, 1, 1);
    let mut days = Vec::with_capacity(year_days_count);
    for i in 0..year_days_count {
        let (y, m, d) = civil_from_days(year_start + i as i64);
        days.push(format!("{y:04}-{m:02}-{d:02}"));
    }
    let mut projects_map: BTreeMap<String, ProjectFacts> = BTreeMap::new();
    if !load_sqlite_projects(cache_dir, &days, &mut projects_map) {
        load_cache_json_projects(cache_dir, &days, &mut projects_map, None);
    }

    let mut daily_mins: Vec<Option<i64>> = vec![None; year_days_count];
    let mut monthly = [0i64; 12];
    let mut hours = [0i64; 24];
    let mut tot_act = [0i64; 10];
    let mut tot_agents: BTreeMap<String, i64> = BTreeMap::new();
    let (mut t_am, mut t_dm, mut t_ses, mut t_sub, mut t_pr, mut t_tc, mut t_ed) =
        (0i64, 0i64, 0i64, 0i64, 0i64, 0i64, 0i64);
    for p in projects_map.values() {
        t_am += p.agent_minutes;
        t_dm += p.desk_minutes;
        t_ses += p.sessions;
        t_sub += p.subagents;
        t_pr += p.prompts;
        t_tc += p.tool_calls;
        t_ed += p.files_edited;
        for (slot, &v) in tot_act.iter_mut().zip(p.activity.iter()) {
            *slot += v;
        }
        for (slot, &v) in hours.iter_mut().zip(p.per_hour.iter()) {
            *slot += v;
        }
        for (ag, mins) in &p.agents {
            *tot_agents.entry(ag.clone()).or_default() += *mins;
        }
        for (d, agg) in &p.per_day {
            if let Some((dy, dm, dd)) = parse_ymd(d)
                && dy == year
            {
                let idx = (days_from_civil(dy, dm, dd) - year_start) as usize;
                if idx < year_days_count {
                    let cur = daily_mins[idx].unwrap_or(0) + agg.minutes;
                    daily_mins[idx] = Some(cur);
                    monthly[(dm as usize - 1).min(11)] += agg.minutes;
                }
            }
        }
    }
    let active_days = daily_mins.iter().filter(|x| x.is_some()).count() as i64;
    let (mut cur_streak, mut longest_streak) = (0i64, 0i64);
    let mut best_day: Option<(usize, i64)> = None;
    for (i, v) in daily_mins.iter().enumerate() {
        if let Some(m) = *v {
            cur_streak += 1;
            longest_streak = longest_streak.max(cur_streak);
            if best_day.is_none_or(|(_, bm)| m > bm) {
                best_day = Some((i, m));
            }
        } else {
            cur_streak = 0;
        }
    }
    let mut best_hour: Option<(usize, i64)> = None;
    for (h, &m) in hours.iter().enumerate() {
        if m > 0 && best_hour.is_none_or(|(_, bm)| m > bm) {
            best_hour = Some((h, m));
        }
    }
    let pct10 = |part: i64, total: i64| -> f64 {
        if total <= 0 {
            0.0
        } else {
            ((part as f64 * 1000.0) / total as f64).round() / 10.0
        }
    };
    let mut projects: Vec<&ProjectFacts> = projects_map.values().collect();
    projects.sort_by_key(|p| std::cmp::Reverse(p.agent_minutes));
    let teams_count = projects.iter().filter(|p| p.subagents > 0).count() as i64;
    let total_proj = projects.len() as i64;
    projects.truncate(PROJECT_CAP);

    let mut agents_vec: Vec<(String, i64)> = tot_agents.into_iter().collect();
    agents_vec.sort_by_key(|(_, m)| std::cmp::Reverse(*m));

    let mut act_vec: Vec<(&str, i64)> = KINDS
        .iter()
        .zip(tot_act.iter())
        .filter(|(_, c)| **c > 0)
        .map(|(&k, &c)| (k, c))
        .collect();
    act_vec.sort_by_key(|(_, c)| std::cmp::Reverse(*c));
    let act_sum: i64 = act_vec.iter().map(|(_, c)| *c).sum();

    let mut w = JsonWriter::with_capacity(4096);
    w.raw("{\"year\":");
    w.write_i64(year);
    w.raw(",\"sample\":false,\"partial\":false,\"remaining\":0,\"totals\":{\"agent_minutes\":");
    w.write_i64(t_am);
    w.raw(",\"desk_minutes\":");
    w.write_i64(t_dm);
    w.raw(",\"sessions\":");
    w.write_i64(t_ses);
    w.raw(",\"subagents\":");
    w.write_i64(t_sub);
    w.raw(",\"workflows\":0,\"prompts\":");
    w.write_i64(t_pr);
    w.raw(",\"tool_calls\":");
    w.write_i64(t_tc);
    w.raw(",\"files_edited\":");
    w.write_i64(t_ed);
    w.raw(",\"commits\":0,\"projects\":");
    w.write_i64(total_proj);
    w.raw(",\"teams\":");
    w.write_i64(teams_count);
    w.raw(",\"active_days\":");
    w.write_i64(active_days);
    w.raw("},\"agents\":[");
    for (i, (ag, m)) in agents_vec.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.raw("{\"agent\":");
        w.write_str(ag);
        w.raw(",\"minutes\":");
        w.write_i64(*m);
        w.raw(",\"percent\":");
        w.raw(&format!("{}", pct10(*m, t_am)));
        w.raw(",\"sessions\":0,\"subagents\":0}");
    }
    w.raw("],\"projects\":[");
    for (i, p) in projects.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.raw("{\"name\":");
        w.write_str(&p.name);
        w.raw(",\"minutes\":");
        w.write_i64(p.agent_minutes);
        w.raw(",\"percent\":");
        w.raw(&format!("{}", pct10(p.agent_minutes, t_am)));
        w.raw(",\"sessions\":");
        w.write_i64(p.sessions);
        w.raw(",\"subagents\":");
        w.write_i64(p.subagents);
        w.raw(",\"agents\":[");
        for (ai, ag) in p.agents.keys().enumerate() {
            if ai > 0 {
                w.raw(",");
            }
            w.write_str(ag);
        }
        w.raw("],\"overlap_days\":0}");
    }
    w.raw("],\"teams\":[],\"activities\":[");
    for (i, (k, c)) in act_vec.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.raw("{\"kind\":");
        w.write_str(k);
        w.raw(",\"calls\":");
        w.write_i64(*c);
        w.raw(",\"percent\":");
        w.raw(&format!("{}", pct10(*c, act_sum)));
        w.raw("}");
    }
    w.raw("],\"monthly\":[");
    for (i, &m) in monthly.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.write_i64(m);
    }
    w.raw("],\"hours\":[");
    for (i, &m) in hours.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        w.write_i64(m);
    }
    w.raw("],\"daily\":[");
    for (i, v) in daily_mins.iter().enumerate() {
        if i > 0 {
            w.raw(",");
        }
        match v {
            Some(m) => w.write_i64(*m),
            None => w.raw("null"),
        }
    }
    w.raw("],\"longest_streak\":");
    w.write_i64(longest_streak);
    w.raw(",\"longest_session\":null,\"longest_prompt\":null,\"prompts_measured\":");
    w.write_i64(t_pr);
    w.raw(",\"busiest_day\":");
    match best_day {
        Some((i, m)) => {
            w.raw("{\"day\":");
            w.write_str(&days[i]);
            w.raw(",\"minutes\":");
            w.write_i64(m);
            w.raw("}");
        }
        None => w.raw("null"),
    }
    w.raw(",\"busiest_hour\":");
    match best_hour {
        Some((h, m)) => {
            w.raw("{\"hour\":");
            w.write_u64(h as u64);
            w.raw(",\"minutes\":");
            w.write_i64(m);
            w.raw("}");
        }
        None => w.raw("null"),
    }
    w.raw(",\"notes\":[]}");
    w.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::local_now;
    use crate::model::{DeskActivity, HeadcountReport};

    #[test]
    fn builds_valid_theoffice_v1_facts_and_timeline() {
        let now = 1_798_590_631_000i64;
        let desk = LiveDesk {
            id: "abcd1234".into(),
            pid: Some(42),
            agent: "codex",
            app: None,
            account: None,
            title: "Fix perf".into(),
            project: "theoffice".into(),
            project_path: "/repo/theoffice".into(),
            state: "working",
            status: "busy",
            idle_reason: None,
            activity: DeskActivity {
                kind: "coding".into(),
                tool: Some("Edit".into()),
                label: Some("main.rs".into()),
                since: Some(iso_ms(now)),
            },
            model: Some("gpt-5".into()),
            started_at: Some(iso_ms(now - 60_000)),
            last_seen: Some(iso_ms(now)),
            interns: 1,
            meetings: 0,
            meeting_agents: 0,
            source_home: "/h".into(),
            source_id: "sid".into(),
            source_file: None,
            openable: true,
        };
        let snap = ScanSnapshot {
            now_ms: now,
            now: local_now(now),
            headcount: HeadcountReport::from_desks(std::slice::from_ref(&desk), now),
            desks: vec![desk],
            watch_files: vec![],
            homes: vec![],
            notes: vec![],
        };
        let out = build_facts_from_snapshot(
            &FactsOptions {
                view: "timelapse".into(),
                range: "week".into(),
                back: 0,
                with_git: false,
                cache_dir: Some(PathBuf::from("/nonexistent")),
            },
            &snap,
        );
        let v = parse_json_str(&out.json).unwrap();
        assert_eq!(v.get_str("spec"), Some("theoffice/1"));
        assert_eq!(v.get("timeline").and_then(|t| t.get_str("kind")), Some("week"));
        assert!(v.get("timeline").unwrap().get("desks").unwrap().as_array().unwrap().is_empty());
        assert!(v.get("accounts").and_then(Value::as_array).is_some());
        assert_eq!(out.revision.len(), 16);
    }

    #[test]
    fn past_pages_name_their_year_outside_this_one() {
        // Same names as period.mjs pageLabel, on dates of their own so the turn of the year is checked all year.
        let label = |view: &str, back: u32, today: &str| {
            let mut now = local_now(1_798_590_631_000);
            now.local_date = today.into();
            let snap = ScanSnapshot {
                now_ms: 1_798_590_631_000,
                now,
                headcount: HeadcountReport::from_desks(&[], 1_798_590_631_000),
                desks: vec![],
                watch_files: vec![],
                homes: vec![],
                notes: vec![],
            };
            resolve_range(&FactsOptions { view: view.into(), back, ..Default::default() }, &snap).4
        };
        assert_eq!(label("today", 0, "2027-01-01"), "Fri 1 Jan");
        assert_eq!(label("today", 1, "2027-01-01"), "Thu 31 Dec 2026");
        assert_eq!(label("today", 1, "2027-01-05"), "Mon 4 Jan");
        assert_eq!(label("week", 0, "2027-01-01"), "Sat 26 Dec → Fri 1 Jan");
        assert_eq!(label("week", 1, "2027-01-01"), "Mon 21 Dec 2026 → Sun 27 Dec 2026");
        assert_eq!(label("week", 1, "2027-01-05"), "Mon 28 Dec 2026 → Sun 3 Jan");
        assert_eq!(label("month", 0, "2027-01-01"), "Tue 1 Dec → Fri 1 Jan");
        assert_eq!(label("month", 1, "2027-01-01"), "December 2026");
    }

    #[test]
    fn embedded_replay_uses_recorded_times_only() {
        let day = parse_json_str(r#"{"q":{"1":59999,"2":60000,"96":900000},"h":{"2":180000,"3":540000,"4":120000,"24":3600000}}"#).unwrap();
        assert_eq!(recorded_slots(&day, 15).collect::<Vec<_>>(), [2]);
        assert_eq!(recorded_slots(&day, 60).collect::<Vec<_>>(), [2, 3]);
        assert_eq!(recorded_slots(&day, 240).collect::<Vec<_>>(), [0]);
        let totals_only = parse_json_str(r#"{"a":3600000}"#).unwrap();
        assert_eq!(recorded_slots(&totals_only, 60).count(), 0);
    }
}
