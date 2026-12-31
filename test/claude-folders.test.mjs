import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { projectDirectoryIndex } from '../plugin/lib/cache.mjs'
import { createHistoryWatch } from '../plugin/lib/dashboard-watch.mjs'
import { collect, progressOf, syncClaude } from '../plugin/lib/collect.mjs'
import { rebuildAgentLogs, rebuildClaude } from '../plugin/lib/claude-rebuild.mjs'
import { historyPreview } from '../plugin/lib/history-preview.mjs'
import { READERS, syncAgentLines } from '../plugin/lib/agents.mjs'
import { SID, human, writeLines, appendLines } from './helpers/fake-claude.mjs'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-folders-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cache = path.join(root, 'cache')
  const project = path.join(root, 'private-project')
  fs.mkdirSync(path.join(project, 'memory'), { recursive: true })
  const read = t.mock.fn(dir => fs.readdirSync(dir, { withFileTypes: true }))
  function walk(reset = false) {
    const index = projectDirectoryIndex(cache, reset)
    const entries = index.list(project, read)
    assert.ok(index.save())
    return entries.map(e => e.name)
  }
  return { cache, project, read, walk, file: path.join(cache, 'walks-v1-folders.json') }
}

test('the visible inventory rechecks hot files and notices an old project resuming and a new session', async t => {
  const { cache } = fixture(t)
  const claudeDir = path.join(path.dirname(cache), '.claude')
  const project = path.join(claudeDir, 'projects', 'repo')
  const file = path.join(project, SID.A + '.jsonl')
  const now = Date.now()
  const past = now - 3 * 3600_000
  const line = time => human(new Date(time).toISOString(), 'hello', project)
  writeLines(file, [line(past)], past)
  let signal, closed = 0
  const historyWatch = createHistoryWatch((dir, opts, notify) => {
    assert.equal(dir, path.dirname(project))
    signal = notify
    return Object.assign(new EventEmitter(), { close() { closed++ } })
  })
  t.after(() => historyWatch.clear())
  const read = async (at = now) => (await collect({ claudeDir, cacheDir: cache, git: false, novi: false, series: true, historyWatch, now: at })).totals.prompts
  assert.equal(await read(), 1)
  assert.equal(await read(), 1)
  appendLines(file, [line(now - 2000)], now - 2000)
  signal('change', path.join('repo', path.basename(file)))
  assert.equal(await read(), 2)
  appendLines(file, [line(now - 1000)], now - 1000)
  assert.equal(await read(), 3, 'do not wait for the event on a hot transcript')
  const another = path.join(project, SID.B + '.jsonl')
  writeLines(another, [line(now)], now)
  signal('rename', path.join('repo', path.basename(another)))
  assert.equal(await read(), 4)
  fs.unlinkSync(another)
  assert.equal(await read(now + 61_000), 3, 'the safety walk catches a missed deletion')
  assert.equal(closed, 1)
  historyWatch.clear()
  assert.equal(closed, 2)
})

function monitoredHome(t) {
  const { cache } = fixture(t)
  const claudeDir = path.join(path.dirname(cache), '.claude')
  const projects = path.join(claudeDir, 'projects')
  const project = path.join(projects, 'repo')
  const file = path.join(project, SID.A + '.jsonl')
  const now = new Date(2026, 11, 22, 12).getTime()
  const past = now - 15 * 86400_000
  const line = time => human(new Date(time).toISOString(), 'hello', project, { entrypoint: 'cli' })
  let signal
  const historyWatch = createHistoryWatch((_, __, notify) => {
    signal = notify
    return Object.assign(new EventEmitter(), { close() {} })
  })
  t.after(() => historyWatch.clear())
  const read = (view, opts = {}) => collect({
    view, claudeDir, cacheDir: cache, git: false, novi: false, series: true, managedSettings: null,
    historyWatch, now, ...opts,
  })
  const notify = (event, target = file) => signal(event, path.relative(projects, target))
  return { cache, claudeDir, file, now, past, line, project, projects, read, notify }
}

