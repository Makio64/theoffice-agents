// SQLite is a read-through index. Never replace the only copy of a kept
// session. A CLI, a different plugin or an older version can still publish
// the original JSON checkpoints at any time. One atomic identity per tier
// ties all the rows below to precisely one such file.
import { createHash } from 'node:crypto'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { DeferredDay } from './cache.mjs'
import { openIndex } from './history-index.mjs'

const BLOCK = 128
const fast = { params: { [constants.ZSTD_c_compressionLevel]: 1 } }
const hash = (s, body) => createHash('sha256').update(s).update(body).digest('base64url')
const unpack = bytes => zstdDecompressSync(bytes).toString('utf8')

// One small compressed buffer per page even on a complete project hit.
// Offsets refer to JS strings, including when a path contains non-ASCII.
class Bodies {
  constructor(bytes) { this.bytes = bytes }
  slice(start, end) {
    this.text ??= unpack(this.bytes)
    return this.text.slice(start, end)
  }
}

// Small batches preserve the order used to resolve duplicate sessions. Day
// bodies stay separate from the directory. Opening a page never needs to
// JSON.parse the tools, edits and hourly breakdown of every old session.
function block(entries, compact, revision) {
  let body = ''
  if (compact) {
    for (const row of entries) {
      const e = row[1]
      const days = {}
      for (const d in e.days) {
        const b = e.days[d]
        const start = body.length
        body += JSON.stringify(b)
        days[d] = [b.a, start, body.length]
      }
      row[1] = { ...e, days }
      row.push(revision(e))
    }
  }
  const text = JSON.stringify(entries)
  const head = compact ? zstdCompressSync(text, fast) : text
  if (compact) body = zstdCompressSync(body, fast)
  return [head, body, hash(head, body)]
}

function withDatabase(dir, fn) {
  let db
  try {
    db = openIndex(dir)
    if (db) return fn(db)
  } catch {
    // Includes a busy schema, insufficient disk space and older Node builds.
    // The normal reader remains available and an uncommitted write rolls back.
  } finally { db?.close() }
}

export function readPages(dir, tier, stamp, revisions) {
  return withDatabase(dir, db => {
    const meta = db.prepare('SELECT header, checksum FROM checkpoint_tiers WHERE tier=? AND stamp=?').get(tier, stamp)
    if (!meta) return
    const data = JSON.parse(meta.header)
    const checks = []
    const files = {}
    const compact = tier !== 'hot'
    const read = db.prepare('SELECT part, head, body, checksum FROM checkpoint_pages WHERE tier=? ORDER BY part')
    for (const page of read.iterate(tier)) {
      if (page.part !== checks.length || hash(page.head, page.body) !== page.checksum) return
      checks.push(page.checksum)
      const body = compact && new Bodies(page.body)
      const entries = JSON.parse(compact ? unpack(page.head) : page.head)
      for (const [key, e, rev] of entries) {
        if (key === '__proto__') return
        if (compact) {
          for (const d in e.days) e.days[d] = new DeferredDay(e.days[d], body)
          revisions.set(e, rev)
        }
        files[key] = e
      }
    }
    if (hash(meta.header, JSON.stringify([tier, stamp, checks])) !== meta.checksum) return
    return { ...data, files }
  })
}

export function writePages(dir, tier, stamp, data, revision) {
  return withDatabase(dir, db => {
    db.exec(`CREATE TABLE IF NOT EXISTS checkpoint_tiers (
        tier TEXT PRIMARY KEY, stamp TEXT, header TEXT, checksum TEXT
      );
      CREATE TABLE IF NOT EXISTS checkpoint_pages (
        tier TEXT, part INTEGER, head BLOB, body BLOB, checksum TEXT, PRIMARY KEY(tier,part)
      )`)
    const header = JSON.stringify({ ...data, files: undefined })
    const checks = []
    db.exec('BEGIN IMMEDIATE')
    // Same identity but a failed read means the stored checksums themselves
    // may be stale. Rebuild from the validated source, including damaged rows.
    const repair = db.prepare('SELECT 1 FROM checkpoint_tiers WHERE tier=? AND stamp=?').get(tier, stamp)
    const old = repair ? [] : db.prepare('SELECT part,checksum FROM checkpoint_pages WHERE tier=?').all(tier)
    const previous = new Map(old.map(r => [r.part, r.checksum]))
    const write = db.prepare('INSERT OR REPLACE INTO checkpoint_pages VALUES (?,?,?,?,?)')
    let batch = []
    function flush() {
      const part = checks.length
      const [head, body, check] = block(batch, tier !== 'hot', revision)
      if (previous.get(part) !== check) write.run(tier, part, head, body, check)
      checks.push(check)
      batch = []
    }
    for (const key in data.files) {
      batch.push([key, data.files[key]])
      if (batch.length === BLOCK) flush()
    }
    if (batch.length) flush()
    db.prepare('DELETE FROM checkpoint_pages WHERE tier=? AND part>=?').run(tier, checks.length)
    db.prepare('INSERT OR REPLACE INTO checkpoint_tiers VALUES (?,?,?,?)')
      .run(tier, stamp, header, hash(header, JSON.stringify([tier, stamp, checks])))
    db.exec('COMMIT')
    return true
  })
}
