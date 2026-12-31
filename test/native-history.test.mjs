import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { agentHomes, prepareAgentHistory, readOtherAgents, READERS } from '../plugin/lib/agents.mjs'
import { rebuildAgentLogs } from '../plugin/lib/claude-rebuild.mjs'
import { newClaudeRecord, syncClaude } from '../plugin/lib/collect.mjs'
import { historyPipe, readNativeClaude, readNativeHistory } from '../plugin/lib/native-history.mjs'
import { assistant, human } from './helpers/fake-claude.mjs'

const helper = fileURLToPath(new URL('../plugin/bin/office-history', import.meta.url))
const built = { skip: !fs.existsSync(helper) && 'build the optional native history reader to run this check' }
const MiB = 1 << 20

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-history-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const dir = path.join(root, '.codex', 'archived_sessions')
  fs.mkdirSync(dir, { recursive: true })
  const homes = agentHomes({ root, env: {}, agents: ['codex'] })
  const nowMs = Date.now()
  const start = nowMs - 2 * 864e5
  const row = (i, type, payload) => JSON.stringify({
    timestamp: new Date(start + 1000 * i).toISOString(), ordinal: i, type, payload,
  })
  const append = (file, data) => {
    fs.appendFileSync(file, data)
    fs.utimesSync(file, start / 1000, start / 1000)
  }
  function save(n, data, archive = false) {
    const sid = '01a17000-0000-7000-8000-' + String(n).padStart(12, '0')
    const file = path.join(dir, 'rollout-' + new Date(start).toISOString().slice(0, 19).replaceAll(':', '-') +
      '-' + sid + '.jsonl' + (archive ? '.zst' : ''))
    append(file, archive ? zstdCompressSync(Buffer.from(data)) : data)
    return file
  }
  const large = () => save(1, row(0, 'response_item', { type: 'function_call_output', output: 'x'.repeat(8 * MiB) }) + '\n')
  async function collect(nativeHistory, cache = { files: {} }, early = false) {
    const progress = { expected: 0, done: 0 }
    const ctx = {
      nativeHistory, cache, readScratch: {}, nowMs, fromMs: start - 1000, toMs: nowMs,
      seen: new Set(), grew: 0, listedKey() {}, ensureCold() {}, checkpoint() {}, notes: [], log() {},
      progress: { expect(n) { progress.expected += n }, advance(n) { progress.done += n } },
    }
    const plan = early ? prepareAgentHistory(ctx, homes[0]) : null
    if (early) {
      await plan.ready
      assert.deepEqual(progress, { expected: 0, done: 0 }, 'early reads leave Claude progress alone')
      assert.ok(plan.done > 0)
      if (typeof early === 'function') early(plan)
    }
    const { synced } = await readOtherAgents(ctx, homes, plan && new Map([[homes[0], plan]]))
    assert.equal(progress.done, progress.expected)
    if (early) assert.equal(progress.done, ctx.grew)
    return { cache, grew: ctx.grew, entries: synced.map(s => s.e) }
  }
  return { save, row, append, large, collect, home: homes[0] }
}