test('Month shares the monitored inventory across ranges, parsing an older file only on demand', async t => {
  const { cache, file, now, past, line, project, read } = monitoredHome(t)
  writeLines(file, [line(past)], past)
  const hot = path.join(project, SID.B + '.jsonl')
  writeLines(hot, [line(now - 1000)], now - 1000)
  const stat = t.mock.method(fs, 'statSync')
  const list = t.mock.method(fs, 'readdirSync')
  const hits = (fn, target) => fn.mock.calls.filter(call => call.arguments[0] === target).length
  assert.equal((await read('all')).totals.prompts, 1)
  const files = hits(stat, file), lists = hits(list, project)
  const index = path.join(cache, 'walks-v1-folders.json')
  const probes = hits(stat, index)
  assert.ok(files && lists)
  appendLines(hot, [line(now)], now)
  for (const view of ['today', 'week', 'work', 'month', 'month']) {
    const facts = await read(view)
    assert.equal(facts.totals.prompts, view === 'month' ? 3 : 2)
  }
  assert.equal(hits(stat, index), probes)
  assert.equal(hits(stat, file), files)
  assert.equal(hits(list, project), lists)
})

test('a resumed session, rotated transcript or newer checkpoint invalidates an old Month stamp', async t => {
  const { file, now, past, line, notify, read } = monitoredHome(t)
  writeLines(file, [line(past)], past)
  assert.equal((await read('month')).totals.prompts, 1)
  appendLines(file, [line(now - 3000)], now - 3000)
  // A concurrent CLI collected the new state ahead of the watch event.
  assert.equal((await read('month', { series: false })).totals.prompts, 2)
  assert.equal((await read('month')).totals.prompts, 2)
  appendLines(file, [line(now - 2000)], now - 2000)
  assert.equal((await read('month')).totals.prompts, 3, 'recheck recent files before their native events')
  writeLines(file + '.new', [line(past)], past)
  fs.renameSync(file + '.new', file)
  notify('rename')
  assert.equal((await read('month')).totals.prompts, 1)
  appendLines(file, [line(now - 1000)], now - 1000)
  notify('change')
  assert.equal((await read('month')).totals.prompts, 2)
})

test('a cold deletion needs a fresh listing even if a narrow walk cached the absence', async t => {
  const { claudeDir, file, past, line, project, notify, read } = monitoredHome(t)
  fs.mkdirSync(project, { recursive: true })
  fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 3 }))
  const removed = path.join(project, SID.B + '.jsonl')
  for (const f of [file, removed]) writeLines(f, [line(past)], past)
  assert.equal((await read('month')).totals.prompts, 2)
  for (const f of [file, removed]) {
    fs.unlinkSync(f)
    notify('rename', f)
  }
  fs.writeFileSync(path.join(project, SID.B + '.desktop-released.json'), '{}')
  await read('all')
  const readdir = fs.readdirSync
  const m = t.mock.method(fs, 'readdirSync', (dir, opts) => {
    if (dir === project) throw new Error('temporarily unreadable')
    return readdir(dir, opts)
  })
  assert.equal((await read('month')).sources.sessions_kept, 0, 'a stale listing cannot classify deletions')
  m.mock.restore()
  const facts = await read('month')
  assert.equal(facts.sources.sessions_kept, 1, 'keep the automatic cleanup only')
  assert.equal(facts.totals.prompts, 1)
})

test('fresh discovery, explicit reset and a replaced projects root discard the old inventory', async t => {
  const { file, past, projects, line, read } = monitoredHome(t)
  writeLines(file, [line(past)], past)
  await read('all')
  for (const options of [{ freshSessions: true }, { resetCache: true }]) {
    fs.unlinkSync(file)
    assert.equal((await read('month', options)).totals.prompts, 0)
    assert.equal((await read('month')).sources.files_scanned, 0)
    writeLines(file, [line(past)], past)
    await read('month', { freshSessions: true })
    assert.equal((await read('month')).totals.prompts, 1)
  }
  fs.renameSync(projects, projects + '-old')
  writeLines(file, [line(past), line(past)], past)
  assert.equal((await read('month')).totals.prompts, 2)
})

test('native inventory coverage loss discards cached metadata and uses ordinary reads', () => {
  const handle = Object.assign(new EventEmitter(), { close() {} })
  const watch = createHistoryWatch(() => handle)
  const previous = watch.forRoot('/test', 10)
  previous.entries.set('a', {})
  handle.emit('error', new Error('unavailable'))
  assert.equal(watch.forRoot('/test', 11).entries.size, 0)
  watch.clear()
  assert.equal(createHistoryWatch(() => { throw new Error('not supported') }).forRoot('/test', 10), null)
})

