// Real readers and HTTP transport with synthetic homes. No application launches.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { collect } from '../plugin/lib/collect.mjs'
import { DESK_SOURCE } from '../plugin/lib/agents.mjs'
import { deskActions, refreshActivity, sameWork } from '../plugin/lib/dashboard-actions.mjs'
import { renderDashboard, startDashboard } from '../plugin/lib/dashboard.mjs'
import { dashboardCollector } from '../plugin/lib/dashboard-collector.mjs'
import { sessionDirsOf, watchOffice } from '../plugin/lib/dashboard-watch.mjs'
import { SID, assistant, enc, human, toolResult, toolUse, writeJson, writeLines } from './helpers/fake-claude.mjs'

const codex = '01a17487-0000-7000-8000-00000000c0de'
const antigravity = 'a9a9a9a9-0000-4000-8000-000000000001'
const passive = 'b0b0b0b0-0000-4000-8000-000000000001'
const append = (file, ...entries) => fs.appendFileSync(file, entries.map(entry => JSON.stringify(entry) + '\n').join(''))
const codexEvent = (type, fields = {}) => ({ timestamp: new Date().toISOString(), type: 'response_item', payload: { type, call_id: 'ask', ...fields } })
const agEvent = (type, tool_calls = []) => ({ type, created_at: new Date().toISOString(), tool_calls })
const agQuestion = agEvent('PLANNER_RESPONSE', [{ name: 'ask_question' }, { name: 'read_file' }])
const question = codexEvent('function_call', { name: 'request_user_input', arguments: '{}' })
const result = codexEvent('function_call_output', { output: 'yes' })
const keys = svg => [...svg.matchAll(/data-conversation="([\w-]{22})"/g)].map(m => m[1])

function office(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-actions-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const day = new Date().toISOString().slice(0, 10)
  const file = path.join(root, '.codex', 'sessions', ...day.split('-'), 'rollout-' + day + 'T00-00-00-' + codex + '.jsonl')
  const logs = (app, id) => path.join(root, '.gemini', app, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl')
  const ag = logs('antigravity', antigravity)
  const cli = logs('antigravity-cli', passive)
  for (const f of [file, ag, cli]) fs.mkdirSync(path.dirname(f), { recursive: true })
  append(file, { timestamp: new Date().toISOString(), type: 'session_meta', payload: { id: codex, cwd: root } },
    { timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'task_started' } })
  for (const f of [ag, cli]) append(f, agEvent('USER_INPUT'))
  const reads = []
  const read = options => {
    reads.push(options)
    return collect({ ...options, home: root, agents: ['codex', 'gemini'], git: false, novi: false, cacheDir: null })
  }
  return { file, ag, cli, read, reads }
}
const route = (url, name) => { const target = new URL(url);target.pathname = '/' + name;return target }

test('a disposable history reader preserves private agent and helper sources across IPC and a reopen', async t => {
  const { file, ag } = office(t)
  const home = file.split(path.sep + '.codex' + path.sep)[0]
  append(file, question)
  append(ag, agQuestion)
  const child = codex.slice(0, -1) + 'f'
  const log = file.replace(codex, child)
  append(log, { timestamp: new Date().toISOString(), type: 'session_meta', payload: { id: child, parent_thread_id: codex, agent_nickname: 'Euler' } })
  const reader = dashboardCollector()
  t.after(() => reader.close())
  const opts = { home, agents: ['codex', 'gemini'], cacheDir: path.join(home, 'cache'), git: false, novi: false, series: true }
  for (let i = 0; i < 2; i++) {
    const facts = await reader.read({ ...opts, view: 'all', deskSources: true })
    const desk = facts.live.desks.find(d => d[DESK_SOURCE]?.id === codex)
    assert.equal(desk[DESK_SOURCE].file, file)
    assert.equal(desk.interns[0][DESK_SOURCE].id, child)
    assert.equal(facts.live.desks.find(d => d[DESK_SOURCE]?.id === antigravity).state, 'asking')
    assert.equal(JSON.stringify(desk).includes(file), false)
    assert.equal(deskActions(() => {}).update(facts).filter(d => d.openable).length, 2)
    const month = await reader.read({ ...opts, view: 'month' })
    assert.ok(month.live.desks.every(d => !d[DESK_SOURCE]))
    reader.close()
  }
  const pending = reader.read(opts)
  reader.close()
  assert.deepEqual(await pending, { error: true })
})
const request = (url, key, more = {}) => fetch(route(url, 'conversation'), {
  method: 'POST', headers: { Origin: new URL(url).origin, 'Content-Type': 'application/json' },
  body: JSON.stringify({ key, ...more }),
})
async function subscribe(t, url) {
  const controller = new AbortController()
  t.after(() => controller.abort())
  const response = await fetch(route(url, 'attention'), { signal: controller.signal })
  assert.equal(response.status, 200)
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  return async () => {
    while (true) {
      const end = buffer.indexOf('\n\n')
      if (end < 0) {
        const { done, value } = await stream.read()
        assert.equal(done, false)
        buffer += value
        continue
      }
      const line = buffer.slice(0, end)
      buffer = buffer.slice(end + 2)
      if (line.startsWith('data:')) return JSON.parse(line.slice(5))
    }
  }
}

