//! Native macOS FSEvents watcher (with wake-pipe notification) scoped strictly
//! to session roots matching `plugin/lib/dashboard-watch.mjs` `TRAY_ROOTS`.
//!
//! Uses modern GCD `FSEventStreamSetDispatchQueue` (zero background Rust
//! thread, zero `CFRunLoop` stop race, zero polling timers while idle).
//! Event paths are treated purely as dirty hints and never opened directly.

use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::homes::AgentHome;

/// Session root subpaths monitored per agent (exact parity with `TRAY_ROOTS`).
pub fn watch_roots_for_homes(homes: &[AgentHome]) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for home in homes.iter().take(8) {
        let rels: &[&str] = match home.agent {
            "claude" => &["sessions", "projects"],
            "codex" => &["sessions"],
            "gemini" => &["antigravity/brain", "antigravity-cli/brain", "antigravity-ide/brain", "tmp"],
            "cursor" => &["projects"],
            "kimi" => &["sessions"],
            "grok" => &["sessions"],
            _ => &[],
        };
        for rel in rels {
            let p = home.dir.join(rel);
            if p.is_dir() {
                roots.push(p);
            }
        }
    }
    roots.truncate(24);
    roots
}

unsafe extern "C" {
    fn write(fd: i32, buf: *const std::ffi::c_void, count: usize) -> isize;
}

/// Handle to a running native watcher. Signals `wake_write_fd` with a single byte
/// when a monitored session root changes, waking the daemon's blocking `poll()`.
#[cfg(all(target_os = "macos", feature = "watch"))]
pub struct OfficeWatcher {
    stop_flag: Arc<AtomicBool>,
    stream: usize,
    queue: usize,
}

#[cfg(all(target_os = "macos", feature = "watch"))]
impl OfficeWatcher {
    pub fn start(roots: Vec<PathBuf>, wake_write_fd: i32) -> io::Result<Self> {
        use std::ffi::{c_char, c_void, CString};
        use std::ptr;

        let stop_flag = Arc::new(AtomicBool::new(false));
        if roots.is_empty() {
            return Ok(Self {
                stop_flag,
                stream: 0,
                queue: 0,
            });
        }

        type CFAllocatorRef = *const c_void;
        type CFArrayRef = *const c_void;
        type CFStringRef = *const c_void;
        type DispatchQueueRef = *mut c_void;
        type FSEventStreamRef = *mut c_void;
        type FSEventStreamEventFlags = u32;
        type FSEventStreamEventId = u64;

        const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
        const K_FS_EVENT_STREAM_EVENT_ID_SINCE_NOW: u64 = 0xffff_ffff_ffff_ffff;
        const K_FS_EVENT_STREAM_CREATE_FLAG_NO_DEFER: u32 = 0x0000_0002;
        const K_FS_EVENT_STREAM_CREATE_FLAG_FILE_EVENTS: u32 = 0x0000_0010;

        #[repr(C)]
        struct FSEventStreamContext {
            version: isize,
            info: *mut c_void,
            retain: Option<extern "C" fn(*const c_void) -> *const c_void>,
            release: Option<extern "C" fn(*const c_void)>,
            copy_description: Option<extern "C" fn(*const c_void) -> *const c_void>,
        }

        unsafe extern "C" {
            static kCFTypeArrayCallBacks: c_void;
            fn CFStringCreateWithCString(alloc: CFAllocatorRef, c_str: *const c_char, encoding: u32) -> CFStringRef;
            fn CFArrayCreate(
                alloc: CFAllocatorRef,
                values: *const *const c_void,
                num_values: isize,
                callbacks: *const c_void,
            ) -> CFArrayRef;
            fn CFRelease(cf: *const c_void);

            fn dispatch_queue_create(label: *const c_char, attr: *const c_void) -> DispatchQueueRef;
            fn dispatch_release(object: *mut c_void);

            fn FSEventStreamCreate(
                allocator: CFAllocatorRef,
                callback: extern "C" fn(
                    FSEventStreamRef,
                    *mut c_void,
                    usize,
                    *mut c_void,
                    *const FSEventStreamEventFlags,
                    *const FSEventStreamEventId,
                ),
                context: *mut FSEventStreamContext,
                paths_to_watch: CFArrayRef,
                since_when: FSEventStreamEventId,
                latency: f64,
                flags: u32,
            ) -> FSEventStreamRef;
            fn FSEventStreamSetDispatchQueue(stream: FSEventStreamRef, q: DispatchQueueRef);
            fn FSEventStreamStart(stream: FSEventStreamRef) -> bool;
        }

        struct CallbackState {
            wake_fd: i32,
            stop: Arc<AtomicBool>,
        }

        extern "C" fn release_state(info: *const c_void) {
            if !info.is_null() {
                unsafe {
                    drop(Box::from_raw(info as *mut CallbackState));
                }
            }
        }

        extern "C" fn on_event(
            _stream: FSEventStreamRef,
            info: *mut c_void,
            num_events: usize,
            _paths: *mut c_void,
            _flags: *const FSEventStreamEventFlags,
            _ids: *const FSEventStreamEventId,
        ) {
            if info.is_null() || num_events == 0 {
                return;
            }
            let state = unsafe { &*(info as *const CallbackState) };
            if state.stop.load(Ordering::Acquire) {
                return;
            }
            let byte: u8 = 1;
            let _ = unsafe { write(state.wake_fd, (&byte as *const u8).cast(), 1) };
        }

        unsafe {
            let mut cf_strs: Vec<CFStringRef> = Vec::with_capacity(roots.len());
            for root in &roots {
                let Some(s) = root.to_str() else { continue };
                let Ok(cs) = CString::new(s) else { continue };
                let cf = CFStringCreateWithCString(ptr::null(), cs.as_ptr(), K_CF_STRING_ENCODING_UTF8);
                if !cf.is_null() {
                    cf_strs.push(cf);
                }
            }
            if cf_strs.is_empty() {
                return Ok(Self {
                    stop_flag,
                    stream: 0,
                    queue: 0,
                });
            }
            let arr = CFArrayCreate(
                ptr::null(),
                cf_strs.as_ptr(),
                cf_strs.len() as isize,
                &raw const kCFTypeArrayCallBacks,
            );
            if arr.is_null() {
                for cf in cf_strs {
                    CFRelease(cf);
                }
                return Err(io::Error::other("CFArrayCreate failed"));
            }
            let q = dispatch_queue_create(c"theoffice.fsevents".as_ptr(), ptr::null());
            if q.is_null() {
                for cf in cf_strs {
                    CFRelease(cf);
                }
                CFRelease(arr);
                return Err(io::Error::other("dispatch_queue_create failed"));
            }
            let state = Box::into_raw(Box::new(CallbackState {
                wake_fd: wake_write_fd,
                stop: stop_flag.clone(),
            }));
            let mut ctx = FSEventStreamContext {
                version: 0,
                info: state.cast(),
                retain: None,
                release: Some(release_state),
                copy_description: None,
            };
            let stream = FSEventStreamCreate(
                ptr::null(),
                on_event,
                &mut ctx,
                arr,
                K_FS_EVENT_STREAM_EVENT_ID_SINCE_NOW,
                0.25,
                K_FS_EVENT_STREAM_CREATE_FLAG_NO_DEFER | K_FS_EVENT_STREAM_CREATE_FLAG_FILE_EVENTS,
            );
            for cf in cf_strs {
                CFRelease(cf);
            }
            CFRelease(arr);
            if stream.is_null() {
                release_state(state.cast());
                if !q.is_null() {
                    dispatch_release(q);
                }
                return Err(io::Error::other("FSEventStreamCreate failed"));
            }
            FSEventStreamSetDispatchQueue(stream, q);
            if !FSEventStreamStart(stream) {
                unsafe extern "C" {
                    fn FSEventStreamInvalidate(stream: FSEventStreamRef);
                    fn FSEventStreamRelease(stream: FSEventStreamRef);
                }
                FSEventStreamInvalidate(stream);
                FSEventStreamRelease(stream);
                dispatch_release(q);
                return Err(io::Error::other("FSEventStreamStart failed"));
            }
            Ok(Self {
                stop_flag,
                stream: stream as usize,
                queue: q as usize,
            })
        }
    }

