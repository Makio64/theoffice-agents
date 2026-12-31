// Cold history reads only. The child has no listener or cache access. It
// streams records into the same JS handlers as a single incremental read.
import childProcess from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tailTimestamp } from './cache.mjs'

const executable = fileURLToPath(new URL('../bin/office-history', import.meta.url))
const CODEX = Buffer.from('OHR1')
const CLAUDE = Buffer.from('OHC1')
const CLAUDE_GROUPS = Buffer.from('OHC2')
const CODEX_GROUPS = Buffer.from('OHR2')
const MAX_LINE = 16 * 1024 * 1024

function available() {
  if (!process.getuid) return false
  const uid = process.getuid()
  const trusted = st => st && (st.uid === uid || st.uid === 0) && !(st.mode & 0o022)
  const dir = fs.lstatSync(path.dirname(executable), { throwIfNoEntry: false })
  if (!trusted(dir) || !dir.isDirectory()) return false
  const bin = fs.lstatSync(executable, { throwIfNoEntry: false })
  return trusted(bin) && bin.isFile() && !!(bin.mode & 0o100)
}

// The input contains absolute paths and expected sizes on a private pipe,
// never in argv. For a persistent pipe the group header includes its size.
function request(batch, magic) {
  const parts = [magic]
  for (const { f } of batch) {
    const name = Buffer.from(f.abs)
    const header = Buffer.allocUnsafe(12)
    header.writeUInt32LE(name.length)
    header.writeBigUInt64LE(BigInt(f.st.size), 4)
    parts.push(header, name)
  }
  return Buffer.concat(parts)
}

// A magic prefix, then [file ID, length, bytes] records with 32-bit LE fields.
// Length 0 carries the 64-bit complete-line offset. 0xffffffff discards
// that file. A malformed frame or a truncated pipe invalidates the batch.
async function receive(stream, batch, deadline, magic, grouped = false) {
  let phase = magic ? 'magic' : 'header', need = magic ? 4 : 8
  let current, partial, filled = 0, finished = 0
  function consume(buf, start, end) {
    if (phase === 'magic') {
      if (!buf.subarray(start, end).equals(magic)) throw Error('Unexpected history protocol')
    } else if (phase === 'header') {
      const id = buf.readUInt32LE(start)
      const length = buf.readUInt32LE(start + 4)
      if (grouped && id === 0xffffffff && length === 0) {
        if (finished !== batch.length) throw Error('Incomplete history group')
        phase = 'done'
        return
      }
      current = batch[id]
      if (!current || current.done) throw Error('Invalid file ID')
      if (length !== 0xffffffff) {
        if (length > MAX_LINE) throw Error('Oversized history record')
        phase = length ? 'line' : 'offset'
        need = length || 8
        return
      }
      current.entry = null
      current.done = true
      finished++
    } else if (phase === 'line') {
      current.parse(buf, start, end)
    } else {
      const off = Number(buf.readBigUInt64LE(start))
      const { st, zst } = current.f
      if (off > st.size || (zst && off !== st.size)) throw Error('Invalid history offset')
      current.entry.off = off
      current.done = true
      finished++
    }
    phase = 'header'
    need = 8
  }
  for await (const chunk of stream.iterator({ destroyOnReturn: !grouped })) {
    deadline.refresh()
    let at = 0
    while (at < chunk.length) {
      if (!filled && chunk.length - at >= need) {
        const start = at
        at += need
        consume(chunk, start, at)
      } else {
        // A split record is copied once, even for multi-megabyte messages.
        partial ??= Buffer.allocUnsafe(need)
        const n = Math.min(need - filled, chunk.length - at)
        chunk.copy(partial, filled, at, at + n)
        filled += n
        at += n
        if (filled === need) {
          consume(partial, 0, filled)
          partial = null
          filled = 0
        }
      }
      if (phase === 'done') {
        // Only one group is in flight. The next request has not been sent.
        if (at !== chunk.length) throw Error('Trailing history bytes')
        return
      }
    }
  }
  if (grouped || phase !== 'header' || filled || finished !== batch.length) throw Error('Incomplete history batch')
}

function openPipe() {
  const child = childProcess.spawn(executable, [], { stdio: ['pipe', 'pipe', 'ignore'], env: {} })
  const stop = () => child.kill('SIGKILL')
  const closed = new Promise(resolve => child.once('close', resolve))
  child.on('error', () => {}) // a failed spawn also closes with a nonzero status
  child.stdin.on('error', stop)
  process.once('exit', stop)
  const deadline = setTimeout(stop, 60_000).unref()
  function dispose() {
    clearTimeout(deadline)
    process.off('exit', stop)
    if (child.exitCode === null && child.signalCode === null) stop()
    child.stdout.destroy()
  }
  closed.then(dispose)
  return { child, closed, deadline, dispose }
}

