//! Ultra-light native MCP stdio server (`office-mcp`).
//!
//! Replaces both `OfficeWait` AND idle Node `mcp.mjs` processes with a single
//! tiny native binary (<500 KiB, <2 MiB RSS, <2 ms response).
//!
//! Supports full MCP JSON-RPC 2.0 over stdio:
//! - `initialize` (2024-11-05 .. 2025-11-25)
//! - `ping`
//! - `tools/list` (`open_office`, `office_status`)
//! - `resources/list` & `resources/templates/list`
//! - `resources/read` (`ui://theoffice/dashboard.html`)
//! - `tools/call` for `office_status` (reuses running daemon `/status`, else runs
//!   native in-process `office_core::scan_live_snapshot` — zero Node spawn!)
//! - `tools/call` for `open_office` (reuses running daemon `dashboard-ready.json`,
//!   or optionally spawns `office-daemon` when `THEOFFICE_NATIVE_DAEMON=1`)

use std::io::{self, BufRead, Write};
use std::process::{Command, Stdio};
use std::time::Duration;

use office_core::crypto::base64_encode;
use office_core::json::{JsonWriter, Value, parse_json_str};
use office_core::ready::{
    ReadyRecord, fetch_status_json, probe_existing_dashboard, ready_file_path, read_ready_file,
    with_launch_lock,
};
use office_core::scanner::{LiveScannerCache, scan_live_snapshot};

const OFFICE_UI: &str = "ui://theoffice/dashboard.html";
const MIME: &str = "text/html;profile=mcp-app";
const VERSION: &str = "2.0.8";
const MAX_LINE_BYTES: usize = 1024 * 1024;
const VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"];
const RANGES: &[&str] = &["yesterday", "week", "month"];

fn max_back_for(view: &str) -> Option<u64> {
    match view {
        "live" | "timelapse" => Some(0),
        "today" => Some(3660),
        "week" | "work" => Some(520),
        "month" => Some(1200),
        _ => None,
    }
}

struct Selection {
    view: String,
    range: String,
    back: u64,
    quiet: Option<bool>,
    zoom: Option<bool>,
}

fn parse_selection(args: Option<&Value>) -> Result<Selection, ()> {
    let mut view = "live".to_string();
    let mut range = "week".to_string();
    let mut back = 0u64;
    let mut quiet = None;
    let mut zoom = None;

    if let Some(val) = args {
        let Some(map) = val.as_object() else {
            return Err(());
        };
        for (k, v) in map {
            match k.as_str() {
                "view" => {
                    let s = v.as_str().ok_or(())?;
                    if max_back_for(s).is_none() {
                        return Err(());
                    }
                    view = s.to_string();
                }
                "range" => {
                    let s = v.as_str().ok_or(())?;
                    if !RANGES.contains(&s) {
                        return Err(());
                    }
                    range = s.to_string();
                }
                "back" => {
                    back = v.as_u64().ok_or(())?;
                }
                "quiet" => quiet = Some(v.as_bool().ok_or(())?),
                "zoom" => zoom = Some(v.as_bool().ok_or(())?),
                _ => return Err(()),
            }
        }
    }

    let max_back = max_back_for(&view).ok_or(())?;
    if back > max_back {
        return Err(());
    }
    if view != "timelapse" {
        range = "week".to_string();
    }
    Ok(Selection {
        view,
        range,
        back,
        quiet,
        zoom,
    })
}

fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

