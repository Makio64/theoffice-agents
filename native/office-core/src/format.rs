//! Safe text sanitization, linear-time secret scrubbing, display width,
//! FNV-1a hashing, and allocation-free ISO-8601 / local-time helpers matching
//! `plugin/lib/format.mjs` and `plugin/lib/buckets.mjs`.

use std::time::{SystemTime, UNIX_EPOCH};

/// Current wall-clock epoch milliseconds.
pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// FNV-1a 32-bit over UTF-16 code units (exact match to JS `buckets.mjs` `fnv1a`).
pub fn fnv1a_utf16(s: &str) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for unit in s.encode_utf16() {
        h = (h ^ unit as u32).wrapping_mul(0x0100_0193);
    }
    h
}

/// FNV-1a 32-bit over Unicode scalar values (exact match to JS `model.mjs` `fnv1a`).
pub fn fnv1a_cp(s: &str) -> u32 {
    let mut h: u32 = 0x811c_9dc5;
    for ch in s.chars() {
        h = (h ^ ch as u32).wrapping_mul(0x0100_0193);
    }
    h
}

/// Strip ANSI/VT escape sequences and C0/C1/bidi controls, collapse whitespace, trim.
#[cfg(feature = "labels")]
pub fn safe_text(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let mut pending_space = false;
    while i < b.len() {
        let byte = b[i];
        if byte == 0x1b {
            i += 1;
            if i < b.len() {
                match b[i] {
                    b'[' => {
                        i += 1;
                        while i < b.len() && (0x20..=0x3f).contains(&b[i]) {
                            i += 1;
                        }
                        if i < b.len() && (0x40..=0x7e).contains(&b[i]) {
                            i += 1;
                        }
                    }
                    b']' => {
                        i += 1;
                        while i < b.len() {
                            if b[i] == 0x07 {
                                i += 1;
                                break;
                            }
                            if b[i] == 0x1b && i + 1 < b.len() && b[i + 1] == b'\\' {
                                i += 2;
                                break;
                            }
                            if b[i] == 0x1b {
                                break;
                            }
                            i += 1;
                        }
                    }
                    b'P' | b'X' | b'^' | b'_' => {
                        i += 1;
                        while i < b.len() {
                            if b[i] == 0x1b && i + 1 < b.len() && b[i + 1] == b'\\' {
                                i += 2;
                                break;
                            }
                            if b[i] == 0x1b {
                                break;
                            }
                            i += 1;
                        }
                    }
                    b'@'..=b'Z' | b'\\' | b'-'..=b'_' => i += 1,
                    _ => {}
                }
            }
            continue;
        }
        if byte == 0xc2 && i + 1 < b.len() && b[i + 1] == 0x9b {
            i += 2;
            while i < b.len() && (0x20..=0x3f).contains(&b[i]) {
                i += 1;
            }
            if i < b.len() && (0x40..=0x7e).contains(&b[i]) {
                i += 1;
            }
            continue;
        }
        let ch = s[i..].chars().next().unwrap();
        let clen = ch.len_utf8();
        i += clen;
        let cp = ch as u32;
        let is_ctrl = cp < 0x20
            || (0x7f..=0x9f).contains(&cp)
            || cp == 0x2028
            || cp == 0x2029
            || (0x202a..=0x202e).contains(&cp)
            || (0x2066..=0x2069).contains(&cp);
        if is_ctrl || ch.is_whitespace() {
            if !out.is_empty() {
                pending_space = true;
            }
        } else {
            if pending_space {
                out.push(' ');
                pending_space = false;
            }
            out.push(ch);
        }
    }
    out
}

/// No-op when compiled without `labels` (counts-only binaries never emit text).
#[cfg(not(feature = "labels"))]
#[inline]
pub fn safe_text(_s: &str) -> String {
    String::new()
}

