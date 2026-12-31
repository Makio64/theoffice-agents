import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import promises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { readAgentHands } from '../plugin/lib/agents.mjs'
import { createTrayWatch, watchOffice } from '../plugin/lib/dashboard-watch.mjs'

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-tray-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const homes = ['codex', 'gemini'].map(agent => ({ agent, dir: path.join(root, agent) }))
  const day = new Date().toISOString().slice(0, 10)
  const sessions = path.join(homes[0].dir, 'sessions')
  const brain = path.join(homes[1].dir, 'antigravity', 'brain')
  const rel = path.join(...day.split('-'), 'rollout-' + day + 'T00-00-00-01a17487-0000-7000-8000-00000000c0de.jsonl')
  const file = path.join(sessions, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.mkdirSync(brain, { recursive: true })
  fs.writeFileSync(file, '{}\n')
  fs.utimesSync(file, 0, 0)
  const handles = new Map()
  const nativeWatch = (dir, opts, notify) => {
    const handle = Object.assign(new EventEmitter(), { opts, notify, close() { this.closed = true } })
    handles.set(dir, handle)
    return handle
  }
  const trayWatch = createTrayWatch(nativeWatch)
  t.after(() => trayWatch.clear())
  const entries = new Map()
  const now = Date.now()
  const scan = (ms = 0) => readAgentHands(homes, now + ms, entries, false, [], trayWatch).desks
  const ask = () => fs.appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), type: 'response_item',
    payload: { type: 'function_call', name: 'request_user_input', arguments: '{}', call_id: 'hand' } }) + '\n')
  return { homes, sessions, brain, file, rel, handles, trayWatch, nativeWatch, scan, ask }
}

test('a resumed transcript reopens only its own session tree, ordinary appends need no walk', t => {
  const { sessions, brain, rel, handles, trayWatch, scan, ask } = fixture(t)
  assert.equal(scan().length, 0)
  const codex = handles.get(sessions)
  assert.deepEqual(codex.opts, { persistent: false, recursive: true })
  const lists = t.mock.method(fs, 'readdirSync')
  scan(65_000)
  assert.equal(lists.mock.callCount(), 0)
  ask()
  codex.notify('change', rel)
  assert.ok(trayWatch.pending)
  assert.equal(scan(66_000)[0].state, 'asking')
  assert.ok(lists.mock.calls.every(call => call.arguments[0].startsWith(sessions)))
  lists.mock.resetCalls()
  codex.notify('rename', rel)
  handles.get(brain).notify('change', 'id/artifact.json')
  handles.get(brain).notify('rename', 'id/build/tmp/output')
  assert.equal(trayWatch.pending, false)
  scan(130_000)
  assert.equal(lists.mock.callCount(), 0)
  codex.notify('rename', rel.replace('c0de', 'c0df'))
  assert.ok(trayWatch.pending)
  scan(131_000)
  codex.notify('change', null)
  assert.ok(trayWatch.pending)
  scan(132_000)
  handles.get(brain).notify('change', 'id/.system_generated/logs/transcript.jsonl')
  assert.ok(trayWatch.pending)
  trayWatch.clear()
  assert.ok([...handles.values()].every(handle => handle.closed))
  assert.equal(trayWatch.pending, false)
})

test('lost events, failed watchers and removed accounts cannot strand an old walk', t => {
  const { homes, sessions, brain, handles, trayWatch, scan, ask } = fixture(t)
  scan()
  ask()
  assert.equal(scan(300_000)[0].state, 'asking')
  const old = handles.get(sessions)
  old.emit('error', new Error('overflow'))
  assert.ok(trayWatch.pending)
  scan(301_000)
  assert.ok(old.closed)
  assert.notEqual(handles.get(sessions), old)
  homes.pop()
  scan(302_000)
  assert.ok(handles.get(brain).closed)
})

test('a missing native watcher retains minute discovery', t => {
  const { homes, ask } = fixture(t)
  const trayWatch = createTrayWatch(() => { throw new Error('unavailable') })
  const now = Date.now(), entries = new Map()
  const scan = ms => readAgentHands(homes, now + ms, entries, false, [], trayWatch).desks
  scan(0)
  ask()
  assert.equal(scan(60_000)[0].state, 'asking')
})