test('private targets survive layout changes, exclude CLI and disappear with the desk', async t => {
  const { file, read } = office(t)
  const opened = []
  const frame = { token: 'f'.repeat(32), lan: false }
  const app = await startDashboard({ collectFacts: read, frame, cacheMs: 0, opener: target => { opened.push(target);return 'opened' } })
  t.after(() => app.close())
  const snapshot = route(app.url, 'snapshot')
  const data = await (await fetch(snapshot)).json()
  assert.equal(keys(data.svg).length, 2)
  const rows = data.groups.flatMap(g => g.conversations)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.filter(d => d.key).map(d => d.key).sort(), keys(data.svg).sort())
  for (const id of [codex, antigravity, passive]) assert.ok(!JSON.stringify(data).includes(id))
  assert.match(data.svg, /Open in Codex/)
  assert.match(data.svg, /Open in Antigravity/)
  assert.ok(!JSON.stringify(await read({ deskSources: true })).includes('"id":"' + codex + '"'))
  for (const key of keys(data.svg)) assert.equal((await request(app.url, key)).status, 204)
  assert.deepEqual(opened.sort((a, b) => a.agent.localeCompare(b.agent)), [{ agent: 'antigravity', id: antigravity }, { agent: 'codex', id: codex }])
  const codexKey = keys(data.svg).find(key => data.svg.split('data-conversation="' + key + '"')[1].split('>')[0].includes('Codex'))
  const alt = new URL(snapshot)
  alt.searchParams.set('zoom', '1')
  alt.searchParams.set('quiet', '1')
  const compact = await (await fetch(alt)).json()
  assert.deepEqual(keys(compact.svg).sort(), keys(data.svg).sort())
  assert.deepEqual(compact.groups, data.groups)
  const post = route(app.url, 'conversation')
  assert.equal((await fetch(post)).status, 405)
  assert.equal((await fetch(post, { method: 'POST' })).status, 403)
  assert.equal((await fetch(post, { method: 'POST', headers: { Origin: 'https://example.org' } })).status, 403)
  assert.equal((await request(app.url, codexKey, { id: codex })).status, 400)
  assert.equal((await request(app.url, codex)).status, 400)
  assert.equal((await request(app.url, 'x'.repeat(22))).status, 410)
  const remote = new URL(app.framePath, app.url)
  assert.equal((await request(remote, codexKey)).status, 403)
  assert.equal((await fetch(route(remote, 'attention'))).status, 403)
  const frameData = await (await fetch(route(remote, 'snapshot'))).json()
  assert.deepEqual(keys(frameData.svg), [])
  assert.equal(frameData.groups, undefined)
  fs.unlinkSync(file)
  await (await fetch(snapshot)).json()
  assert.equal((await request(app.url, codexKey)).status, 410)
  assert.equal(opened.length, 2)
})

