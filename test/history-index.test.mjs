import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { collect } from '../plugin/lib/collect.mjs'
import { indexedProjects, openIndex } from '../plugin/lib/history-index.mjs'
import { cacheFile, loadWalks, saveWalks, SAVE_EVERY_MS } from '../plugin/lib/cache.mjs'
import { NOW, ago, appendLines, buildFakeClaude, human, writeLines } from './helpers/fake-claude.mjs'

function fixture(t) {
  const tree = buildFakeClaude({ withGit: false })
  t.after(() => fs.rmSync(tree.root, { force: true, recursive: true }))
  const { claudeDir, cacheDir, repo, main } = tree
  const line = n => human(ago(n), 'test', repo, { entrypoint: 'cli' })
  const files = Array.from({ length: 40 }, () => main(repo, randomUUID()))
  for (const file of files) writeLines(file, [line(5000)], NOW - 5000)
  const opts = { view: 'month', claudeDir, cacheDir, git: false, novi: false, now: NOW }
  const read = extra => collect({ ...opts, historyIndex: true, ...extra })
  return { ...tree, line, files, read, dbPath: path.join(cacheDir, 'history-v1.sqlite') }
}

function compare(a, b) {
  for (const key of ['totals', 'projects', 'per_day', 'accounts', 'per_hour']) assert.deepEqual(a[key], b[key], key)
}

test('Month reuses SQLite rollups with live overlays, invalidating only on changes', async t => {
  const { read, dbPath, files, line } = fixture(t)
  const direct = await read({ historyIndex: false })
  await read({ view: 'week' })
  assert.ok(!fs.existsSync(dbPath))
  compare(await read(), direct)
  if (process.getuid) assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600)
  // Windows requires the SQLite handle to close before fixture teardown.
  using db = new DatabaseSync(dbPath)
  const rows = () => db.prepare('SELECT signature, updated FROM projects').all()
  const original = rows()
  assert.ok(original.length)
  assert.ok(db.prepare('SELECT count(*) AS n FROM sessions WHERE offset>0').get().n >= 40)
  compare(await read(), direct)
  assert.deepEqual(rows(), original)
  appendLines(files[0], [line(2000)], NOW - 2000)
  const appended = await read()
  assert.equal(appended.totals.prompts, direct.totals.prompts + 1)
  assert.notDeepEqual(rows(), original)
  compare(appended, await read({ historyIndex: false }))
  fs.unlinkSync(files[1])
  const reduced = await read()
  assert.equal(reduced.totals.prompts, direct.totals.prompts)
  compare(reduced, await read({ historyIndex: false }))
  db.exec("UPDATE projects SET summary='damaged'")
  compare(await read(), reduced)
  db.exec('BEGIN EXCLUSIVE')
  try { compare(await read(), reduced) } finally { db.exec('ROLLBACK') }
  compare(await read({ resetCache: true }), reduced)
})

test('a damaged or unrelated index never replaces the checkpoint or prevents collection', async t => {
  const { read, dbPath } = fixture(t)
  const direct = await read({ historyIndex: false })
  fs.writeFileSync(dbPath, 'damaged', { mode: 0o600 })
  compare(await read(), direct)
  assert.equal(fs.readFileSync(dbPath, 'utf8'), 'damaged')
  fs.unlinkSync(dbPath)
  {
    using db = new DatabaseSync(dbPath)
    db.exec('CREATE TABLE other (id INTEGER)')
  }
  fs.chmodSync(dbPath, 0o600)
  const before = fs.readFileSync(dbPath)
  compare(await read(), direct)
  assert.deepEqual(fs.readFileSync(dbPath), before)
})

