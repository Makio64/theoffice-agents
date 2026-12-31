//! Shared local discovery and minimal loopback HTTP/1.1 client matching
//! `plugin/lib/shared-dashboard.mjs` (`ACTIONS_VERSION = "6"`).

use std::fs;
use std::io::{self, Write};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::crypto::{is_valid_token32, random_bytes, hex_lower};
use crate::homes::shared_ready_dir;
use crate::json::{JsonWriter, parse_json_str};

pub const ACTIONS_VERSION: &str = "6";

unsafe extern "C" {
    fn kill(pid: i32, sig: i32) -> i32;
    fn getuid() -> u32;
    fn socket(domain: i32, ty: i32, protocol: i32) -> i32;
    fn connect(fd: i32, addr: *const SockAddrIn, addrlen: u32) -> i32;
    fn fcntl(fd: i32, cmd: i32, ...) -> i32;
    fn poll(fds: *mut PollFd, nfds: u32, timeout: i32) -> i32;
    fn read(fd: i32, buf: *mut std::ffi::c_void, count: usize) -> isize;
    fn write(fd: i32, buf: *const std::ffi::c_void, count: usize) -> isize;
    fn close(fd: i32) -> i32;
    fn getsockopt(fd: i32, level: i32, optname: i32, optval: *mut std::ffi::c_void, optlen: *mut u32) -> i32;
}

#[repr(C)]
struct PollFd {
    fd: i32,
    events: i16,
    revents: i16,
}

#[cfg(target_os = "macos")]
#[repr(C)]
struct SockAddrIn {
    sin_len: u8,
    sin_family: u8,
    sin_port: u16,
    sin_addr: u32,
    sin_zero: [u8; 8],
}

#[cfg(not(target_os = "macos"))]
#[repr(C)]
struct SockAddrIn {
    sin_family: u16,
    sin_port: u16,
    sin_addr: u32,
    sin_zero: [u8; 8],
}

struct LoopbackFd(i32);

impl Drop for LoopbackFd {
    fn drop(&mut self) {
        unsafe { close(self.0) };
    }
}

impl LoopbackFd {
    fn connect(port: u16, timeout: Duration) -> Option<Self> {
        const AF_INET: i32 = 2;
        const SOCK_STREAM: i32 = 1;
        const F_GETFL: i32 = 3;
        const F_SETFL: i32 = 4;
        #[cfg(target_os = "macos")]
        const O_NONBLOCK: i32 = 0x0004;
        #[cfg(not(target_os = "macos"))]
        const O_NONBLOCK: i32 = 0x0800;
        const POLLOUT: i16 = 0x0004;
        #[cfg(target_os = "macos")]
        const EINPROGRESS: i32 = 36;
        #[cfg(not(target_os = "macos"))]
        const EINPROGRESS: i32 = 115;
        #[cfg(target_os = "macos")]
        const SOL_SOCKET: i32 = 0xffff;
        #[cfg(not(target_os = "macos"))]
        const SOL_SOCKET: i32 = 1;
        #[cfg(target_os = "macos")]
        const SO_ERROR: i32 = 0x1007;
        #[cfg(not(target_os = "macos"))]
        const SO_ERROR: i32 = 4;

        let fd = unsafe { socket(AF_INET, SOCK_STREAM, 0) };
        if fd < 0 {
            return None;
        }
        let guard = LoopbackFd(fd);
        let flags = unsafe { fcntl(fd, F_GETFL) };
        if flags < 0 || unsafe { fcntl(fd, F_SETFL, flags | O_NONBLOCK) } < 0 {
            return None;
        }
        // Strictly 127.0.0.1 in network byte order; DNS is never invoked.
        let addr = SockAddrIn {
            #[cfg(target_os = "macos")]
            sin_len: std::mem::size_of::<SockAddrIn>() as u8,
            #[cfg(target_os = "macos")]
            sin_family: AF_INET as u8,
            #[cfg(not(target_os = "macos"))]
            sin_family: AF_INET as u16,
            sin_port: port.to_be(),
            sin_addr: u32::from_be_bytes([127, 0, 0, 1]).to_be(),
            sin_zero: [0; 8],
        };
        let rc = unsafe { connect(fd, &addr, std::mem::size_of::<SockAddrIn>() as u32) };
        if rc != 0 {
            if io::Error::last_os_error().raw_os_error() != Some(EINPROGRESS) {
                return None;
            }
            let mut pfd = PollFd {
                fd,
                events: POLLOUT,
                revents: 0,
            };
            let ms = timeout.as_millis().clamp(1, i32::MAX as u128) as i32;
            if unsafe { poll(&mut pfd, 1, ms) } <= 0 {
                return None;
            }
            let mut err: i32 = 0;
            let mut len = std::mem::size_of::<i32>() as u32;
            if unsafe { getsockopt(fd, SOL_SOCKET, SO_ERROR, (&mut err as *mut i32).cast(), &mut len) } != 0 || err != 0 {
                return None;
            }
        }
        Some(guard)
    }