/// Linear-time, zero-backtracking secret scrubbing matching `format.mjs` `redact`.
#[cfg(feature = "labels")]
pub fn redact(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let b = s.as_bytes();
    let mut i = 0;

    let is_word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let is_tok = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-');
    let is_opaque = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'+' | b'/' | b'_' | b'=' | b'-');
    let is_ws = |c: u8| matches!(c, b' ' | b'\t' | b'\r' | b'\n');

    'outer: while i < b.len() {
        let prev_is_word = i > 0 && is_word(b[i - 1]);

        // URL user:pass@ -> ://[redacted]@
        if b[i..].starts_with(b"://") {
            let start = i + 3;
            let mut j = start;
            let mut colon = None;
            while j < b.len() && !is_ws(b[j]) && b[j] != b'/' && b[j] != b'@' {
                if b[j] == b':' && colon.is_none() {
                    colon = Some(j);
                }
                j += 1;
            }
            if let Some(c) = colon
                && c > start
                && j > c + 1
                && j < b.len()
                && b[j] == b'@'
            {
                out.push_str("://[redacted]@");
                i = j + 1;
                continue;
            }
        }

        // Known API key prefixes on word boundaries.
        if !prev_is_word {
            if b[i..].starts_with(b"sk-") {
                let mut j = i + 3;
                for sub in [b"ant-".as_slice(), b"live_", b"test_"] {
                    if b[j..].starts_with(sub) {
                        j += sub.len();
                        break;
                    }
                }
                let t0 = j;
                while j < b.len() && is_tok(b[j]) {
                    j += 1;
                }
                if j - t0 >= 16 {
                    out.push_str("sk-…");
                    i = j;
                    continue;
                }
            }
            for prefix in [b"sk_live_".as_slice(), b"rk_live_"] {
                if b[i..].starts_with(prefix) {
                    let mut j = i + prefix.len();
                    while j < b.len() && b[j].is_ascii_alphanumeric() {
                        j += 1;
                    }
                    if j - (i + prefix.len()) >= 16 {
                        out.push_str("sk_live_…");
                        i = j;
                        continue 'outer;
                    }
                }
            }
            for (prefix, repl) in [
                (b"glpat-".as_slice(), "glpat-…"),
                (b"pypi-".as_slice(), "pypi-…"),
                (b"hf_".as_slice(), "tok_…"),
                (b"npm_".as_slice(), "tok_…"),
            ] {
                if b[i..].starts_with(prefix) {
                    let mut j = i + prefix.len();
                    while j < b.len() && is_tok(b[j]) {
                        j += 1;
                    }
                    if j - (i + prefix.len()) >= 20 {
                        out.push_str(repl);
                        i = j;
                        continue 'outer;
                    }
                }
            }
            for prefix in [b"ghp_".as_slice(), b"gho_", b"ghu_", b"ghs_", b"ghr_"] {
                if b[i..].starts_with(prefix) {
                    let mut j = i + 4;
                    while j < b.len() && b[j].is_ascii_alphanumeric() {
                        j += 1;
                    }
                    if j - (i + 4) >= 20 {
                        out.push_str("gh_…");
                        i = j;
                        continue 'outer;
                    }
                }
            }
            if b[i..].starts_with(b"github_pat_") {
                let mut j = i + 11;
                while j < b.len() && (b[j].is_ascii_alphanumeric() || b[j] == b'_') {
                    j += 1;
                }
                if j - (i + 11) >= 20 {
                    out.push_str("github_pat_…");
                    i = j;
                    continue;
                }
            }
            if b.len() - i >= 15
                && b[i..].starts_with(b"xox")
                && matches!(b[i + 3], b'a' | b'b' | b'p' | b'o' | b's' | b'r')
                && b[i + 4] == b'-'
            {
                let mut j = i + 5;
                while j < b.len() && is_tok(b[j]) {
                    j += 1;
                }
                if j - (i + 5) >= 10 {
                    out.push_str("xox-…");
                    i = j;
                    continue;
                }
            }
            if (b[i..].starts_with(b"AKIA") || b[i..].starts_with(b"ASIA")) && b.len() - i >= 20 {
                let body = &b[i + 4..i + 20];
                let end_ok = i + 20 == b.len() || !is_word(b[i + 20]);
                if end_ok && body.iter().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
                    out.push_str("AKIA…");
                    i += 20;
                    continue;
                }
            }
            if b[i..].starts_with(b"AIza") {
                let mut j = i + 4;
                while j < b.len() && is_tok(b[j]) {
                    j += 1;
                }
                if j - (i + 4) >= 30 {
                    out.push_str("AIza…");
                    i = j;
                    continue;
                }
            }
            if b[i..].starts_with(b"eyJ") {
                let mut j = i + 3;
                while j < b.len() && is_tok(b[j]) {
                    j += 1;
                }
                if j - (i + 3) >= 10 && j < b.len() && b[j] == b'.' {
                    let s2 = j + 1;
                    j = s2;
                    while j < b.len() && is_tok(b[j]) {
                        j += 1;
                    }
                    if j - s2 >= 10 && j < b.len() && b[j] == b'.' {
                        let s3 = j + 1;
                        j = s3;
                        while j < b.len() && is_tok(b[j]) {
                            j += 1;
                        }
                        if j - s3 >= 5 {
                            out.push_str("[jwt]");
                            i = j;
                            continue;
                        }
                    }
                }
            }

            // Key=value / key: value / bearer / basic / password <val>
            if is_word(b[i]) {
                let wstart = i;
                let mut wend = i;
                while wend < b.len() && (is_word(b[wend]) || b[wend] == b'-') && wend - wstart <= 96 {
                    wend += 1;
                }
                let word = &b[wstart..wend];
                let lower = word.to_ascii_lowercase();
                if lower == b"bearer" || lower == b"basic" {
                    let mut j = wend;
                    while j < b.len() && is_ws(b[j]) {
                        j += 1;
                    }
                    if j > wend {
                        let mut v = j;
                        while v < b.len() && !is_ws(b[v]) && b[v] != b'\'' && b[v] != b'"' {
                            v += 1;
                        }
                        if v - j >= 6 {
                            out.push_str(&s[wstart..j]);
                            out.push_str("[redacted]");
                            i = v;
                            continue;
                        }
                    }
                }
                let has_secret_kw = contains_kw(&lower);
                if has_secret_kw {
                    let mut j = wend;
                    while j < b.len() && is_ws(b[j]) {
                        j += 1;
                    }
                    if j < b.len() && matches!(b[j], b'=' | b':') {
                        j += 1;
                        while j < b.len() && is_ws(b[j]) {
                            j += 1;
                        }
                        if j < b.len() && matches!(b[j], b'\'' | b'"') {
                            j += 1;
                        }
                        let rem = &b[j..];
                        if !starts_ci(rem, b"bearer ")
                            && !starts_ci(rem, b"basic ")
                            && !starts_ci(rem, b"[redacted]")
                        {
                            let mut v = j;
                            while v < b.len() && !is_ws(b[v]) && b[v] != b'\'' && b[v] != b'"' {
                                v += 1;
                            }
                            if v - j >= 4 {
                                out.push_str(&s[wstart..j]);
                                out.push_str("[redacted]");
                                i = v;
                                continue;
                            }
                        }
                    } else if is_space_secret_kw(&lower) && j > wend {
                        if j < b.len() && matches!(b[j], b'\'' | b'"') {
                            j += 1;
                        }
                        if !starts_ci(&b[j..], b"[redacted]") {
                            let mut v = j;
                            while v < b.len() && !is_ws(b[v]) && b[v] != b'\'' && b[v] != b'"' {
                                v += 1;
                            }
                            if v - j >= 6 {
                                out.push_str(&s[wstart..j]);
                                out.push_str("[redacted]");
                                i = v;
                                continue;
                            }
                        }
                    }
                }
            }
        }

        // Long mixed-case+digit opaque token (32+ chars).
        if is_opaque(b[i]) {
            let mut j = i;
            let (mut up, mut lo, mut di) = (false, false, false);
            while j < b.len() && is_opaque(b[j]) {
                up |= b[j].is_ascii_uppercase();
                lo |= b[j].is_ascii_lowercase();
                di |= b[j].is_ascii_digit();
                j += 1;
            }
            if j - i >= 32 && up && lo && di {
                out.push_str("[redacted]");
                i = j;
                continue;
            }
            out.push_str(&s[i..j]);
            i = j;
            continue;
        }

        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[cfg(feature = "labels")]
