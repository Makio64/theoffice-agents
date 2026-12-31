import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { collect } from '../plugin/lib/collect.mjs'
import { cacheFile, coldCacheFile, archiveCacheFile, loadCache, loadColdInto, loadArchiveInto, validEntry, saveCache, emptyCache, DeferredDay } from '../plugin/lib/cache.mjs'
import * as pages from '../plugin/lib/history-pages.mjs'
import { NOW, ago, buildFakeClaude, appendLines, writeLines, human, assistant } from './helpers/fake-claude.mjs'

function fixture(t) {
  const tree = buildFakeClaude({ withGit: false })
  t.after(() => fs.rmSync(tree.root, { recursive: true, force: true }))
  const { claudeDir, cacheDir, repo, main } = tree
  const old = 14 * 864e5
  const files = Array.from({ length: 138 }, () => main(repo, randomUUID()))
  const line = n => human(ago(n), 'note', repo, { entrypoint: 'cli' })
  for (const file of files) writeLines(file, [line(old), assistant(ago(old - 2000), repo)], NOW - old + 2000)
  const read = (options = {}) => collect({ view: 'month', now: NOW, claudeDir, cacheDir, git: false,
    novi: false, series: true, readerMemo: {}, historyIndex: true, ...options })
  return { cacheDir, files, line, read, database: path.join(cacheDir, 'history-v1.sqlite') }
}

function compare(a, b) {
  for (const field of ['accounts', 'totals', 'per_day', 'per_hour', 'projects', 'live']) assert.deepEqual(a[field], b[field], field)
}

function watchReads(t, dir) {
  const calls = []
  const original = fs.readFileSync
  const checkpoints = [cacheFile(dir), coldCacheFile(dir), archiveCacheFile(dir)]
  t.mock.method(fs, 'readFileSync', function(file, ...rest) {
    if (checkpoints.includes(file)) calls.push(file)
    return original.call(this, file, ...rest)
  })
  return calls
}

test('a new reader can open historical views directly and append to a cold session without losing old buckets', async t => {
  const { cacheDir, database, files, line, read } = fixture(t)
  const expected = await read({ historyIndex: false })
  compare(await read(), expected)
  // Windows requires the SQLite handle to close before fixture teardown.
  using db = new DatabaseSync(database)
  assert.ok(db.prepare("SELECT count(*) AS n FROM checkpoint_pages WHERE tier='cold'").get().n >= 2)
  const calls = watchReads(t, cacheDir)
  compare(await read(), expected)
  assert.deepEqual(calls, [])
  appendLines(files[0], [line(500)], NOW - 500)
  const next = await read({ now: NOW + 31000 })
  assert.deepEqual(calls, [])
  assert.equal(next.totals.prompts, expected.totals.prompts + 1)
  const saved = loadCache(cacheDir)
  const entry = Object.entries(saved.files).find(([k]) => k.endsWith(path.basename(files[0])))[1]
  assert.ok(validEntry(entry))
  assert.ok(Object.keys(entry.days).length === 2)
  compare(next, await read({ now: NOW + 31000, historyIndex: false }))
  compare(await read({ now: NOW + 3600001 }), await read({ now: NOW + 3600001, historyIndex: false }))
  for (const e of Object.values(JSON.parse(fs.readFileSync(coldCacheFile(cacheDir))).files)) assert.ok(validEntry(e))
})

test('an external atomic replacement, busy database and damaged page fall back to the correct tier', async t => {
  const { read, database, cacheDir } = fixture(t)
  const expected = await read()
  using db = new DatabaseSync(database)
  const file = coldCacheFile(cacheDir)
  const data = JSON.parse(fs.readFileSync(file))
  const entry = Object.values(data.files).find(e => e.kind === 'main' && Object.values(e.days)[0]?.p === 1)
  Object.values(entry.days)[0].p++
  const stat = fs.statSync(file)
  fs.writeFileSync(file + '.new', JSON.stringify(data), { mode: 0o600 })
  fs.utimesSync(file + '.new', stat.atime, stat.mtime)
  fs.renameSync(file + '.new', file)
  const calls = watchReads(t, cacheDir)
  const corrected = await read()
  assert.ok(calls.includes(file))
  assert.equal(corrected.totals.prompts, expected.totals.prompts + 1)
  db.exec("UPDATE checkpoint_pages SET body=x'11' WHERE tier='cold' AND part=0")
  calls.length = 0
  compare(await read(), corrected)
  assert.ok(calls.includes(file))
  calls.length = 0
  compare(await read(), corrected)
  assert.deepEqual(calls, [])
  db.exec('BEGIN EXCLUSIVE')
  try { compare(await read(), corrected) } finally { db.exec('ROLLBACK') }
  assert.ok(calls.includes(file))
  compare(await read({ historyIndex: false }), corrected)
})