    fn write_all(&self, mut buf: &[u8], deadline: Instant) -> bool {
        const POLLOUT: i16 = 0x0004;
        while !buf.is_empty() {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return false;
            }
            let mut pfd = PollFd {
                fd: self.0,
                events: POLLOUT,
                revents: 0,
            };
            let rc = unsafe { poll(&mut pfd, 1, left.as_millis().clamp(1, i32::MAX as u128) as i32) };
            if rc <= 0 {
                return false;
            }
            let n = unsafe { write(self.0, buf.as_ptr().cast(), buf.len()) };
            if n <= 0 {
                return false;
            }
            buf = &buf[n as usize..];
        }
        true
    }

    fn read_some(&self, buf: &mut [u8], deadline: Instant) -> Result<usize, bool> {
        const POLLIN: i16 = 0x0001;
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(true); // timed out
        }
        let mut pfd = PollFd {
            fd: self.0,
            events: POLLIN,
            revents: 0,
        };
        let rc = unsafe { poll(&mut pfd, 1, left.as_millis().clamp(1, i32::MAX as u128) as i32) };
        if rc == 0 {
            return Err(true);
        }
        if rc < 0 {
            return Err(false);
        }
        let n = unsafe { read(self.0, buf.as_mut_ptr().cast(), buf.len()) };
        if n < 0 {
            Err(false)
        } else {
            Ok(n as usize)
        }
    }
}

pub fn current_uid() -> u32 {
    unsafe { getuid() }
}

pub fn pid_alive(pid: u32) -> bool {
    if pid == 0 || pid > i32::MAX as u32 {
        return false;
    }
    let rc = unsafe { kill(pid as i32, 0) };
    if rc == 0 {
        return true;
    }
    // EPERM is 1 on macOS and Linux.
    io::Error::last_os_error().raw_os_error() == Some(1)
}

pub fn ready_file_path() -> PathBuf {
    shared_ready_dir().join("dashboard-ready.json")
}

#[derive(Debug, Clone)]
pub struct ReadyRecord {
    pub url: String,
    pub panel_url: String,
    pub port: u16,
    pub pid: u32,
    pub token: String,
    pub panel_token: String,
}

fn parse_owner_url(url: &str) -> Option<(u16, String)> {
    let rest = url.strip_prefix("http://127.0.0.1:")?;
    let (port_str, tok) = rest.split_once("/?token=")?;
    if port_str.is_empty() || port_str.starts_with('0') || !port_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let port: u16 = port_str.parse().ok()?;
    if port == 0 || !is_valid_token32(tok) {
        return None;
    }
    Some((port, tok.to_string()))
}

pub fn read_ready_file(file: &Path) -> Option<ReadyRecord> {
    let meta = fs::symlink_metadata(file).ok()?;
    if !meta.file_type().is_file() || meta.len() > 4096 {
        return None;
    }
    if meta.uid() != current_uid() || (meta.mode() & 0o077) != 0 {
        return None;
    }
    let text = fs::read_to_string(file).ok()?;
    let val = parse_json_str(&text)?;
    let version = val.get_str("version")?;
    if version != ACTIONS_VERSION {
        return None;
    }
    let pid = val.get("pid").and_then(|v| v.as_u64())?;
    if pid == 0 || pid > i32::MAX as u64 || !pid_alive(pid as u32) {
        return None;
    }
    let url = val.get_str("url")?;
    let (port, token) = parse_owner_url(url)?;
    let panel_token = val.get_str("panelToken")?;
    if !is_valid_token32(panel_token) || panel_token == token {
        return None;
    }
    Some(ReadyRecord {
        url: url.to_string(),
        panel_url: format!("http://127.0.0.1:{port}/?token={panel_token}"),
        port,
        pid: pid as u32,
        token,
        panel_token: panel_token.to_string(),
    })
}

fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    if fs::symlink_metadata(dir).is_err() {
        fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    }
    let meta = fs::symlink_metadata(dir)?;
    if !meta.file_type().is_dir() || meta.uid() != current_uid() {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "untrusted cache directory"));
    }
    let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    Ok(())
}

