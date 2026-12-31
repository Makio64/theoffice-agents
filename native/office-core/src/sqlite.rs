//! Read-only SQLite reader for `history-v1.sqlite` (`application_id = 0x4f484931`,
//! matching `plugin/lib/history-index.mjs`). Links macOS system `libsqlite3`.

use std::ffi::{c_char, c_int, c_void, CString};
use std::path::Path;
use std::ptr;

use crate::json::parse_json_str;

pub const HISTORY_APP_ID: i64 = 0x4f48_4931; // "OHI1"
const SQLITE_OPEN_READONLY: c_int = 0x0000_0001;
const SQLITE_OPEN_NOFOLLOW: c_int = 0x0100_0000;
const SQLITE_TRANSIENT: isize = -1;
const MAX_COL_BYTES: usize = 8 * 1024 * 1024;
const SQLITE_OK: c_int = 0;
const SQLITE_ROW: c_int = 100;

unsafe extern "C" {
    fn sqlite3_open_v2(filename: *const c_char, pp_db: *mut *mut c_void, flags: c_int, z_vfs: *const c_char) -> c_int;
    fn sqlite3_close_v2(db: *mut c_void) -> c_int;
    fn sqlite3_prepare_v2(
        db: *mut c_void,
        z_sql: *const c_char,
        n_byte: c_int,
        pp_stmt: *mut *mut c_void,
        pz_tail: *mut *const c_char,
    ) -> c_int;
    fn sqlite3_bind_text(
        stmt: *mut c_void,
        idx: c_int,
        val: *const c_char,
        n: c_int,
        dtor: isize,
    ) -> c_int;
    fn sqlite3_step(stmt: *mut c_void) -> c_int;
    fn sqlite3_finalize(stmt: *mut c_void) -> c_int;
    fn sqlite3_column_int64(stmt: *mut c_void, i_col: c_int) -> i64;
    fn sqlite3_column_text(stmt: *mut c_void, i_col: c_int) -> *const u8;
    fn sqlite3_column_bytes(stmt: *mut c_void, i_col: c_int) -> c_int;
    fn sqlite3_busy_timeout(db: *mut c_void, ms: c_int) -> c_int;
}

#[derive(Debug, Clone)]
pub struct HistoryIndexInfo {
    pub application_id: i64,
    pub project_rows: i64,
    pub batch_rows: i64,
    pub windows: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct ProjectSummary {
    pub name: String,
    pub agent_ms: i64,
    pub desk_ms: i64,
    pub prompts: i64,
    pub tools: i64,
    pub tok_in: i64,
    pub tok_out: i64,
}

pub struct HistoryIndex {
    db: *mut c_void,
}

impl Drop for HistoryIndex {
    fn drop(&mut self) {
        if !self.db.is_null() {
            unsafe {
                sqlite3_close_v2(self.db);
            }
        }
    }
}

unsafe fn column_str(stmt: *mut c_void, col: c_int) -> Option<String> {
    let ptr_txt = unsafe { sqlite3_column_text(stmt, col) };
    let len = unsafe { sqlite3_column_bytes(stmt, col) }.max(0) as usize;
    if ptr_txt.is_null() || len == 0 || len > MAX_COL_BYTES {
        return None;
    }
    let slice = unsafe { std::slice::from_raw_parts(ptr_txt, len) };
    std::str::from_utf8(slice).ok().map(ToOwned::to_owned)
}

impl HistoryIndex {
    pub fn open_readonly(path: &Path) -> Option<Self> {
        use std::os::unix::fs::MetadataExt;
        let meta = std::fs::symlink_metadata(path).ok()?;
        if !meta.file_type().is_file() || meta.uid() != crate::ready::current_uid() || (meta.mode() & 0o077) != 0 {
            return None;
        }
        let p_str = path.to_str()?;
        let cs = CString::new(p_str).ok()?;
        let mut db: *mut c_void = ptr::null_mut();
        let rc = unsafe { sqlite3_open_v2(cs.as_ptr(), &mut db, SQLITE_OPEN_READONLY | SQLITE_OPEN_NOFOLLOW, ptr::null()) };
        if rc != SQLITE_OK || db.is_null() {
            if !db.is_null() {
                unsafe { sqlite3_close_v2(db) };
            }
            return None;
        }
        unsafe { sqlite3_busy_timeout(db, 10) };
        let idx = Self { db };
        let _ = idx.query_i64("PRAGMA trusted_schema=OFF");
        let _ = idx.query_i64("PRAGMA mmap_size=0");
        if idx.query_i64("PRAGMA application_id") != Some(HISTORY_APP_ID) {
            return None;
        }
        Some(idx)
    }