test('the desktop walk can serve Month after Live without reading older rollouts early', async t => {
  const { cache } = fixture(t)
  const home = path.dirname(cache)
  const when = Date.now() - 15 * 86400_000
  const day = new Date(when).toISOString().slice(0, 10)
  const file = path.join(home, '.codex', 'sessions', ...day.split('-'), 'rollout-' + day + 'T00-00-00-' + SID.A + '.jsonl')
  const timestamp = new Date(when).toISOString()
  writeLines(file, [
    { timestamp, type: 'session_meta', payload: { id: SID.A, cwd: home } },
    { timestamp, type: 'event_msg', payload: { type: 'user_message', message: 'one' } },
  ], when)
  const options = { home, cacheDir: cache, agents: ['codex'], historyWatch: createHistoryWatch(() => null) ?? {},
    git: false, novi: false, series: true, now: Date.now() }
  const live = await collect({ ...options, view: 'all' })
  assert.equal(live.totals.prompts, 0)
  const walk = () => JSON.parse(fs.readFileSync(path.join(cache, 'walks-v1.json'), 'utf8'))
  assert.equal(Object.values(walk().homes)[0].length, 1)
  const month = await collect({ ...options, view: 'month', now: options.now + 1000 })
  assert.equal(walk().at, options.now)
  assert.equal(month.totals.prompts, 1)
})

test('unchanged memory folders skip listing and writing until a transcript appears', t => {
  const { project, read, walk, file } = fixture(t)
  fs.utimesSync(project, 1, 1)
  assert.deepEqual(walk(), [])
  const first = fs.statSync(file)
  if (process.platform !== 'win32') assert.equal(first.mode & 0o777, 0o600)
  assert.ok(!fs.readFileSync(file, 'utf8').includes('private-project'))
  assert.deepEqual(walk(), [])
  assert.equal(read.mock.callCount(), 1)
  assert.equal(fs.statSync(file).ino, first.ino)

  const log = path.join(project, 'session.jsonl')
  fs.writeFileSync(log, '{}\n')
  assert.ok(walk().includes('session.jsonl'))
  fs.appendFileSync(log, '{}\n')
  assert.ok(walk().includes('session.jsonl'))
  assert.equal(read.mock.callCount(), 3, 'a directory timestamp does not detect appends')
  fs.unlinkSync(log)
  assert.deepEqual(walk(), [])
  assert.deepEqual(walk(), [])
  assert.equal(read.mock.callCount(), 4)
})

test('a replacement folder, legacy index and desktop release marker always reach the collector', t => {
  const { project, read, walk } = fixture(t)
  fs.utimesSync(project, 1, 1)
  walk()
  fs.renameSync(project, project + '-old')
  fs.mkdirSync(project)
  for (const name of ['sessions-index.json', 'session.desktop-released.json']) {
    const marker = path.join(project, name)
    fs.writeFileSync(marker, '{}')
    fs.utimesSync(project, 1, 1)
    assert.deepEqual(walk(), [name])
    assert.deepEqual(walk(), [name])
    fs.unlinkSync(marker)
  }
  assert.equal(read.mock.callCount(), 5)
})

test('directory stamps distinguish adjacent file IDs beyond the safe integer range', t => {
  const { project, read, walk } = fixture(t)
  const lstat = fs.lstatSync
  let ino = 2n ** 53n
  t.mock.method(fs, 'lstatSync', (file, options) => {
    const st = lstat(file, options)
    if (file === project) st.ino = options?.bigint ? ino : Number(ino)
    return st
  })
  walk()
  walk()
  assert.equal(read.mock.callCount(), 1)
  ino++
  walk()
  assert.equal(read.mock.callCount(), 2)
})

test('unreadable listings are retried, and a reset, corruption or removal drops old stamps', t => {
  const { cache, project, read, walk, file } = fixture(t)
  const first = projectDirectoryIndex(cache)
  assert.equal(first.list(project, () => null), null)
  assert.ok(first.save())
  walk()
  walk(true)
  fs.writeFileSync(file, 'broken')
  walk()
  assert.equal(read.mock.callCount(), 3)
  const empty = projectDirectoryIndex(cache)
  assert.ok(empty.save())
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), [])
  walk()
  assert.equal(read.mock.callCount(), 4)
})