test('Antigravity descriptors link active helpers, including a hand, without changing the desk count', async t => {
  const { ag, read } = office(t)
  const child = 'a9a9a9a9-0000-4000-8000-000000000002'
  const log = ag.replace(antigravity, child)
  fs.mkdirSync(path.dirname(log), { recursive: true })
  append(log, agEvent('USER_INPUT'), agQuestion)
  const dir = path.join(path.dirname(ag), '..', 'subagents')
  fs.mkdirSync(dir)
  const descriptor = path.join(dir, child + '.json')
  fs.writeFileSync(descriptor, 'private descriptor contents')
  const quiet = await read({ deskSources: true, firstLight: true })
  assert.ok(quiet.live.desks.every(d => !d[DESK_SOURCE].parent))
  const targets = []
  // Keep the floor identical on purpose. Parentage can change independently.
  const app = await startDashboard({
    collectFacts: read, cacheMs: 0, opener(target) { targets.push(target);return 'opened' },
    renderer: async (_, { previous, collectFacts }) => {
      const facts = await collectFacts({})
      return previous || { facts, svg: '<svg/>', text: 'fixed' }
    },
  })
  t.after(() => app.close())
  const url = route(app.url, 'snapshot')
  const first = await (await fetch(url)).json()
  const rows = first.groups.flatMap(g => g.conversations)
  assert.equal(rows.length, 3)
  const parent = rows.find(d => d.agent === 'antigravity')
  assert.equal(parent.children.length, 1)
  const helper = parent.children[0]
  assert.equal(helper.depth, 1)
  assert.equal(helper.state, 'asking')
  assert.notEqual(helper.key, parent.key)
  assert.equal((await request(app.url, helper.key)).status, 204)
  assert.deepEqual(targets, [{ agent: 'antigravity', id: child }])
  for (const secret of [child, antigravity, dir, 'private descriptor']) assert.ok(!JSON.stringify(first).includes(secret))
  const check = () => fetch(url, { headers: { 'X-Office-Revision': first.revision } })
  assert.equal((await check()).status, 204)
  fs.unlinkSync(descriptor)
  const second = await (await check()).json()
  assert.notEqual(first.revision, second.revision)
  assert.equal(second.groups.flatMap(g => g.conversations).length, 4)
  assert.equal(second.groups[0].conversations[0].key, helper.key)
})

test('Codex helpers can open their own thread from the list and lose access when they leave', async t => {
  const { file, read } = office(t)
  const child = '01a17487-0000-7000-8000-00000000c0df'
  const log = file.replace(codex, child)
  append(log, { timestamp: new Date().toISOString(), type: 'session_meta', payload: { id: child, parent_thread_id: codex, agent_nickname: 'Euler' } })
  const opened = []
  const app = await startDashboard({ collectFacts: read, cacheMs: 0, opener(target) { opened.push(target);return 'opened' } })
  t.after(() => app.close())
  const snapshot = () => fetch(route(app.url, 'snapshot')).then(r => r.json())
  const first = await snapshot()
  const parent = first.groups.flatMap(g => g.conversations).find(d => d.agent === 'codex')
  assert.equal(parent.children[0].title, 'Euler')
  const { key } = parent.children[0]
  assert.notEqual(key, parent.key)
  assert.ok(!JSON.stringify(first).includes(child))
  assert.equal((await request(app.url, key)).status, 204)
  assert.deepEqual(opened, [{ agent: 'codex', id: child }])
  fs.unlinkSync(log)
  await snapshot()
  assert.equal((await request(app.url, key)).status, 410)
})

