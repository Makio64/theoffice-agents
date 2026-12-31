//! Bounded parallel git batch reader (no shell, read-only `git log`).

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Matches `plugin/lib/collect.mjs` `GIT_JOBS = 6`.
pub const GIT_JOBS: usize = 6;
const GIT_TIMEOUT: Duration = Duration::from_secs(4);
const MAX_GIT_STDOUT: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct CommitEntry {
    pub sha: String,
    pub short: String,
    pub subject: String,
    pub ms: i64,
}

/// Read recent commits from a single git repository without spawning a shell,
/// disabling `.git/config` hooks/helpers (`gpg.program`, `fsmonitor`, `ext-diff`, `textconv`, lazy fetch),
/// and enforcing a 4-second deadline + 4 MiB output cap.
pub fn read_recent_commits(repo: &Path, since_iso: &str, max_count: usize) -> Vec<CommitEntry> {
    if !repo.is_absolute() || std::fs::symlink_metadata(repo.join(".git")).is_err() {
        return Vec::new();
    }
    let Ok(mut child) = Command::new("git")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .args([
            "-c", "safe.bareRepository=explicit",
            "-c", "core.fsmonitor=false",
            "-c", "log.showSignature=false",
            "-c", "gpg.program=false",
            "-c", "diff.external=",
            "-C",
        ])
        .arg(repo)
        .args([
            "log",
            "--no-show-signature",
            "--no-ext-diff",
            "--no-textconv",
            &format!("--since={since_iso}"),
            &format!("-n{}", max_count.min(200)),
            "--pretty=format:%H%x1f%h%x1f%ct%x1f%s",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    else {
        return Vec::new();
    };
    let Some(mut stdout) = child.stdout.take() else {
        let _ = child.kill();
        let _ = child.wait();
        return Vec::new();
    };
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::with_capacity(8192);
        let mut chunk = [0u8; 8192];
        while let Ok(n) = stdout.read(&mut chunk) {
            if n == 0 {
                break;
            }
            if buf.len().saturating_add(n) > MAX_GIT_STDOUT {
                return None;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        Some(buf)
    });
    let deadline = Instant::now() + GIT_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    let Some(status) = status else {
        return Vec::new();
    };
    if !status.success() {
        return Vec::new();
    }
    let Some(raw) = reader.join().ok().flatten() else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&raw);
    let mut commits = Vec::new();
    for line in text.lines() {
        let mut parts = line.splitn(4, '\x1f');
        let (Some(sha), Some(short), Some(ct), Some(subject)) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let Ok(secs) = ct.parse::<i64>() else {
            continue;
        };
        commits.push(CommitEntry {
            sha: sha.to_string(),
            short: short.to_string(),
            subject: crate::format::clip(&crate::format::redact(subject), 80),
            ms: secs.saturating_mul(1000),
        });
    }
    commits
}

/// Read recent commits across up to `GIT_JOBS` repositories in parallel.
pub fn read_repos_parallel(repos: &[PathBuf], since_iso: &str, max_per_repo: usize) -> Vec<(PathBuf, Vec<CommitEntry>)> {
    if repos.is_empty() {
        return Vec::new();
    }
    let next = Arc::new(AtomicUsize::new(0));
    let out = Arc::new(Mutex::new(Vec::with_capacity(repos.len())));
    let workers = GIT_JOBS.min(repos.len());
    let work = || loop {
        let idx = next.fetch_add(1, Ordering::Relaxed);
        let Some(repo) = repos.get(idx) else {
            break;
        };
        let commits = read_recent_commits(repo, since_iso, max_per_repo);
        out.lock().unwrap().push((repo.clone(), commits));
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
    Arc::try_unwrap(out).unwrap().into_inner().unwrap()
}