test('native Claude reads match complete envelopes, skipped bodies, replays and the append cursor', built, async t => {
  const { save } = fixture(t)
  const ts = '2026-12-01T00:00:00Z'
  const result = '{"parentUuid":null,"type":"tool_result","body":"'
  const first = JSON.stringify(human(ts, '茶 🫖', '/work'))
  const prefix = first + '\n' + result
  const split = prefix + 'x'.repeat(MiB - Buffer.byteLength(prefix) - 8) + '","timestamp":"2026-12-01T00:01:00Z"}'
  const input = [
    split, '{"parentUuid":null,"attachment":{"payload":"large"},"entrypoint":"cli"}',
    '{"type":"ai-title","aiTitle":"title"}', '{"type":"custom-title","customTitle":"' + 'x'.repeat(17000) + '"}',
    result + 'no date"}', result + 'bad","timestamp":"invalid","timestamp":"2026-12-05T00:00:00Z"}',
    first, JSON.stringify(assistant('2026-12-01T00:03:00Z', '/work', {
      blocks: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/work/a' } }],
    })), '{"parentUuid":bad}', '',
  ].join('\n')
  const file = (sid, data) => {
    const abs = save(sid, data)
    return { sid, abs, key: String(sid), st: fs.statSync(abs), kind: 'main' }
  }
  const torn = file(1, input + JSON.stringify(human('2026-12-01T00:04:00Z', 'later', '/work')))
  const old = file(2, first + '\n')
  const replaced = file(3, first + '\n')
  replaced.st.ino++
  const time = Date.parse(ts) + 1
  const ready = await readNativeClaude([torn, old, replaced], time, {}, newClaudeRecord)
  assert.equal(ready.has(replaced), false)
  assert.deepEqual(ready.get(old), syncClaude({ files: {} }, old, time))
  assert.equal(ready.get(old).entry.partial, Date.parse(ts))
  const serial = { files: {} }
  assert.deepEqual(ready.get(torn), syncClaude(serial, torn, time))
  const entry = ready.get(torn).entry
  assert.equal(entry.off, Buffer.byteLength(input))
  fs.appendFileSync(torn.abs, '\n')
  torn.st = fs.statSync(torn.abs)
  assert.deepEqual(syncClaude({ files: { [torn.key]: entry } }, torn, time), syncClaude(serial, torn, time))
})

test('Claude rejects output from an incompatible helper before publishing its records', { skip: !process.getuid }, async t => {
  const { save } = fixture(t)
  const abs = save(1, '{"type":"ai-title","aiTitle":"hello"}\n')
  const f = { abs, st: fs.statSync(abs), kind: 'main', sid: '1' }
  fakeBinary(t, 0o755)
  const spawn = childProcess.spawn
  t.mock.method(childProcess, 'spawn', () => spawn(process.execPath, [
    '-e', "process.stdin.resume();process.stdout.write('OHR1')",
  ]))
  await assert.rejects(readNativeClaude([f], 0, {}, newClaudeRecord), /Unexpected history protocol/)
})

test('one Claude process handles consecutive batches, with independent offsets, partial records and file IDs', built, async t => {
  const { save } = fixture(t)
  const spawn = t.mock.method(childProcess, 'spawn')
  const pipe = historyPipe()
  const scratch = {}
  const start = process.listenerCount('exit')
  try {
    for (let i = 0; i < 16; i++) {
      const batch = Array.from({ length: 1 + (i % 3) }, (_, j) => {
        const sid = String(3 * i + j + 1)
        const abs = save(sid, JSON.stringify(human('2026-12-01T00:00:00Z', 'x'.repeat(i * 13453), '/repo')) + '\n' + 'a'.repeat(i))
        return { sid, key: sid, kind: 'main', abs, st: fs.statSync(abs) }
      })
      const results = await readNativeClaude(batch, 0, scratch, newClaudeRecord, pipe)
      for (const f of batch) assert.deepEqual(results.get(f), syncClaude({ files: {} }, f, 0))
    }
    assert.equal(spawn.mock.callCount(), 1)
  } finally { await pipe.close() }
  assert.equal(process.listenerCount('exit'), start)
  assert.equal(spawn.mock.calls[0].result.exitCode, 0)
})

test('a persistent helper cannot finish a group before all files have an offset', { skip: !process.getuid }, async t => {
  const { save } = fixture(t)
  const abs = save(1, '{"type":"ai-title","aiTitle":"title"}\n')
  const f = { abs, st: fs.statSync(abs), kind: 'main', sid: '1' }
  fakeBinary(t, 0o755)
  const spawn = childProcess.spawn
  t.mock.method(childProcess, 'spawn', () => spawn(process.execPath, [
    '-e', "process.stdin.resume();process.stdout.write(Buffer.from('4f484332ffffffff00000000','hex'))",
  ]))
  const pipe = historyPipe()
  try {
    await assert.rejects(readNativeClaude([f], 0, {}, newClaudeRecord, pipe), /Incomplete history group/)
  } finally { await pipe.close() }
})