test('cold workers return the same entries as serial reads, leaving vanished files for a retry', async t => {
  if (os.availableParallelism() < 4) return t.skip('requires parallel reader support')
  const { project } = fixture(t)
  const progress = { advance: t.mock.fn() }
  const ctx = { cache: { files: {} }, grew: 0, fromMs: 0, checkpoint: t.mock.fn(() => progress.advance.mock.callCount()), progress }
  const serial = { files: {} }
  const files = Array.from({ length: 67 }, (_, i) => {
    const sid = String(i)
    const abs = path.join(project, sid + '.jsonl')
    writeLines(abs, [human('2026-12-28T00:10:00Z', 'hello', project)])
    const f = { abs, key: 'file-' + sid, st: fs.statSync(abs), kind: 'main', sid }
    if (i === 1) fs.unlinkSync(abs)
    else syncClaude(serial, f, ctx.fromMs)
    return f
  })
  const results = await rebuildClaude(ctx, files)
  assert.equal(results.size, files.length - 1)
  assert.ok(!results.has(files[1]))
  assert.deepEqual(ctx.cache, serial)
  assert.deepEqual(Object.keys(ctx.cache.files), Object.keys(serial.files))
  assert.equal(ctx.grew, Object.values(serial.files).reduce((sum, e) => sum + e.size, 0))
  assert.equal(progress.advance.mock.callCount(), results.size)
  assert.equal(progress.advance.mock.calls.reduce((sum, c) => sum + c.arguments[0], 0), ctx.grew)
  assert.ok(ctx.checkpoint.mock.calls[0].result > 0, 'worker progress reaches the pane before the first checkpoint')
  assert.ok(ctx.checkpoint.mock.callCount() >= 3)
})

test('cold Antigravity workers preserve titles, tool counts and the next read offset', async t => {
  if (os.availableParallelism() < 4) return t.skip('requires parallel reader support')
  const { project } = fixture(t)
  const home = { dir: project, agent: 'gemini' }
  const ctx = { cache: { files: {} }, grew: 0, fromMs: 0, checkpoint() {} }
  const serial = { cache: { files: {} }, readScratch: {} }
  const annotations = path.join(project, 'antigravity', 'annotations')
  fs.mkdirSync(annotations, { recursive: true })
  const todo = [SID.A, SID.B].map(sid => {
    const abs = path.join(project, sid + '.jsonl')
    fs.writeFileSync(path.join(annotations, sid + '.pbtxt'), 'title:"Test run"')
    writeLines(abs, [
      { type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: '2026-12-28T00:00:00Z', content: 'check' },
      { type: 'PLANNER_RESPONSE', created_at: '2026-12-28T00:01:00Z', tool_calls: [{ name: 'read_file' }] },
    ])
    fs.appendFileSync(abs, '{"type":')
    const f = { sid, key: sid, abs, st: fs.statSync(abs), app: 'antigravity', homeDir: project }
    syncAgentLines(serial, READERS.gemini, home, f, 0)
    return { f, left: f.st.size }
  })
  await rebuildAgentLogs(ctx, home, todo)
  assert.deepEqual(ctx.cache, serial.cache)
  assert.equal(ctx.cache.files[SID.A].ct, 'Test run')
  assert.deepEqual(todo.map(item => item.left), [0, 0])
  assert.ok(ctx.changed)
})

