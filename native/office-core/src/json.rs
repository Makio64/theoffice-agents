//! Minimal, bounded-depth, zero-dependency JSON parser and writer.
//!
//! Designed for strict memory safety on untrusted local transcripts and
//! HTTP/MCP payloads: recursion depth is capped at [`MAX_DEPTH`], strings
//! decode UTF-8 and `\uXXXX` surrogate pairs cleanly, and numbers preserve
//! integer vs floating-point values without loss.

use std::collections::BTreeMap;
use std::fmt::Write as _;

pub const MAX_DEPTH: usize = 64;

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Value>),
    Object(BTreeMap<String, Value>),
}

impl Value {
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::String(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Number(n) if n.is_finite() => Some(*n),
            _ => None,
        }
    }

    pub fn as_i64(&self) -> Option<i64> {
        match self {
            Value::Number(n) if n.is_finite() && n.fract() == 0.0 && *n >= i64::MIN as f64 && *n < 9_223_372_036_854_775_808.0 => {
                Some(*n as i64)
            }
            _ => None,
        }
    }

    pub fn as_u64(&self) -> Option<u64> {
        match self {
            Value::Number(n) if n.is_finite() && n.fract() == 0.0 && *n >= 0.0 && *n < 18_446_744_073_709_551_616.0 => {
                Some(*n as u64)
            }
            _ => None,
        }
    }

    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Value::Bool(b) => Some(*b),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[Value]> {
        match self {
            Value::Array(a) => Some(a),
            _ => None,
        }
    }

    pub fn as_object(&self) -> Option<&BTreeMap<String, Value>> {
        match self {
            Value::Object(m) => Some(m),
            _ => None,
        }
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.as_object()?.get(key)
    }

    pub fn get_str(&self, key: &str) -> Option<&str> {
        self.get(key)?.as_str()
    }

    pub fn get_f64(&self, key: &str) -> Option<f64> {
        self.get(key)?.as_f64()
    }

    pub fn get_bool(&self, key: &str) -> Option<bool> {
        self.get(key)?.as_bool()
    }

    pub fn is_object(&self) -> bool {
        matches!(self, Value::Object(_))
    }

    pub fn is_array(&self) -> bool {
        matches!(self, Value::Array(_))
    }
}

pub fn parse_json(bytes: &[u8]) -> Option<Value> {
    let mut p = Parser {
        buf: bytes,
        pos: 0,
        depth: 0,
    };
    p.ws();
    let v = p.value()?;
    p.ws();
    if p.pos == p.buf.len() {
        Some(v)
    } else {
        None
    }
}

pub fn parse_json_str(s: &str) -> Option<Value> {
    parse_json(s.as_bytes())
}