test('a reader carries deferred appends to the next save and notices external checkpoint replacement', async t => {
  const { read, files, line, cacheDir } = fixture(t)
  const readerMemo = {}
  const week = now => read({ view: 'week', readerMemo, series: true, now })
  const initial = await week(NOW)
  appendLines(files[0], [line(1000)], NOW - 1000)
  const second = await week(NOW + 1000)
  assert.equal(second.totals.prompts, initial.totals.prompts + 1)
  compare(await week(NOW + SAVE_EVERY_MS + 1), second)
  const file = cacheFile(cacheDir)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const e = Object.entries(saved.files).find(([k]) => k.endsWith(path.basename(files[0])))[1]
  assert.equal(e.off, fs.statSync(files[0]).size)
  const previous = readerMemo.hot.cache
  fs.writeFileSync(file + '.new', JSON.stringify(saved))
  fs.renameSync(file + '.new', file)
  compare(await week(NOW + SAVE_EVERY_MS + 2), second)
  assert.notEqual(readerMemo.hot.cache, previous)
})

test('the walk memo preserves original coverage and expiry and detects replacement', t => {
  const { cacheDir } = fixture(t)
  const memo = {}
  const walks = { at: NOW, from: NOW - 100, homes: {} }
  assert.ok(saveWalks(cacheDir, walks, memo))
  assert.equal(loadWalks(cacheDir, NOW, NOW, memo), walks)
  assert.equal(loadWalks(cacheDir, NOW - 1, NOW, memo), null)
  assert.equal(loadWalks(cacheDir, NOW, NOW - 101, memo), null)
  assert.equal(loadWalks(cacheDir, NOW + 61000, NOW, memo), null)
  const next = { ...walks, homes: { other: [] } }
  assert.ok(saveWalks(cacheDir, next))
  assert.deepEqual(loadWalks(cacheDir, NOW, NOW, memo), next)
})