async function scan(batch, magic) {
  const input = request(batch, magic)
  const { child, closed, deadline, dispose } = openPipe()
  try {
    child.stdin.end(input)
    await receive(child.stdout, batch, deadline, magic)
    if (await closed !== 0) throw Error('History reader failed')
  } finally { dispose() }
}

// One private child per worker for the duration of one rebuild. Reuse the
// open pipes and Rust buffers, but commit only complete groups. A bad reply
// invalidates just the in-flight group and the worker falls back to Node.
export function historyPipe(codex = false) {
  const protocol = codex ? CODEX_GROUPS : CLAUDE_GROUPS
  let pipe
  return {
    async scan(batch) {
      const magic = pipe ? null : protocol
      const prefix = Buffer.allocUnsafe(magic ? 8 : 4)
      magic?.copy(prefix)
      prefix.writeUInt32LE(batch.length, prefix.length - 4)
      pipe ??= openPipe()
      const { child, deadline, dispose } = pipe
      try {
        deadline.refresh()
        child.stdin.write(request(batch, prefix))
        await receive(child.stdout, batch, deadline, magic, true)
      } catch (error) {
        dispose()
        throw error
      }
    },
    async close() {
      if (!pipe) return
      pipe.child.stdout.resume()
      pipe.child.stdin.end()
      await pipe.closed
    },
  }
}

// A replacement or an append while the worker ran is for syncFile.
function unchanged(f) {
  const st = fs.statSync(f.abs, { throwIfNoEntry: false })
  return st?.ino === f.st.ino && st.size === f.st.size && st.mtimeMs === f.st.mtimeMs
}

export async function readNativeClaude(files, fromMs, scratch, makeRecord, pipe) {
  if (!available()) return
  const batch = []
  const ready = new Map()
  for (const f of files) {
    if (!Number.isSafeInteger(f.st.size) || f.st.size <= 0 || !path.isAbsolute(f.abs) ||
      !f.abs.endsWith('.jsonl') || Buffer.byteLength(f.abs) > 16384) continue
    const { lastTs, endOff } = tailTimestamp(f.abs, f.st.size, scratch, fromMs)
    if (lastTs != null && lastTs < fromMs) {
      // Match syncFile's old-tail checkpoint without opening the file twice.
      // Leave a torn final row or a racing append to the ordinary reader.
      if (endOff === f.st.size && unchanged(f)) {
        const { entry } = makeRecord(f)
        entry.partial = entry.prev = lastTs
        entry.size = entry.off = endOff
        entry.mtime = f.st.mtimeMs
        ready.set(f, { entry, cached: false, bytes: 0 })
      }
      continue
    }
    batch.push(makeRecord(f))
  }
  if (batch.length) await (pipe ? pipe.scan(batch) : scan(batch, CLAUDE))
  for (const { f, entry } of batch) {
    if (!entry || !unchanged(f)) continue
    entry.size = f.st.size
    entry.mtime = f.st.mtimeMs
    ready.set(f, { entry, cached: false, bytes: f.st.size })
  }
  return ready
}

export async function readNativeHistory(ctx, reader, home, todo, accept, retryArchive, pipe) {
  if (!available()) return
  let batch = [], bytes = 0
  async function flush() {
    // Avoid ending a parallel batch with one very large, single-threaded archive.
    // Keep the original order when installing verified entries below.
    if (pipe) await pipe.scan(batch)
    else await scan(batch.toSorted((a, b) => b.f.st.size - a.f.st.size), CODEX)
    for (const { f, entry, item } of batch) {
      if (!unchanged(f)) continue
      if (entry) {
        entry.size = f.st.size
        entry.mtime = f.st.mtimeMs
        entry.ag = home.agent
        accept(item, entry)
      }
      else if (f.zst) retryArchive?.(item)
    }
    ctx.checkpoint()
    batch = []
    bytes = 0
  }
  for (const item of todo) {
    const { f, recent } = item
    if (recent || ctx.cache.files[f.key] || !Number.isSafeInteger(f.st.size) || f.st.size <= 0) continue
    if (!f.abs.startsWith(home.dir + path.sep) || Buffer.byteLength(f.abs) > 16384) continue
    // syncFile may skip a backdated transcript entirely. Let it handle
    // such files including their partial timestamps and incremental cursor.
    if (!f.zst) {
      const { lastTs } = tailTimestamp(f.abs, f.st.size, ctx.readScratch, ctx.fromMs)
      if (lastTs != null && lastTs < ctx.fromMs) continue
    }
    const entry = reader.init(f, ctx, home)
    if (!f.zst) entry.ag = home.agent
    entry.ino = f.st.ino
    entry.off = 0
    batch.push({ f, item, entry, parse: reader.lines(entry) })
    bytes += f.st.size
    if (batch.length >= 256 || bytes >= 1024 ** 3) await flush()
  }
  if (batch.length) await flush()
}