// Step the watcher's one timer to its deadline, waiting for the asynchronous
// signature to settle before delivering the next events.
function timerFor(t) {
  let clock = 0, timer
  const { setTimeout, clearTimeout } = globalThis
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (fn.name !== 'tick') return setTimeout(fn, ms, ...args)
    assert.ok(!timer)
    return timer = { fn, ms }
  })
  t.mock.method(globalThis, 'clearTimeout', id => {
    if (id !== timer) return clearTimeout(id)
    timer = null
  })
  return {
    now: () => clock, delay: () => timer?.ms,
    async tick() {
      const run = timer
      timer = null
      clock += run.ms
      await run.fn()
    },
  }
}

test('native tray batches known writes, wakes for discovery, and falls back on coverage loss', async t => {
  const { homes, file, sessions, rel, nativeWatch, handles, ask } = fixture(t)
  const timer = timerFor(t)
  let alertsOnly = true
  const changes = []
  const other = file + '.other'
  const watcher = watchOffice({
    now: timer.now, nativeWatch,
    sources: () => ({ alertsOnly, claudeDirs: [], others: [file, other] }),
    onChange: (why, files) => changes.push([why, files]),
  })
  t.after(() => watcher.stop())
  const scan = () => readAgentHands(homes, Date.now(), new Map(), false, [], watcher.trayWatch)
  ask()
  scan()
  assert.ok(watcher.trayWatch.covered)
  await timer.tick()
  assert.equal(timer.delay(), 15_000)
  const codex = handles.get(sessions)
  const stat = t.mock.method(promises, 'stat')
  ask()
  codex.notify('change', rel)
  codex.notify('rename', rel)
  assert.equal(timer.delay(), 1500)
  await timer.tick()
  assert.deepEqual(stat.mock.calls.map(c => c.arguments[0]), [file])
  assert.deepEqual(changes.pop(), ['others', [file]])
  fs.writeFileSync(other, 'missed write')
  assert.equal(timer.delay(), 13_500)
  await timer.tick()
  assert.deepEqual(changes.pop(), ['others', [other]])
  codex.notify('change', rel.replace('c0de', 'c0df'))
  assert.equal(timer.delay(), 1500)
  await timer.tick()
  assert.equal(changes.pop()[0], 'state')
  scan()
  codex.emit('error', new Error('overflow'))
  assert.equal(watcher.trayWatch.covered, false)
  assert.equal(timer.delay(), 1500)
  await timer.tick()
  assert.equal(changes.pop()[0], 'state')
  assert.equal(timer.delay(), 1500)
  scan()
  alertsOnly = false
  watcher.modeChanged()
  assert.equal(timer.delay(), 0)
  await timer.tick()
  assert.equal(watcher.trayWatch, null)
  assert.ok([...handles.values()].every(handle => handle.closed))
  assert.equal(timer.delay(), 1500)
})

test('native Claude records wake immediately, activity waits for its gap across desktop writes', async t => {
  const { homes, file, sessions, rel, nativeWatch, handles, ask } = fixture(t)
  const claude = path.join(path.dirname(homes[0].dir), 'claude')
  const records = path.join(claude, 'sessions'), projects = path.join(claude, 'projects')
  const transcript = path.join('-app', 'id.jsonl')
  fs.mkdirSync(records, { recursive: true })
  fs.mkdirSync(path.join(projects, '-app'), { recursive: true })
  const status = value => fs.writeFileSync(path.join(records, '1.json'), JSON.stringify({ cwd: '/app', sessionId: 'id', status: value }))
  status('busy')
  homes.push({ agent: 'claude', dir: claude })
  const timer = timerFor(t)
  const changes = []
  const watcher = watchOffice({
    now: timer.now, nativeWatch, sources: () => ({ alertsOnly: true, claudeDirs: [claude], others: [file] }),
    onChange: why => changes.push(why),
  })
  t.after(() => watcher.stop())
  ask()
  readAgentHands(homes, Date.now(), new Map(), false, [], watcher.trayWatch)
  await timer.tick()
  handles.get(projects).notify('change', '-app/id/subagents/helper.jsonl')
  handles.get(records).notify('rename', '1.json.tmp')
  assert.equal(timer.delay(), 15_000)
  fs.writeFileSync(path.join(projects, transcript), 'question')
  handles.get(projects).notify('change', transcript)
  assert.equal(timer.delay(), 15_000)
  ask()
  handles.get(sessions).notify('change', rel)
  await timer.tick()
  assert.deepEqual(changes, ['others'])
  await timer.tick()
  assert.equal(timer.now(), 15_000)
  assert.deepEqual(changes, ['others', 'activity'])
  status('waiting')
  handles.get(records).notify('rename', '1.json')
  assert.equal(timer.delay(), 1500)
  await timer.tick()
  assert.equal(changes.pop(), 'state')
})