/// Write a private `0o600` file atomically inside a `0o700` directory.
pub fn write_private_atomic(file: &Path, content: &[u8]) -> io::Result<()> {
    use std::os::unix::fs::OpenOptionsExt;
    let dir = file.parent().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no parent"))?;
    ensure_private_dir(dir)?;
    let mut rnd = [0u8; 8];
    random_bytes(&mut rnd);
    let tmp = dir.join(format!(".{}.{}.tmp", file.file_name().and_then(|n| n.to_str()).unwrap_or("tmp"), hex_lower(&rnd)));
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&tmp)?;
    let res = f.write_all(content).and_then(|_| f.flush());
    drop(f);
    if let Err(e) = res {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    if let Err(e) = fs::rename(&tmp, file) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

pub fn write_ready_record(file: &Path, port: u16, pid: u32, owner_token: &str, panel_token: &str) -> io::Result<()> {
    let url = format!("http://127.0.0.1:{port}/?token={owner_token}");
    let mut w = JsonWriter::with_capacity(192);
    w.raw("{\"url\":");
    w.write_str(&url);
    w.raw(",\"pid\":");
    w.write_u64(pid as u64);
    w.raw(",\"panelToken\":");
    w.write_str(panel_token);
    w.raw(",\"version\":");
    w.write_str(ACTIONS_VERSION);
    w.raw("}\n");
    write_private_atomic(file, w.finish().as_bytes())
}

pub fn forget_ready_record(file: &Path, own_pid: u32) {
    let Ok(meta) = fs::symlink_metadata(file) else { return };
    if !meta.file_type().is_file() || meta.len() > 4096 || meta.uid() != current_uid() {
        return;
    }
    if let Ok(text) = fs::read_to_string(file)
        && let Some(val) = parse_json_str(&text)
        && val.get("pid").and_then(|v| v.as_u64()) == Some(own_pid as u64)
    {
        let _ = fs::remove_file(file);
    }
}

/// Probe a loopback dashboard via `HEAD /?token=<panelToken>`.
/// Never follows redirects, never resolves DNS, and never transmits the owner token.
pub fn probe_existing_dashboard(file: &Path, timeout: Duration) -> Option<ReadyRecord> {
    let ready = read_ready_file(file)?;
    let deadline = Instant::now() + timeout;
    let stream = LoopbackFd::connect(ready.port, timeout)?;
    let req = format!(
        "HEAD /?token={} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        ready.panel_token, ready.port
    );
    if !stream.write_all(req.as_bytes(), deadline) {
        return None;
    }
    let mut buf = [0u8; 4096];
    let mut filled = 0;
    loop {
        match stream.read_some(&mut buf[filled..], deadline) {
            Ok(0) => break,
            Ok(n) => {
                filled += n;
                if filled == buf.len() || buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
            // Match shared-dashboard.mjs: a slow live PID is kept, not duplicated.
            Err(true) => return Some(ready),
            Err(false) => return None,
        }
    }
    let head = std::str::from_utf8(&buf[..filled]).ok()?;
    let mut lines = head.split("\r\n");
    let status = lines.next()?;
    if !status.starts_with("HTTP/1.1 200") && !status.starts_with("HTTP/1.0 200") {
        return None;
    }
    let version_ok = lines.any(|line| {
        if let Some((k, v)) = line.split_once(':') {
            k.trim().eq_ignore_ascii_case("x-office-actions") && v.trim() == ACTIONS_VERSION
        } else {
            false
        }
    });
    version_ok.then_some(ready)
}

/// Fetch `GET /status?token=<panelToken>` from a running loopback dashboard.
/// Rejects redirects, non-200 responses, and bodies larger than 16 KiB.
pub fn fetch_status_json(ready: &ReadyRecord, timeout: Duration) -> Option<String> {
    let deadline = Instant::now() + timeout;
    let stream = LoopbackFd::connect(ready.port, timeout)?;
    let req = format!(
        "GET /status?token={} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n",
        ready.panel_token, ready.port
    );
    if !stream.write_all(req.as_bytes(), deadline) {
        return None;
    }
    let mut buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 4096];
    loop {
        match stream.read_some(&mut tmp, deadline) {
            Ok(0) => break,
            Ok(n) => {
                if buf.len() + n > 32 * 1024 {
                    return None;
                }
                buf.extend_from_slice(&tmp[..n]);
            }
            Err(_) => return None,
        }
    }
    let split = buf.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&buf[..split]).ok()?;
    let status = head.split("\r\n").next()?;
    if !status.starts_with("HTTP/1.1 200") && !status.starts_with("HTTP/1.0 200") {
        return None;
    }
    let body = &buf[split + 4..];
    if body.len() > 16_384 {
        return None;
    }
    let body_str = std::str::from_utf8(body).ok()?;
    // Handle Transfer-Encoding: chunked cleanly if sent by Node HTTP.
    let is_chunked = head.split("\r\n").any(|l| {
        l.split_once(':')
            .is_some_and(|(k, v)| k.trim().eq_ignore_ascii_case("transfer-encoding") && v.to_ascii_lowercase().contains("chunked"))
    });
    let payload = if is_chunked {
        decode_chunked(body)?
    } else {
        body_str.to_string()
    };
    if payload.len() > 16_384 {
        return None;
    }
    // Validate JSON before forwarding to MCP host.
    parse_json_str(&payload)?;
    Some(payload)
}