fn office_app_html(panel_url: &str, origin: &str) -> String {
    let mut j = JsonWriter::with_capacity(panel_url.len() + 4);
    j.write_str(panel_url);
    let initial = j
        .finish()
        .replace('<', "\\u003c")
        .replace('>', "\\u003e")
        .replace('&', "\\u0026")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    let escaped = escape_html(panel_url);
    let origin = escape_html(origin);
    let script = format!(
        "(function(initial){{const base=new URL(initial),f=document.getElementById('office'),a=document.getElementById('fallback');\
const send=(m,p)=>parent.postMessage({{jsonrpc:'2.0',method:m,params:p}},'*');\
const maxBack={{live:0,today:3660,week:520,month:1200,work:520,timelapse:0}},ranges=['yesterday','week','month'];\
let vis=true,closed=false,changed=false;\
function v(){{f.contentWindow?.postMessage({{type:'theoffice:visibility',visible:vis&&!document.hidden&&!closed}},base.origin)}}\
f.addEventListener('load',v);document.addEventListener('visibilitychange',v);\
function show(val,deep){{if(typeof val!=='string')return;let u;try{{u=new URL(val,base)}}catch{{return}}\
if(u.origin!==base.origin||u.pathname!=='/'||u.username||u.password||u.hash)return;const q=u.searchParams;\
if(deep?!val.startsWith('/')||val.startsWith('//')||q.has('token'):q.get('token')!==base.searchParams.get('token'))return;\
const view=q.get('view')||'live';if(!Object.hasOwn(maxBack,view))return;\
const back=q.get('back')||'0';if(!/^(0|[1-9]\\d{{0,3}})$/.test(back)||Number(back)>maxBack[view])return;\
if(!ranges.includes(q.get('range')||'week'))return;\
const next=new URL(base);next.searchParams.set('view',view);\
for(const k of ['range','back','quiet','zoom'])if(q.has(k))next.searchParams.set(k,q.get(k));\
if(!changed&&f.src===next.href)return;changed=false;f.src=next.href;a.href=next.href}}\
const t=setTimeout(()=>{{if(!f.src&&!closed)show(initial)}},600);\
window.addEventListener('message',e=>{{if(e.source===f.contentWindow&&e.origin===base.origin&&e.data?.type==='theoffice:changed'){{changed=true;return}}\
if(closed||e.source!==parent||e.data?.jsonrpc!=='2.0')return;const{{id,method,result,params}}=e.data;\
if(id==='office-init'&&result){{send('ui/notifications/initialized',{{}});send('ui/notifications/size-changed',{{height:760}});const l=result.hostContext?.['openai/deepLink']?.url;if(l&&l!=='/')show(l,true)}}\
else if(method==='ui/notifications/tool-result')show(params?.structuredContent?.url);\
else if(method==='openai/notifications/navigate')show(params?.url,true);\
else if(method==='ui/resource-teardown'&&id!==undefined){{clearTimeout(t);closed=true;v();f.removeAttribute('src');parent.postMessage({{jsonrpc:'2.0',id,result:{{}}}},'*')}}}});\
parent.postMessage({{jsonrpc:'2.0',id:'office-init',method:'ui/initialize',params:{{protocolVersion:'2026-01-26',appInfo:{{name:'The Office',version:'{VERSION}'}},appCapabilities:{{availableDisplayModes:['inline','fullscreen']}}}}}},'*')}})({initial})"
    );
    let script_hash = base64_encode(&office_core::crypto::sha256(script.as_bytes()));
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; frame-src {origin}; script-src 'sha256-{script_hash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>The Office</title>\
<style>*{{box-sizing:border-box}}html,body{{margin:0;height:100%;background:#191919}}body{{display:flex;flex-direction:column}}\
iframe{{display:block;width:100%;flex:1;min-height:0;border:0}}a{{color:#f4ce65;font:12px system-ui}}footer{{padding:5px 10px}}\
@media(prefers-color-scheme:light){{html,body{{background:#f6f4ee}}a{{color:#785400}}}}</style></head><body>\
<iframe id=\"office\" title=\"The Office\" sandbox=\"allow-scripts allow-same-origin allow-downloads\"></iframe>\
<footer><a id=\"fallback\" href=\"{escaped}\" target=\"_blank\" rel=\"noopener noreferrer\">Open The Office in a browser</a></footer>\
<script>{script}</script></body></html>"
    )
}