fn contains_kw(lower: &[u8]) -> bool {
    const KWS: &[&[u8]] = &[
        b"password", b"passwd", b"pass", b"pwd", b"secret", b"token",
        b"api_key", b"api-key", b"apikey", b"access_key", b"access-key", b"accesskey", b"auth",
    ];
    KWS.iter().any(|kw| crate::json::contains_bytes(lower, kw))
}

#[cfg(feature = "labels")]
fn is_space_secret_kw(lower: &[u8]) -> bool {
    matches!(
        lower,
        b"token" | b"password" | b"passwd" | b"pwd" | b"secret" | b"api_key" | b"api-key" | b"apikey" | b"access_key" | b"access-key" | b"accesskey"
    )
}

#[cfg(feature = "labels")]
fn starts_ci(hay: &[u8], prefix_lower: &[u8]) -> bool {
    hay.len() >= prefix_lower.len()
        && hay[..prefix_lower.len()]
            .iter()
            .zip(prefix_lower.iter())
            .all(|(a, b)| a.to_ascii_lowercase() == *b)
}

#[cfg(not(feature = "labels"))]
#[inline]
pub fn redact(_s: &str) -> String {
    String::new()
}

/// Safe text truncated to `width` terminal display columns with `…`.
#[cfg(feature = "labels")]
pub fn clip(s: &str, width: usize) -> String {
    truncate(&safe_text(s), width)
}

