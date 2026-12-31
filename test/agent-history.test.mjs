import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { agentHomes, READERS, readOtherAgents } from '../plugin/lib/agents.mjs'
import { readLines } from '../plugin/lib/cache.mjs'

const chunk = 1 << 20
const id = '01a17000-0000-7000-8000-000000000b1c'

test('compact Codex timestamps agree with Date.parse across dates, rollover, offsets and invalid bytes', () => {
  const stamps = [
    '2024-02-29T23:59:59.999Z', '2024-02-29T00:00:00.001Z', '2024-02-29T24:00:00.000Z',
    '2024-02-29T24:00:00.001Z', '2024-02-29T12:60:00.000Z', '2024-02-29T12:00:60.000Z',
    '2024-02-29T12:00:00.000+01:00', '2024-03-01T00:00:00.000Z', '2024-03-01T01:02:03.456Z',
    '2026-10-25T00:59:59.999Z', '2026-10-25T01:00:00.000Z', '2026-10-25T11:12:13.014Z',
    '2026-02-30T13:00:00.000Z', '2026-02-30T13:00:12.300Z', '2026-13-31T12:00:00.000Z',
  ]
  const stamp = '2026-12-31T23:59:59.999Z'
  stamps.push(stamp)
  for (let i = 11; i < 23; i++) stamps.push(stamp.slice(0, i) + 'x' + stamp.slice(i + 1))
  for (const timestamp of stamps) {
    const ms = Date.parse(timestamp)
    for (const row of [{ timestamp }, { timestamp, type: 'response_item', payload: { type: 'reasoning' } }]) {
      const e = READERS.codex.init({ sid: id })
      const line = Buffer.from('prefix' + JSON.stringify(row))
      READERS.codex.lines(e)(line, 6, line.length)
      assert.equal(e.lts, ms > 0 ? ms : undefined, timestamp)
    }
  }
})

test('native timestamp records preserve every gap and leave an outstanding Codex question alone', () => {
  const reader = READERS.codex
  const entries = [reader.init({ sid: id }), reader.init({ sid: id })]
  const parse = entries.map(e => reader.lines(e))
  const start = Date.parse('2026-10-25T00:59:59.990Z')
  for (const e of entries) e.asyncAsk = { id: 'q', ts: start }
  for (const delta of [0, 10, 82, 34, 130_000, 500_000, 86_400_000]) {
    const timestamp = new Date(start + delta).toISOString()
    const full = { timestamp, version: 1, type: 'response_item', payload: { type: 'function_call_output', output: 'x'.repeat(4096) } }
    for (const [i, row] of [{ timestamp }, full].entries()) {
      const buf = Buffer.from('header' + JSON.stringify(row) + 'next')
      parse[i](buf, 6, buf.length - 4)
    }
    assert.deepEqual(entries[0], entries[1])
  }
  assert.equal(entries[0].asyncAsk.id, 'q')
  const torn = Buffer.from('{"timestamp":"2026"12-31T23:59:59.999Z"}')
  parse[0](torn, 0, torn.length)
  assert.equal(entries[0].fts, Date.parse('2026'), 'the first closing quote still ends the field on a malformed row')
})

