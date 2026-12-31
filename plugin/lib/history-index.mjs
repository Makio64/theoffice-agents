// Disposable acceleration for large historical views. File checkpoints,
// including kept sessions, remain authoritative. Never persist live state.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { historyRevision } from './cache.mjs'

const APP = 0x4f484931 // OHI1
const BATCH = 64
const digest = value => createHash('sha256').update(value).digest('base64url')
const digestPair = (a, b) => createHash('sha256').update(a).update(b).digest('base64url')

export function openIndex(dir) {
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const file = path.join(dir, 'history-v1.sqlite')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) return
  if (dir === path.join(process.env.HOME || '', '.cache', 'theoffice')) try { fs.chmodSync(dir, 0o700) } catch {}
  const st = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!st) fs.closeSync(fs.openSync(file, 'wx', 0o600))
  else if (!st.isFile() || st.nlink !== 1 || (process.getuid && (st.uid !== process.getuid() || st.mode & 0o077))) return
  const db = new DatabaseSync(file, { allowExtension: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5; PRAGMA cache_size=-1024; PRAGMA mmap_size=33554432; PRAGMA temp_store=MEMORY; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON')
    const id = db.prepare('PRAGMA application_id').get().application_id
    if (!id && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) db.exec(`PRAGMA application_id=${APP}`)
    else if (id !== APP) throw Error('Unrecognized history index')
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// Only the first large historical collection installs this schema. The old
// monolithic manifests cannot supply individual session totals. Discard them
// atomically without touching the checkpoint tables in the same database.
function ensureRollups(db) {
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='project_batches'").get()) return
  db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS projects (
      window TEXT, project TEXT, signature TEXT NOT NULL, members TEXT NOT NULL,
      summary TEXT NOT NULL, checksum TEXT NOT NULL, updated INTEGER NOT NULL,
      PRIMARY KEY(window, project)
    );
    DROP VIEW IF EXISTS sessions;
    DELETE FROM projects;
    CREATE TABLE project_batches (
      window TEXT, project TEXT, slot INTEGER, signature TEXT NOT NULL, total TEXT NOT NULL,
      checksum TEXT NOT NULL, members TEXT NOT NULL, pieces TEXT NOT NULL, hash TEXT NOT NULL,
      PRIMARY KEY(window,project,slot),
      FOREIGN KEY(window,project) REFERENCES projects(window,project) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
    ) WITHOUT ROWID;
    CREATE TRIGGER missing_batch AFTER DELETE ON project_batches BEGIN
      UPDATE projects SET signature='' WHERE window=old.window AND project=old.project;
    END;
    CREATE TRIGGER edited_batch AFTER UPDATE OF members,pieces,total ON project_batches BEGIN
      UPDATE project_batches SET checksum='' WHERE window=new.window AND project=new.project AND slot=new.slot;
      UPDATE projects SET signature='' WHERE window=new.window AND project=new.project;
    END;
    CREATE VIEW sessions AS SELECT window, project,
      m.value->>0 AS file, m.value->>1 AS agent, m.value->>2 AS sid, m.value->>3 AS parent,
      m.value->>4 AS kind, m.value->>5 AS inode, m.value->>6 AS size, m.value->>7 AS mtime,
      m.value->>8 AS offset, m.value->>9 AS last_ts
      FROM project_batches b, json_each(b.members) i, json_each(i.value) m
      ORDER BY window, project, b.slot, i.key, m.key;
    COMMIT`)
}

// One logical item can have multiple Claude copies. Keep the boundaries and
// order of the copies as well as the order of the items. A checkpoint writer
// may correct a day, title or model without changing the transcript stamp.
function metaHash(e) {
  let h = crc32(e.ct ?? '')
  h = crc32('\0' + (e.at ?? ''), h)
  const m = e.models
  if (m) for (const k in m) h = crc32('\0' + k + ':' + m[k], h)
  return h
}

function batches(list) {
  const out = []
  for (let at = 0; at < list.length; at += BATCH) {
    const items = list.slice(at, at + BATCH)
    const members = JSON.stringify(items.map(({ members, r }) => members.map(({ f, e, home }) => {
      const agent = home?.agent ?? 'claude'
      return [f.key, agent, e.sid, e.par ?? (agent === 'claude' && e.kind === 'sub' ? e.sid : null),
        e.kind, e.ino, e.size, e.mtime, e.off, e.lts, e.partial, e.kept, e.type, r.worktree,
        historyRevision(e), metaHash(e)]
    })))
    out.push({ items, members, signature: digest(members) })
  }
  return out
}

function encode(P) {
  return JSON.stringify({ ...P, worktrees: [...P.worktrees], sessions: [...P.sessions],
    workflows: [], edits: [...P.edits], titles: [...P.titles] })
}

function decode(row, r) {
  if (!row || digest(row.summary) !== row.checksum) return
  const P = JSON.parse(row.summary)
  if (P.path !== r.path || P.name !== r.name || P.git !== !!r.git) return
  for (const k of ['worktrees', 'sessions', 'workflows', 'edits']) P[k] = new Set(P[k])
  P.titles = new Map(P.titles)
  return P
}

// Save only the additive fields and ordered memberships changed by a
// history item. Days and hours are raw counts, before any rounding.
const sums = ['subagents', 'deskMs', 'agentMs', 'prompts', 'tools', 'tokIn', 'tokOut']
const sets = ['sessions', 'edits', 'worktrees']
const maps = ['intern_types', 'models', 'byAgent']

function sparse(values) {
  const out = []
  for (const k in values) if (values[k]) out.push([k, values[k]])
  return out
}

function pack(P) {
  return [P.lastTs, sums.map(k => P[k]), sets.map(k => [...P[k]]), [...P.titles], maps.map(k => P[k]),
    sparse(P.activity), sparse(P.hours), Object.entries(P.days).map(([d, r]) => [d, r.ms, r.deskMs, r.sessions, r.subagents, r.prompts])]
}

// Reduce in encounter order. Subtraction alone loses title ties, edits and
// session IDs shared by multiple contributions, and the next latest timestamp.
function add(P, [last, counts, unique, titles, weights, activity, hours, days]) {
  P.lastTs = Math.max(P.lastTs, last)
  for (let i = 0; i < sums.length; i++) P[sums[i]] += counts[i]
  for (let i = 0; i < sets.length; i++) for (const v of unique[i]) P[sets[i]].add(v)
  for (const [k, n] of titles) P.titles.set(k, (P.titles.get(k) ?? 0) + n)
  for (let i = 0; i < maps.length; i++) {
    const target = P[maps[i]]
    for (const k in weights[i]) {
      if (!Object.hasOwn(weights[i], k) || k === '__proto__') continue
      target[k] = (Object.hasOwn(target, k) ? Number(target[k]) || 0 : 0) + weights[i][k]
    }
  }
  for (const [k, n] of activity) if (Object.hasOwn(P.activity, k)) P.activity[k] += n
  for (const [h, ms] of hours) if (Object.hasOwn(P.hours, h)) P.hours[h] += ms
  for (const [d, ms, deskMs, sessions, subagents, prompts] of days) {
    if (d === '__proto__' || d === 'constructor' || d === 'prototype') continue
    const day = Object.hasOwn(P.days, d) ? P.days[d] : (P.days[d] = { ms: 0, deskMs: 0, sessions: 0, subagents: 0, workflows: 0, prompts: 0, commits: 0 })
    day.ms += ms
    day.deskMs += deskMs
    day.sessions += sessions
    day.subagents += subagents
    day.prompts += prompts
  }
}

function apply(P, it) {
  if (it.ts > P.lastTs) P.lastTs = it.ts
  it.apply(P)
}

// A project miss needs one scan of small batch totals. Read individual
// contributions only from changed batches, including items shifted into
// another batch by a deletion. Rebuild invalid batches from the caller.
function recompute(db, window, r, parts, newProject, reset, stmts) {
  const prior = new Map()
  if (!reset) {
    const read = stmts.read ??= db.prepare('SELECT members,pieces,hash FROM project_batches WHERE window=? AND project=? AND slot=?')
    const totals = stmts.totals ??= db.prepare('SELECT slot,signature,total,checksum FROM project_batches WHERE window=? AND project=?')
    for (const row of totals.all(window, r.path)) {
      const part = parts[row.slot]
      if (part?.signature === row.signature && digestPair(row.signature, row.total) === row.checksum) {
        part.total = JSON.parse(row.total)
        continue
      }
      const old = read.get(window, r.path, row.slot)
      if (!old || digestPair(old.members, old.pieces) !== old.hash) continue
      const members = JSON.parse(old.members), pieces = JSON.parse(old.pieces)
      for (let i = 0; i < members.length; i++) prior.set(JSON.stringify(members[i]), pieces[i])
    }
  }
  const P = newProject(r)
  const write = stmts.write ??= db.prepare('INSERT OR REPLACE INTO project_batches VALUES (?,?,?,?,?,?,?,?,?)')
  for (const [slot, part] of parts.entries()) {
    if (!part.total) {
      const page = newProject(r)
      const members = prior.size ? JSON.parse(part.members) : null
      const pieces = JSON.stringify(part.items.map((it, i) => {
        let piece = members && prior.get(JSON.stringify(members[i]))
        if (!piece) {
          const single = newProject(r)
          apply(single, it)
          piece = pack(single)
        }
        add(page, piece)
        return piece
      }))
      part.total = pack(page)
      const total = JSON.stringify(part.total)
      write.run(window, r.path, slot, part.signature, total, digestPair(part.signature, total),
        part.members, pieces, digestPair(part.members, pieces))
    }
    add(P, part.total)
  }
  ;(stmts.trim ??= db.prepare('DELETE FROM project_batches WHERE window=? AND project=? AND slot>=?')).run(window, r.path, parts.length)
  return P
}

// On any failure the caller still has every item and can aggregate normally.
// A busy writer or full disk must never force a history cache reset.
export function indexedProjects(dir, window, items, rollUp, newProject, reset) {
  let db
  try {
    const groups = new Map()
    for (const it of items) {
      if (!it.members) break
      if (!it.members.length) return
      const r = rollUp(it.r)
      if (!groups.has(r.path)) groups.set(r.path, { r, list: [] })
      groups.get(r.path).list.push(it)
    }
    if (![...groups.values()].some(g => g.list.length >= 32)) return
    db = openIndex(dir)
    if (!db) return
    ensureRollups(db)
    const old = new Map(db.prepare('SELECT project,signature,summary,checksum FROM projects WHERE window=?').all(window)
      .map(row => [row.project, row]))
    const projects = new Map()
    const stmts = {}
    let writing = false
    let updateProject
    const begin = () => {
      if (!writing) db.exec('BEGIN IMMEDIATE')
      writing = true
    }
    for (const [key, { r, list }] of groups) {
      let P
      if (list.length < 32) {
        P = newProject(r)
        for (const it of list) apply(P, it)
      } else {
        const parts = batches(list)
        const sigHash = createHash('sha256')
        for (const p of parts) sigHash.update(p.signature)
        const signature = sigHash.digest('base64url')
        const saved = old.get(key)
        if (!reset && saved?.signature === signature) P = decode(saved, r)
        old.delete(key)
        if (!P) {
          begin()
          P = recompute(db, window, r, parts, newProject, reset, stmts)
          const summary = encode(P)
          // Replacing the parent row would cascade to every unchanged batch.
          updateProject ??= db.prepare(`INSERT INTO projects VALUES (?,?,?,'[]',?,?,?)
            ON CONFLICT(window,project) DO UPDATE SET signature=excluded.signature, summary=excluded.summary,
              checksum=excluded.checksum, updated=excluded.updated`)
          updateProject.run(window, key, signature, summary, digest(summary), Date.now())
        }
      }
      projects.set(key, P)
    }
    if (old.size) {
      begin()
      const remove = db.prepare('DELETE FROM projects WHERE window=? AND project=?')
      for (const key of old.keys()) remove.run(window, key)
    }
    if (writing) db.exec(`DELETE FROM projects WHERE window IN (
      SELECT window FROM projects GROUP BY window ORDER BY max(updated) DESC LIMIT -1 OFFSET 6
    ); COMMIT`)
    return projects
  } catch {
    return null
  } finally { db?.close() } // SQLite rolls back incomplete migrations and writes.
}
