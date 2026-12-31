//! Thin safe wrapper around system `libz` for HTTP `Content-Encoding: gzip`
//! responses (zero external crates, level 2 matching `http-response.mjs`).

use std::ffi::{c_int, c_ulong, c_void};

#[repr(C)]
struct ZStream {
    next_in: *const u8,
    avail_in: u32,
    total_in: c_ulong,
    next_out: *mut u8,
    avail_out: u32,
    total_out: c_ulong,
    msg: *const i8,
    state: *mut c_void,
    zalloc: Option<extern "C" fn(*mut c_void, u32, u32) -> *mut c_void>,
    zfree: Option<extern "C" fn(*mut c_void, *mut c_void)>,
    opaque: *mut c_void,
    data_type: c_int,
    adler: c_ulong,
    reserved: c_ulong,
}

const Z_DEFLATED: c_int = 8;
const Z_DEFAULT_STRATEGY: c_int = 0;
const Z_FINISH: c_int = 4;
const Z_OK: c_int = 0;
const Z_STREAM_END: c_int = 1;
const GZIP_WINDOW_BITS: c_int = 15 + 16; // gzip wrapper

unsafe extern "C" {
    fn zlibVersion() -> *const i8;
    fn deflateInit2_(
        strm: *mut ZStream,
        level: c_int,
        method: c_int,
        window_bits: c_int,
        mem_level: c_int,
        strategy: c_int,
        version: *const i8,
        stream_size: c_int,
    ) -> c_int;
    fn deflate(strm: *mut ZStream, flush: c_int) -> c_int;
    fn deflateEnd(strm: *mut ZStream) -> c_int;
    fn deflateBound(strm: *mut ZStream, source_len: c_ulong) -> c_ulong;
    fn inflateInit2_(
        strm: *mut ZStream,
        window_bits: c_int,
        version: *const i8,
        stream_size: c_int,
    ) -> c_int;
    fn inflate(strm: *mut ZStream, flush: c_int) -> c_int;
    fn inflateEnd(strm: *mut ZStream) -> c_int;
}

/// Decompress gzip `input` up to `max_out` bytes (bounded against gzip bombs).
pub fn gunzip(input: &[u8], max_out: usize) -> Option<Vec<u8>> {
    if input.is_empty() || max_out == 0 || input.len() > 16 * 1024 * 1024 {
        return None;
    }
    let mut strm = ZStream {
        next_in: input.as_ptr(),
        avail_in: input.len() as u32,
        total_in: 0,
        next_out: std::ptr::null_mut(),
        avail_out: 0,
        total_out: 0,
        msg: std::ptr::null(),
        state: std::ptr::null_mut(),
        zalloc: None,
        zfree: None,
        opaque: std::ptr::null_mut(),
        data_type: 0,
        adler: 0,
        reserved: 0,
    };
    let rc = unsafe {
        inflateInit2_(
            &mut strm,
            GZIP_WINDOW_BITS,
            zlibVersion(),
            std::mem::size_of::<ZStream>() as c_int,
        )
    };
    if rc != Z_OK {
        return None;
    }
    let mut out = vec![0u8; input.len().saturating_mul(4).max(256).min(max_out)];
    let mut total = 0usize;
    let status = loop {
        if total == out.len() {
            if out.len() >= max_out {
                break Z_OK;
            }
            out.resize((out.len() * 2).min(max_out), 0);
        }
        strm.next_out = unsafe { out.as_mut_ptr().add(total) };
        strm.avail_out = (out.len() - total).min(u32::MAX as usize) as u32;
        let s = unsafe { inflate(&mut strm, 0) };
        total = strm.total_out as usize;
        if s != Z_OK {
            break s;
        }
    };
    unsafe { inflateEnd(&mut strm) };
    if status != Z_STREAM_END {
        return None;
    }
    out.truncate(total);
    Some(out)
}

/// Compress `input` as gzip (level 2). Returns `None` if output isn't smaller.
pub fn gzip_level2(input: &[u8]) -> Option<Vec<u8>> {
    if input.len() < 1024 || input.len() > 16 * 1024 * 1024 {
        return None;
    }
    let mut strm = ZStream {
        next_in: input.as_ptr(),
        avail_in: input.len() as u32,
        total_in: 0,
        next_out: std::ptr::null_mut(),
        avail_out: 0,
        total_out: 0,
        msg: std::ptr::null(),
        state: std::ptr::null_mut(),
        zalloc: None,
        zfree: None,
        opaque: std::ptr::null_mut(),
        data_type: 0,
        adler: 0,
        reserved: 0,
    };
    let rc = unsafe {
        deflateInit2_(
            &mut strm,
            2,
            Z_DEFLATED,
            GZIP_WINDOW_BITS,
            8,
            Z_DEFAULT_STRATEGY,
            zlibVersion(),
            std::mem::size_of::<ZStream>() as c_int,
        )
    };
    if rc != Z_OK {
        return None;
    }
    let bound = unsafe { deflateBound(&mut strm, input.len() as c_ulong) } as usize;
    let mut out = vec![0u8; bound.max(64)];
    strm.next_out = out.as_mut_ptr();
    strm.avail_out = out.len() as u32;
    let status = unsafe { deflate(&mut strm, Z_FINISH) };
    let total = strm.total_out as usize;
    unsafe { deflateEnd(&mut strm) };
    if status != Z_STREAM_END || total >= input.len() {
        return None;
    }
    out.truncate(total);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compresses_repeated_json_with_gzip_magic() {
        let src = "{\"ok\":true,\"data\":\"".to_string() + &"a".repeat(4096) + "\"}";
        let gz = gzip_level2(src.as_bytes()).unwrap();
        assert_eq!(&gz[..2], &[0x1f, 0x8b]);
        assert!(gz.len() < src.len() / 5);
        assert_eq!(gunzip(&gz, 16 * 1024).unwrap(), src.as_bytes());
        assert!(gunzip(&gz, 1024).is_none());
    }
}