test('kept archive entries round trip through compressed pages and survive missing originals and rotation', t => {
  const { cacheDir } = fixture(t)
  const cache = emptyCache()
  const id = randomUUID(), key = 'gone/' + id + '.jsonl'
  const b = { a: 78000, p: 1, t: 2, i: 2, o: 0, k: {}, e: ['日本語/📚'], h: { 10: 78000 }, q: { 40: 78000 } }
  const row = { kind: 'main', sid: id, models: {}, cwds: {}, days: { '2026-01-01': b, '2026-01-02': b },
    kept: NOW, ino: 1, off: 100, size: 100, mtime: NOW - 501 * 864e5 }
  cache.files[key] = row
  assert.ok(saveCache(cacheDir, cache, { withArchive: true, nowMs: NOW, pages }))
  const calls = watchReads(t, cacheDir)
  const c = loadCache(cacheDir, null, pages)
  assert.equal(loadColdInto(cacheDir, c, pages), 0)
  assert.equal(loadArchiveInto(cacheDir, c, pages), 1)
  assert.deepEqual(calls, [])
  assert.ok(c.files[key].days['2026-01-01'] instanceof DeferredDay)
  assert.deepEqual(JSON.parse(JSON.stringify(c.files[key])), row)
  assert.ok(saveCache(cacheDir, c, { withArchive: true, nowMs: NOW, pages }))
  const direct = loadCache(cacheDir)
  loadArchiveInto(cacheDir, direct)
  assert.deepEqual(direct.files[key], row)
})

test('saveCache skips unchanged cold and archive tiers and rewrites them when dirty, aged, or pruned', t => {
  const { cacheDir } = fixture(t)
  const coldKey = 'cold/' + randomUUID() + '.jsonl'
  const archKey = 'arch/' + randomUUID() + '.jsonl'
  const b = { a: 60000, p: 1, t: 1, i: 1, o: 0, k: {}, e: [], h: { 10: 60000 }, q: { 40: 60000 } }
  const initial = emptyCache()
  initial.files[coldKey] = { kind: 'main', sid: 'c1', models: {}, cwds: {}, days: { '2026-10-10': b }, ino: 1, off: 10, size: 10, mtime: NOW - 14 * 864e5 }
  initial.files[archKey] = { kind: 'main', sid: 'a1', models: {}, cwds: {}, days: { '2026-01-02': b }, ino: 2, off: 10, size: 10, mtime: NOW - 120 * 864e5 }
  assert.ok(saveCache(cacheDir, initial, { withCold: true, withArchive: true, nowMs: NOW, pages }))
  const coldFile = coldCacheFile(cacheDir)
  const archFile = archiveCacheFile(cacheDir)
  const c = loadCache(cacheDir, null, pages)
  assert.equal(loadColdInto(cacheDir, c, pages), 1)
  assert.equal(loadArchiveInto(cacheDir, c, pages), 1)
  const ino0 = { cold: fs.statSync(coldFile).ino, arch: fs.statSync(archFile).ino }

  // Clean save skips rewriting both cold and archive files.
  assert.ok(saveCache(cacheDir, c, { withCold: true, withArchive: true, coldDirty: false, archiveDirty: false, nowMs: NOW, pages }))
  assert.equal(fs.statSync(coldFile).ino, ino0.cold)
  assert.equal(fs.statSync(archFile).ino, ino0.arch)

  // Dirty cold rewrites only cold, leaving archive untouched.
  assert.ok(saveCache(cacheDir, c, { withCold: true, withArchive: true, coldDirty: true, archiveDirty: false, nowMs: NOW, pages }))
  const ino1 = { cold: fs.statSync(coldFile).ino, arch: fs.statSync(archFile).ino }
  assert.notEqual(ino1.cold, ino0.cold)
  assert.equal(ino1.arch, ino0.arch)

  // A direct save without loading cold/archive still rewrites even if coldDirty/archiveDirty is false.
  const coldOnly = loadCache(cacheDir, null, pages)
  assert.ok(saveCache(cacheDir, coldOnly, { withCold: true, withArchive: true, coldDirty: false, archiveDirty: false, nowMs: NOW, pages }))
  assert.notEqual(fs.statSync(coldFile).ino, ino1.cold)
  assert.notEqual(fs.statSync(archFile).ino, ino1.arch)

  // Restore both entries, then verify an aged/new cold entry forces a cold rewrite while archive stays untouched.
  assert.ok(saveCache(cacheDir, initial, { withCold: true, withArchive: true, nowMs: NOW, pages }))
  const c2 = loadCache(cacheDir, null, pages)
  assert.equal(loadColdInto(cacheDir, c2, pages), 1)
  assert.equal(loadArchiveInto(cacheDir, c2, pages), 1)
  const ino2 = { cold: fs.statSync(coldFile).ino, arch: fs.statSync(archFile).ino }
  c2.files['cold/' + randomUUID() + '.jsonl'] = { kind: 'main', sid: 'c2', models: {}, cwds: {}, days: { '2026-10-09': b }, ino: 3, off: 10, size: 10, mtime: NOW - 15 * 864e5 }
  assert.ok(saveCache(cacheDir, c2, { withCold: true, withArchive: true, coldDirty: false, archiveDirty: false, nowMs: NOW, pages }))
  const ino3 = { cold: fs.statSync(coldFile).ino, arch: fs.statSync(archFile).ino }
  assert.notEqual(ino3.cold, ino2.cold)
  assert.equal(ino3.arch, ino2.arch)

  // Deleting a loaded archive entry forces an archive rewrite while cold stays untouched.
  delete c2.files[archKey]
  assert.ok(saveCache(cacheDir, c2, { withCold: true, withArchive: true, coldDirty: false, archiveDirty: false, nowMs: NOW, pages }))
  assert.equal(fs.statSync(coldFile).ino, ino3.cold)
  assert.notEqual(fs.statSync(archFile).ino, ino3.arch)
})
