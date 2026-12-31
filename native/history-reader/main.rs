// Input is "OHR1" (Codex) or "OHC1" (Claude), then path length (u32),
// expected size (u64) and UTF-8 absolute path, repeated until EOF.
// Output echoes the magic, then file ID (u32, zero based), length (u32), bytes.
// Length 0 carries a u64 checkpoint. Length u32::MAX invalidates this
// file's preceding records. All integers use little endian byte order.
// "OHC2" (Claude) and "OHR2" (Codex) stay open across batches. Each input batch
// starts with its file count. Output IDs restart at 0 and [u32::MAX, 0]
// ends each batch without an offset. Both sides send the magic only once.
mod claude;

use std::fs::File;
use std::io::{self, BufReader, BufWriter, ErrorKind::InvalidData, Read, Write};
use std::os::fd::{AsFd, AsRawFd};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};

use office_core::codex;
use office_core::json::find_newline;
use office_core::zstd;

const CODEX: &[u8; 4] = b"OHR1";
const CLAUDE: &[u8; 4] = b"OHC1";
const CLAUDE_STREAM: &[u8; 4] = b"OHC2";
const CODEX_STREAM: &[u8; 4] = b"OHR2";
const MAX_FILES: usize = 4096;
const CHUNK: usize = 512 << 10;
const BATCH: usize = 128 << 10;
const MAX_LINE: usize = 16 << 20;
const MAX_WORKERS: usize = 8;

// Zstd dominates archive scans. Keep four readers where possible, then
// scale with the CPU budget shared with Claude's separate JS worker pool.
fn codex_workers(cpus: usize) -> usize {
    cpus.div_ceil(2).clamp(4, MAX_WORKERS).min(cpus)
}

unsafe extern "C" {
    fn getppid() -> i32;
}

#[derive(Default)]
struct Lines {
    partial: Vec<u8>,
    abbreviated: bool,
    possible_ask: bool,
    position: u64,
    complete: u64,
}

impl Lines {
    fn append(&mut self, mut bytes: &[u8]) -> io::Result<()> {
        if self.abbreviated {
            return Ok(());
        }
        if self.partial.len() < codex::HEADER {
            let take = (codex::HEADER - self.partial.len()).min(bytes.len());
            self.partial.extend_from_slice(&bytes[..take]);
            bytes = &bytes[take..];
            if self.partial.len() == codex::HEADER
                && let Some(n) = codex::history_timestamp_only(&self.partial, self.possible_ask)
            {
                self.partial.truncate(n);
                self.partial.push(b'}');
                self.abbreviated = true;
                return Ok(());
            }
        }
        if self.partial.len() + bytes.len() > MAX_LINE {
            return Err(InvalidData.into());
        }
        self.partial.extend_from_slice(bytes);
        Ok(())
    }

    fn feed(
        &mut self,
        mut bytes: &[u8],
        mut emit: impl FnMut(&[u8]) -> io::Result<()>,
    ) -> io::Result<()> {
        while let Some(n) = find_newline(bytes) {
            let row = if !self.partial.is_empty() {
                self.append(&bytes[..n])?;
                if !self.abbreviated
                    && self.partial.len() < codex::HEADER
                    && let Some(end) =
                        codex::history_timestamp_only(&self.partial, self.possible_ask)
                {
                    self.partial.truncate(end);
                    self.partial.push(b'}');
                }
                &self.partial
            } else if let Some(end) =
                codex::history_timestamp_only(&bytes[..n.min(codex::HEADER)], self.possible_ask)
            {
                self.partial.extend_from_slice(&bytes[..end]);
                self.partial.push(b'}');
                &self.partial
            } else if n > MAX_LINE {
                return Err(InvalidData.into());
            } else {
                &bytes[..n]
            };
            if !row.is_empty() {
                self.possible_ask = self.possible_ask || codex::possible_question(row);
                emit(row)?;
            }
            self.partial.clear();
            self.abbreviated = false;
            self.position += (n + 1) as u64;
            self.complete = self.position;
            bytes = &bytes[n + 1..];
        }
        self.position += bytes.len() as u64;
        self.append(bytes)
    }
}

struct Job {
    path: String,
    size: u64,
}

// EOF on a private pipe normally ends the reader immediately. Check
// parentage while waiting too, in case a second process inherited the pipe.
struct ParentPipe {
    input: File,
    parent: i32,
}