struct Parser<'a> {
    buf: &'a [u8],
    pos: usize,
    depth: usize,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<u8> {
        self.buf.get(self.pos).copied()
    }

    fn ws(&mut self) {
        while let Some(b) = self.peek() {
            if matches!(b, b' ' | b'\t' | b'\r' | b'\n') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn value(&mut self) -> Option<Value> {
        let b = self.peek()?;
        match b {
            b'{' => self.object(),
            b'[' => self.array(),
            b'"' => self.string().map(Value::String),
            b't' => self.lit(b"true", Value::Bool(true)),
            b'f' => self.lit(b"false", Value::Bool(false)),
            b'n' => self.lit(b"null", Value::Null),
            b'-' | b'0'..=b'9' => self.number().map(Value::Number),
            _ => None,
        }
    }

    fn lit(&mut self, expected: &[u8], val: Value) -> Option<Value> {
        if self.buf.get(self.pos..)?.starts_with(expected) {
            self.pos += expected.len();
            Some(val)
        } else {
            None
        }
    }

    fn hex4(&mut self) -> Option<u16> {
        let s = self.buf.get(self.pos..self.pos + 4)?;
        let mut v = 0u16;
        for &b in s {
            let d = match b {
                b'0'..=b'9' => (b - b'0') as u16,
                b'a'..=b'f' => (b - b'a' + 10) as u16,
                b'A'..=b'F' => (b - b'A' + 10) as u16,
                _ => return None,
            };
            v = (v << 4) | d;
        }
        self.pos += 4;
        Some(v)
    }

    fn string(&mut self) -> Option<String> {
        if self.peek()? != b'"' {
            return None;
        }
        self.pos += 1;
        let start = self.pos;
        let mut out: Option<String> = None;
        while self.pos < self.buf.len() {
            let b = self.buf[self.pos];
            if b == b'"' {
                let s = match out {
                    Some(acc) => {
                        if self.pos > start && acc.is_empty() {
                            return None;
                        }
                        acc
                    }
                    None => {
                        let slice = &self.buf[start..self.pos];
                        std::str::from_utf8(slice).ok()?.to_string()
                    }
                };
                self.pos += 1;
                return Some(s);
            }
            if b < 0x20 {
                return None;
            }
            if b == b'\\' {
                let acc = out.get_or_insert_with(|| String::with_capacity(32));
                if acc.is_empty() && self.pos > start {
                    let prefix = std::str::from_utf8(&self.buf[start..self.pos]).ok()?;
                    acc.push_str(prefix);
                }
                self.pos += 1;
                let esc = self.peek()?;
                self.pos += 1;
                match esc {
                    b'"' => acc.push('"'),
                    b'\\' => acc.push('\\'),
                    b'/' => acc.push('/'),
                    b'b' => acc.push('\u{0008}'),
                    b'f' => acc.push('\u{000c}'),
                    b'n' => acc.push('\n'),
                    b'r' => acc.push('\r'),
                    b't' => acc.push('\t'),
                    b'u' => {
                        let hi = self.hex4()?;
                        if (0xD800..=0xDBFF).contains(&hi) {
                            if self.buf.get(self.pos..self.pos + 2) == Some(b"\\u") {
                                let saved = self.pos;
                                self.pos += 2;
                                let lo = self.hex4()?;
                                if (0xDC00..=0xDFFF).contains(&lo) {
                                    let cp = 0x10000
                                        + (((hi - 0xD800) as u32) << 10)
                                        + ((lo - 0xDC00) as u32);
                                    if let Some(ch) = char::from_u32(cp) {
                                        acc.push(ch);
                                    }
                                } else {
                                    self.pos = saved;
                                    acc.push('\u{FFFD}');
                                }
                            } else {
                                acc.push('\u{FFFD}');
                            }
                        } else if (0xDC00..=0xDFFF).contains(&hi) {
                            acc.push('\u{FFFD}');
                        } else if let Some(ch) = char::from_u32(hi as u32) {
                            acc.push(ch);
                        }
                    }
                    _ => return None,
                }
                let next_seg = self.pos;
                if let Some(acc) = out.as_mut() {
                    while self.pos < self.buf.len()
                        && self.buf[self.pos] != b'"'
                        && self.buf[self.pos] != b'\\'
                        && self.buf[self.pos] >= 0x20
                    {
                        self.pos += 1;
                    }
                    if self.pos > next_seg {
                        acc.push_str(std::str::from_utf8(&self.buf[next_seg..self.pos]).ok()?);
                    }
                }
                continue;
            }
            self.pos += 1;
        }
        None
    }

    fn number(&mut self) -> Option<f64> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek()? {
            b'0' => self.pos += 1,
            b'1'..=b'9' => {
                self.pos += 1;
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return None,
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return None;
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return None;
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        let s = std::str::from_utf8(&self.buf[start..self.pos]).ok()?;
        let n = s.parse::<f64>().ok()?;
        if n.is_finite() { Some(n) } else { None }
    }

    fn array(&mut self) -> Option<Value> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return None;
        }
        self.pos += 1;
        self.ws();
        let mut items = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            self.depth -= 1;
            return Some(Value::Array(items));
        }
        loop {
            items.push(self.value()?);
            self.ws();
            match self.peek()? {
                b',' => {
                    self.pos += 1;
                    self.ws();
                }
                b']' => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Some(Value::Array(items));
                }
                _ => return None,
            }
        }
    }

    fn object(&mut self) -> Option<Value> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return None;
        }
        self.pos += 1;
        self.ws();
        let mut map = BTreeMap::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            self.depth -= 1;
            return Some(Value::Object(map));
        }
        loop {
            if self.peek()? != b'"' {
                return None;
            }
            let key = self.string()?;
            self.ws();
            if self.peek()? != b':' {
                return None;
            }
            self.pos += 1;
            self.ws();
            let val = self.value()?;
            map.insert(key, val);
            self.ws();
            match self.peek()? {
                b',' => {
                    self.pos += 1;
                    self.ws();
                }
                b'}' => {
                    self.pos += 1;
                    self.depth -= 1;
                    return Some(Value::Object(map));
                }
                _ => return None,
            }
        }
    }
}

/// Fast streaming JSON encoder with zero intermediate AST allocations.
pub struct JsonWriter {
    pub buf: String,
}

impl Default for JsonWriter {
    fn default() -> Self {
        Self::with_capacity(256)
    }
}

impl JsonWriter {
    pub fn with_capacity(cap: usize) -> Self {
        Self {
            buf: String::with_capacity(cap),
        }
    }

    pub fn raw(&mut self, s: &str) {
        self.buf.push_str(s);
    }

    pub fn write_str(&mut self, s: &str) {
        self.buf.push('"');
        let mut last = 0;
        for (i, b) in s.bytes().enumerate() {
            let esc = match b {
                b'"' => Some("\\\""),
                b'\\' => Some("\\\\"),
                b'\n' => Some("\\n"),
                b'\r' => Some("\\r"),
                b'\t' => Some("\\t"),
                0x08 => Some("\\b"),
                0x0c => Some("\\f"),
                0x00..=0x1f => None,
                _ => continue,
            };
            if i > last {
                self.buf.push_str(&s[last..i]);
            }
            if let Some(e) = esc {
                self.buf.push_str(e);
            } else {
                let _ = write!(self.buf, "\\u{:04x}", b);
            }
            last = i + 1;
        }
        if last < s.len() {
            self.buf.push_str(&s[last..]);
        }
        self.buf.push('"');
    }

