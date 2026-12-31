//! Safe local conversation opener for Codex and Antigravity on macOS.
//!
//! Matches `plugin/lib/conversation-opener.mjs`: accepts ONLY a verified UUID
//! from the local daemon's `desk_keys` map (never from raw browser input),
//! spawns executables directly with no shell, and checks Accessibility trust
//! before clicking the exact `/c/<uuid>` sidebar link in Antigravity.

use std::process::{Command, Stdio};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenResult {
    Opened,
    Accessibility,
    Unavailable,
    Failed,
}

impl OpenResult {
    pub fn http_status(self) -> u16 {
        match self {
            OpenResult::Opened => 204,
            OpenResult::Accessibility => 403,
            OpenResult::Unavailable => 409,
            OpenResult::Failed => 502,
        }
    }
}

pub fn is_uuid_ci(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 36 {
        return false;
    }
    for (i, &c) in b.iter().enumerate() {
        if matches!(i, 8 | 13 | 18 | 23) {
            if c != b'-' {
                return false;
            }
        } else if !c.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

#[cfg(target_os = "macos")]
const ANTIGRAVITY_JXA: &str = r#"function run(args){ObjC.import('Cocoa');ObjC.import('ApplicationServices');if(!$.AXIsProcessTrusted())return 'accessibility';const app=$.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.google.antigravity').firstObject;if(!app||!app.processIdentifier)return 'unavailable';const root=$.AXUIElementCreateApplication(app.processIdentifier);const path='/c/'+args[0];function get(n,k){const o=Ref();if(n&&$.AXUIElementCopyAttributeValue(n,$(k),o)===0)return ObjC.castRefToObject(o[0])}function search(n,k,l){const o=Ref();const q=$({AXSearchKey:k,AXDirection:'AXDirectionNext',AXResultsLimit:l});if($.AXUIElementCopyParameterizedAttributeValue(n,$('AXUIElementsForSearchPredicate'),q,o)===0)return ObjC.castRefToObject(o[0])}function sidebar(){const st=[get(root,'AXFocusedWindow')];for(let n=0;st.length&&n<48;n++){const node=st.pop();const role=ObjC.unwrap(get(node,'AXRole'));if(role==='AXWindow'||role==='AXGroup'){const ch=get(node,'AXChildren');if(ch)st.push(...ObjC.unwrap(ch))}else if(role==='AXWebArea'){const page=get(node,'AXURL');if(!page||ObjC.unwrap(page.host)!=='127.0.0.1')continue;const lm=search(node,'AXLandmarkSearchKey',1);if(!lm||!lm.count)continue;const nav=lm.firstObject;if(ObjC.unwrap(get(nav,'AXSubrole'))==='AXLandmarkNavigation')return{page,nav}}}}let t=sidebar();for(let i=0;!t&&i<8;i++){delay(0.2);t=sidebar()}if(!t)return 'unavailable';const links=search(t.nav,'AXLinkSearchKey',256);for(let i=0;links&&i<links.count;i++){const l=links.objectAtIndex(i);const u=get(l,'AXURL');if(!u||ObjC.unwrap(u.path)!==path)continue;const exp=ObjC.unwrap(t.page.scheme)+'://127.0.0.1:'+ObjC.unwrap(t.page.port)+path;if(ObjC.unwrap(u.absoluteString)!==exp)continue;const cls=get(get(l,'AXParent'),'AXDOMClassList');if(cls&&cls.containsObject($('agy-sidebar-row'))&&$.AXUIElementPerformAction(l,$('AXPress'))===0)return 'opened'}return 'unavailable'}"#;

#[cfg(target_os = "macos")]
fn run_with_timeout(cmd: &mut Command, timeout: std::time::Duration) -> Option<(bool, Vec<u8>)> {
    use std::io::Read;
    use std::time::Instant;
    let mut child = cmd.spawn().ok()?;
    let stdout_handle = child.stdout.take().map(|mut out| {
        std::thread::spawn(move || {
            let mut buf = Vec::with_capacity(256);
            let mut tmp = [0u8; 256];
            while let Ok(n) = out.read(&mut tmp) {
                if n == 0 || buf.len() >= 4096 {
                    break;
                }
                buf.extend_from_slice(&tmp[..n]);
            }
            buf
        })
    });
    let deadline = Instant::now() + timeout;
    let ok = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s.success(),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    let out = stdout_handle.and_then(|h| h.join().ok()).unwrap_or_default();
    Some((ok, out))
}

pub fn open_conversation(agent: &str, id: &str) -> OpenResult {
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (agent, id);
        return OpenResult::Unavailable;
    }
    #[cfg(target_os = "macos")]
    {
        use std::time::Duration;
        if !is_uuid_ci(id) {
            return OpenResult::Unavailable;
        }
        let limit = Duration::from_secs(5);
        match agent {
            "codex" => {
                let url = format!("codex://threads/{id}");
                let mut cmd = Command::new("/usr/bin/open");
                cmd.args(["-b", "com.openai.codex", &url])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                match run_with_timeout(&mut cmd, limit) {
                    Some((true, _)) => OpenResult::Opened,
                    _ => OpenResult::Failed,
                }
            }
            "antigravity" => {
                let mut open_cmd = Command::new("/usr/bin/open");
                open_cmd
                    .args(["-b", "com.google.antigravity"])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());
                if !matches!(run_with_timeout(&mut open_cmd, limit), Some((true, _))) {
                    return OpenResult::Failed;
                }
                let mut osa = Command::new("/usr/bin/osascript");
                osa.args(["-l", "JavaScript", "-e", ANTIGRAVITY_JXA, id])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::null());
                let Some((true, stdout)) = run_with_timeout(&mut osa, limit) else {
                    return OpenResult::Failed;
                };
                match String::from_utf8_lossy(&stdout).trim() {
                    "opened" => OpenResult::Opened,
                    "accessibility" => OpenResult::Accessibility,
                    "unavailable" => OpenResult::Unavailable,
                    _ => OpenResult::Failed,
                }
            }
            _ => OpenResult::Unavailable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_uuid_and_rejects_bad_targets() {
        assert!(is_uuid_ci("11111111-2222-3333-4444-555555555555"));
        assert!(!is_uuid_ci("../etc/passwd"));
        assert_eq!(open_conversation("codex", "not-a-uuid"), OpenResult::Unavailable);
        assert_eq!(open_conversation("claude", "11111111-2222-3333-4444-555555555555"), OpenResult::Unavailable);
    }
}