test('small reads and appends never spawn a history helper', async t => {
  const { save, append, row, collect } = fixture(t)
  const file = save(1, row(0, 'event_msg', { type: 'user_message', message: 'one' }) + '\n')
  const spawn = t.mock.method(childProcess, 'spawn')
  const { cache } = await collect(true)
  append(file, row(1, 'response_item', { type: 'function_call_output', output: 'x'.repeat(8 * MiB) }) + '\n')
  const result = await collect(true, cache)
  assert.equal(spawn.mock.callCount(), 0)
  assert.deepEqual(result.entries, (await collect(false)).entries)
})

test('a persistent Codex reader resets its decoder between archives and recovers after an invalid frame', built, async t => {
  const { save, row, home } = fixture(t)
  const pipe = historyPipe(true)
  t.after(() => pipe.close())
  const spawn = t.mock.method(childProcess, 'spawn')
  const ctx = { cache: { files: {} }, readScratch: {}, fromMs: 0, checkpoint() {} }
  const results = [], retries = []
  for (let i = 0; i < 4; i++) {
    const data = row(i, 'event_msg', { type: 'user_message', message: 'hello' })
    const abs = save(i, data, true)
    if (i === 1) fs.truncateSync(abs, 3)
    const f = { sid: String(i), abs, st: fs.statSync(abs), zst: true }
    await readNativeHistory(ctx, READERS.codex, home, [{ f }], (item, e) => {
      assert.equal(e.off, f.st.size)
      assert.equal(e.prev, Date.parse(JSON.parse(data).timestamp))
      results.push(e.sid)
    }, item => retries.push(item.f.sid), pipe)
  }
  assert.equal(spawn.mock.callCount(), 1)
  assert.deepEqual(results, ['0', '2', '3'])
  assert.deepEqual(retries, ['1'])
})

test('Codex archive workers preserve serial counts and offsets, retry only rejected files and charge bytes once', built, async t => {
  if (os.availableParallelism() < 4) return t.skip('requires parallel reader support')
  const { save, row, home, collect } = fixture(t)
  const body = [
    row(0, 'session_meta', { cwd: '/repo' }),
    row(1, 'event_msg', { type: 'user_message', message: 'one' }),
    row(2, 'response_item', { type: 'function_call', name: 'read_file', arguments: '{}' }),
  ].join('\n')
  save(1, body, true)
  save(2, body + '\n{"torn"')
  save(3, body, true)
  const expected = await collect(false)
  const broken = save(4, body, true)
  fs.truncateSync(broken, 3)
  const ctx = {
    cache: { files: {} }, fromMs: 0, toMs: Date.now(), nowMs: Date.now(), nativeHistory: true,
    grew: 0, checkpoint() {}, listedKey() {}, seen: new Set(), notes: [], log() {},
  }
  const todo = READERS.codex.walk(ctx, home).map(f => {
    f.abs = path.join(home.dir, f.rel)
    f.key = home.prefix + f.rel
    return { f, left: f.st.size }
  })
  let done = 0
  const retries = []
  await rebuildAgentLogs(ctx, home, todo, {
    progress: { advance(n) { done += n } }, retryArchive: item => retries.push(item.f.abs),
  })
  assert.deepEqual(ctx.cache, expected.cache)
  assert.deepEqual(Object.keys(ctx.cache.files), Object.keys(expected.cache.files))
  assert.equal(ctx.grew, expected.grew)
  assert.equal(done, ctx.grew)
  assert.deepEqual(retries, [broken])
  assert.deepEqual(todo.filter(item => item.left).map(item => item.f.abs), retries)
})

