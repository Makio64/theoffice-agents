// Match collect.mjs lineHandler and toolFragments. JS still parses retained
// envelopes, metadata and dates, including non-ISO and malformed timestamps.
use std::io::{self, ErrorKind::InvalidData};

use office_core::json::{contains_bytes, find_newline};

use super::MAX_LINE;

const HEADER: usize = 400;
const META_LIMIT: usize = 16_384;
const MARKER: &[u8] = br#"","timestamp":""#;
// A timestamp's closing quote must be less than 60 bytes from the marker.
const CARRY: usize = 59;

#[derive(Default)]
enum State {
    #[default]
    Header,
    Envelope,
    Metadata,
    Tool,
    Done,
}

fn classify(row: &[u8]) -> State {
    if row.starts_with(br#"{"parentUuid""#) {
        if contains_bytes(&row[..row.len().min(HEADER)], br#""tool_result""#) {
            State::Tool
        } else if contains_bytes(&row[..row.len().min(200)], br#""attachment":{"#) {
            State::Done
        } else {
            State::Envelope
        }
    } else if row.starts_with(br#"{"type":"custom-title""#)
        || row.starts_with(br#"{"type":"ai-title""#)
        || row.starts_with(br#"{"type":"worktree-state""#)
    {
        State::Metadata
    } else {
        State::Done
    }
}

// Seek the comma in the marker. A single vectorized memchr can skip a
// multi-megabyte base64 payload without copying or decoding it.
fn timestamp_marker(row: &[u8]) -> Option<usize> {
    unsafe extern "C" {
        fn memchr(ptr: *const std::ffi::c_void, byte: i32, len: usize) -> *const u8;
    }
    let mut start = 0;
    while row.len() - start >= MARKER.len() {
        let candidates = &row[start + 1..=row.len() - MARKER.len() + 1];
        // SAFETY: memchr only reads candidates and returns null or a pointer inside it.
        let p = unsafe { memchr(candidates.as_ptr().cast(), b',' as i32, candidates.len()) };
        if p.is_null() {
            return None;
        }
        let i = p as usize - row.as_ptr() as usize - 1;
        if row[i..].starts_with(MARKER) {
            return Some(i);
        }
        start = i + 1;
    }
    None
}

// None needs another chunk. An empty timestamp gives toolTime the same
// NaN as a missing marker, empty date, missing quote or excessive length.
fn tool_time(row: &[u8], complete: bool) -> Option<&[u8]> {
    let Some(i) = timestamp_marker(row) else {
        return complete.then_some(&[]);
    };
    if !complete && row.len() - i <= CARRY {
        return None;
    }
    let date = &row[i + MARKER.len()..row.len().min(i + CARRY + 1)];
    let end = date.iter().position(|&c| c == b'"').unwrap_or(0);
    Some(&date[..end])
}

#[derive(Default)]
pub(super) struct Lines {
    state: State,
    partial: Vec<u8>,
    position: u64,
    pub(super) complete: u64,
}

impl Lines {
    fn compact(&mut self, date: &[u8]) {
        self.partial.clear();
        self.partial
            .extend_from_slice(br#"{"parentUuid":"tool_result","timestamp":""#);
        self.partial.extend_from_slice(date);
        self.partial.extend_from_slice(br#""}"#);
        self.state = State::Done;
    }

    fn tool(&mut self, bytes: &[u8], complete: bool) {
        // Test markers crossing the last boundary first. A marker starting
        // in the carry can be decided with at most 59 bytes of new input.
        let mut joined = [0; CARRY * 2];
        if !self.partial.is_empty() {
            let n = self.partial.len();
            let m = bytes.len().min(CARRY);
            joined[..n].copy_from_slice(&self.partial);
            joined[n..n + m].copy_from_slice(&bytes[..m]);
            let window = &joined[..n + m];
            if let Some(date) = tool_time(window, complete && m == bytes.len()) {
                self.compact(date);
                return;
            }
            self.partial.clear();
            if m == bytes.len() {
                self.partial
                    .extend_from_slice(&window[window.len().saturating_sub(CARRY)..]);
                return;
            }
        }
        if let Some(date) = tool_time(bytes, complete) {
            self.compact(date);
        } else {
            self.partial
                .extend_from_slice(&bytes[bytes.len().saturating_sub(CARRY)..]);
        }
    }

    fn fragment(
        &mut self,
        mut bytes: &[u8],
        complete: bool,
        emit: &mut impl FnMut(&[u8]) -> io::Result<()>,
    ) -> io::Result<()> {
        if matches!(self.state, State::Header) {
            if !self.partial.is_empty() || (!complete && bytes.len() < HEADER) {
                let n = bytes.len().min(HEADER - self.partial.len());
                self.partial.extend_from_slice(&bytes[..n]);
                bytes = &bytes[n..];
                if !complete && self.partial.len() < HEADER {
                    return Ok(());
                }
                self.state = classify(&self.partial);
                match self.state {
                    State::Tool => {
                        let header = std::mem::take(&mut self.partial);
                        self.tool(&header, false);
                    }
                    State::Done => self.partial.clear(),
                    _ => {}
                }
            } else {
                self.state = classify(bytes);
            }
        }
        match self.state {
            State::Envelope | State::Metadata => {
                let len = self.partial.len() + bytes.len();
                if matches!(self.state, State::Metadata) && len > META_LIMIT {
                    self.partial.clear();
                    self.state = State::Done;
                } else if len > MAX_LINE {
                    return Err(InvalidData.into());
                } else if complete && self.partial.is_empty() {
                    emit(bytes)?;
                } else {
                    self.partial.extend_from_slice(bytes);
                }
            }
            State::Tool => self.tool(bytes, complete),
            State::Done => {}
            State::Header => unreachable!(),
        }
        if complete {
            if !self.partial.is_empty() {
                emit(&self.partial)?;
                self.partial.clear();
            }
            self.state = State::Header;
        }
        Ok(())
    }

    pub(super) fn feed(
        &mut self,
        mut bytes: &[u8],
        mut emit: impl FnMut(&[u8]) -> io::Result<()>,
    ) -> io::Result<()> {
        while let Some(n) = find_newline(bytes) {
            self.fragment(&bytes[..n], true, &mut emit)?;
            self.position += (n + 1) as u64;
            self.complete = self.position;
            bytes = &bytes[n + 1..];
        }
        self.position += bytes.len() as u64;
        if !bytes.is_empty() {
            self.fragment(bytes, false, &mut emit)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check(input: &str, expected: &[&str]) {
        for width in [1, 7, 59, 60, 199, 400, 777, 4096, input.len()] {
            let mut lines = Lines::default();
            let mut rows = Vec::new();
            for part in input.as_bytes().chunks(width) {
                lines
                    .feed(part, |row| {
                        rows.push(String::from_utf8(row.to_vec()).unwrap());
                        Ok(())
                    })
                    .unwrap();
            }
            assert_eq!(rows, expected, "chunk width {width}");
            assert_eq!(
                lines.complete as usize,
                input.rfind('\n').map_or(0, |i| i + 1)
            );
        }
    }

    #[test]
    fn preserves_envelopes_and_selected_metadata_in_order() {
        let user = r#"{"parentUuid":null,"type":"user","message":{"content":"🦀"}}"#;
        let custom = r#"{"type":"custom-title","customTitle":"📝"}"#;
        let ai = r#"{"type":"ai-title","aiTitle":"start"}"#;
        let worktree = r#"{"type":"worktree-state","worktreeSession":{}}"#;
        let meta = format!("{ai}{}", " ".repeat(META_LIMIT - ai.len()));
        let attachment = r#"{"parentUuid":null,"attachment":{"data":"x"}}"#;
        check(
            &format!(
                "\n{ai}\n{attachment}\n{user}\n{custom}\n{meta}X\n{meta}\n{worktree}\n{{\"type\":\"bridge-session\"}}\n{user}"
            ),
            &[ai, user, custom, &meta, worktree],
        );
    }

    #[test]
    fn tool_first_even_with_attachment_and_early_invalid_timestamp() {
        let head = r#"{"parentUuid":null,"attachment":{},"type":"tool_result","content":""#;
        let first = r#"","timestamp":"not a date","timestamp":"2026-12-11T12:00:00.000Z"}"#;
        let compact = r#"{"parentUuid":"tool_result","timestamp":"not a date"}"#;
        let empty = r#"{"parentUuid":"tool_result","timestamp":""}"#;
        let long = "x".repeat(4900);
        check(
            &format!(
                "{head}{long}{first}\n{head}{first}{long}\n{head}{long}\n{head}\",\"timestamp\":\"oops\n{head}{first}{long}"
            ),
            &[compact, compact, empty, empty],
        );
    }

    #[test]
    fn marker_and_quote_across_every_read_boundary() {
        let pad = "a".repeat(501);
        let date = "x".repeat(CARRY - MARKER.len());
        let input = format!(
            "{{\"parentUuid\":\"tool_result\",\"data\":\"{pad}\",\"timestamp\":\"{date}\",\"tail\":\"{pad}\"}}\n"
        );
        let compact = format!("{{\"parentUuid\":\"tool_result\",\"timestamp\":\"{date}\"}}");
        for split in 0..=input.len() {
            let mut lines = Lines::default();
            let mut rows = Vec::new();
            for part in [&input[..split], &input[split..]] {
                lines
                    .feed(part.as_bytes(), |row| {
                        rows.push(row.to_vec());
                        Ok(())
                    })
                    .unwrap();
            }
            assert_eq!(rows, [compact.as_bytes()], "split {split}");
        }
        check(
            &input.replace(&date, &format!("{date}x")),
            &[r#"{"parentUuid":"tool_result","timestamp":""}"#],
        );
    }

    #[test]
    fn header_search_limits_are_in_bytes() {
        let at = |needle: &str, end: usize| {
            let head = r#"{"parentUuid":null,"#;
            format!(
                "{head}{}{needle}",
                " ".repeat(end - head.len() - needle.len())
            )
        };
        let tool = at(r#""tool_result""#, 400);
        let late_tool = at(r#""tool_result""#, 401);
        let attachment = at(r#""attachment":{"#, 200);
        let late_attachment = at(r#""attachment":{"#, 201);
        check(
            &format!("{tool}\n{late_tool}\n{attachment}\n{late_attachment}\n"),
            &[
                r#"{"parentUuid":"tool_result","timestamp":""}"#,
                &late_tool,
                &late_attachment,
            ],
        );
    }

    #[test]
    fn huge_results_use_constant_space_and_only_oversized_envelopes_fail() {
        let mut lines = Lines::default();
        let chunk = vec![b'x'; super::super::CHUNK];
        let mut rows = Vec::new();
        let mut emit = |row: &[u8]| {
            rows.push(row.to_vec());
            Ok(())
        };
        lines
            .feed(br#"{"parentUuid":"tool_result","content":""#, &mut emit)
            .unwrap();
        for _ in 0..=MAX_LINE / chunk.len() {
            lines.feed(&chunk, &mut emit).unwrap();
            assert!(lines.partial.len() <= CARRY);
        }
        lines
            .feed(
                b"\",\"timestamp\":\"2026-12-11T12:00:00.000Z\"}\n",
                &mut emit,
            )
            .unwrap();
        assert_eq!(
            rows,
            [
                br#"{"parentUuid":"tool_result","timestamp":"2026-12-11T12:00:00.000Z"}"#
                    .as_slice()
            ]
        );
        lines.feed(br#"{"parentUuid":null,"#, |_| Ok(())).unwrap();
        for _ in 1..MAX_LINE / chunk.len() {
            lines.feed(&chunk, |_| Ok(())).unwrap();
        }
        assert_eq!(
            lines.feed(&chunk, |_| Ok(())).unwrap_err().kind(),
            InvalidData
        );
    }
}