#[cfg(not(feature = "labels"))]
#[inline]
pub fn clip(_s: &str, _width: usize) -> String {
    String::new()
}

#[cfg(feature = "labels")]
pub fn truncate(s: &str, width: usize) -> String {
    if width == 0 {
        return String::new();
    }
    if display_width(s) <= width {
        return s.to_string();
    }
    if width == 1 {
        return "…".to_string();
    }
    let mut out = String::new();
    let mut w = 0;
    for ch in s.chars() {
        let cw = char_width(ch as u32);
        if w + cw + 1 > width {
            break;
        }
        out.push(ch);
        w += cw;
    }
    let trimmed = out.trim_end();
    let mut res = trimmed.to_string();
    res.push('…');
    res
}

#[cfg(feature = "labels")]
const WIDE: &[(u32, u32)] = &[
    (0x1100, 0x115f), (0x231a, 0x231b), (0x2329, 0x232a), (0x23e9, 0x23ec), (0x23f0, 0x23f0), (0x23f3, 0x23f3),
    (0x25fd, 0x25fe), (0x2614, 0x2615), (0x2648, 0x2653), (0x267f, 0x267f), (0x2693, 0x2693), (0x26a1, 0x26a1),
    (0x26aa, 0x26ab), (0x26bd, 0x26be), (0x26c4, 0x26c5), (0x26ce, 0x26ce), (0x26d4, 0x26d4), (0x26ea, 0x26ea),
    (0x26f2, 0x26f3), (0x26f5, 0x26f5), (0x26fa, 0x26fa), (0x26fd, 0x26fd), (0x2705, 0x2705), (0x270a, 0x270b),
    (0x2728, 0x2728), (0x274c, 0x274c), (0x274e, 0x274e), (0x2753, 0x2755), (0x2757, 0x2757), (0x2795, 0x2797),
    (0x27b0, 0x27b0), (0x27bf, 0x27bf), (0x2b1b, 0x2b1c), (0x2b50, 0x2b50), (0x2b55, 0x2b55), (0x2e80, 0x303e),
    (0x3041, 0x33ff), (0x3400, 0x4dbf), (0x4e00, 0x9fff), (0xa000, 0xa4cf), (0xa960, 0xa97f), (0xac00, 0xd7a3),
    (0xf900, 0xfaff), (0xfe10, 0xfe19), (0xfe30, 0xfe6f), (0xff00, 0xff60), (0xffe0, 0xffe6), (0x16fe0, 0x16fe4),
    (0x17000, 0x18cff), (0x1b000, 0x1b2ff), (0x1f004, 0x1f004), (0x1f0cf, 0x1f0cf), (0x1f18e, 0x1f18e),
    (0x1f191, 0x1f19a), (0x1f1e6, 0x1f1ff), (0x1f200, 0x1f251), (0x1f300, 0x1f64f), (0x1f680, 0x1f6ff),
    (0x1f7e0, 0x1f7eb), (0x1f900, 0x1f9ff), (0x1fa70, 0x1faff), (0x20000, 0x2fffd), (0x30000, 0x3fffd),
];

#[cfg(feature = "labels")]
pub fn char_width(cp: u32) -> usize {
    if (0x20..0x7f).contains(&cp) {
        return 1;
    }
    if cp < 0x20
        || (0x7f..0xa0).contains(&cp)
        || (0x300..=0x36f).contains(&cp)
        || (0x1160..=0x11ff).contains(&cp)
        || cp == 0x180e
        || (0x1ab0..=0x1aff).contains(&cp)
        || (0x1dc0..=0x1dff).contains(&cp)
        || (0x200b..=0x200f).contains(&cp)
        || (0x202a..=0x202e).contains(&cp)
        || (0x2060..=0x206f).contains(&cp)
        || (0x20d0..=0x20ff).contains(&cp)
        || (0xfe00..=0xfe0f).contains(&cp)
        || (0xfe20..=0xfe2f).contains(&cp)
        || cp == 0xfeff
        || (0x1f3fb..=0x1f3ff).contains(&cp)
        || (0xe0000..=0xe01ef).contains(&cp)
    {
        return 0;
    }
    if WIDE.binary_search_by(|&(a, b)| {
        if cp < a {
            std::cmp::Ordering::Greater
        } else if cp > b {
            std::cmp::Ordering::Less
        } else {
            std::cmp::Ordering::Equal
        }
    }).is_ok()
    {
        2
    } else {
        1
    }
}