fn load_icon_json() -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let bin_dir = exe.parent()?;
    let candidates = [
        bin_dir.join("../assets/icon.png"),
        bin_dir.join("../../plugin/assets/icon.png"),
    ];
    for p in candidates {
        if let Ok(meta) = std::fs::metadata(&p)
            && meta.is_file()
            && meta.len() > 0
            && meta.len() <= 2 * 1024 * 1024
            && let Ok(bytes) = std::fs::read(&p)
        {
            let b64 = base64_encode(&bytes);
            return Some(format!(
                "[{{\"src\":\"data:image/png;base64,{b64}\",\"mimeType\":\"image/png\",\"sizes\":[\"1024x1024\"]}}]"
            ));
        }
    }
    None
}

fn ensure_dashboard() -> Result<ReadyRecord, String> {
    let file = ready_file_path();
    if let Some(ready) = probe_existing_dashboard(&file, Duration::from_millis(1500)) {
        return Ok(ready);
    }
    let spawn_native = std::env::var("THEOFFICE_NATIVE_DAEMON").as_deref() == Ok("1");
    let exe = std::env::current_exe().map_err(|_| "Cannot locate office-mcp".to_string())?;
    let bin_dir = exe.parent().ok_or_else(|| "Invalid executable path".to_string())?;

    if spawn_native {
        let daemon = bin_dir.join("office-daemon");
        if daemon.is_file() {
            let _ = with_launch_lock(&file, || {
                let mut child = Command::new(&daemon)
                    .args(["--shared", "--idle", "30", "--print-ready"])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null())
                    .spawn()?;
                if let Some(out) = child.stdout.take() {
                    let mut line = String::new();
                    let _ = io::BufReader::new(out).read_line(&mut line);
                }
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                Ok(())
            })
            .map_err(|e| e.to_string())?;
            return read_ready_file(&file)
                .ok_or_else(|| "The Office dashboard did not publish a private address".to_string());
        }
    }

    // Delegate to scripts/dashboard.mjs WITHOUT holding the launch lock —
    // dashboard.mjs acquires dashboard-ready.json.lock itself (holding it here deadlocks 12s).
    let script = bin_dir
        .parent()
        .map(|p| p.join("scripts").join("dashboard.mjs"))
        .filter(|p| p.is_file());
    let Some(script_path) = script else {
        return Err("no dashboard binary available".to_string());
    };
    let status = Command::new("node")
        .args([script_path.to_string_lossy().as_ref(), "--detach", "--reuse"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err("dashboard launcher failed".to_string());
    }
    read_ready_file(&file).ok_or_else(|| "The Office dashboard did not publish a private address".to_string())
}

fn write_rpc_ok(out: &mut impl Write, id_raw: &str, result_json: &str) -> io::Result<()> {
    writeln!(out, "{{\"jsonrpc\":\"2.0\",\"id\":{id_raw},\"result\":{result_json}}}")?;
    out.flush()
}

fn write_rpc_err(out: &mut impl Write, id_raw: &str, code: i32, msg: &str) -> io::Result<()> {
    let mut w = JsonWriter::with_capacity(msg.len() + 64);
    w.raw("{\"jsonrpc\":\"2.0\",\"id\":");
    w.raw(id_raw);
    w.raw(",\"error\":{\"code\":");
    w.write_i64(code as i64);
    w.raw(",\"message\":");
    w.write_str(msg);
    w.raw("}}\n");
    out.write_all(w.finish().as_bytes())?;
    out.flush()
}

fn id_to_raw(id: &Value) -> String {
    let mut w = JsonWriter::with_capacity(32);
    w.write_value(id);
    w.finish()
}