test('hidden tray reads only live data and follows changed hands without a single render', { timeout: 20000 }, async t => {
  const { file, ag, read, reads } = office(t)
  let changed, renders = 0
  const opened = []
  const app = await startDashboard({
    collectFacts: read, renderer: () => { renders++;throw Error() },
    watcher: ({ onChange }) => { changed = onChange;return { stop() {} } },
    opener: target => { opened.push(target);return 'opened' },
  })
  t.after(() => app.close())
  const next = await subscribe(t, app.url)
  assert.deepEqual(await next(), [])
  assert.equal(reads[0].firstLight, true)
  append(file, question, codexEvent('function_call', { name: 'exec_command', call_id: 'parallel' }))
  changed('others', [file])
  const [hand] = await next()
  assert.deepEqual(hand, { agent: 'codex', openable: true, key: hand.key })
  assert.match(hand.key, /^[\w-]{22}$/)
  assert.equal((await request(app.url, hand.key)).status, 204)
  assert.deepEqual(opened, [{ agent: 'codex', id: codex }])
  // The second identical set should not queue an event before Antigravity's question.
  changed('others', [file])
  append(ag, agQuestion)
  changed('others', [ag])
  const both = await next()
  assert.equal(both.length, 2)
  assert.ok(both.some(d => d.agent === 'antigravity'))
  append(ag, agEvent('CHECKPOINT'))
  append(file, result)
  changed('others', [file, ag])
  assert.deepEqual(await next(), [])
  assert.equal(reads.length, 1)
  assert.equal(renders, 0)
})

test('tray heartbeats resume at the last good offset and drop summaries for replaced or removed sessions', async t => {
  const { file, read } = office(t)
  const lightEntries = new Map()
  const heartbeat = () => read({ firstLight: true, deskSources: true, lightEntries })
  await heartbeat()
  const first = lightEntries.get(file)
  const before = first.off
  append(file, question)
  const next = await heartbeat()
  assert.equal(next.live.counts.waiting, 1)
  assert.equal(lightEntries.get(file), first)
  assert.ok(first.off > before)
  assert.equal(first.off, fs.statSync(file).size)
  fs.renameSync(file, file + '.old')
  append(file, { timestamp: new Date().toISOString(), type: 'session_meta', payload: { id: codex } })
  assert.equal((await heartbeat()).live.counts.waiting, 0)
  assert.notEqual(lightEntries.get(file), first)
  fs.unlinkSync(file)
  await heartbeat()
  assert.equal(lightEntries.has(file), false)
})

test('cold menu startup finds outstanding async questions beyond the tail and ignores helpers and old turns', async t => {
  const { file, read } = office(t)
  const lightEntries = new Map()
  const pulse = () => read({ firstLight: true, deskSources: true, lightEntries })
  const child = '01a17487-0000-7000-8000-00000000c0df'
  const log = file.replace(codex, child)
  const task = () => ({ timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'task_started' } })
  const big = codexEvent('function_call_output', { call_id: 'unrelated', output: 'x'.repeat(150000) })
  const padding = Array.from({ length: 5 }, () => codexEvent('reasoning'))
  append(log, { timestamp: new Date().toISOString(), type: 'session_meta', payload: { id: child, parent_thread_id: codex } },
    big, task(), question)
  append(file, big, task(), codexEvent('function_call', { name: 'request_user_input_async', arguments: '{}' }),
    codexEvent('function_call_output', { output: '{"accepted":true}' }), big, ...padding)
  const first = await pulse()
  assert.equal(first.live.counts.waiting, 1)
  assert.equal(first.live.desks.find(d => d.state === 'asking')[DESK_SOURCE].id, codex)
  assert.ok(!first.sources.watch.includes(log))
  assert.equal(lightEntries.get(file).off, fs.statSync(file).size)
  append(file, codexEvent('message', { role: 'user', content: [] }), big, ...padding)
  assert.equal((await pulse()).live.counts.waiting, 0)
  append(file, task(), big, ...padding)
  lightEntries.clear()
  assert.equal((await pulse()).live.counts.waiting, 0)
})

test('a session change refreshes tray discovery immediately without reading the historical cache', async t => {
  const { file, read } = office(t)
  const lightEntries = new Map()
  const pulse = freshSessions => read({ firstLight: true, deskSources: true, lightEntries, freshSessions })
  assert.equal((await pulse(false)).live.counts.waiting, 0)
  const id = '01a17487-0000-7000-8000-00000000c0df'
  append(file.replace(codex, id), { timestamp: new Date().toISOString(), type: 'session_meta', payload: { id } }, question)
  assert.equal((await pulse(true)).live.counts.waiting, 1)
  assert.equal((await pulse(false)).live.counts.waiting, 1)
})