#[cfg(feature = "labels")]
pub fn display_width(s: &str) -> usize {
    let mut w = 0usize;
    let mut prev_w = 0usize;
    let mut joined = false;
    for ch in s.chars() {
        let cp = ch as u32;
        if cp == 0x200d {
            joined = true;
            continue;
        }
        if cp == 0xfe0f {
            if prev_w == 1 {
                w += 1;
                prev_w = 2;
            }
            continue;
        }
        let cw = char_width(cp);
        if joined && cw > 0 {
            joined = false;
            continue;
        }
        joined = false;
        w += cw;
        if cw > 0 {
            prev_w = cw;
        }
    }
    w
}

/// Convert epoch ms to RFC 3339 / JS `Date.prototype.toISOString()` format.
pub fn iso_ms(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let millis = ms.rem_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    let hh = sod / 3600;
    let mm = (sod % 3600) / 60;
    let ss = sod % 60;
    format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}.{millis:03}Z")
}

/// Howard Hinnant's civil-from-days (exact proleptic Gregorian).
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (y + i64::from(m <= 2), m as u32, d as u32)
}

pub fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = y - i64::from(m <= 2);
    let era = y.div_euclid(400);
    let yoe = (y - era * 400) as u64;
    let mp = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * mp + 2) / 5 + d as u64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

/// Allocation-free parser for ISO-8601 UTC/offset timestamps and numeric epoch strings.
pub fn parse_ts_ms(s: &str) -> Option<i64> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    if s.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        let v: f64 = s.parse().ok()?;
        return if v.is_finite() && v > 0.0 {
            Some(if v >= 1e12 { v as i64 } else { (v * 1000.0) as i64 })
        } else {
            None
        };
    }
    let b = s.as_bytes();
    if b.len() < 10 {
        return None;
    }
    let y = parse_digits(&b[0..4])? as i64;
    if b[4] != b'-' {
        return None;
    }
    let mo = parse_digits(&b[5..7])?;
    if b[7] != b'-' {
        return None;
    }
    let d = parse_digits(&b[8..10])?;
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return None;
    }
    let mut base = days_from_civil(y, mo, d) * 86_400_000;
    let mut i = 10;
    if i < b.len() && (b[i] == b'T' || b[i] == b' ') {
        i += 1;
        let hh = parse_digits(b.get(i..i + 2)?)? as i64;
        if *b.get(i + 2)? != b':' {
            return None;
        }
        let mm = parse_digits(b.get(i + 3..i + 5)?)? as i64;
        i += 5;
        let mut ss = 0i64;
        let mut ms = 0i64;
        if b.get(i) == Some(&b':') {
            ss = parse_digits(b.get(i + 1..i + 3)?)? as i64;
            i += 3;
            if b.get(i) == Some(&b'.') {
                i += 1;
                let mut scale = 100i64;
                while i < b.len() && b[i].is_ascii_digit() {
                    if scale > 0 {
                        ms += (b[i] - b'0') as i64 * scale;
                        scale /= 10;
                    }
                    i += 1;
                }
            }
        }
        base += (hh * 3600 + mm * 60 + ss) * 1000 + ms;
        if i < b.len() {
            match b[i] {
                b'Z' | b'z' => {}
                b'+' | b'-' => {
                    let sign = if b[i] == b'+' { -1i64 } else { 1i64 };
                    let oh = parse_digits(b.get(i + 1..i + 3)?)? as i64;
                    let off_idx = if b.get(i + 3) == Some(&b':') { i + 4 } else { i + 3 };
                    let om = parse_digits(b.get(off_idx..off_idx + 2)?)? as i64;
                    base += sign * (oh * 60 + om) * 60_000;
                }
                _ => return None,
            }
        }
    }
    Some(base)
}

