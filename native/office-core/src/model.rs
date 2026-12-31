//! Desk classification, headcount aggregation, and attention/status JSON
//! serialization matching `plugin/lib/model.mjs` and `plugin/lib/office-status.mjs`.

use std::collections::BTreeMap;

use crate::activity::agent_id;
use crate::format::parse_ts_ms;
use crate::json::JsonWriter;

pub const DOZE_MS: i64 = 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub struct DeskActivity {
    pub kind: String,
    pub tool: Option<String>,
    pub label: Option<String>,
    pub since: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LiveDesk {
    pub id: String,
    pub pid: Option<u32>,
    pub agent: &'static str,
    pub app: Option<&'static str>,
    pub account: Option<String>,
    pub title: String,
    pub project: String,
    pub project_path: String,
    pub state: &'static str, // "working" | "waiting_on_agents" | "asking" | "idle"
    pub status: &'static str, // "busy" | "waiting" | "idle"
    pub idle_reason: Option<&'static str>, // "done" | "stopped" | "stalled" | "error" | "break"
    pub activity: DeskActivity,
    pub model: Option<String>,
    pub started_at: Option<String>,
    pub last_seen: Option<String>,
    pub interns: usize,
    pub meetings: usize,
    pub meeting_agents: usize,
    // Private local-only fields; never serialized directly onto network JSON.
    pub source_home: String,
    pub source_id: String,
    pub source_file: Option<String>,
    pub openable: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HeadcountCounts {
    pub desks: usize,
    pub working: usize,
    pub waiting: usize,
    pub asking: usize,
    pub stopped: usize,
    pub errors: usize,
    pub on_break: usize,
    pub done: usize,
    pub interns: usize,
    pub meetings: usize,
    pub meeting_agents: usize,
}

impl HeadcountCounts {
    pub fn add(&mut self, other: &Self) {
        self.desks += other.desks;
        self.working += other.working;
        self.waiting += other.waiting;
        self.asking += other.asking;
        self.stopped += other.stopped;
        self.errors += other.errors;
        self.on_break += other.on_break;
        self.done += other.done;
        self.interns += other.interns;
        self.meetings += other.meetings;
        self.meeting_agents += other.meeting_agents;
    }

    pub fn write_json(&self, w: &mut JsonWriter) {
        w.raw("{\"desks\":");
        w.write_u64(self.desks as u64);
        w.raw(",\"working\":");
        w.write_u64(self.working as u64);
        w.raw(",\"waiting\":");
        w.write_u64(self.waiting as u64);
        w.raw(",\"asking\":");
        w.write_u64(self.asking as u64);
        w.raw(",\"stopped\":");
        w.write_u64(self.stopped as u64);
        w.raw(",\"errors\":");
        w.write_u64(self.errors as u64);
        w.raw(",\"onBreak\":");
        w.write_u64(self.on_break as u64);
        w.raw(",\"done\":");
        w.write_u64(self.done as u64);
        w.raw(",\"interns\":");
        w.write_u64(self.interns as u64);
        w.raw(",\"meetings\":");
        w.write_u64(self.meetings as u64);
        w.raw(",\"meetingAgents\":");
        w.write_u64(self.meeting_agents as u64);
        w.raw("}");
    }

    pub fn describe(&self) -> String {
        let noun = |v: usize, s: &str| {
            if v == 1 {
                format!("{v} {s}")
            } else {
                format!("{v} {s}s")
            }
        };
        format!(
            "{}, {} working, {} asking you, {} waiting on agents, {}, {}.",
            noun(self.desks, "desk"),
            self.working,
            self.asking,
            self.waiting,
            noun(self.errors, "error"),
            noun(self.interns, "intern"),
        )
    }
}

pub fn desk_class(desk: &LiveDesk, now_ms: i64) -> &'static str {
    if desk.state == "asking" {
        return "asking";
    }
    if desk.state == "waiting_on_agents" {
        return "waiting";
    }
    if desk.state == "idle" {
        match desk.idle_reason {
            Some("error") => return "error",
            Some("stopped" | "stalled") => return "stopped",
            _ => {
                let since = desk
                    .activity
                    .since
                    .as_deref()
                    .or(desk.last_seen.as_deref())
                    .and_then(parse_ts_ms);
                if let Some(s) = since
                    && now_ms - s >= DOZE_MS
                {
                    return "dozing";
                }
                return if desk.idle_reason == Some("break") {
                    "break"
                } else {
                    "done"
                };
            }
        }
    }
    if desk.activity.kind == "thinking" {
        "thinking"
    } else {
        "working"
    }
}

#[derive(Debug, Clone)]
pub struct HeadcountReport {
    pub counts: HeadcountCounts,
    pub agents: BTreeMap<&'static str, HeadcountCounts>,
    pub text: String,
}

impl HeadcountReport {
    pub fn from_desks(desks: &[LiveDesk], now_ms: i64) -> Self {
        let mut counts = HeadcountCounts::default();
        let mut agents: BTreeMap<&'static str, HeadcountCounts> = BTreeMap::new();
        for d in desks {
            let id = agent_id(d.agent);
            let group = agents.entry(id).or_default();
            group.desks += 1;
            match desk_class(d, now_ms) {
                "working" | "thinking" => group.working += 1,
                "waiting" => group.waiting += 1,
                "asking" => group.asking += 1,
                "error" => group.errors += 1,
                "stopped" => group.stopped += 1,
                "break" => group.on_break += 1,
                "done" | "dozing" => group.done += 1,
                _ => {}
            }
            group.interns += d.interns;
            group.meetings += d.meetings;
            group.meeting_agents += d.meeting_agents;
        }
        for group in agents.values() {
            counts.add(group);
        }
        let mut lines = Vec::with_capacity(agents.len() + 1);
        lines.push(counts.describe());
        for (id, c) in &agents {
            lines.push(format!("{id} — {}", c.describe()));
        }
        Self {
            counts,
            agents,
            text: lines.join("\n"),
        }
    }

    /// Exact `office_status` / `/status` JSON payload matching `plugin/lib/office-status.mjs`.
    pub fn to_json(&self) -> String {
        let mut w = JsonWriter::with_capacity(512);
        w.raw("{\"structuredContent\":{\"counts\":");
        self.counts.write_json(&mut w);
        w.raw(",\"agents\":{");
        for (i, (id, c)) in self.agents.iter().enumerate() {
            if i > 0 {
                w.raw(",");
            }
            w.write_str(id);
            w.raw(":");
            c.write_json(&mut w);
        }
        w.raw("}},\"content\":[{\"type\":\"text\",\"text\":");
        w.write_str(&self.text);
        w.raw("}]}");
        w.finish()
    }
}

/// Public desk identity key used strictly inside this process for `/attention`.
pub fn desk_identity(desk: &LiveDesk) -> String {
    let mut w = JsonWriter::with_capacity(128);
    w.raw("[");
    w.write_str(&desk.source_home);
    w.raw(",");
    w.write_str(desk.agent);
    w.raw(",");
    w.write_opt_str(desk.app);
    w.raw(",");
    w.write_str(&desk.source_id);
    w.raw("]");
    w.finish()
}

/// Serialize a `LiveDesk` for `/snapshot` JSON with zero internal paths or `_sid`.
pub fn write_public_desk(w: &mut JsonWriter, d: &LiveDesk) {
    w.raw("{\"id\":");
    w.write_str(&d.id);
    w.raw(",\"pid\":");
    match d.pid {
        Some(p) => w.write_u64(p as u64),
        None => w.raw("null"),
    }
    w.raw(",\"agent\":");
    w.write_str(d.agent);
    w.raw(",\"account\":");
    w.write_opt_str(d.account.as_deref());
    w.raw(",\"title\":");
    w.write_str(&d.title);
    w.raw(",\"project\":");
    w.write_str(&d.project);
    w.raw(",\"status\":");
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
    w.raw(",\"interns\":");
    w.write_u64(d.interns as u64);
    w.raw(",\"meetings\":");
    w.write_u64(d.meetings as u64);
    w.raw("}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headcount_matches_js_wording() {
        let now = 1_700_000_000_000;
        let d = LiveDesk {
            id: "abcd1234".into(),
            pid: Some(1),
            agent: "claude",
            app: None,
            account: None,
            title: "t".into(),
            project: "p".into(),
            project_path: "/p".into(),
            state: "asking",
            status: "waiting",
            idle_reason: None,
            activity: DeskActivity {
                kind: "talking".into(),
                tool: Some("AskUserQuestion".into()),
                label: Some("q".into()),
                since: None,
            },
            model: None,
            started_at: None,
            last_seen: None,
            interns: 2,
            meetings: 0,
            meeting_agents: 0,
            source_home: "/h".into(),
            source_id: "s".into(),
            source_file: None,
            openable: false,
        };
        let rep = HeadcountReport::from_desks(&[d], now);
        assert_eq!(rep.counts.desks, 1);
        assert_eq!(rep.counts.asking, 1);
        assert_eq!(rep.counts.interns, 2);
        assert!(rep.text.contains("1 desk, 0 working, 1 asking you, 0 waiting on agents, 0 errors, 2 interns."));
        assert!(rep.to_json().contains("\"structuredContent\""));
    }
}
