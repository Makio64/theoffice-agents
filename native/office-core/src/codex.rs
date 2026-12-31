//! Fast byte-level Codex rollout classifiers shared by `office-history` (OHR1)
//! and `office-core::scanner`.
//!
//! Only positively identified timestamp-only records can lose their body.
//! Unfamiliar layouts are forwarded verbatim.

use crate::format::parse_ts_ms;
use crate::json::{contains_bytes, find_bytes};

pub const HEADER: usize = 2048;
const START: &[u8] = br#"{"timestamp":""#;

fn ignored_item(line: &[u8]) -> bool {
    const ITEM: &[u8] = br#""item":{"type":""#;
    let head = &line[..line.len().min(600)];
    let Some(i) = find_bytes(head, ITEM) else {
        return false;
    };
    let kind = &line[i + ITEM.len()..];
    kind.starts_with(b"Extension\"") || kind.starts_with(b"CommandExecution\"")
}

/// Only a `function_call` can open an asynchronous question in `codexLines`.
/// Once one may have opened, leave all subsequent user responses intact.
pub fn possible_question(row: &[u8]) -> bool {
    const CALL: &[u8] = br#""type":"function_call""#;
    let head = &row[..row.len().min(400)];
    let Some(i) = find_bytes(head, CALL) else {
        return false;
    };
    let Some(rest) = head[i + CALL.len()..].strip_prefix(br#","name":""#) else {
        return true;
    };
    let Some(end) = rest.iter().position(|&c| c == b'"') else {
        return true;
    };
    let name = &rest[..end];
    name == b"request_user_input_async" || name.contains(&b'\\')
}

/// Return byte count up to and including the timestamp's closing quote.
/// Called only once the record has reached `HEADER` bytes.
pub fn timestamp_only(line: &[u8], possible_ask: bool) -> Option<usize> {
    timestamp_prefix(line, possible_ask, false)
}

/// The history reader also sees complete short rows. The live tail scanner
/// has its own requirements for tool outputs, so keep its rules separate.
pub fn history_timestamp_only(line: &[u8], possible_ask: bool) -> Option<usize> {
    timestamp_prefix(line, possible_ask, true)
}

fn compact_stamp(stamp: &[u8]) -> bool {
    stamp.len() == 24
        && stamp[4] == b'-'
        && stamp[7] == b'-'
        && stamp[10] == b'T'
        && stamp[13] == b':'
        && stamp[16] == b':'
        && stamp[19] == b'.'
        && stamp[23] == b'Z'
        && stamp[..4].iter().all(u8::is_ascii_digit)
        && stamp[5..7].iter().all(u8::is_ascii_digit)
        && stamp[8..10].iter().all(u8::is_ascii_digit)
        && stamp[11..13].iter().all(u8::is_ascii_digit)
        && stamp[14..16].iter().all(u8::is_ascii_digit)
        && stamp[17..19].iter().all(u8::is_ascii_digit)
        && stamp[20..23].iter().all(u8::is_ascii_digit)
}