pub fn parse_ts_val(v: &crate::json::Value) -> Option<i64> {
    match v {
        crate::json::Value::Number(n) if n.is_finite() && *n > 0.0 => {
            Some(if *n >= 1e12 { *n as i64 } else { (*n * 1000.0) as i64 })
        }
        crate::json::Value::String(s) => parse_ts_ms(s),
        _ => None,
    }
}

fn parse_digits(slice: &[u8]) -> Option<u32> {
    let mut v = 0u32;
    for &b in slice {
        if !b.is_ascii_digit() {
            return None;
        }
        v = v * 10 + (b - b'0') as u32;
    }
    Some(v)
}

/// Local `(date YYYY-MM-DD, time HH:MM, hour, weekday, is_night)` via `localtime_r`.
#[derive(Debug, Clone)]
pub struct LocalNow {
    pub iso: String,
    pub local_date: String,
    pub local_time: String,
    pub hour: u32,
    pub weekday: &'static str,
    pub is_night: bool,
}

#[repr(C)]
struct Tm {
    tm_sec: i32,
    tm_min: i32,
    tm_hour: i32,
    tm_mday: i32,
    tm_mon: i32,
    tm_year: i32,
    tm_wday: i32,
    tm_yday: i32,
    tm_isdst: i32,
    tm_gmtoff: isize,
    tm_zone: *const std::ffi::c_char,
}

unsafe extern "C" {
    fn localtime_r(timep: *const i64, result: *mut Tm) -> *mut Tm;
}

pub fn local_now(ms: i64) -> LocalNow {
    const DOW: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    let secs = ms.div_euclid(1000);
    let mut tm = Tm {
        tm_sec: 0, tm_min: 0, tm_hour: 0, tm_mday: 1, tm_mon: 0, tm_year: 70,
        tm_wday: 4, tm_yday: 0, tm_isdst: 0, tm_gmtoff: 0, tm_zone: std::ptr::null(),
    };
    let ok = unsafe { !localtime_r(&secs, &mut tm).is_null() };
    if ok {
        let hour = tm.tm_hour.clamp(0, 23) as u32;
        let min = tm.tm_min.clamp(0, 59) as u32;
        let wday = (tm.tm_wday as usize) % 7;
        LocalNow {
            iso: iso_ms(ms),
            local_date: format!("{:04}-{:02}-{:02}", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday),
            local_time: format!("{hour:02}:{min:02}"),
            hour,
            weekday: DOW[wday],
            is_night: !(7..20).contains(&hour),
        }
    } else {
        let (y, mo, d) = civil_from_days(secs.div_euclid(86_400));
        let sod = secs.rem_euclid(86_400);
        let hour = (sod / 3600) as u32;
        let min = ((sod % 3600) / 60) as u32;
        LocalNow {
            iso: iso_ms(ms),
            local_date: format!("{y:04}-{mo:02}-{d:02}"),
            local_time: format!("{hour:02}:{min:02}"),
            hour,
            weekday: "Thu",
            is_night: !(7..20).contains(&hour),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "labels")]
    #[test]
    fn redacts_common_secret_shapes() {
        // Assemble the fake key so deploy scanners can still flag real keys in source.
        let sample = concat!("OPENAI=sk-proj-", "1234567890abcdefghijklmnop");
        assert!(!redact(sample).contains("1234567890"));
        assert!(!redact("ghp_1234567890abcdefghij12345").contains("abcdefghij"));
        assert!(!redact("curl https://alice:s3cr3t@example.com/a").contains("s3cr3t"));
        assert!(!redact("Authorization: Bearer supersecrettoken123").contains("supersecrettoken"));
        assert!(!redact("PGPASSWORD=hunter2 psql").contains("hunter2"));
        assert_eq!(redact("0123456789abcdef0123456789abcdef01234567"), "0123456789abcdef0123456789abcdef01234567");
    }

    #[test]
    fn iso_roundtrip_matches_epoch() {
        let ms = parse_ts_ms("2026-12-30T00:30:31.456Z").unwrap();
        assert_eq!(iso_ms(ms), "2026-12-30T00:30:31.456Z");
        assert_eq!(parse_ts_ms("2026-12-30T09:30:31.456+09:00"), Some(ms));
        assert_eq!(parse_ts_ms("2026-12-30 00:30:31"), parse_ts_ms("2026-12-30T00:30:31.000Z"));
    }

    #[cfg(feature = "labels")]
    #[test]
    fn safe_text_strips_ansi_and_controls() {
        assert_eq!(safe_text("\x1b[31mhi\x1b[0m\t\nthere\x07!"), "hi there !");
    }
}