test('targeted dirtyIds re-stats only the hinted Gemini UUID and Codex rollout', t => {
  const { sessions, brain, rel, handles, trayWatch, scan, ask } = fixture(t)
  const uuidA = '11111111-1111-4111-8111-111111111111'
  const uuidB = '22222222-2222-4222-8222-222222222222'
  for (const id of [uuidA, uuidB]) {
    const file = path.join(brain, id, '.system_generated', 'logs', 'transcript.jsonl')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ type: 'USER_INPUT', created_at: new Date(0).toISOString() }) + '\n')
    fs.utimesSync(file, 0, 0)
  }
  const day = new Date().toISOString().slice(0, 10)
  const relB = path.join(...day.split('-'), `rollout-${day}T00-00-00-01a17487-0000-7000-8000-00000000c0df.jsonl`)
  const fileB = path.join(sessions, relB)
  fs.writeFileSync(fileB, '{}\n')
  fs.utimesSync(fileB, 0, 0)
  assert.equal(scan().length, 0)
  const stats = t.mock.method(fs, 'statSync')
  const fileA = path.join(brain, uuidA, '.system_generated', 'logs', 'transcript.jsonl')
  fs.writeFileSync(fileA, JSON.stringify({ type: 'USER_INPUT', created_at: new Date().toISOString() }) + '\n')
  handles.get(brain).notify('change', path.relative(brain, fileA))
  assert.ok(trayWatch.pending)
  const desks = scan(1000)
  assert.equal(desks.length, 1)
  const checkedGemini = stats.mock.calls.map(c => c.arguments[0]).filter(p => String(p).startsWith(brain))
  assert.ok(checkedGemini.some(p => p.includes(uuidA)))
  assert.ok(!checkedGemini.some(p => p.includes(uuidB)), 'untouched Gemini UUID is not re-statted')
  stats.mock.resetCalls()
  ask()
  handles.get(sessions).notify('change', rel)
  assert.equal(scan(2000).length, 2)
  const checkedCodex = stats.mock.calls.map(c => c.arguments[0]).filter(p => String(p).startsWith(sessions))
  assert.ok(checkedCodex.some(p => p.includes('c0de')))
  assert.ok(!checkedCodex.some(p => p.includes('c0df')), 'untouched Codex rollout is not re-statted')
})

test('rapid 100-events/s FSEvents burst coalesces looks, bounds dirtyIds, and cleans up all handles on stop', async t => {
  const { homes, file, sessions, brain, rel, nativeWatch, handles } = fixture(t)
  const timer = timerFor(t)
  let inFlight = 0, maxInFlight = 0, looks = 0
  const changes = []
  const watcher = watchOffice({
    now: timer.now, nativeWatch, lookMs: 1500,
    sources: () => ({ alertsOnly: true, claudeDirs: [], others: [file] }),
    look: async () => {
      looks++
      inFlight++
      maxInFlight = Math.max(maxInFlight, inFlight)
      await Promise.resolve()
      inFlight--
      return { state: 's', noise: 'n', others: String(looks), sessions: '1' }
    },
    onChange: why => changes.push(why),
  })
  readAgentHands(homes, Date.now(), new Map(), false, [], watcher.trayWatch)
  await timer.tick()
  const baseLooks = looks
  const gState = watcher.trayWatch.sync(homes).get(homes[1].dir)
  // Fire 100 rapid known-file appends + 100 distinct Gemini UUID events in one burst.
  for (let i = 0; i < 100; i++) {
    handles.get(sessions).notify('change', rel)
    const hex = i.toString(16).padStart(12, '0')
    handles.get(brain).notify('change', `11111111-1111-4111-8111-${hex}/.system_generated/logs/transcript.jsonl`)
  }
  // Once dirtyIds hits its 64-entry cap it collapses to null (full walk), bounding memory strictly.
  assert.equal(gState.dirtyIds, null)
  assert.equal(gState.dirty, true)
  assert.equal(looks, baseLooks, 'burst schedules one coalesced tick instead of storming immediately')
  await timer.tick()
  assert.equal(looks - baseLooks, 1, 'entire 200-event burst runs exactly one look')
  assert.equal(maxInFlight, 1, 'looks never overlap')
  watcher.stop()
  assert.equal(timer.delay(), undefined, 'stop clears pending timer')
  assert.ok([...handles.values()].every(h => h.closed), 'stop closes every native watcher handle')
})