test('tray and dashboard share the same scan, and a new desktop task bypasses the cached directory listing', { timeout: 20000 }, async t => {
  const { file, read, reads } = office(t)
  let changed
  const app = await startDashboard({
    collectFacts: read, opener: () => 'opened', cacheMs: 60000,
    watcher: ({ onChange }) => { changed = onChange;return { stop() {} } },
  })
  t.after(() => app.close())
  const snapshot = async () => (await fetch(route(app.url, 'snapshot'))).json()
  const initial = await snapshot()
  const next = await subscribe(t, app.url)
  assert.deepEqual(await next(), [])
  append(file, question)
  changed('others', [file])
  const [waiting] = await next()
  assert.ok(keys(initial.svg).includes(waiting.key))
  const updated = await snapshot()
  assert.notEqual(initial.revision, updated.revision)
  assert.equal(reads.length, 1)
  changed('sessions')
  await snapshot()
  assert.equal(reads.length, 2)
  assert.equal(reads[1].freshSessions, true)
})

test('a changed desk adjusts counts without mutating the previous snapshot or trusting a replacement', async t => {
  const { file, read } = office(t)
  const facts = await read({ deskSources: true })
  // Display paths are not unique once they have been redacted.
  for (const project of facts.projects) project.path = '[redacted]'
  assert.ok(!JSON.stringify(facts).includes('projectIndex'))
  assert.equal(facts.live.counts.waiting, 0)
  append(file, question)
  const updated = refreshActivity(facts, [file])
  assert.equal(updated.live.counts.waiting, 1)
  assert.equal(facts.live.counts.waiting, 0)
  assert.equal(updated.live.desks.find(d => d.agent === 'codex').state, 'asking')
  assert.equal(updated.projects.reduce((n, p) => p.live.waiting + n, 0), 1)
  assert.equal(refreshActivity(facts, [file + 'x']), null)
  fs.renameSync(file, file + '.old')
  fs.copyFileSync(file + '.old', file)
  assert.equal(refreshActivity(updated, [file]), null)
})

test('a busy Claude transcript raises and clears a hand without changing earlier counts or trusting a replacement', async t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-claude-'))
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }))
  const claudeDir = path.join(cwd, '.claude')
  const file = path.join(claudeDir, 'projects', enc(cwd), SID.G + '.jsonl')
  const now = Date.now()
  const iso = new Date(now).toISOString()
  writeJson(path.join(claudeDir, 'sessions', process.pid + '.json'), {
    pid: process.pid, sessionId: SID.G, cwd, status: 'busy', startedAt: now - 60_000, updatedAt: now,
  })
  writeLines(file, [human(iso, 'choose', cwd)])
  const facts = await collect({ claudeDir, now, deskSources: true, git: false, novi: false, cacheDir: null })
  const counts = ({ live, projects }) => [live.desks[0].state, live.counts.busy, live.counts.waiting,
    projects[0].live.busy, projects[0].live.waiting]
  const busy = ['working', 1, 0, 1, 0], waiting = ['asking', 0, 1, 0, 1]
  assert.deepEqual(counts(facts), busy)
  append(file, assistant(iso, cwd, { blocks: [toolUse('q', 'AskUserQuestion', { questions: [{ header: 'Pick one' }] })] }))
  const asking = refreshActivity(facts, [file], now)
  assert.deepEqual(counts(asking), waiting)
  append(file, toolResult(iso, 'q', cwd))
  const answered = refreshActivity(asking, [file], now)
  assert.deepEqual(counts(answered), busy)
  assert.deepEqual(counts(asking), waiting)
  assert.deepEqual(counts(facts), busy)
  fs.renameSync(file, file + '.old')
  fs.copyFileSync(file + '.old', file)
  append(file, human(iso, 'replacement', cwd))
  assert.equal(refreshActivity(answered, [file], now), null)
})