fn timestamp_prefix(line: &[u8], possible_ask: bool, history: bool) -> Option<usize> {
    let after = line.strip_prefix(START)?;
    let end = after.get(..48)?.iter().position(|&b| b == b'"')?;
    let short = history && line.len() < HEADER;
    if end == 0 || (short && (!line.ends_with(b"}") || !compact_stamp(&after[..end]))) {
        return None;
    }
    let length = START.len() + end + 1;
    let mut fields = &line[length..];
    if let Some(ordinal) = fields.strip_prefix(br#","ordinal":"#) {
        let n = ordinal
            .iter()
            .take(20)
            .take_while(|c| c.is_ascii_digit())
            .count();
        if n == 0 || (short && n > 1 && ordinal[0] == b'0') {
            return None;
        }
        fields = &ordinal[n..];
    }
    const RESPONSE: &[u8] = br#","type":"response_item","payload":{"type":""#;
    const EVENT: &[u8] = br#","type":"event_msg","payload":{"type":""#;
    let mut check_question = short;
    let ignored = if let Some(payload) = fields.strip_prefix(RESPONSE) {
        // Short results and user messages can answer a question. Keep
        // them even when an unusual earlier call escaped possible_question.
        (!short && payload.starts_with(b"function_call_output\""))
            || payload.starts_with(b"custom_tool_call_output\"")
            || payload.starts_with(b"reasoning\"")
            || payload.starts_with(b"additional_tools\"")
            || (payload.starts_with(b"message\"")
                && !((short || possible_ask)
                    && contains_bytes(&line[..line.len().min(1024)], br#""role":"user""#)))
    } else if let Some(payload) = fields.strip_prefix(EVENT) {
        payload.starts_with(b"agent_message\"")
            || payload.starts_with(b"agent_reasoning\"")
            || payload.starts_with(b"exec_command_end\"")
            || payload.starts_with(b"background_event\"")
            || payload.starts_with(b"thread_settings_applied\"")
            || payload.starts_with(b"world_state\"")
            || (!short && payload.starts_with(b"item_completed\"") && ignored_item(line))
    } else {
        // Some rollouts write these as top-level types. Neither can be a
        // parsed JS event, even if the payload contains a nested event.
        check_question = history;
        history
            && (fields.starts_with(br#","type":"world_state","payload":"#)
                || fields.starts_with(br#","type":"token_usage_record","payload":"#))
            && (short || compact_stamp(&after[..end]))
    };
    // Preserve the conservative question flag from previously unabridged
    // rows. Even a nested call can protect a later, unusually shaped reply.
    if ignored && check_question && !possible_ask && possible_question(line) {
        return None;
    }
    ignored.then_some(length)
}

/// Extracted header fields from a Codex JSONL row.
pub struct CodexHead<'a> {
    pub ts: Option<i64>,
    pub r#type: &'a str,
    pub ptype: &'a str,
}

pub fn parse_head(line: &[u8]) -> CodexHead<'_> {
    let lim = line.len().min(400);
    let head = &line[..lim];
    let ts = head.strip_prefix(START).and_then(|after| {
        let q = after.iter().position(|&b| b == b'"')?;
        let s = std::str::from_utf8(&after[..q]).ok()?;
        parse_ts_ms(s)
    });
    let r#type = find_bytes(head, br#","type":""#)
        .and_then(|i| {
            let rest = &head[i + 9..];
            let q = rest.iter().position(|&b| b == b'"')?;
            std::str::from_utf8(&rest[..q]).ok()
        })
        .unwrap_or("");
    let ptype = find_bytes(head, br#""payload":{"type":""#)
        .and_then(|i| {
            let rest = &head[i + 19..];
            let q = rest.iter().position(|&b| b == b'"')?;
            std::str::from_utf8(&rest[..q]).ok()
        })
        .unwrap_or("");
    CodexHead { ts, r#type, ptype }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_history_rows_keep_replies_parsed_events_and_ambiguous_headers() {
        let ts = r#"{"timestamp":"2026-12-11T12:00:00.000Z""#;
        for ask in [false, true] {
            let short = |rest: &str| history_timestamp_only(format!("{ts}{rest}").as_bytes(), ask);
            for event in [
                r#","ordinal":7,"type":"response_item","payload":{"type":"reasoning"}}"#,
                r#","type":"response_item","payload":{"type":"custom_tool_call_output"}}"#,
                r#","type":"response_item","payload":{"type":"message","role":"assistant"}}"#,
                r#","type":"event_msg","payload":{"type":"agent_message"}}"#,
                r#","type":"event_msg","payload":{"type":"world_state"}}"#,
                r#","type":"world_state","payload":{"type":"user_message"}}"#,
                r#","type":"token_usage_record","payload":{}}"#,
            ] {
                assert_eq!(short(event), Some(ts.len()), "{event}");
            }
            for event in [
                r#","type":"response_item","payload":{"type":"function_call"}}"#,
                r#","type":"response_item","payload":{"type":"function_call_output"}}"#,
                r#","type":"response_item","payload":{"type":"message","role":"user"}}"#,
                r#","type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage"}}}"#,
                r#","type":"event_msg","payload":{"type":"item_completed","item":{"type":"FileChange"}}}"#,
                r#","type":"event_msg","payload":{"type":"item_completed","item":{"type":"Extension"}}}"#,
                r#","type":"event_msg","payload":{"type":"token_count"}}"#,
                r#","type":"event_msg","payload":{"type":"agent_message_extra"}}"#,
                r#","type":"event_msg","payload":{"type":"agent_message""#,
                r#","ordinal":,"type":"event_msg","payload":{"type":"agent_message"}}"#,
                r#","type":"world_state_v2","payload":{}}"#,
            ] {
                assert_eq!(short(event), None, "{event}");
            }
        }
        let bad = br#"{"timestamp":"not a date","type":"world_state","payload":{}}"#;
        assert_eq!(history_timestamp_only(bad, false), None);
        let nested = br#"{"timestamp":"2026-12-11T12:00:00.000Z","type":"event_msg","payload":{"type":"agent_message","nested":{"type":"function_call","name":"request_user_input_async"}}}"#;
        assert_eq!(history_timestamp_only(nested, false), None);
    }

    #[test]
    fn only_known_ignored_types_are_summarized() {
        let head = r#"{"timestamp":"2026-12-11T12:00:00.000Z""#;
        let test = |rest: &str| timestamp_only(format!("{head}{rest}").as_bytes(), true);
        assert_eq!(
            test(
                r#","ordinal":42,"type":"response_item","payload":{"type":"function_call_output""#
            ),
            Some(head.len())
        );
        assert_eq!(
            test(r#","type":"event_msg","payload":{"type":"agent_message""#),
            Some(head.len())
        );
        assert_eq!(
            test(r#","type":"response_item","payload":{"type":"function_call_output_v2""#),
            None
        );
        assert_eq!(
            test(r#","type":"response_item","payload":{"type":"message","role":"user""#),
            None
        );
        assert_eq!(
            test(r#","type":"response_item","payload":{"type":"function_call""#),
            None
        );
        assert_eq!(
            test(
                r#","type":"event_msg","payload":{"type":"item_completed","id":1,"item":{"type":"Extension""#
            ),
            Some(head.len())
        );
        assert_eq!(
            test(
                r#","type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","item":{"type":"Extension""#
            ),
            None
        );
        assert_eq!(
            test(r#","type":"session_meta","payload":{"type":"agent_message""#),
            None
        );
    }
}