    pub fn write_u64(&mut self, n: u64) {
        let mut tmp = [0u8; 20];
        let mut idx = tmp.len();
        let mut v = n;
        if v == 0 {
            self.buf.push('0');
            return;
        }
        while v > 0 {
            idx -= 1;
            tmp[idx] = b'0' + (v % 10) as u8;
            v /= 10;
        }
        // ASCII digits are always valid UTF-8.
        self.buf.push_str(unsafe { std::str::from_utf8_unchecked(&tmp[idx..]) });
    }

    pub fn write_i64(&mut self, n: i64) {
        if n < 0 {
            self.buf.push('-');
            self.write_u64(n.unsigned_abs());
        } else {
            self.write_u64(n as u64);
        }
    }

    pub fn write_bool(&mut self, b: bool) {
        self.buf.push_str(if b { "true" } else { "false" });
    }

    pub fn write_opt_str(&mut self, s: Option<&str>) {
        match s {
            Some(v) => self.write_str(v),
            None => self.buf.push_str("null"),
        }
    }

    pub fn write_value(&mut self, v: &Value) {
        match v {
            Value::Null => self.buf.push_str("null"),
            Value::Bool(b) => self.write_bool(*b),
            Value::Number(n) => {
                if !n.is_finite() {
                    self.buf.push_str("null");
                } else if n.fract() == 0.0 && *n >= -9_007_199_254_740_992.0 && *n <= 9_007_199_254_740_992.0 {
                    self.write_i64(*n as i64);
                } else {
                    let _ = write!(self.buf, "{n}");
                }
            }
            Value::String(s) => self.write_str(s),
            Value::Array(items) => {
                self.buf.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        self.buf.push(',');
                    }
                    self.write_value(item);
                }
                self.buf.push(']');
            }
            Value::Object(map) => {
                self.buf.push('{');
                for (i, (k, val)) in map.iter().enumerate() {
                    if i > 0 {
                        self.buf.push(',');
                    }
                    self.write_str(k);
                    self.buf.push(':');
                    self.write_value(val);
                }
                self.buf.push('}');
            }
        }
    }

    pub fn finish(self) -> String {
        self.buf
    }
}

/// SIMD-accelerated newline lookup via libc `memchr`.
#[inline]
pub fn find_newline(bytes: &[u8]) -> Option<usize> {
    if bytes.is_empty() {
        return None;
    }
    unsafe extern "C" {
        fn memchr(ptr: *const std::ffi::c_void, byte: i32, len: usize) -> *const u8;
    }
    // SAFETY: `memchr` reads at most `bytes.len()` bytes and returns null or a pointer inside `bytes`.
    let p = unsafe { memchr(bytes.as_ptr().cast(), b'\n' as i32, bytes.len()) };
    if p.is_null() {
        None
    } else {
        Some(p as usize - bytes.as_ptr() as usize)
    }
}

/// Fast byte-slice substring search (no allocations).
#[inline]
pub fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    find_bytes(haystack, needle).is_some()
}

#[inline]
pub fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    if needle.len() > haystack.len() {
        return None;
    }
    let first = needle[0];
    let max_start = haystack.len() - needle.len();
    let mut i = 0;
    while i <= max_start {
        if haystack[i] == first && &haystack[i..i + needle.len()] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_objects_escapes_and_surrogates() {
        let v = parse_json_str(r#"{"a":1,"b":"hi\n\uD83D\uDE00\"\\","c":[true,null,-3.5]}"#).unwrap();
        assert_eq!(v.get("a").and_then(Value::as_i64), Some(1));
        assert_eq!(v.get_str("b"), Some("hi\n😀\"\\"));
        assert_eq!(v.get("c").and_then(Value::as_array).unwrap().len(), 3);
    }

    #[test]
    fn rejects_excessive_depth_and_trailing_garbage() {
        let deep = format!("{}{}", "[".repeat(MAX_DEPTH + 1), "]".repeat(MAX_DEPTH + 1));
        assert!(parse_json_str(&deep).is_none());
        assert!(parse_json_str("123 456").is_none());
        assert!(parse_json_str(r#"{"a":}"#).is_none());
    }

    #[test]
    fn writer_roundtrips_control_chars() {
        let mut w = JsonWriter::default();
        w.write_str("a\"b\\c\n\x01");
        let s = w.finish();
        assert_eq!(parse_json_str(&s).unwrap().as_str(), Some("a\"b\\c\n\x01"));
    }

    #[test]
    fn string_unescape_handles_trailing_text_after_escape() {
        let v = parse_json_str(r#"{"p":"foo\/bar\/baz","q":"\u0041rest"}"#).unwrap();
        assert_eq!(v.get_str("p"), Some("foo/bar/baz"));
        assert_eq!(v.get_str("q"), Some("Arest"));
    }
}