fn build_tools_list(icons_json: Option<&str>) -> String {
    let icons_field = match icons_json {
        Some(j) => format!(",\"icons\":{j}"),
        None => String::new(),
    };
    format!(
        "{{\"tools\":[{{\"name\":\"open_office\",\"title\":\"The Office\"{icons_field},\"description\":\"Open a live pixel-art office of the coding agents on this computer beside the conversation. Includes Live, Today, Week, Month, departments, and Timelapse with navigation and exports. Returns a local URL for clients without MCP Apps; open it in the host browser panel when available.\",\"inputSchema\":{{\"type\":\"object\",\"properties\":{{\"view\":{{\"type\":\"string\",\"enum\":[\"live\",\"today\",\"week\",\"month\",\"work\",\"timelapse\"],\"default\":\"live\"}},\"range\":{{\"type\":\"string\",\"enum\":[\"yesterday\",\"week\",\"month\"],\"default\":\"week\"}},\"back\":{{\"type\":\"integer\",\"minimum\":0,\"maximum\":3660,\"default\":0}},\"quiet\":{{\"type\":\"boolean\",\"description\":\"Show fewer labels on the live floor.\"}},\"zoom\":{{\"type\":\"boolean\",\"description\":\"Draw larger desks and labels in a narrow panel.\"}}}},\"additionalProperties\":false}},\"annotations\":{{\"readOnlyHint\":true,\"destructiveHint\":false,\"idempotentHint\":true,\"openWorldHint\":false}},\"_meta\":{{\"ui\":{{\"resourceUri\":\"{OFFICE_UI}\"}},\"openai/outputTemplate\":\"{OFFICE_UI}\",\"openai/ui\":{{\"entrypoints\":[{{\"type\":\"thread\"}},{{\"type\":\"global\"}}]}},\"com.google.antigravity/ui\":{{\"entrypoints\":[{{\"type\":\"aux_pane\",\"title\":\"The Office\"}},{{\"type\":\"global\",\"title\":\"The Office\"}}]}},\"openai/toolInvocation/invoking\":\"Opening The Office\",\"openai/toolInvocation/invoked\":\"The Office is open\"}}}},{{\"name\":\"office_status\",\"title\":\"Office headcount\",\"description\":\"Get current desk counts by agent, including hands raised for you, errors and work in progress. No project or session names. Antigravity and Gemini share the gemini count. Use open_office for a visual dashboard.\",\"inputSchema\":{{\"type\":\"object\",\"properties\":{{}},\"additionalProperties\":false}},\"annotations\":{{\"readOnlyHint\":true,\"destructiveHint\":false,\"idempotentHint\":true,\"openWorldHint\":false}}}}]}}"
    )
}

