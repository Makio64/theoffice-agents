//! Tool name → activity kind, redacted desk labels, and agent ID normalization.
//! Mirrors `plugin/lib/activity.mjs` and `plugin/lib/cast.mjs`.

#[cfg(feature = "labels")]
use crate::format::{clip, redact};
use crate::json::Value;

pub const AGENT_IDS: [&str; 6] = ["claude", "codex", "gemini", "cursor", "kimi", "grok"];
pub const KINDS: [&str; 10] = [
    "coding", "reading", "terminal", "testing", "web",
    "delegating", "planning", "talking", "design", "tools",
];

pub fn agent_id(v: &str) -> &'static str {
    match v {
        "claude" => "claude",
        "codex" => "codex",
        "gemini" => "gemini",
        "cursor" => "cursor",
        "kimi" => "kimi",
        "grok" => "grok",
        _ => "claude",
    }
}

pub fn is_coding_tool(n: &str) -> bool {
    matches!(n, "Edit" | "Write" | "MultiEdit" | "NotebookEdit")
}

pub fn is_test_command(text: &str) -> bool {
    // Linear-time word-boundary scan matching activity.mjs TEST_RE.
    let lower = text.to_ascii_lowercase();
    let b = lower.as_bytes();
    let is_word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let needles: &[&[u8]] = &[
        b"test", b"tests", b"jest", b"vitest", b"pytest", b"mocha",
        b"playwright", b"node --test", b"cargo test", b"go test",
        b"npm test", b"npm run test", b"pnpm test",
    ];
    for needle in needles {
        let mut i = 0;
        while i + needle.len() <= b.len() {
            if b[i] == needle[0] && &b[i..i + needle.len()] == *needle {
                let left_ok = i == 0 || !is_word(b[i - 1]);
                let right_idx = i + needle.len();
                let right_ok = right_idx == b.len() || !is_word(b[right_idx]);
                if left_ok && right_ok {
                    return true;
                }
            }
            i += 1;
        }
    }
    false
}

pub fn kind_of(name: &str, command: Option<&str>, description: Option<&str>) -> &'static str {
    if is_coding_tool(name) {
        return "coding";
    }
    if matches!(name, "Read" | "Grep" | "Glob" | "LS" | "NotebookRead" | "ToolSearch") {
        return "reading";
    }
    if matches!(name, "Bash" | "Monitor" | "BashOutput" | "KillShell" | "TaskOutput") {
        if (name == "Bash" || name == "Monitor")
            && (command.is_some_and(is_test_command) || description.is_some_and(is_test_command))
        {
            return "testing";
        }
        return "terminal";
    }
    if matches!(name, "WebFetch" | "WebSearch") {
        return "web";
    }
    if matches!(name, "Agent" | "Task" | "Workflow" | "SendMessage" | "TaskStop") {
        return "delegating";
    }
    if matches!(name, "TodoWrite" | "mcp__ccd_turn__update_plan" | "ExitPlanMode" | "EnterPlanMode" | "Skill") {
        return "planning";
    }
    if matches!(name, "AskUserQuestion" | "mcp__ccd_turn__wrap_up" | "PushNotification" | "SendUserFile") {
        return "talking";
    }
    if name == "Artifact" {
        return "design";
    }
    if let Some(rest) = name.strip_prefix("mcp__") {
        let server = match rest.find("__") {
            Some(i) => &rest[..i],
            None => rest,
        }
        .to_ascii_lowercase();
        if server == "claude_browser" || server == "claude-in-chrome" || server.contains("browser") {
            return "web";
        }
        if server == "ccd_session" {
            return "delegating";
        }
        if server == "visualize" || server == "blender" || server.contains("figma") {
            return "design";
        }
        let tool = rest.rsplit("__").next().unwrap_or("").to_ascii_lowercase();
        if tool.contains("image") || tool.contains("video") || tool.contains("figma") || tool.contains("figjam") {
            return "design";
        }
    }
    "tools"
}

#[cfg(feature = "labels")]
fn basename(p: &str) -> &str {
    let trimmed = p.trim_end_matches(['/', '\\']);
    trimmed.rsplit(['/', '\\']).next().unwrap_or("")
}

#[cfg(feature = "labels")]
fn hostname(url: &str) -> &str {
    let Some(i) = url.find("://") else {
        return "";
    };
    let rest = &url[i + 3..];
    let after_at = match rest.find(['/', '?', '#']) {
        Some(end) => {
            let auth = &rest[..end];
            auth.rsplit('@').next().unwrap_or(auth)
        }
        None => rest.rsplit('@').next().unwrap_or(rest),
    };
    after_at.split([':', '/', '?', '#']).next().unwrap_or("")
}

