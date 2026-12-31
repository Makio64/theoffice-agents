import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { READERS, readAgentHands, refreshDesk, releaseDashboardCaches } from '../plugin/lib/agents.mjs'
import { collect } from '../plugin/lib/collect.mjs'

const NOW = Date.parse('2026-11-05T12:00:00Z')
const row = (type, payload, seconds = 1) => JSON.stringify({ timestamp: new Date(NOW - seconds * 1000).toISOString(), type, payload })
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-tail-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const directory = path.join(root, '.codex/sessions/2026/11/05')
  fs.mkdirSync(directory, { recursive: true })
  const file = path.join(directory, 'rollout-2026-11-05T11-50-00-00000000-0000-4000-8000-000000000001.jsonl')
  const content = command => [row('session_meta', { id: '00000000-0000-4000-8000-000000000001', cwd: root }, 600), row('event_msg', { type: 'task_started' }, 599), row('response_item', { type: 'function_call', name: 'exec_command', call_id: 'pending', arguments: JSON.stringify({ cmd: command }) }, 30)].join('\n') + '\n'
  fs.writeFileSync(file, content('npm test'))
  fs.utimesSync(file, NOW / 1000 - 30, NOW / 1000 - 30)
  const read = (size = fs.statSync(file).size) => READERS.codex.tail(file, size)
  return { root, file, read, content }
}

test('unchanged tails retain nested caller isolation while completed calls invalidate immediately', t => {
  const { file, read } = fixture(t)
  const first = read()
  assert.equal(first.pending.input.command, 'npm test')
  first.open = false;first.pending.input.command = 'Caller edit'
  assert.equal(read().open, true)
  assert.equal(read().pending.input.command, 'npm test')
  const oldSize = fs.statSync(file).size
  fs.appendFileSync(file, row('response_item', { type: 'function_call_output', call_id: 'pending', output: 'ok' }) + '\n' + row('event_msg', { type: 'task_complete' }) + '\n')
  assert.equal(read().pending, null)
  assert.equal(read().open, false)
  assert.equal(read(oldSize).open, true, 'a caller requesting an earlier prefix receives that prefix')
  assert.equal(read().open, false, 'the prefix cannot replace the full-file revision')
})

test('tails follow same-sized rewrites, atomic replacements, deletion and recreation', async t => {
  const { root, file, read, content } = fixture(t)
  assert.equal(read().pending.input.command, 'npm test')
  const original = fs.statSync(file)
  // Windows stamps a change by a clock that moves every ~16 ms: a rewrite in the same tick as the fixture's last
  // change would keep its ctime, which no agent rewriting a session could do
  if (process.platform === 'win32') await new Promise((resolve) => setTimeout(resolve, 40))
  fs.writeFileSync(file, content('npm lint'))
  fs.utimesSync(file, original.atime, original.mtime)
  assert.equal(read().pending.input.command, 'npm lint')
  const replacement = path.join(root, 'replacement.jsonl')
  fs.writeFileSync(replacement, content('npm unit'))
  fs.utimesSync(replacement, original.atime, original.mtime)
  fs.renameSync(replacement, file)
  assert.equal(read().pending.input.command, 'npm unit')
  fs.unlinkSync(file)
  const missing = READERS.codex.tail(file, original.size)
  assert.equal(missing.open, false)
  assert.equal(missing.pending, null)
  fs.writeFileSync(file, content('npm test'))
  assert.equal(read().pending.input.command, 'npm test')
})

test('a failed tail read is retried when the same unchanged file becomes readable', t => {
  const { file, read } = fixture(t)
  const original = fs.openSync
  fs.openSync = function (input, ...args) { if (input === file) throw Object.assign(new Error('temporary read failure'), { code: 'EIO' });return original.call(this, input, ...args) }
  try { assert.equal(read().open, false) } finally { fs.openSync = original }
  assert.equal(read().pending.input.command, 'npm test')
})

test('an unchanged parsed tail still ages from working to stalled using each collection clock', async t => {
  const { root } = fixture(t)
  const options = { home: root, agents: ['codex'], cacheDir: null, git: false, novi: false }
  const first = await collect({ ...options, now: NOW })
  assert.equal(first.live.desks[0].state, 'working')
  const later = await collect({ ...options, now: NOW + 11 * 60_000 })
  assert.equal(later.live.desks[0].state, 'idle')
  assert.equal(later.live.desks[0].idle_reason, 'stalled')
  assert.equal(later.live.desks[0].activity.kind, 'idle')
})