impl Read for ParentPipe {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        #[repr(C)]
        struct PollFd {
            fd: i32,
            events: i16,
            revents: i16,
        }
        #[cfg(any(target_os = "linux", target_os = "android"))]
        type Count = usize;
        #[cfg(not(any(target_os = "linux", target_os = "android")))]
        type Count = u32;
        unsafe extern "C" {
            fn poll(fds: *mut PollFd, nfds: Count, timeout_ms: i32) -> i32;
        }
        let mut fd = PollFd {
            fd: self.input.as_raw_fd(),
            events: 1, /* POLLIN */
            revents: 0,
        };
        loop {
            if unsafe { getppid() } != self.parent {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            // SAFETY: poll borrows the one live descriptor for this call.
            match unsafe { poll(&mut fd, 1, 1000) } {
                -1 => {
                    let err = io::Error::last_os_error();
                    if err.kind() != io::ErrorKind::Interrupted {
                        return Err(err);
                    }
                }
                0 => continue,
                _ => return self.input.read(buf),
            }
        }
    }
}

fn next_word(input: &mut impl Read) -> io::Result<Option<u32>> {
    let mut word = [0; 4];
    if input.read(&mut word[..1])? == 0 {
        return Ok(None);
    }
    input.read_exact(&mut word[1..])?;
    Ok(Some(u32::from_le_bytes(word)))
}

fn read_job(input: &mut impl Read, length: usize) -> io::Result<Job> {
    if !(1..=16384).contains(&length) {
        return Err(InvalidData.into());
    }
    let mut size = [0; 8];
    input.read_exact(&mut size)?;
    let mut path = vec![0; length];
    input.read_exact(&mut path)?;
    Ok(Job {
        path: String::from_utf8(path).map_err(|_| InvalidData)?,
        size: u64::from_le_bytes(size),
    })
}

fn next_group(input: &mut impl Read) -> io::Result<Option<Vec<Job>>> {
    let Some(count) = next_word(input)? else {
        return Ok(None);
    };
    if !(1..=MAX_FILES).contains(&(count as usize)) {
        return Err(InvalidData.into());
    }
    let mut jobs = Vec::with_capacity(count as usize);
    for _ in 0..count {
        let length = next_word(input)?.ok_or(InvalidData)?;
        jobs.push(read_job(input, length as usize)?);
    }
    Ok(Some(jobs))
}

fn requests(mut input: impl Read) -> io::Result<([u8; 4], Vec<Job>)> {
    let mut magic = [0; 4];
    input.read_exact(&mut magic)?;
    if &magic == CLAUDE_STREAM || &magic == CODEX_STREAM {
        return Ok((magic, next_group(&mut input)?.ok_or(InvalidData)?));
    }
    if &magic != CODEX && &magic != CLAUDE {
        return Err(InvalidData.into());
    }
    let mut jobs = Vec::new();
    while let Some(length) = next_word(&mut input)? {
        if jobs.len() == MAX_FILES {
            return Err(InvalidData.into());
        }
        jobs.push(read_job(&mut input, length as usize)?);
    }
    Ok((magic, jobs))
}

fn scan(
    job: &Job,
    is_claude: bool,
    input: &mut [u8],
    output: &mut [u8],
    reusable_decoder: &mut Option<zstd::Decoder>,
    parent: i32,
    mut emit: impl FnMut(&[u8]) -> io::Result<()>,
) -> io::Result<u64> {
    let path = Path::new(&job.path);
    let compressed = !is_claude && job.path.ends_with(".jsonl.zst");
    if !path.is_absolute()
        || !(compressed || job.path.ends_with(".jsonl"))
        || !path.symlink_metadata()?.is_file()
    {
        return Err(InvalidData.into());
    }
    let mut file = {
        use std::os::unix::fs::OpenOptionsExt;
        const O_NOFOLLOW: i32 = 0x0100;
        std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(O_NOFOLLOW)
            .open(path)?
    };
    let stamp = file.metadata()?;
    if !stamp.is_file() || stamp.len() != job.size {
        return Err(InvalidData.into());
    }
    const MAX_ZST_DECODED_BYTES: u64 = 512 * 1024 * 1024;
    let mut decoded_total = 0u64;
    let mut decoder = if compressed {
        Some(match reusable_decoder.take() {
            Some(mut d) => {
                d.reset()?;
                d
            }
            None => zstd::Decoder::new()?,
        })
    } else {
        None
    };
    let mut lines = Lines::default();
    let mut claude = claude::Lines::default();
    let mut done = !compressed;
    let mut remaining = job.size;
    while remaining > 0 {
        let n = remaining.min(input.len() as u64) as usize;
        file.read_exact(&mut input[..n])?;
        remaining -= n as u64;
        let mut consume = |bytes: &[u8]| {
            if compressed {
                decoded_total = decoded_total.saturating_add(bytes.len() as u64);
                if decoded_total > MAX_ZST_DECODED_BYTES {
                    return Err(InvalidData.into());
                }
            }
            if unsafe { getppid() } != parent {
                std::process::exit(1);
            }
            if is_claude {
                claude.feed(bytes, &mut emit)
            } else {
                lines.feed(bytes, &mut emit)
            }
        };
        if let Some(decoder) = &mut decoder {
            done = decoder.decode(&input[..n], output, consume)?;
        } else {
            consume(&input[..n])?;
        }
    }
    let after = file.metadata()?;
    if !done || after.len() != job.size || after.modified()? != stamp.modified()? {
        return Err(InvalidData.into());
    }
    if let Some(d) = decoder {
        *reusable_decoder = Some(d);
    }
    if compressed {
        // Archived files are immutable and can end without a newline.
        if !lines.partial.is_empty() {
            emit(&lines.partial)?;
        }
        Ok(job.size)
    } else {
        // A plain rollout may still be growing. Leave its partial line for JS.
        Ok(if is_claude {
            claude.complete
        } else {
            lines.complete
        })
    }
}