    pub fn stop(self) {
        drop(self);
    }
}

#[cfg(all(target_os = "macos", feature = "watch"))]
impl Drop for OfficeWatcher {
    fn drop(&mut self) {
        use std::ffi::c_void;
        self.stop_flag.store(true, Ordering::Release);
        if self.stream != 0 {
            unsafe extern "C" {
                fn FSEventStreamStop(stream: *mut c_void);
                fn FSEventStreamInvalidate(stream: *mut c_void);
                fn FSEventStreamRelease(stream: *mut c_void);
                fn dispatch_release(object: *mut c_void);
            }
            unsafe {
                let s = self.stream as *mut c_void;
                FSEventStreamStop(s);
                FSEventStreamInvalidate(s);
                FSEventStreamRelease(s);
                if self.queue != 0 {
                    dispatch_release(self.queue as *mut c_void);
                }
            }
            self.stream = 0;
            self.queue = 0;
        }
    }
}

#[cfg(not(all(target_os = "macos", feature = "watch")))]
pub struct OfficeWatcher {
    stop_flag: Arc<AtomicBool>,
    handle: Option<std::thread::JoinHandle<()>>,
}

#[cfg(not(all(target_os = "macos", feature = "watch")))]
impl OfficeWatcher {
    pub fn start(roots: Vec<PathBuf>, wake_write_fd: i32) -> io::Result<Self> {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let stop_bg = stop_flag.clone();
        let handle = std::thread::Builder::new()
            .name("office-pollwatch".to_string())
            .spawn(move || {
                while !stop_bg.load(Ordering::Relaxed) {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    if !roots.is_empty() && !stop_bg.load(Ordering::Relaxed) {
                        let byte: u8 = 1;
                        let _ = unsafe { write(wake_write_fd, (&byte as *const u8).cast(), 1) };
                    }
                }
            })?;
        Ok(Self {
            stop_flag,
            handle: Some(handle),
        })
    }

    pub fn stop(self) {
        drop(self);
    }
}

#[cfg(not(all(target_os = "macos", feature = "watch")))]
impl Drop for OfficeWatcher {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}