#[cfg(feature = "labels")]
pub fn label_of(name: &str, input: Option<&Value>) -> String {
    let raw = match name {
        "Bash" | "Monitor" => input
            .and_then(|v| v.get_str("description"))
            .filter(|s| !s.is_empty())
            .or_else(|| input.and_then(|v| v.get_str("command")))
            .map(|s| s.chars().take(200).collect::<String>())
            .unwrap_or_default(),
        n if is_coding_tool(n) || n == "Read" || n == "NotebookRead" => input
            .and_then(|v| v.get_str("file_path").or_else(|| v.get_str("notebook_path")))
            .map(basename)
            .unwrap_or("")
            .to_string(),
        "Grep" | "Glob" => input
            .and_then(|v| v.get_str("pattern"))
            .unwrap_or("")
            .to_string(),
        "WebFetch" => input
            .and_then(|v| v.get_str("url"))
            .map(hostname)
            .unwrap_or("")
            .to_string(),
        "WebSearch" => input
            .and_then(|v| v.get_str("query"))
            .unwrap_or("")
            .to_string(),
        "Agent" | "Task" => input
            .and_then(|v| v.get_str("description").or_else(|| v.get_str("subagent_type")))
            .unwrap_or("")
            .to_string(),
        "Workflow" => input
            .and_then(|v| {
                v.get_str("workflowName")
                    .or_else(|| v.get_str("name"))
                    .or_else(|| {
                        v.get_str("scriptPath").map(|sp| {
                            let b = basename(sp);
                            b.strip_suffix(".mjs")
                                .or_else(|| b.strip_suffix(".js"))
                                .unwrap_or(b)
                        })
                    })
            })
            .unwrap_or("workflow")
            .to_string(),
        "Skill" => input
            .and_then(|v| v.get_str("skill"))
            .unwrap_or("")
            .to_string(),
        "AskUserQuestion" => input
            .and_then(|v| v.get("questions"))
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(|q| q.get_str("header"))
            .filter(|s| !s.is_empty())
            .unwrap_or("question")
            .to_string(),
        "TodoWrite" => "todo list".to_string(),
        n if n.starts_with("mcp__") => n.rsplit("__").next().unwrap_or(n).to_string(),
        n => n.to_string(),
    };
    clip(&redact(&raw), 40)
}

#[cfg(not(feature = "labels"))]
#[inline]
pub fn label_of(_name: &str, _input: Option<&Value>) -> String {
    String::new()
}

pub fn codex_tool_name(name: &str) -> &str {
    match name {
        "exec_command" | "shell" | "shell_command" | "local_shell" | "container_exec" | "unified_exec" | "write_stdin" => "Bash",
        "apply_patch" => "Edit",
        "update_plan" => "TodoWrite",
        "view_image" => "Read",
        "web_search" | "web_search_call" => "WebSearch",
        "web_fetch" => "WebFetch",
        "request_user_input" | "request_user_input_async" => "AskUserQuestion",
        "spawn_agent" => "Agent",
        "send_message" | "followup_task" => "SendMessage",
        "wait_agent" | "list_agents" => "TaskOutput",
        "close_agent" => "TaskStop",
        "sleep" => "Monitor",
        other => other,
    }
}

pub fn cursor_tool_name(name: &str) -> &str {
    match name {
        "Shell" | "run_terminal_cmd" => "Bash",
        "StrReplace" | "search_replace" | "EditFile" | "edit_file" | "Delete" | "delete_file" => "Edit",
        "MultiEdit" => "MultiEdit",
        "Write" | "write" => "Write",
        "ReadFile" | "read_file" | "Read" | "ReadLints" | "read_lints" => "Read",
        "LS" | "list_dir" => "LS",
        "Grep" | "grep" | "codebase_search" | "SemanticSearch" => "Grep",
        "Glob" | "glob_file_search" | "file_search" => "Glob",
        "WebSearch" | "web_search" => "WebSearch",
        "WebFetch" => "WebFetch",
        "TodoWrite" | "todo_write" => "TodoWrite",
        "Task" => "Agent",
        "CreatePlan" => "ExitPlanMode",
        "AskQuestion" | "ask_question" => "AskUserQuestion",
        "EditNotebook" => "NotebookEdit",
        other => other,
    }
}

pub fn gemini_tool_name(name: &str) -> &str {
    match name {
        "read_file" | "view_file" | "read_many_files" => "Read",
        "list_directory" | "list_dir" => "LS",
        "glob" | "find_by_name" => "Glob",
        "search_file_content" | "grep_search" | "codebase_search" => "Grep",
        "run_command" | "run_shell_command" => "Bash",
        "edit_file" | "replace" | "smart_edit" => "Edit",
        "write_file" | "create_file" | "write_to_file" => "Write",
        "manage_task" | "write_todos" | "save_memory" => "TodoWrite",
        "search_web" | "google_web_search" => "WebSearch",
        "web_fetch" | "read_url_content" => "WebFetch",
        "ask_question" | "ask_user" => "AskUserQuestion",
        "invoke_subagent" | "delegate_to_agent" | "codebase_investigator" => "Agent",
        "send_message" => "SendMessage",
        "schedule" => "Monitor",
        "browser_subagent" => "mcp__browser__subagent",
        other => other,
    }
}

pub fn kimi_tool_name(name: &str) -> &str {
    match name {
        "TodoList" | "SetTodoList" | "Think" => "TodoWrite",
        "StrReplace" | "StrReplaceFile" | "EditFile" => "Edit",
        "WriteFile" => "Write",
        "ReadFile" => "Read",
        "Shell" | "RunCommand" => "Bash",
        "Glob" => "Glob",
        "Grep" => "Grep",
        "SearchWeb" => "WebSearch",
        "FetchURL" => "WebFetch",
        "Task" => "Agent",
        other => other,
    }
}

pub fn grok_acp_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "read" => Some("Read"),
        "search" => Some("Grep"),
        "edit" | "delete" | "move" => Some("Edit"),
        "execute" => Some("Bash"),
        "fetch" => Some("WebFetch"),
        "think" => Some("TodoWrite"),
        "switch_mode" => Some("ExitPlanMode"),
        _ => None,
    }
}