test('a working desk changing tools skips SVG comparison while an input request must repaint', async t => {
  const { file, read } = office(t)
  const facts = await read({ deskSources: true })
  const now = Date.parse(facts.now.iso)
  append(file, codexEvent('function_call', { name: 'exec_command', call_id: 'tool' }))
  const update = refreshActivity(facts, [file], now)
  assert.equal(sameWork(facts, update), true)
  const previous = { facts, at: now, plain: 'no comparison needed' }
  const result = await renderDashboard({ view: 'live' }, {
    previous, now, collectFacts: async () => update, conversation: () => assert.fail('redrawing a tool-only change'),
  })
  assert.equal(result, previous)
  append(file, question)
  const hand = refreshActivity(update, [file], now)
  assert.equal(sameWork(update, hand), false)
  assert.equal(sameWork(facts, hand), false)
})

test('only a confirmed native open succeeds and simultaneous requests are suppressed', async () => {
  let finish
  const actions = deskActions(() => new Promise(resolve => { finish = resolve }))
  const desk = { [DESK_SOURCE]: { agent: 'codex', id: codex } }
  actions.update({ live: { desks: [desk] } })
  const { key } = actions.conversation(desk)
  const open = actions.open(key)
  assert.equal(await actions.open(key), 429)
  finish('opened')
  assert.equal(await open, 204)
  for (const [result, status] of [['accessibility', 403], ['unavailable', 409], [undefined, 502]]) {
    const attempt = actions.open(key)
    finish(result)
    assert.equal(await attempt, status)
  }
})

test('the shared watcher tells a new desktop session from an append in an existing file', { timeout: 10000 }, async t => {
  const { read, file } = office(t)
  const facts = await read({})
  const dirs = sessionDirsOf(facts, new Date(2026, 10, 7))
  assert.ok(dirs.some(p => p.endsWith(path.join('sessions', '2026', '11', '07'))))
  assert.ok(dirs.some(p => p.endsWith(path.join('antigravity', 'brain'))))
  let n = 0
  const steps = []
  await new Promise(resolve => {
    const watcher = watchOffice({
      lookMs: 1, othersGapMs: 0, sources: () => ({ others: [file, 'unchanged'] }),
      look: async () => ({ state: '', noise: '', others: ++n === 1 ? '1,1' : '2,1', sessions: n < 3 ? 'a' : 'b' }),
      onChange: (why, files) => {
        steps.push([why, files])
        if (steps.length === 2) { watcher.stop();resolve() }
      },
    })
    t.after(() => watcher.stop())
  })
  assert.deepEqual(steps, [['others', [file]], ['sessions', undefined]])
})

test('Codex accepting an async question is not a user answer, even across a large parallel tool result', async t => {
  const { file, read } = office(t)
  const before = await read({ deskSources: true })
  append(file, codexEvent('function_call', { name: 'request_user_input_async', arguments: '{}' }),
    codexEvent('function_call_output', { output: '{"accepted":true}' }),
    codexEvent('function_call', { name: 'exec_command', call_id: 'parallel' }))
  const asking = refreshActivity(before, [file])
  assert.equal(asking.live.counts.waiting, 1)
  append(file, codexEvent('function_call_output', { call_id: 'parallel', output: 'a'.repeat(75000) }),
    ...Array.from({ length: 4 }, () => codexEvent('reasoning')))
  const later = refreshActivity(asking, [file])
  assert.equal(later.live.counts.waiting, 1)
  assert.equal((await read({})).live.counts.waiting, 1)
  append(file, codexEvent('message', { role: 'user', content: [{ type: 'input_text', text: 'answer' }] }))
  assert.equal(refreshActivity(later, [file]).live.counts.waiting, 0)
  assert.equal((await read({})).live.counts.waiting, 0)
})