// A deterministic multi-batch project that counts applications independently
// of the filesystem cache. Contributions deliberately share edits and titles.
function rollups(t, count = 129) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-history-index-'))
  const db = openIndex(dir)
  t.after(() => {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const applied = []
  const r = { path: '/repo', name: 'repo', git: true, worktree: 'tree' }
  const newProject = r => ({
    path: r.path, name: r.name, git: r.git, lastTs: 0,
    sessions: new Set(), edits: new Set(), worktrees: new Set(), workflows: new Set(), titles: new Map(),
    models: {}, byAgent: {}, intern_types: {}, activity: { coding: 0 }, hours: Array(24).fill(0), days: {},
    prompts: 0, tools: 0, tokIn: 0, tokOut: 0, subagents: 0, deskMs: 0, agentMs: 0,
  })
  const items = Array.from({ length: count }, (_, i) => {
    const e = { sid: 's' + i, kind: 'main', size: 1, off: 1, lts: i, days: { today: 1 },
      ct: 'title' + i, models: { m: 1 } }
    return { r, members: [{ f: { key: 'file' + i }, e }], ts: i, apply(P) {
      applied.push(i)
      P.sessions.add(e.sid)
      P.edits.add('shared')
      P.worktrees.add(r.worktree)
      P.titles.set(e.ct, (P.titles.get(e.ct) ?? 0) + e.days.today)
      P.models.m = (P.models.m ?? 0) + 1
      P.prompts += e.days.today
      P.hours[3] += e.days.today
      const day = P.days.today ??= { ms: 0, deskMs: 0, sessions: 0, subagents: 0, workflows: 0, prompts: 0, commits: 0 }
      day.sessions++
      day.prompts += e.days.today
    } }
  })
  const read = (window = 'month') => {
    applied.length = 0
    return indexedProjects(dir, window, items, r => r, newProject, false)?.get(r.path)
  }
  return { db, items, read, applied }
}

test('one append to a 5,000-session project does not rewrite its full manifest', t => {
  const { db, read, items, applied } = rollups(t, 5000)
  assert.equal(read().sessions.size, 5000)
  const slots = () => db.prepare('SELECT slot,signature FROM project_batches ORDER BY slot').all()
  const before = slots()
  assert.ok(before.length > 1)
  assert.equal(read().prompts, 5000)
  assert.deepEqual(applied, [])
  const e = items[2500].members[0].e
  e.size++
  e.off++
  e.days.today++
  assert.equal(read().prompts, 5001)
  assert.deepEqual(applied, [2500])
  assert.equal(slots().filter(row => before[row.slot].signature !== row.signature).length, 1)
})

test('one changed session rewrites only its batch and preserves ordered ties and duplicate members', t => {
  const { db, items, read, applied } = rollups(t)
  const main = items[65].members[0]
  items[65].members.push({ ...main, f: { key: 'copy' } })
  assert.equal(read().prompts, 129)
  assert.equal(applied.length, 129)
  const copies = () => db.prepare("SELECT file FROM sessions WHERE sid='s65'").all().map(row => row.file)
  assert.deepEqual(copies(), ['file65', 'copy'])
  db.exec(`CREATE TABLE writes(slot INTEGER);
    CREATE TRIGGER written AFTER INSERT ON project_batches BEGIN INSERT INTO writes VALUES (new.slot); END;`)
  assert.equal(read().prompts, 129)
  assert.deepEqual(applied, [])
  main.e.off++
  main.e.size++
  main.e.days.today++
  const P = read()
  assert.deepEqual(applied, [65])
  assert.deepEqual(db.prepare('SELECT slot FROM writes').all().map(row => row.slot), [1])
  assert.equal(P.days.today.prompts, 130)
  assert.equal(P.hours[3], 130)
  assert.equal(P.sessions.size, 129)
  assert.equal(P.edits.size, 1)
  assert.deepEqual([...P.titles.keys()], items.map(it => it.members[0].e.ct))
  // A checkpoint correction with unchanged byte offsets and timestamps.
  main.e.days.today--
  assert.equal(read().prompts, 129)
  assert.deepEqual(applied, [65])
  main.e.ct = 'revised'
  assert.ok(read().titles.has('revised'))
  assert.deepEqual(applied, [65])
  items[65].members.pop()
  read()
  assert.deepEqual(applied, [65])
  assert.deepEqual(copies(), ['file65'])
  items.splice(3, 1)
  const reduced = read()
  assert.deepEqual(applied, [], 'shifted members reuse their own contributions')
  assert.equal(reduced.days.today.sessions, 128)
  assert.equal(reduced.edits.size, 1)
  assert.deepEqual([...reduced.titles.keys()], items.map(it => it.members[0].e.ct))
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 128)
  items.reverse()
  assert.deepEqual([...read().sessions], items.map(it => it.members[0].e.sid))
  assert.deepEqual(applied, [])
  db.exec('DELETE FROM project_batches WHERE slot=1')
  assert.equal(read().prompts, 128)
  assert.equal(applied.length, 64)
  db.exec("UPDATE project_batches SET members='[]' WHERE slot=0")
  assert.equal(read().prompts, 128)
  assert.equal(applied.length, 64)
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 128)
  for (let i = 0; i < 6; i++) read('month' + i)
  assert.equal(db.prepare("SELECT count(*) AS n FROM project_batches WHERE window='month'").get().n, 0)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('rollup migration rolls back on failure, preserves checkpoint tables and leaves an unchanged reader idle', t => {
  const { db, read, applied } = rollups(t)
  db.exec(`CREATE TABLE projects (window TEXT, project TEXT, signature TEXT, members TEXT, summary TEXT,
      checksum TEXT, updated INTEGER, PRIMARY KEY(window, project));
    INSERT INTO projects VALUES ('month','/old','old','[]','{}','invalid',0);
    CREATE VIEW sessions AS SELECT project FROM projects;
    CREATE TABLE checkpoint_tiers(tier TEXT);
    INSERT INTO checkpoint_tiers VALUES ('saved');
    CREATE TRIGGER blocker BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT,'blocked'); END;`)
  assert.equal(read(), undefined)
  assert.equal(db.prepare('SELECT project FROM sessions').get().project, '/old')
  assert.ok(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='project_batches'").get())
  db.exec('DROP TRIGGER blocker')
  assert.equal(read().prompts, 129)
  assert.equal(db.prepare('SELECT tier FROM checkpoint_tiers').get().tier, 'saved')
  assert.equal(db.prepare('SELECT count(*) AS n FROM sessions').get().n, 129)
  db.exec('BEGIN IMMEDIATE')
  try {
    assert.equal(read().prompts, 129)
    assert.deepEqual(applied, [])
  } finally { db.exec('ROLLBACK') }
})