fn decode_chunked(input: &[u8]) -> Option<String> {
    const MAX_STATUS_BODY: usize = 16_384;
    let mut out = Vec::new();
    let mut i = 0;
    loop {
        let crlf = input[i..].windows(2).position(|w| w == b"\r\n")?;
        let size_str = std::str::from_utf8(&input[i..i + crlf]).ok()?.split(';').next()?.trim();
        let size = usize::from_str_radix(size_str, 16).ok()?;
        i += crlf + 2;
        if size == 0 {
            break;
        }
        if size > MAX_STATUS_BODY || out.len().saturating_add(size) > MAX_STATUS_BODY {
            return None;
        }
        let end = i.checked_add(size)?;
        let next = end.checked_add(2)?;
        if next > input.len() || &input[end..next] != b"\r\n" {
            return None;
        }
        out.extend_from_slice(&input[i..end]);
        i = next;
    }
    String::from_utf8(out).ok()
}

/// Cross-process atomic directory lock matching `shared-dashboard.mjs` `withLaunchLock`.
pub fn with_launch_lock<T>(file: &Path, f: impl FnOnce() -> io::Result<T>) -> io::Result<Option<T>> {
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    let dir = file.parent().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no parent"))?;
    ensure_private_dir(dir)?;
    let lock = file.with_extension("json.lock");
    let mut rnd = [0u8; 8];
    random_bytes(&mut rnd);
    let my_pid = std::process::id();
    let marker = format!("{my_pid}-{}", hex_lower(&rnd));
    let mut claim = PathBuf::from(format!("{}.{}", lock.display(), marker));
    fs::DirBuilder::new().mode(0o700).create(&claim)?;
    let marker_file = claim.join(&marker);
    let result = (|| -> io::Result<Option<T>> {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&marker_file)?;
        let deadline = Instant::now() + Duration::from_secs(12);
        loop {
            match fs::rename(&claim, &lock) {
                Ok(()) => {
                    claim = lock.clone();
                    break;
                }
                Err(e) if matches!(e.kind(), io::ErrorKind::AlreadyExists | io::ErrorKind::PermissionDenied) || e.raw_os_error() == Some(66) => {}
                Err(e) => return Err(e),
            }
            if let Ok(meta) = fs::symlink_metadata(&lock) {
                if !meta.is_dir() {
                    return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid launch lock"));
                }
                if let Ok(mut rd) = fs::read_dir(&lock) {
                    let owner = rd.next().and_then(Result::ok).map(|e| e.file_name().to_string_lossy().into_owned());
                    let dead = match owner.as_deref() {
                        None => true,
                        Some(name) => name
                            .split_once('-')
                            .and_then(|(p, h)| if h.len() == 16 { p.parse::<u32>().ok() } else { None })
                            .is_some_and(|p| !pid_alive(p)),
                    };
                    if dead {
                        if let Some(name) = owner {
                            let _ = fs::remove_file(lock.join(name));
                        }
                        let _ = fs::remove_dir(&lock);
                        continue;
                    }
                }
            }
            if Instant::now() >= deadline {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "launch lock timeout"));
            }
            std::thread::sleep(Duration::from_millis(50));
            if probe_existing_dashboard(file, Duration::from_millis(1500)).is_some() {
                return Ok(None);
            }
        }
        if probe_existing_dashboard(file, Duration::from_millis(1500)).is_some() {
            return Ok(None);
        }
        f().map(Some)
    })();
    let _ = fs::remove_file(claim.join(&marker));
    let _ = fs::remove_dir(&claim);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forget_ready_record_only_removes_matching_pid() {
        let dir = std::env::temp_dir().join(format!("office-ready-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let file = dir.join("dashboard-ready.json");
        write_ready_record(&file, 12345, 4242, "a".repeat(32).as_str(), "b".repeat(32).as_str()).unwrap();
        forget_ready_record(&file, 9999);
        assert!(file.is_file(), "must not remove another PID's ready file");
        forget_ready_record(&file, 4242);
        assert!(!file.exists(), "must remove matching PID's ready file");
        let _ = fs::remove_dir_all(&dir);
    }
}