test('client-rendered Live keeps distinct actions and groups for equal display IDs across accounts', async t => {
  const { read } = office(t)
  const opened = []
  let now = new Date().setMinutes(11, 0, 0)
  let state = 'working'
  const sample = await read({ deskSources: true })
  const desk = sample.live.desks.find(d => d[DESK_SOURCE]?.id === codex)
  const app = await startDashboard({
    watcher: null, preferenceFile: null, cacheMs: 0,
    opener: target => { opened.push(target);return 'opened' },
    collectFacts: () => {
      const iso = new Date(now).toISOString()
      const desks = ['personal', 'work'].map((account, i) => ({
        ...desk, account, state: i ? state : 'working',
        [DESK_SOURCE]: { ...desk[DESK_SOURCE], id: codex + i, home: '/private/' + account },
      }))
      return { ...sample, now: { ...sample.now, iso }, generated_at: iso, range: { ...sample.range, to: iso }, live: { ...sample.live, desks } }
    },
  })
  t.after(() => app.close())
  const url = route(app.url, 'facts')
  const first = await fetch(url)
  const revision = first.headers.get('x-office-revision')
  const data = await first.json()
  const handles = data.live.desks.map(d => d.conversation.key)
  assert.equal(new Set(handles).size, 2)
  assert.deepEqual(new Set(data.groups.flatMap(g => g.conversations.map(row => row.key))), new Set(handles))
  assert.doesNotMatch(JSON.stringify(data), /\/private\/|project_path|01a17487-0000-7000-8000-/)
  for (const key of handles) assert.equal((await request(app.url, key)).status, 204)
  assert.deepEqual(opened.map(target => target.id), [codex + '0', codex + '1'])
  const conditional = () => fetch(url, { headers: { 'X-Office-Revision': revision } })
  now += 5000
  assert.equal((await conditional()).status, 204, 'the scan time alone does not remount the floor')
  state = 'asking'
  const next = await conditional()
  assert.equal(next.status, 200)
  const [firstRow] = (await next.json()).groups[0].conversations
  assert.equal(firstRow.state, 'asking')
  assert.equal(firstRow.key, handles[1])
  url.searchParams.set('view', 'week')
  const week = await (await fetch(url)).json()
  assert.equal(week.groups, undefined)
  assert.ok(week.live.desks.every(d => !d.conversation))
})

test('a fresh snapshot reused by /facts carries the same interactive desks', async t => {
  const { read, reads } = office(t)
  const app = await startDashboard({ collectFacts: read, opener: () => 'opened', watcher: null, preferenceFile: null })
  t.after(() => app.close())
  const first = await (await fetch(route(app.url, 'snapshot'))).json()
  const response = await fetch(route(app.url, 'facts'))
  const facts = await response.json()
  assert.equal(reads.length, 1)
  assert.equal(response.headers.get('x-office-revision'), first.revision)
  assert.deepEqual(facts.groups, first.groups)
  const targets = facts.live.desks.map(d => d.conversation?.key).filter(Boolean)
  assert.equal(targets.length, 2)
  assert.deepEqual(new Set(targets), new Set(keys(first.svg)))
})

test('only cold Live can request a first floor, then the full history replaces it with stable actions', async t => {
  const { file } = office(t)
  const root = file.split(path.sep + '.codex' + path.sep)[0]
  const cache = path.join(root, 'cache')
  const previous = process.env
  process.env = { ...previous, THEOFFICE_HOME: root, THEOFFICE_CLAUDE_DIR: path.join(root, '.claude'),
    THEOFFICE_CACHE_DIR: cache, THEOFFICE_AGENTS: 'codex', THEOFFICE_NO_GIT: '1', THEOFFICE_NO_NOVI: '1' }
  t.after(() => { process.env = previous })
  const start = () => startDashboard({ watcher: null, preferenceFile: null, opener: () => 'opened' })
  const app = await start()
  t.after(() => app.close())
  const preview = { headers: { 'X-Office-Preview': '1' } }
  const first = await (await fetch(route(app.url, 'snapshot'), preview)).json()
  assert.equal(first.first_light, true)
  assert.equal(keys(first.svg).length, 1)
  assert.equal(first.groups[0].conversations[0].key, keys(first.svg)[0])
  assert.ok(!fs.existsSync(path.join(cache, 'cache-v1.json')))
  const full = await (await fetch(route(app.url, 'facts'))).json()
  assert.equal(full.first_light, undefined)
  assert.equal(full.live.desks[0].conversation.key, keys(first.svg)[0])
  assert.ok(full.totals.sessions > 0)
  assert.ok(fs.existsSync(path.join(cache, 'cache-v1.json')))
  await app.close()
  const warm = await start()
  t.after(() => warm.close())
  assert.equal((await (await fetch(route(warm.url, 'snapshot'), preview)).json()).first_light, undefined)
})