fn handle_request(
    method: &str,
    params: Option<&Value>,
    cache: &mut LiveScannerCache,
    icons_cache: &mut Option<Option<String>>,
) -> Result<String, (i32, &'static str)> {
    match method {
        "initialize" => {
            let requested = params.and_then(|p| p.get_str("protocolVersion")).unwrap_or("");
            let proto = if VERSIONS.contains(&requested) {
                requested
            } else {
                VERSIONS[VERSIONS.len() - 1]
            };
            let icons = icons_cache.get_or_insert_with(load_icon_json).as_deref();
            let mut w = JsonWriter::with_capacity(512);
            w.raw("{\"protocolVersion\":");
            w.write_str(proto);
            w.raw(",\"serverInfo\":{\"name\":\"theoffice\",\"version\":");
            w.write_str(VERSION);
            w.raw(",\"title\":\"The Office\"");
            if let Some(j) = icons {
                w.raw(",\"icons\":");
                w.raw(j);
            }
            w.raw("},\"capabilities\":{\"tools\":{},\"resources\":{}},\"instructions\":\"Use open_office for the interactive office. Open its local URL in a host browser panel only if no app was shown. Use office_status for current counts by agent without opening a view.\"}");
            Ok(w.finish())
        }
        "ping" => Ok("{}".to_string()),
        "tools/list" => {
            let icons = icons_cache.get_or_insert_with(load_icon_json).as_deref();
            Ok(build_tools_list(icons))
        }
        "resources/list" => Ok(format!(
            "{{\"resources\":[{{\"uri\":\"{OFFICE_UI}\",\"name\":\"theoffice-dashboard\",\"title\":\"The Office\",\"description\":\"The live local pixel-art office.\",\"mimeType\":\"{MIME}\"}}]}}"
        )),
        "resources/templates/list" => Ok("{\"resourceTemplates\":[]}".to_string()),
        "tools/call" => {
            let name = params.and_then(|p| p.get_str("name")).unwrap_or("");
            let args = params.and_then(|p| p.get("arguments"));
            if name == "office_status" {
                if let Some(a) = args {
                    match a.as_object() {
                        Some(m) if m.is_empty() => {}
                        _ => {
                            return Ok("{\"isError\":true,\"content\":[{\"type\":\"text\",\"text\":\"Office headcount takes no arguments.\"}]}".to_string());
                        }
                    }
                }
                let file = ready_file_path();
                if let Some(ready) = probe_existing_dashboard(&file, Duration::from_millis(1500))
                    && let Some(json) = fetch_status_json(&ready, Duration::from_secs(15))
                {
                    return Ok(json);
                }
                // Zero-spawn native in-process scan! Never starts a daemon or Node.
                let snap = scan_live_snapshot(cache);
                return Ok(snap.headcount.to_json());
            }
            if name != "open_office" {
                return Err((-32602, "Unknown tool"));
            }
            let Ok(sel) = parse_selection(args) else {
                return Ok("{\"isError\":true,\"content\":[{\"type\":\"text\",\"text\":\"Choose a supported office view, replay range, and nonnegative calendar page.\"}]}".to_string());
            };
            let ready = ensure_dashboard().map_err(|_| (-32603, "The Office request failed"))?;
            let mut url = format!("{}&view={}", ready.panel_url, sel.view);
            if sel.view == "timelapse" {
                url.push_str("&range=");
                url.push_str(&sel.range);
            }
            if sel.back > 0 {
                url.push_str("&back=");
                url.push_str(&sel.back.to_string());
            }
            if let Some(q) = sel.quiet {
                url.push_str(if q { "&quiet=1" } else { "&quiet=0" });
            }
            if let Some(z) = sel.zoom {
                url.push_str(if z { "&zoom=1" } else { "&zoom=0" });
            }
            let mut w = JsonWriter::with_capacity(url.len() * 2 + 256);
            w.raw("{\"structuredContent\":{\"url\":");
            w.write_str(&url);
            w.raw(",\"view\":");
            w.write_str(&sel.view);
            w.raw(",\"range\":");
            w.write_str(&sel.range);
            w.raw(",\"back\":");
            w.write_u64(sel.back);
            w.raw("},\"content\":[{\"type\":\"text\",\"text\":");
            w.write_str(&format!(
                "The Office is ready: {url}\nOpen this local URL in the host's browser panel if the live app is not displayed."
            ));
            w.raw("}]}");
            Ok(w.finish())
        }
        "resources/read" => {
            let uri = params.and_then(|p| p.get_str("uri")).unwrap_or("");
            if uri != OFFICE_UI {
                return Err((-32602, "Unknown resource"));
            }
            let ready = ensure_dashboard().map_err(|_| (-32603, "The Office request failed"))?;
            let origin = format!("http://127.0.0.1:{}", ready.port);
            let html = office_app_html(&ready.panel_url, &origin);
            let mut w = JsonWriter::with_capacity(html.len() + 512);
            w.raw("{\"contents\":[{\"uri\":\"");
            w.raw(OFFICE_UI);
            w.raw("\",\"name\":\"theoffice-dashboard\",\"title\":\"The Office\",\"description\":\"The live local pixel-art office.\",\"mimeType\":\"");
            w.raw(MIME);
            w.raw("\",\"text\":");
            w.write_str(&html);
            w.raw(",\"_meta\":{\"ui\":{\"prefersBorder\":false,\"csp\":{\"frameDomains\":[");
            w.write_str(&origin);
            w.raw("]}},\"openai/ui\":{\"availableDisplayModes\":[\"inline\",\"fullscreen\"],\"preferredDisplayMode\":\"fullscreen\"},\"openai/widgetDescription\":\"The live office and its six activity views. No transcript data is sent to the model.\"}}]}");
            Ok(w.finish())
        }
        _ => Err((-32601, "Method not found")),
    }
}