test('batched archive and plain reads retain exact counts, pending questions and partial offsets', built, async t => {
  const { large, save, row, append, collect } = fixture(t)
  large()
  const question = [
    row(0, 'session_meta', { cwd: '/repo' }),
    row(1, 'turn_context', { model: 'sample' }),
    row(2, 'response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'q' }),
    row(3, 'response_item', { type: 'function_call_output', call_id: 'q', output: '{"accepted":true}' }),
    row(4, 'response_item', { type: 'reasoning', text: 'x'.repeat(2 * MiB) }),
  ].join('\n') + '\n'
  const answer = row(5, 'response_item', { type: 'message', role: 'user', content: '返事'.repeat(64000) })
  const plain = save(2, question + answer)
  save(3, question + answer, true)
  save(4, [
    row(1, 'event_msg', { type: 'token_count', info: { total_token_usage: { input_tokens: 8, output_tokens: 2 } } }),
    row(2, 'event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: '🍵'.repeat(90000) } }),
    row(3, 'response_item', { type: 'function_call', name: 'read_file', arguments: '{}' }),
  ].join('\n'), true)
  save(5, row(-120, 'event_msg', { type: 'user_message', message: 'outside this range' }) + '\n')
  const baseline = await collect(false)
  const spawn = t.mock.method(childProcess, 'spawn')
  const streams = t.mock.method(fs, 'createReadStream')
  const result = await collect(true)
  assert.deepEqual(result, baseline)
  assert.equal(spawn.mock.callCount(), 1)
  assert.deepEqual(spawn.mock.calls[0].arguments[1], [])
  assert.equal(streams.mock.callCount(), 0, 'both archives were processed by Rust')
  assert.equal(result.entries[1].off, Buffer.byteLength(question))
  assert.equal(result.entries[1].asyncAsk.id, 'q')
  assert.equal(result.entries[2].asyncAsk, null)
  assert.ok(result.entries[4].partial)
  append(plain, '\n')
  const updated = await collect(true, result.cache)
  assert.equal(updated.entries[1].asyncAsk, null)
  assert.equal(spawn.mock.callCount(), 1)
  assert.deepEqual(updated.entries, (await collect(false)).entries)
})

test('archive retries start early and each damaged neighbor is read only once by the fallback', built, async t => {
  const { collect, save, large, row } = fixture(t)
  large()
  save(2, row(1, 'event_msg', { type: 'user_message', message: 'ok' }), true)
  const damaged = [save(3, 'broken', true), save(4, 'also broken', true)]
  for (const file of damaged) {
    const { atime, mtime } = fs.statSync(file)
    fs.truncateSync(file, 2)
    fs.utimesSync(file, atime, mtime)
  }
  const baseline = await collect(false)
  const streams = t.mock.method(fs, 'createReadStream')
  const result = await collect(true, { files: {} }, plan => {
    assert.deepEqual(plan.todo.filter(i => i.archive).map(i => i.f.abs), damaged)
    assert.ok(streams.mock.callCount() > 0)
  })
  assert.deepEqual(result, baseline)
  assert.deepEqual(streams.mock.calls.map(c => c.arguments[0]), damaged)
})

test('an early Codex scan reports its bytes once and installs entries in the original order', built, async t => {
  const { collect, large, save, row } = fixture(t)
  save(0, row(0, 'event_msg', { type: 'user_message', message: 'first' }), true)
  large()
  const serial = await collect(false)
  const early = await collect(true, { files: {} }, true)
  assert.deepEqual(early, serial)
  assert.deepEqual(Object.keys(early.cache.files), Object.keys(serial.cache.files))
})

function fakeBinary(t, mode) {
  const stat = fs.lstatSync
  t.mock.method(fs, 'lstatSync', (file, ...args) => {
    if (file === path.dirname(helper)) return { uid: 0, mode: 0o755, isDirectory: () => true }
    if (file === helper) return { uid: 0, mode, isFile: () => true }
    return stat(file, ...args)
  })
}

test('a writable-by-others helper is never executed', async t => {
  const { collect, large } = fixture(t)
  large()
  const baseline = await collect(false)
  fakeBinary(t, 0o775)
  const spawn = t.mock.method(childProcess, 'spawn')
  assert.deepEqual(await collect(true), baseline)
  assert.equal(spawn.mock.callCount(), 0)
})

test('an incomplete child protocol never commits a partial result', { skip: !process.getuid }, async t => {
  const { collect, large, save, row } = fixture(t)
  large()
  save(2, row(1, 'event_msg', { type: 'user_message', message: 'still here' }), true)
  const baseline = await collect(false)
  fakeBinary(t, 0o755)
  const spawn = childProcess.spawn
  const helper = t.mock.method(childProcess, 'spawn', () => spawn(process.execPath, [
    '-e', "process.stdin.resume();process.stdout.write(Buffer.from('4f48523100000000120000007b','hex'))",
  ]))
  assert.deepEqual(await collect(true), baseline)
  assert.equal(helper.mock.callCount(), 1)
})
