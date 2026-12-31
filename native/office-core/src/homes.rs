//! Read-only discovery of all 6 coding-agent homes and multi-account siblings.
//!
//! Strictly mirrors `plugin/lib/agents.mjs` `agentHomes()` while never opening
//! credential files (`auth.json`, oauth tokens, `.key` files) or databases.

use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use crate::activity::AGENT_IDS;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentHome {
    pub agent: &'static str,
    pub dir: PathBuf,
    pub label: Option<String>,
    pub prefix: String,
    pub is_default: bool,
}

struct HomeSpec {
    agent: &'static str,
    base: &'static str,
    env_key: Option<&'static str>,
    env_is_parent: bool,
    marks: &'static [&'static str],
}

const SPECS: &[HomeSpec] = &[
    HomeSpec {
        agent: "claude",
        base: ".claude",
        env_key: Some("CLAUDE_CONFIG_DIR"),
        env_is_parent: false,
        marks: &["projects", "sessions"],
    },
    HomeSpec {
        agent: "codex",
        base: ".codex",
        env_key: Some("CODEX_HOME"),
        env_is_parent: false,
        marks: &["sessions", "archived_sessions"],
    },
    HomeSpec {
        agent: "gemini",
        base: ".gemini",
        env_key: Some("GEMINI_CLI_HOME"),
        env_is_parent: true,
        marks: &["tmp", "antigravity", "antigravity-cli", "antigravity-ide"],
    },
    HomeSpec {
        agent: "cursor",
        base: ".cursor",
        env_key: None,
        env_is_parent: false,
        marks: &["projects"],
    },
    HomeSpec {
        agent: "grok",
        base: ".grok",
        env_key: Some("GROK_HOME"),
        env_is_parent: false,
        marks: &["sessions"],
    },
];

pub fn user_home_dir() -> Option<PathBuf> {
    if let Some(h) = env::var_os("THEOFFICE_HOME").filter(|s| !s.is_empty()) {
        return Some(PathBuf::from(h));
    }
    env::var_os("HOME").filter(|s| !s.is_empty()).map(PathBuf::from)
}

pub fn default_cache_dir() -> PathBuf {
    if let Some(d) = env::var_os("THEOFFICE_CACHE_DIR").filter(|s| !s.is_empty()) {
        return PathBuf::from(d);
    }
    if let Some(d) = env::var_os("CLAUDE_PLUGIN_DATA").filter(|s| !s.is_empty()) {
        return PathBuf::from(d);
    }
    user_home_dir()
        .unwrap_or_else(|| PathBuf::from("/"))
        .join(".cache")
        .join("theoffice")
}

/// Shared ready file directory (always `THEOFFICE_CACHE_DIR` or `THEOFFICE_HOME/.cache/theoffice`).
pub fn shared_ready_dir() -> PathBuf {
    if let Some(d) = env::var_os("THEOFFICE_CACHE_DIR").filter(|s| !s.is_empty()) {
        return PathBuf::from(d);
    }
    user_home_dir()
        .unwrap_or_else(|| PathBuf::from("/"))
        .join(".cache")
        .join("theoffice")
}

pub fn enabled_agents() -> Vec<&'static str> {
    match env::var("THEOFFICE_AGENTS") {
        Ok(raw) if !raw.trim().is_empty() => raw
            .split(',')
            .map(|s| s.trim().to_ascii_lowercase())
            .filter_map(|id| AGENT_IDS.iter().copied().find(|&a| a == id))
            .collect(),
        _ => AGENT_IDS.to_vec(),
    }
}

fn label_of(dir: &Path, base: &str) -> Option<String> {
    let raw = dir.file_name()?.to_string_lossy().to_ascii_lowercase();
    let name = raw.strip_prefix('.').unwrap_or(&raw);
    let b = base.strip_prefix('.').unwrap_or(base);
    let sub = if name == b {
        ""
    } else if let Some(rest) = name.strip_prefix(&format!("{b}-")) {
        rest
    } else {
        name
    };
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in sub.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '-' {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.chars().take(24).collect())
    }
}