fn clear_nonblock(fd: i32) {
    const F_GETFL: i32 = 3;
    const F_SETFL: i32 = 4;
    const O_NONBLOCK: i32 = 0x0004;
    unsafe extern "C" {
        fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    }
    unsafe {
        let flags = fcntl(fd, F_GETFL);
        if flags >= 0 && (flags & O_NONBLOCK) != 0 {
            let _ = fcntl(fd, F_SETFL, flags & !O_NONBLOCK);
        }
    }
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("office-mcp {VERSION}");
        return;
    }
    // Node/libuv leaves stdio in O_NONBLOCK across process.execve; clear it
    // so blocking stdin reads and stdout flushes never exit early on EAGAIN.
    clear_nonblock(0);
    clear_nonblock(1);
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = io::BufReader::with_capacity(8 * 1024, stdin.lock());
    let mut out = io::BufWriter::with_capacity(8 * 1024, stdout.lock());
    let mut line = Vec::with_capacity(1024);
    let mut cache = LiveScannerCache::default();
    let mut icons_cache: Option<Option<String>> = None;

    loop {
        line.clear();
        let mut too_long = false;
        loop {
            let Ok(avail) = reader.fill_buf() else {
                return;
            };
            if avail.is_empty() {
                if line.is_empty() {
                    return;
                }
                break;
            }
            if let Some(nl) = avail.iter().position(|&b| b == b'\n') {
                if line.len() + nl > MAX_LINE_BYTES {
                    too_long = true;
                } else {
                    line.extend_from_slice(&avail[..nl]);
                }
                reader.consume(nl + 1);
                break;
            } else {
                let len = avail.len();
                if line.len() + len > MAX_LINE_BYTES {
                    too_long = true;
                    reader.consume(len);
                    break;
                } else {
                    line.extend_from_slice(avail);
                }
                reader.consume(len);
            }
        }
        if too_long {
            let _ = io::stderr().write_all(b"The Office MCP request exceeds 1 MiB\n");
            std::process::exit(1);
        }
        let Ok(text) = std::str::from_utf8(&line) else {
            let _ = write_rpc_err(&mut out, "null", -32700, "Parse error");
            continue;
        };
        let trimmed = text.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some(msg) = parse_json_str(trimmed) else {
            let _ = write_rpc_err(&mut out, "null", -32700, "Parse error");
            continue;
        };
        let Some(obj) = msg.as_object() else {
            let _ = write_rpc_err(&mut out, "null", -32600, "Invalid request");
            continue;
        };
        let valid = obj.get("jsonrpc").and_then(Value::as_str) == Some("2.0")
            && obj.get("method").and_then(Value::as_str).is_some();
        if !valid {
            let id_raw = obj.get("id").map(id_to_raw).unwrap_or_else(|| "null".to_string());
            let _ = write_rpc_err(&mut out, &id_raw, -32600, "Invalid request");
            continue;
        }
        let Some(id_val) = obj.get("id") else {
            // Notifications (initialized, cancelled, etc.) produce no reply.
            continue;
        };
        let id_raw = id_to_raw(id_val);
        let Some(method) = obj.get("method").and_then(Value::as_str) else {
            let _ = write_rpc_err(&mut out, &id_raw, -32600, "Invalid request");
            continue;
        };
        let params = obj.get("params");
        let res = match handle_request(method, params, &mut cache, &mut icons_cache) {
            Ok(json) => write_rpc_ok(&mut out, &id_raw, &json),
            Err((code, err_msg)) => write_rpc_err(&mut out, &id_raw, code, err_msg),
        };
        if res.is_err() {
            return;
        }
    }
}