test('recent Codex workers read to the observed size and leave a growing row for the next refresh', async t => {
  if (os.availableParallelism() < 4) return t.skip('requires parallel reader support')
  const { project } = fixture(t)
  const home = { dir: project, agent: 'codex' }
  const ctx = { cache: { files: {} }, grew: 0, fromMs: Date.now(), checkpoint() {}, readScratch: {} }
  const serial = { cache: { files: {} }, readScratch: {} }
  const row = n => JSON.stringify({ timestamp: new Date(n * 1000).toISOString(), type: 'event_msg', payload: { type: 'user_message', message: 'one' } })
  const todo = [SID.A, SID.B].map(sid => {
    const abs = path.join(project, sid + '.jsonl')
    fs.writeFileSync(abs, row(1) + '\n' + row(2))
    const f = { sid, key: sid, abs, st: fs.statSync(abs) }
    syncAgentLines(serial, READERS.codex, home, f, 0)
    fs.appendFileSync(abs, '\n')
    return { f, left: f.st.size }
  })
  await rebuildAgentLogs(ctx, home, todo, { fromMs: 0 })
  assert.deepEqual(ctx.cache, serial.cache)
  assert.deepEqual(todo.map(item => item.left), [0, 0])
  for (const { f } of todo) {
    f.st = fs.statSync(f.abs)
    const r = syncAgentLines(ctx, READERS.codex, home, f, 0)
    assert.equal(r.bytes, Buffer.byteLength(row(2)) + 1)
    assert.deepEqual(r, syncAgentLines(serial, READERS.codex, home, f, 0))
  }
})

test('prioritizing different dates publishes real partial counts and preserves checkpoint order', async t => {
  if (os.availableParallelism() < 4) return t.skip('requires parallel reader support')
  const { project } = fixture(t)
  const days = ['2026-12-01', '2026-12-02', '2026-12-03']
  const files = [0, 0, 1, 2, 1].map((i, n) => {
    const abs = path.join(project, n + '.jsonl')
    const ts = days[i] + 'T12:00:00'
    writeLines(abs, [human(ts, 'test', project)], Date.parse(ts))
    return { key: 'session-' + n, sid: 'sid-' + n, abs, kind: 'main', st: fs.statSync(abs) }
  })
  const updates = []
  const preview = historyPreview(days, data => updates.push(structuredClone(data)))
  const ctx = { fromMs: 0, grew: 0, cache: { files: {} }, preview, checkpoint() {}, nativeHistory: true }
  preview.seed(files, ctx.cache)
  await rebuildClaude(ctx, files)
  assert.deepEqual(updates.map(u => u.sessions), [1, 2, 3, 4, 5])
  assert.deepEqual(updates.at(-1).days, Object.fromEntries(days.map(d => [d, 0])))
  assert.deepEqual(Object.keys(ctx.cache.files), files.map(f => f.key))
})

test('Month publishes the first session before file discovery ends and reads each early transcript once', async t => {
  const { cache, project, past, line, read } = monitoredHome(t)
  const files = [SID.A, SID.B, SID.C].map(sid => path.join(project, sid + '.jsonl'))
  for (const file of files) writeLines(file, [line(past)], past)
  const report = path.join(path.dirname(cache), 'month.progress.json')
  const progress = progressOf(report)
  t.after(() => progress.stop())
  const seen = new Set(), opened = []
  const stat = fs.statSync, open = fs.openSync
  let first
  t.mock.method(fs, 'statSync', function (p, ...args) {
    if (files.includes(p)) {
      seen.add(p)
      if (seen.size === 2 && !first) first = JSON.parse(fs.readFileSync(report, 'utf8'))
    }
    return stat.call(this, p, ...args)
  })
  t.mock.method(fs, 'openSync', function (p, ...args) {
    if (files.includes(p)) opened.push(p)
    return open.call(this, p, ...args)
  })
  const result = await read('month', { progress })
  assert.equal(first.total, 0)
  assert.equal(first.preview.sessions, 1)
  assert.equal(result.totals.sessions, files.length)
  assert.equal(result.sources.files_from_cache, 0)
  assert.deepEqual(opened.sort(), files.sort())
})