// Each JS worker owns one reader. Flush the whole group before
// asking for the next one, since the caller waits for that acknowledgement.
fn read_groups(
    mut input: impl Read,
    output: impl Write,
    parent: i32,
    magic: [u8; 4],
    mut jobs: Vec<Job>,
) -> io::Result<()> {
    let claude = &magic != CODEX_STREAM;
    let mut bytes = vec![0; CHUNK];
    let mut decoded = vec![0; if claude { 0 } else { CHUNK }];
    let mut decoder = None;
    let mut writer = BufWriter::with_capacity(BATCH, output);
    writer.write_all(&magic)?;
    if &magic != CLAUDE {
        writer.flush()?;
    }
    loop {
        for (index, job) in jobs.iter().enumerate() {
            let mut frame = |length: u32, body: &[u8]| -> io::Result<()> {
                writer.write_all(&(index as u32).to_le_bytes())?;
                writer.write_all(&length.to_le_bytes())?;
                writer.write_all(body)
            };
            let result = scan(
                job,
                claude,
                &mut bytes,
                &mut decoded,
                &mut decoder,
                parent,
                |line| frame(line.len() as u32, line),
            );
            match result {
                Ok(offset) => frame(0, &offset.to_le_bytes())?,
                Err(_) => frame(u32::MAX, &[])?,
            }
        }
        if &magic == CLAUDE {
            return writer.flush();
        }
        writer.write_all(&u32::MAX.to_le_bytes())?;
        writer.write_all(&0u32.to_le_bytes())?;
        writer.flush()?;
        drop(jobs);
        let Some(group) = next_group(&mut input)? else {
            return Ok(());
        };
        jobs = group;
    }
}