test('compact and general Codex headers agree on tool calls, questions, completed items and malformed rows', () => {
  const reader = READERS.codex
  const entries = [reader.init({ sid: id }), reader.init({ sid: id })]
  const parse = entries.map(e => reader.lines(e))
  let n = 0
  function check(type, payload, truncate = false) {
    const timestamp = new Date(Date.parse('2026-10-25T00:59:59.990Z') + n++ * 3).toISOString()
    // A field other than ordinal before type invokes the general header reader.
    for (const [i, extra] of [n % 2 ? { ordinal: n } : {}, { version: n }].entries()) {
      const buf = Buffer.from(JSON.stringify({ timestamp, ...extra, type, payload }))
      parse[i](buf, 0, buf.length - Number(truncate))
    }
    assert.deepEqual(entries[0], entries[1], payload.type)
  }
  check('event_msg', { type: 'task_started' })
  check('response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'q', arguments: '{}' })
  check('response_item', { type: 'function_call_output', call_id: 'q', output: '{"accepted":true}' })
  check('response_item', { type: 'message', role: 'assistant' })
  assert.equal(entries[0].asyncAsk.id, 'q')
  check('response_item', { type: 'message', role: 'user' })
  assert.equal(entries[0].asyncAsk, null)
  check('event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: 'hello' } })
  check('event_msg', { type: 'item_completed', item: { type: 'FileChange', changes: [{ path: '/a' }] } })
  check('event_msg', { type: 'item_completed', turn_id: 1, item: { type: 'FileChange', changes: [{ path: '/b' }] } })
  check('event_msg', { type: 'item_completed', item: { type: 'AgentMessage' } })
  check('response_item', { type: 'function_call', name: 'exec_command', arguments: '{}' }, true)
  check('event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: 'ignored' } }, true)
  assert.equal(entries[0].ne, 2)
  assert.equal(Object.values(entries[0].days)[0].p, 1)
})

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-history-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const folder = path.join(dir, '.codex', 'archived_sessions')
  fs.mkdirSync(folder, { recursive: true })
  return { dir, archive: path.join(folder, `rollout-2026-10-24T12-00-00-${id}.jsonl.zst`) }
}

async function read(t, text) {
  const { dir, archive } = fixture(t)
  fs.writeFileSync(archive, zstdCompressSync(Buffer.from(text)))
  const ctx = {
    fromMs: 0, nowMs: Date.now(), toMs: Infinity, cache: { files: {} }, seen: new Set(), grew: 0,
    listedKey() {}, ensureCold() {}, checkpoint() {}, notes: [], log: assert.fail,
  }
  const homes = agentHomes({ root: dir, agents: ['codex'], env: {} })
  const { synced, desks } = await readOtherAgents(ctx, homes)
  assert.equal(synced.length, 1)
  assert.equal(desks.length, 0)
  return synced[0].e
}

test('archive callbacks receive exact records across chunk boundaries including an unterminated final line', async t => {
  const lines = ['x'.repeat(chunk - 1), '', 'abc', 'y'.repeat(chunk - 6) + '🍵', '字'.repeat(chunk), '', 'last']
  const received = []
  t.mock.method(READERS.codex, 'lines', () => (buf, from, to) => received.push(buf.toString('utf8', from, to)))
  await read(t, lines.join('\n'))
  assert.deepEqual(received, lines.filter(Boolean))
})

test('cold archives overlap at most one ahead, commit in order and skip cached files', async t => {
  const { dir, archive } = fixture(t)
  const homes = agentHomes({ root: dir, agents: ['codex'], env: {} })
  const ctx = {
    fromMs: 0, nowMs: Date.now(), toMs: Infinity, cache: { files: {} }, seen: new Set(), grew: 0,
    listedKey() {}, ensureCold() {}, checkpoint() {}, notes: [], log: assert.fail,
  }
  for (let i = 0; i < 5; i++) {
    const name = archive.replace(id, id.slice(0, -1) + i)
    const text = JSON.stringify({
      timestamp: '2026-10-24T12:01:00.000Z', ordinal: 123, type: 'event_msg',
      payload: { type: 'user_message', message: 'x'.repeat(i + 1) },
    })
    fs.writeFileSync(name, zstdCompressSync(Buffer.from(text)))
  }
  const open = fs.createReadStream
  const opened = []
  t.mock.method(fs, 'createReadStream', (file, opts) => {
    opened.push(Object.keys(ctx.cache.files).length)
    return open(file, opts)
  })
  const result = await readOtherAgents(ctx, homes)
  assert.deepEqual(opened, [0, 0, 1, 2, 3])
  assert.deepEqual(result.synced.map(s => s.f.key), Object.keys(ctx.cache.files))
  for (const { e } of result.synced) assert.equal(Object.values(e.days)[0].pl, Number(e.sid.at(-1)) + 1)
  opened.length = 0
  const keys = Object.keys(ctx.cache.files)
  delete ctx.cache.files[keys[0]]
  delete ctx.cache.files[keys[4]]
  await readOtherAgents(ctx, homes)
  assert.deepEqual(opened, [3, 4])
})

test('large tool outputs contribute time without reassembling their bodies, parsed lines keep all fields', async t => {
  const line = (i, type, payload) => JSON.stringify({ timestamp: new Date(1_800_000_000_000 + i * 1000).toISOString(), type, payload })
  const lines = [
    line(0, 'session_meta', { padding: 'x'.repeat(chunk), id, cwd: '/app' }),
    line(1, 'response_item', { type: 'function_call', name: 'request_user_input_async', call_id: 'ask', arguments: '{}' }),
    line(2, 'response_item', { type: 'function_call_output', call_id: 'ask', output: '{"accepted":true}' }),
    line(3, 'response_item', { type: 'custom_tool_call_output', output: 'x'.repeat(4 * chunk) }),
    line(4, 'response_item', { type: 'message', role: 'user', content: 'y'.repeat(2 * chunk) }),
    line(5, 'turn_context', { padding: 'z'.repeat(2 * chunk), model: 'last-field' }),
    line(6, 'response_item', { type: 'function_call_output', output: 'x'.repeat(4 * chunk), call_id: 'late' }),
    line(7, 'event_msg', { type: 'item_completed', item: { type: 'AgentMessage', text: 'a'.repeat(2 * chunk) } }),
    line(8, 'event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: 'b'.repeat(2 * chunk) } }),
  ]
  const reader = READERS.codex
  const expected = reader.init({ sid: id })
  const parse = reader.lines(expected)
  for (const text of lines) {
    const buf = Buffer.from(text)
    parse(buf, 0, buf.length)
  }
  const sizes = []
  const linesOf = reader.lines
  t.mock.method(reader, 'lines', e => {
    const parse = linesOf(e)
    return Object.assign((buf, start, end) => {
      sizes.push(end - start)
      parse(buf, start, end)
    }, parse)
  })
  const entry = await read(t, lines.join('\n'))
  assert.equal(sizes.length, lines.length)
  assert.ok(sizes[3] <= 2048 && sizes[6] <= 2048)
  assert.equal(sizes[4], lines[4].length)
  assert.equal(sizes[5], lines[5].length)
  assert.ok(sizes[7] <= 2048)
  assert.equal(sizes[8], lines[8].length)
  for (const key of Object.keys(expected)) assert.deepEqual(entry[key], expected[key], key)
})

test('agent accounts share one sibling listing per discovery and rediscover new accounts', t => {
  const { dir } = fixture(t)
  const readdir = fs.readdirSync
  let scans = 0
  t.mock.method(fs, 'readdirSync', (folder, opts) => {
    if (folder === dir) scans++
    return readdir(folder, opts)
  })
  const discover = () => agentHomes({ root: dir, agents: ['claude', 'codex', 'gemini'], env: {} })
  assert.equal(discover().length, 1)
  assert.equal(scans, 1)
  fs.mkdirSync(path.join(dir, '.codex-second', 'sessions'), { recursive: true })
  assert.deepEqual(discover().map(h => h.label), ['main', 'second'])
  assert.equal(scans, 2)
})

test('an oversized plain output is booked only when its newline arrives, even across several reads', t => {
  const { dir } = fixture(t)
  const file = path.join(dir, 'raw.jsonl')
  const start = 1_800_000_000_000
  const first = JSON.stringify({ timestamp: new Date(start).toISOString(), type: 'session_meta', payload: { cwd: '/a' } }) + '\n'
  const output = JSON.stringify({
    timestamp: new Date(start + 1000).toISOString(), ordinal: 2, type: 'response_item',
    payload: { type: 'function_call_output', output: 'x'.repeat(chunk * 3) },
  })
  const next = JSON.stringify({
    timestamp: new Date(start + 2000).toISOString(), ordinal: 3, type: 'event_msg',
    payload: { type: 'user_message', message: 'hi' },
  })
  const partial = first + output
  const all = partial + '\n' + next + '\n'
  fs.writeFileSync(file, all)
  const entry = READERS.codex.init({ sid: id })
  const parse = READERS.codex.lines(entry)
  const lengths = []
  const onLine = Object.assign((buf, from, to) => {
    lengths.push(to - from)
    parse(buf, from, to)
  }, parse)
  const fd = fs.openSync(file, 'r')
  t.after(() => fs.closeSync(fd))
  const scratch = {}
  const position = readLines(fd, 0, partial.length, onLine, scratch)
  assert.equal(position, first.length)
  assert.equal(entry.lts, start)
  assert.equal(readLines(fd, position, all.length, onLine, scratch), all.length)
  assert.deepEqual(lengths, [first.length - 1, parse.headerBytes, next.length])
  assert.equal(entry.lts, start + 2000)
  assert.equal(Object.values(entry.days).reduce((a, b) => a + b.p, 0), 1)
})