test('the Month backlog counts worker bytes once and the next read only sees appends', async t => {
  const { cache, claudeDir, project, now, past, line } = monitoredHome(t)
  // Leave at least two worker jobs after the first four short transcripts.
  const files = [SID.A, SID.B, SID.C, SID.D, SID.E, SID.F, SID.G].map(sid => path.join(project, sid + '.jsonl'))
  for (const file of files) writeLines(file, [line(past)], past)
  // A sparse, backdated file qualifies the batch for workers. Only its
  // tail is needed to find that it has nothing inside the Month window.
  fs.truncateSync(files[0], 128 << 20)
  fs.appendFileSync(files[0], '\n' + JSON.stringify(line(now - 100 * 864e5)) + '\n')
  const options = { view: 'month', claudeDir, now, git: false, novi: false, series: true }
  const serial = await collect({ ...options, cacheDir: null })
  let done = 0, total = 0
  const progress = {
    beginPreview: days => historyPreview(days, () => {}),
    step() { done = total = 0 },
    expect(n) { total += n },
    advance(n, expected = n) { done += n; total += n - expected },
  }
  const read = () => collect({ ...options, cacheDir: cache, parallelHistory: true, nativeHistory: true, progress })
  const cold = await read()
  assert.deepEqual(cold.totals, serial.totals)
  assert.equal(cold.totals.prompts, files.length - 1)
  const bytes = files.slice(1).reduce((n, file) => n + fs.statSync(file).size, 0)
  assert.deepEqual([done, total], [bytes, bytes])
  const before = fs.statSync(files[1]).size
  appendLines(files[1], [line(now - 1000)], now - 1000)
  const added = fs.statSync(files[1]).size - before
  const warm = await read()
  assert.equal(warm.totals.prompts, files.length)
  assert.deepEqual([done, total], [added, added])
})

test('streamed results preserve split timestamps, offsets and the first timestamp on a row', t => {
  const { project } = fixture(t)
  const abs = path.join(project, SID.A + '.jsonl')
  const cache = { files: {} }, scratch = {}
  const read = () => syncClaude(cache, { abs, st: fs.statSync(abs), key: 'A', kind: 'main', sid: SID.A }, 0, undefined, scratch).entry
  const chunk = 1 << 20
  const time = '2026-12-28T00:10:00.000Z'
  const head = '{"parentUuid":null,"type":"tool_result","body":"'
  const row = offset => head + 'x'.repeat(offset - head.length) + '","timestamp":"' + time + '","other":"x","timestamp":"2026-12-29T00:00:00Z"}'
  const cases = [chunk - 7, chunk - 21, chunk + 3, chunk * 2 - 75]
  for (const offset of cases) {
    const input = row(offset)
    fs.appendFileSync(abs, input + '\n')
    const e = read()
    assert.equal(e.lts, Date.parse(time))
    assert.equal(e.off, fs.statSync(abs).size)
    delete cache.files.A
    fs.truncateSync(abs)
  }

  // A result whose timestamp arrived before a torn final chunk must wait.
  const short = JSON.stringify(human('2026-12-28T00:08:00Z', 'é🕐', project)) + '\n'
  const huge = row(80).slice(0, -1) + ',"image":"' + 'a'.repeat(chunk * 2) + '"}'
  fs.writeFileSync(abs, short + huge)
  const first = read()
  assert.equal(first.off, Buffer.byteLength(short))
  assert.equal(first.lts, Date.parse('2026-12-28T00:08:00Z'))
  fs.appendFileSync(abs, '\n')
  const completed = read()
  assert.equal(completed.lts, Date.parse(time))
  assert.equal(completed.off, fs.statSync(abs).size)
  assert.equal(Object.values(completed.days).reduce((n, b) => n + b.a, 0), 120_000)
})

test('large attachments and metadata stream past, but an oversized human prompt is still parsed', t => {
  const { project } = fixture(t)
  const abs = path.join(project, SID.B + '.jsonl')
  const text = 'x'.repeat(2 ** 20 + 500)
  writeLines(abs, [
    { type: 'custom-title', customTitle: text },
    { parentUuid: null, attachment: { data: text }, entrypoint: 'claude-desktop' },
    '{"parentUuid":null,"junk":"' + text + '",broken}',
    human('2026-12-28T00:10:00Z', text + '😀', project, { entrypoint: 'cli' }),
    { type: 'ai-title', aiTitle: 'done' },
  ])
  const scratch = {}
  const { entry: e } = syncClaude({ files: {} }, { abs, st: fs.statSync(abs), key: 'B', sid: SID.B, kind: 'main' }, 0, undefined, scratch)
  assert.equal(e.dt, 0)
  assert.equal(e.ct, undefined)
  assert.equal(e.at, 'done')
  assert.equal(e.off, fs.statSync(abs).size)
  assert.equal(Object.values(e.days)[0].pl, text.length + 1)
  assert.equal(scratch.buf.length, 1 << 20)
})