test('first light skips old Codex turns but keeps the desk, helper and an async question beyond the tail', async t => {
  const { root, file } = fixture(t)
  const id = '00000000-0000-4000-8000-000000000001'
  const child = id.slice(0, -1) + '2'
  const write = (name, rows) => {
    fs.writeFileSync(name, rows.join('\n') + '\n')
    fs.utimesSync(name, NOW / 1000, NOW / 1000)
  }
  const big = row('response_item', { type: 'function_call_output', output: 'x'.repeat(2 << 20) }, 500)
  const output = row('response_item', { type: 'function_call_output', call_id: 'other', output: 'z'.repeat(96 << 10) })
  const padding = Array(4).fill(row('response_item', { type: 'reasoning' }))
  const rows = [
    row('session_meta', { id, cwd: root }, 600),
    row('turn_context', { model: 'first-model', cwd: root }, 599),
    big,
    row('event_msg', { type: 'task_started' }, 60),
    row('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'q', arguments: '{}' }, 50),
    row('response_item', { type: 'function_call_output', call_id: 'q', output: '{"accepted":true}' }, 49),
    output, ...padding,
  ]
  write(file, rows)
  write(file.replace(id, child), [row('session_meta', { id: child, cwd: root, parent_thread_id: id, agent_nickname: 'Euler' }, 510), big])
  write(path.join(root, '.codex/session_index.jsonl'), [JSON.stringify({ id, thread_name: 'Preview project' })])
  const cacheDir = path.join(root, 'preview-cache')
  const options = { home: root, agents: ['codex'], env: {}, now: NOW, git: false, novi: false }
  const preview = () => collect({ ...options, cacheDir, firstLight: true })
  const full = () => collect({ ...options, cacheDir: null })
  const reads = t.mock.method(fs, 'readSync')
  const first = await preview()
  const bytes = reads.mock.calls.reduce((total, call) => total + call.result, 0)
  assert.ok(bytes < 1024 * 1024, 'two 2 MiB rollouts should need less than 1 MiB together, read ' + bytes)
  reads.mock.restore()
  assert.equal(fs.existsSync(cacheDir), false)
  assert.equal(first.totals.tool_calls, 0)
  assert.equal(first.live.desks.length, 1)
  const [desk] = first.live.desks
  assert.equal(desk.title, 'Preview project')
  assert.equal(desk.model, 'first-model')
  assert.equal(desk.interns[0].description, 'Euler')
  assert.equal(desk.state, 'asking')
  assert.deepEqual(first.live, (await full()).live)

  write(file, [...rows, row('response_item', { type: 'message', role: 'user' }), output, ...padding,
    row('turn_context', { model: 'next-model', cwd: root }),
    row('response_item', { type: 'function_call', name: 'exec_command', call_id: 'run', arguments: '{"cmd":"npm test"}' })])
  const later = await preview()
  assert.equal(later.live.desks[0].model, 'next-model')
  assert.equal(later.live.desks[0].state, 'working')
  assert.deepEqual(later.live, (await full()).live)
  assert.ok((await full()).totals.tool_calls > 0)
})

test('first light checks a single long turn for questions without replaying the whole turn again', async t => {
  const { root, file } = fixture(t)
  fs.appendFileSync(file, [
    row('response_item', { type: 'function_call_output', call_id: 'pending', output: 'x'.repeat(2 << 20) }),
    row('response_item', { type: 'reasoning' }),
    row('response_item', { type: 'reasoning' }),
    row('response_item', { type: 'function_call', name: 'exec_command', call_id: 'last', arguments: '{"cmd":"npm test"}' }),
  ].join('\n') + '\n')
  fs.utimesSync(file, NOW / 1000, NOW / 1000)
  const options = { home: root, agents: ['codex'], env: {}, cacheDir: null, git: false, novi: false, now: NOW }
  const reads = t.mock.method(fs, 'readSync')
  const light = await collect({ ...options, firstLight: true })
  const bytes = reads.mock.calls.reduce((total, call) => total + call.result, 0)
  reads.mock.restore()
  assert.ok(bytes < fs.statSync(file).size + (512 << 10), 'read ' + bytes)
  assert.equal(light.live.desks[0].state, 'working')
  assert.deepEqual(light.live, (await collect(options)).live)
})

test('first light falls back to the full reader for an oversized Codex header', async t => {
  const { root, file } = fixture(t)
  fs.writeFileSync(file, [
    row('session_meta', { instructions: 'x'.repeat(1024 * 1024), cwd: root }, 600),
    row('turn_context', { model: 'fallback', cwd: root }, 590),
    row('event_msg', { type: 'task_started' }, 30),
  ].join('\n') + '\n')
  fs.utimesSync(file, NOW / 1000, NOW / 1000)
  const options = { home: root, agents: ['codex'], env: {}, cacheDir: null, git: false, novi: false, now: NOW }
  const light = await collect({ ...options, firstLight: true })
  assert.equal(light.live.desks[0].started_at, new Date(NOW - 600_000).toISOString())
  assert.equal(light.live.desks[0].model, 'fallback')
  assert.deepEqual(light.live, (await collect(options)).live)
})

function monitor(root, agent, file) {
  const entries = new Map()
  const homes = [{ agent, dir: path.join(root, '.' + agent) }]
  const scan = () => readAgentHands(homes, NOW, entries, false, [])
  const append = text => {
    fs.appendFileSync(file, text)
    fs.utimesSync(file, NOW / 1000, NOW / 1000)
  }
  return { append, scan }
}

test('tray and dashboard share the Codex append cursor, even after discarding dashboard caches', t => {
  const { root, file, read } = fixture(t)
  const { append, scan } = monitor(root, 'codex', file)
  const ask = row('response_item', { type: 'function_call', call_id: 'q', name: 'request_user_input', arguments: '{}' })
  append(ask + '\n')
  let desk = scan().desks[0]
  assert.equal(desk.state, 'asking')
  const output = row('response_item', { type: 'function_call_output', call_id: 'other', output: 'x'.repeat(8192) })
  append((output + '\n').repeat(12))
  desk = refreshDesk(desk, NOW)
  assert.equal(desk.state, 'asking', 'parallel output pushed the question beyond the old tail window')
  read()
  releaseDashboardCaches()
  const reads = t.mock.method(fs, 'readSync')
  assert.equal(scan().desks[0].state, 'asking')
  assert.equal(reads.mock.callCount(), 0, 'tray can reuse the dashboard update')
  read()
  assert.ok(reads.mock.callCount() > 0, 'standalone tail cache was cleared')
  reads.mock.resetCalls()
  const answer = row('response_item', { type: 'function_call_output', call_id: 'q', output: 'ok' })
  append(answer.slice(0, -2))
  desk = refreshDesk(desk, NOW)
  assert.equal(desk.state, 'asking')
  append(answer.slice(-2) + '\n')
  desk = refreshDesk(desk, NOW)
  assert.equal(desk.state, 'working')
  assert.equal(desk.activity.tool, 'Bash', 'the other pending tool was preserved')
  assert.equal(scan().desks[0].state, 'working')
  assert.equal(reads.mock.callCount(), 2)
  for (const call of reads.mock.calls) assert.ok(call.result <= Buffer.byteLength(answer) + 128)
  append(row('event_msg', { type: 'task_complete' }) + '\n')
  assert.equal(scan().desks[0].state, 'idle')
})

test('Antigravity questions survive parallel output and a growing rewrite replaces the prior state', t => {
  const { root } = fixture(t)
  const file = path.join(root, '.gemini/antigravity/brain/00000000-0000-4000-8000-000000000002/.system_generated/logs/transcript.jsonl')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const { append, scan } = monitor(root, 'gemini', file)
  const line = (type, data) => JSON.stringify({ type, created_at: new Date(NOW).toISOString(), ...data }) + '\n'
  const ask = line('PLANNER_RESPONSE', { tool_calls: [{ name: 'ask_question' }] })
  append(line('USER_INPUT') + ask)
  let desk = scan().desks[0]
  assert.equal(desk.state, 'asking')
  const output = line('GENERIC', { status: 'DONE', content: '🍏'.repeat(2048) })
  append(output.repeat(10))
  desk = refreshDesk(desk, NOW)
  assert.equal(desk.state, 'asking')
  append(line('CHECKPOINT'))
  assert.equal(scan().desks[0].state, 'idle')
  append(ask)
  assert.equal(scan().desks[0].state, 'asking')
  fs.writeFileSync(file, output.repeat(12))
  fs.utimesSync(file, NOW / 1000, NOW / 1000)
  assert.equal(scan().desks[0].state, 'idle')
})