fn run() -> io::Result<()> {
    let parent = unsafe { getppid() };
    let mut input = BufReader::new(ParentPipe {
        input: File::from(io::stdin().as_fd().try_clone_to_owned()?),
        parent,
    });
    let (magic, jobs) = requests(&mut input)?;
    let sink = io::stdout();
    if &magic != CODEX {
        return read_groups(input, sink.lock(), parent, magic, jobs);
    }
    let next = AtomicUsize::new(0);
    sink.lock().write_all(&magic)?;
    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let worker_count = codex_workers(cpus).min(jobs.len().max(1));

    let worker = || -> io::Result<()> {
        let mut input = vec![0; CHUNK];
        let mut output = vec![0; CHUNK];
        let mut pending = Vec::with_capacity(BATCH + 8);
        let mut decoder: Option<zstd::Decoder> = None;
        loop {
            let index = next.fetch_add(1, Ordering::Relaxed);
            let Some(job) = jobs.get(index) else {
                return sink.lock().write_all(&pending);
            };
            let mut frame = |length: u32, body: &[u8]| -> io::Result<()> {
                pending.extend_from_slice(&(index as u32).to_le_bytes());
                pending.extend_from_slice(&length.to_le_bytes());
                if pending.len() + body.len() >= BATCH {
                    // Keep whole frames together across workers. Large bodies
                    // go directly from the input buffer to the same lock.
                    let mut writer = sink.lock();
                    writer.write_all(&pending)?;
                    pending.clear();
                    writer.write_all(body)
                } else {
                    pending.extend_from_slice(body);
                    Ok(())
                }
            };
            let result = scan(
                job,
                false,
                &mut input,
                &mut output,
                &mut decoder,
                parent,
                |line| frame(line.len() as u32, line),
            );
            match result {
                Ok(offset) => frame(0, &offset.to_le_bytes())?,
                Err(_) => frame(u32::MAX, &[])?,
            }
        }
    };
    if worker_count <= 1 {
        worker()?;
    } else {
        std::thread::scope(|s| -> io::Result<()> {
            let mut handles = Vec::with_capacity(worker_count - 1);
            for _ in 1..worker_count {
                handles.push(s.spawn(worker));
            }
            worker()?;
            for h in handles {
                h.join().unwrap()?;
            }
            Ok(())
        })?;
    }
    sink.lock().flush()
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--license") {
        print!("{}", include_str!("ZSTD-LICENSE.txt"));
    } else if run().is_err() {
        // No path names or transcript content on stderr. JS checks the exit
        // code and replays incomplete entries using its own reader.
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn archive_workers_share_large_machines_and_respect_small_ones() {
        for (cpus, workers) in [(1, 1), (3, 3), (4, 4), (8, 4), (9, 5), (14, 7), (32, 8)] {
            assert_eq!(codex_workers(cpus), workers);
        }
    }

    #[test]
    fn split_rows_keep_their_original_offset() {
        let time = r#"{"timestamp":"2026-12-11T12:00:00.000Z""#;
        let header =
            r#","type":"response_item","payload":{"type":"function_call_output","output":""#;
        let head = format!("{time}{header}");
        let result = format!("{}{}\"}}}}", head, "x".repeat(9000));
        let data = format!("abc\n\n🦀\n{result}\ndef\nnext");
        for width in [1, 19, 2048, 8192, 65_536] {
            let mut rows = Vec::new();
            let mut lines = Lines::default();
            for part in data.as_bytes().chunks(width) {
                lines
                    .feed(part, |row| {
                        rows.push(String::from_utf8(row.to_vec()).unwrap());
                        Ok(())
                    })
                    .unwrap();
            }
            assert_eq!(rows, ["abc", "🦀", &format!("{time}}}"), "def"]);
            assert_eq!(lines.complete as usize, data.len() - 4);
            assert_eq!(&lines.partial, b"next");
        }
    }

    #[test]
    fn short_and_long_history_rows_keep_order_offsets_and_replies_across_reads() {
        let ts = r#"{"timestamp":"2026-12-11T12:00:00.000Z""#;
        let short = format!(r#"{ts},"type":"event_msg","payload":{{"type":"agent_message"}}}}"#);
        let long = format!(
            r#"{ts},"type":"world_state","payload":{{"body":"{}"}}}}"#,
            "x".repeat(8200)
        );
        let ask = format!(
            r#"{ts},"type":"response_item","payload":{{"type":"function_call","name":"request_user_input_async"}}}}"#
        );
        let answer = format!(
            r#"{ts},"type":"response_item","payload":{{"type":"function_call_output","output":"ok"}}}}"#
        );
        let data = format!("{short}\n{ask}\n{long}\n{answer}\n{short}");
        let compact = format!("{ts}}}");
        for width in [1, 19, 40, 95, 2047, 2048, 4096, data.len()] {
            let mut lines = Lines::default();
            let mut rows = Vec::new();
            for part in data.as_bytes().chunks(width) {
                lines
                    .feed(part, |row| {
                        rows.push(row.to_vec());
                        Ok(())
                    })
                    .unwrap();
            }
            assert_eq!(
                rows,
                [
                    compact.as_bytes(),
                    ask.as_bytes(),
                    compact.as_bytes(),
                    answer.as_bytes()
                ]
            );
            assert_eq!(lines.complete as usize, data.len() - short.len());
            assert_eq!(lines.partial, short.as_bytes());
            assert!(lines.possible_ask);
        }
    }

    #[test]
    fn short_replies_and_large_user_records_stay_intact() {
        let ask = br#"{"timestamp":"2026-12-11T12:00:00.000Z","type":"response_item","payload":{"type":"function_call","name":"request_user_input_async"}}"#;
        let question = br#"{"timestamp":"2026-12-11T12:00:00.000Z","type":"response_item","payload":{"type":"function_call_output","output":"ok"}}"#;
        let user = format!(
            r#"{{"timestamp":"2026-12-11T12:00:00.000Z","type":"response_item","payload":{{"type":"message","role":"user","text":"{}"}}}}"#,
            "x".repeat(8000)
        );
        let mut lines = Lines::default();
        let mut rows = Vec::new();
        let mut emit = |row: &[u8]| {
            rows.push(row.to_vec());
            Ok(())
        };
        for row in [user.as_bytes(), &ask[..], &question[..], user.as_bytes()] {
            lines.feed(row, &mut emit).unwrap();
            lines.feed(b"\n", &mut emit).unwrap();
        }
        let stamp = br#"{"timestamp":"2026-12-11T12:00:00.000Z"}"#;
        assert_eq!(
            rows,
            [
                stamp.to_vec(),
                ask.to_vec(),
                question.to_vec(),
                user.into_bytes()
            ]
        );
    }

    #[test]
    fn contiguous_large_codex_envelope_borrows_the_input() {
        let data = format!(
            "{{\"type\":\"session_meta\",\"text\":\"{}\"}}\n",
            "x".repeat(8192)
        );
        let mut lines = Lines::default();
        let mut count = 0;
        lines
            .feed(data.as_bytes(), |row| {
                assert_eq!(row.as_ptr(), data.as_ptr());
                assert_eq!(row.len(), data.len() - 1);
                count += 1;
                Ok(())
            })
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn claude_mode_only_accepts_plain_absolute_jsonl() {
        assert_eq!(&requests(&b"OHC1"[..]).unwrap().0, CLAUDE);
        for path in [
            "relative.jsonl",
            "/unsupported.jsonl.zst",
            "/unsupported.json",
        ] {
            let job = Job {
                path: path.into(),
                size: 0,
            };
            let result = scan(&job, true, &mut [], &mut [], &mut None, 0, |_| Ok(()));
            assert_eq!(result.unwrap_err().kind(), InvalidData);
        }
    }

    #[test]
    fn incomplete_frames_and_excessive_lengths_are_rejected() {
        assert!(requests(&b"OHR0"[..]).is_err());
        assert!(requests(&b"OHR1\x01"[..]).is_err());
        assert!(requests(&b"OHR1\xff\xff\xff\xff"[..]).is_err());
    }

    fn add_request(input: &mut Vec<u8>, path: &[u8]) {
        input.extend_from_slice(&(path.len() as u32).to_le_bytes());
        input.extend_from_slice(&17u64.to_le_bytes());
        input.extend_from_slice(path);
    }

    #[test]
    fn claude_stream_restarts_file_ids_and_flushes_each_group() {
        #[derive(Default)]
        struct Sink {
            bytes: Vec<u8>,
            flushed: Vec<usize>,
        }
        impl Write for Sink {
            fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
                self.bytes.write(bytes)
            }
            fn flush(&mut self) -> io::Result<()> {
                self.flushed.push(self.bytes.len());
                Ok(())
            }
        }
        let mut input = CLAUDE_STREAM.to_vec();
        for count in [2u32, 1] {
            input.extend_from_slice(&count.to_le_bytes());
            for _ in 0..count {
                // Relative paths produce per-file rejection frames without I/O.
                add_request(&mut input, b"relative.jsonl");
            }
        }
        let mut input = input.as_slice();
        let (magic, jobs) = requests(&mut input).unwrap();
        assert_eq!(jobs.len(), 2);
        assert_eq!(jobs[0].size, 17);
        let mut output = Sink::default();
        read_groups(input, &mut output, 0, magic, jobs).unwrap();
        let mut expected = CLAUDE_STREAM.to_vec();
        let max = u32::MAX;
        for word in [0, max, 1, max, max, 0, 0, max, max, 0] {
            expected.extend_from_slice(&word.to_le_bytes());
        }
        assert_eq!(output.bytes, expected);
        assert_eq!(output.flushed, [4, 28, 44]);
    }

    #[test]
    fn claude_stream_rejects_malformed_groups_before_emitting_results() {
        let mut data = CLAUDE_STREAM.to_vec();
        data.extend_from_slice(&1u32.to_le_bytes());
        add_request(&mut data, b"file.jsonl");
        for n in 0..data.len() {
            assert!(requests(&data[..n]).is_err());
        }
        for count in [0, MAX_FILES as u32 + 1, u32::MAX] {
            assert!(next_group(&mut count.to_le_bytes().as_slice()).is_err());
        }
        let mut invalid = 1u32.to_le_bytes().to_vec();
        add_request(&mut invalid, b"\xff");
        assert!(next_group(&mut invalid.as_slice()).is_err());

        // A truncated second group cannot receive a completion sentinel.
        data.extend_from_slice(&2u32.to_le_bytes());
        add_request(&mut data, b"file.jsonl");
        let mut input = data.as_slice();
        let (magic, jobs) = requests(&mut input).unwrap();
        let mut output = Vec::new();
        assert!(read_groups(input, &mut output, 0, magic, jobs).is_err());
        assert_eq!(output.len(), 4 + 8 + 8);
    }
}