fn is_dir(path: &Path) -> bool {
    fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false)
}

pub fn discover_homes(root: Option<&Path>, agents: &[&str]) -> Vec<AgentHome> {
    let mut raw: Vec<(&'static str, PathBuf, Option<String>, bool)> = Vec::new();
    let mut seen: HashSet<PathBuf> = HashSet::new();
    let mut siblings: Option<Vec<fs::DirEntry>> = None;

    let mut add = |agent: &'static str, dir: PathBuf, label: Option<String>, is_default: bool| {
        let Ok(real) = fs::canonicalize(&dir) else {
            return;
        };
        if !seen.insert(real) {
            return;
        }
        raw.push((agent, dir, label, is_default));
    };

    for &agent in agents {
        if agent == "kimi" {
            let desktop = root.map(|r| {
                #[cfg(target_os = "macos")]
                {
                    r.join("Library/Application Support/kimi-desktop/daimon-share/daimon/runtime/kimi-code/home")
                }
                #[cfg(not(target_os = "macos"))]
                {
                    r.join(".config/kimi-desktop/daimon-share/daimon/runtime/kimi-code/home")
                }
            });
            let c1 = env::var_os("KIMI_CODE_HOME")
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .or_else(|| root.map(|r| r.join(".kimi-code")));
            let c3 = env::var_os("KIMI_SHARE_DIR")
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .or_else(|| root.map(|r| r.join(".kimi")));
            for dir in [c1, desktop, c3].into_iter().flatten() {
                if is_dir(&dir.join("sessions")) {
                    add("kimi", dir, None, true);
                }
            }
            continue;
        }
        let Some(spec) = SPECS.iter().find(|s| s.agent == agent) else {
            continue;
        };
        let has_mark = |d: &Path| spec.marks.iter().any(|m| is_dir(&d.join(m)));
        let Some(root_dir) = root else {
            continue;
        };
        let def = root_dir.join(spec.base);
        if has_mark(&def) {
            add(spec.agent, def, None, true);
        }
        if let Some(env_key) = spec.env_key
            && let Some(val) = env::var_os(env_key).filter(|s| !s.is_empty())
        {
            let p = PathBuf::from(val);
            let candidate = if spec.env_is_parent { p.join(spec.base) } else { p };
            if candidate.is_absolute() && has_mark(&candidate) {
                let lbl = label_of(&candidate, spec.base);
                add(spec.agent, candidate, lbl, false);
            }
        }
        let entries = siblings.get_or_insert_with(|| {
            fs::read_dir(root_dir)
                .map(|rd| rd.filter_map(Result::ok).collect())
                .unwrap_or_default()
        });
        let prefix = format!("{}-", spec.base);
        for ent in entries.iter() {
            let name = ent.file_name();
            let name_str = name.to_string_lossy();
            if !name_str.starts_with(&prefix) {
                continue;
            }
            let Ok(ft) = ent.file_type() else {
                continue;
            };
            if !(ft.is_dir() || ft.is_symlink()) {
                continue;
            }
            let dir = root_dir.join(name);
            if has_mark(&dir) {
                let lbl = label_of(&dir, spec.base);
                add(spec.agent, dir, lbl, false);
            }
        }
    }

    let counts = |a: &str| raw.iter().filter(|x| x.0 == a).count();
    raw.iter()
        .map(|(agent, dir, label, is_default)| {
            let many = counts(agent) > 1 && *agent != "kimi";
            let final_label = if many {
                if *is_default {
                    Some("main".to_string())
                } else {
                    label.clone().or_else(|| Some("other".to_string()))
                }
            } else {
                None
            };
            let prefix = if *agent == "claude" && *is_default {
                String::new()
            } else if *is_default {
                format!("@{agent}/")
            } else {
                let fallback = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                format!("@{agent}.{}/", label.as_deref().unwrap_or(&fallback))
            };
            AgentHome {
                agent,
                dir: dir.clone(),
                label: final_label,
                prefix,
                is_default: *is_default,
            }
        })
        .collect()
}
