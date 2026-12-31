//! Minimal streaming wrapper over the stable `libzstd` C API.
//! Each thread owns its own decoder, capped at a 16 MiB window.

use std::ffi::c_void;
use std::io::{self, ErrorKind::InvalidData};

#[repr(C)]
struct Buffer {
    ptr: *mut u8,
    size: usize,
    pos: usize,
}

unsafe extern "C" {
    fn ZSTD_createDStream() -> *mut c_void;
    fn ZSTD_freeDStream(stream: *mut c_void) -> usize;
    fn ZSTD_initDStream(stream: *mut c_void) -> usize;
    fn ZSTD_DCtx_setParameter(stream: *mut c_void, parameter: i32, value: i32) -> usize;
    fn ZSTD_DCtx_reset(stream: *mut c_void, directive: i32) -> usize;
    fn ZSTD_decompressStream(stream: *mut c_void, out: *mut Buffer, input: *mut Buffer) -> usize;
    fn ZSTD_isError(code: usize) -> u32;
}

fn check(code: usize) -> io::Result<usize> {
    if unsafe { ZSTD_isError(code) } != 0 {
        Err(InvalidData.into())
    } else {
        Ok(code)
    }
}

pub struct Decoder(*mut c_void);

impl Drop for Decoder {
    fn drop(&mut self) {
        unsafe {
            ZSTD_freeDStream(self.0);
        }
    }
}

impl Decoder {
    pub fn new() -> io::Result<Self> {
        let stream = Self(unsafe { ZSTD_createDStream() });
        if stream.0.is_null() {
            return Err(io::ErrorKind::OutOfMemory.into());
        }
        const WINDOW_LOG_MAX: i32 = 100; // ZSTD_d_windowLogMax
        unsafe {
            check(ZSTD_initDStream(stream.0))?;
            // Limit each window to 16 MiB. Larger windows fall back cleanly.
            check(ZSTD_DCtx_setParameter(stream.0, WINDOW_LOG_MAX, 24))?;
        }
        Ok(stream)
    }

    /// Reset decoder session state without freeing the underlying window allocation.
    pub fn reset(&mut self) -> io::Result<()> {
        const ZSTD_RESET_SESSION_ONLY: i32 = 1;
        check(unsafe { ZSTD_DCtx_reset(self.0, ZSTD_RESET_SESSION_ONLY) }).map(|_| ())
    }

    /// True only at a fully drained frame boundary. Multi-frame and skippable
    /// frames in the same input slice are supported.
    pub fn decode(
        &mut self,
        input: &[u8],
        output: &mut [u8],
        mut consume: impl FnMut(&[u8]) -> io::Result<()>,
    ) -> io::Result<bool> {
        let mut src = Buffer {
            ptr: input.as_ptr().cast_mut(),
            size: input.len(),
            pos: 0,
        };
        loop {
            let mut dst = Buffer {
                ptr: output.as_mut_ptr(),
                size: output.len(),
                pos: 0,
            };
            // SAFETY: both slices remain live and disjoint for the call.
            let hint = check(unsafe { ZSTD_decompressStream(self.0, &mut dst, &mut src) })?;
            consume(&output[..dst.pos])?;
            if src.pos == src.size && (hint == 0 || dst.pos < dst.size) {
                return Ok(hint == 0);
            }
        }
    }
}