    pub fn query_i64(&self, sql: &str) -> Option<i64> {
        let cs = CString::new(sql).ok()?;
        let mut stmt: *mut c_void = ptr::null_mut();
        if unsafe { sqlite3_prepare_v2(self.db, cs.as_ptr(), -1, &mut stmt, ptr::null_mut()) } != SQLITE_OK {
            return None;
        }
        let val = if unsafe { sqlite3_step(stmt) } == SQLITE_ROW {
            Some(unsafe { sqlite3_column_int64(stmt, 0) })
        } else {
            None
        };
        unsafe { sqlite3_finalize(stmt) };
        val
    }

    pub fn info(&self) -> HistoryIndexInfo {
        let project_rows = self.query_i64("SELECT COUNT(*) FROM projects").unwrap_or(0);
        let batch_rows = self.query_i64("SELECT COUNT(*) FROM project_batches").unwrap_or(0);
        let mut windows = Vec::new();
        if let Ok(cs) = CString::new("SELECT DISTINCT window FROM projects ORDER BY window LIMIT 16") {
            let mut stmt: *mut c_void = ptr::null_mut();
            if unsafe { sqlite3_prepare_v2(self.db, cs.as_ptr(), -1, &mut stmt, ptr::null_mut()) } == SQLITE_OK {
                while unsafe { sqlite3_step(stmt) } == SQLITE_ROW {
                    if let Some(s) = unsafe { column_str(stmt, 0) } {
                        windows.push(s);
                    }
                }
                unsafe { sqlite3_finalize(stmt) };
            }
        }
        HistoryIndexInfo {
            application_id: HISTORY_APP_ID,
            project_rows,
            batch_rows,
            windows,
        }
    }

    /// Return raw project rollup JSON objects for a cached window (up to `limit` rows).
    pub fn window_summaries(&self, window: &str, limit: usize) -> Vec<String> {
        let Ok(sql) = CString::new("SELECT summary FROM projects WHERE window=?1 LIMIT 256") else {
            return Vec::new();
        };
        let Ok(win_c) = CString::new(window) else {
            return Vec::new();
        };
        let mut stmt: *mut c_void = ptr::null_mut();
        if unsafe { sqlite3_prepare_v2(self.db, sql.as_ptr(), -1, &mut stmt, ptr::null_mut()) } != SQLITE_OK {
            return Vec::new();
        }
        unsafe {
            sqlite3_bind_text(stmt, 1, win_c.as_ptr(), -1, SQLITE_TRANSIENT);
        }
        let mut out = Vec::new();
        while out.len() < limit && unsafe { sqlite3_step(stmt) } == SQLITE_ROW {
            if let Some(raw) = unsafe { column_str(stmt, 0) } {
                out.push(raw);
            }
        }
        unsafe { sqlite3_finalize(stmt) };
        out
    }

    /// Aggregate top project totals for a cached window (no raw paths or session IDs).
    pub fn projects_summary(&self, window: &str, limit: usize) -> Vec<ProjectSummary> {
        let Ok(sql) = CString::new("SELECT summary FROM projects WHERE window=?1 LIMIT 64") else {
            return Vec::new();
        };
        let Ok(win_c) = CString::new(window) else {
            return Vec::new();
        };
        let mut stmt: *mut c_void = ptr::null_mut();
        if unsafe { sqlite3_prepare_v2(self.db, sql.as_ptr(), -1, &mut stmt, ptr::null_mut()) } != SQLITE_OK {
            return Vec::new();
        }
        unsafe {
            sqlite3_bind_text(stmt, 1, win_c.as_ptr(), -1, SQLITE_TRANSIENT);
        }
        let mut out = Vec::new();
        while unsafe { sqlite3_step(stmt) } == SQLITE_ROW {
            if let Some(raw) = unsafe { column_str(stmt, 0) }
                && let Some(v) = parse_json_str(&raw)
            {
                let name = v.get_str("name").unwrap_or("project");
                out.push(ProjectSummary {
                    name: crate::format::clip(&crate::format::redact(name), 40),
                    agent_ms: v.get("agentMs").and_then(|x| x.as_i64()).unwrap_or(0),
                    desk_ms: v.get("deskMs").and_then(|x| x.as_i64()).unwrap_or(0),
                    prompts: v.get("prompts").and_then(|x| x.as_i64()).unwrap_or(0),
                    tools: v.get("tools").and_then(|x| x.as_i64()).unwrap_or(0),
                    tok_in: v.get("tokIn").and_then(|x| x.as_i64()).unwrap_or(0),
                    tok_out: v.get("tokOut").and_then(|x| x.as_i64()).unwrap_or(0),
                });
            }
        }
        unsafe { sqlite3_finalize(stmt) };
        out.sort_by_key(|p| std::cmp::Reverse(p.agent_ms));
        out.truncate(limit);
        out
    }
}
