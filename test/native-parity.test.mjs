import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { collect } from '../plugin/lib/collect.mjs'
import { buildFakeClaude, cleanup, FROZEN, SID } from './helpers/fake-claude.mjs'

const daemonBin = fileURLToPath(new URL('../plugin/bin/office-daemon', import.meta.url))
const built = { skip: !fs.existsSync(daemonBin) && 'build office-daemon first' }

function makeFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-parity-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cache = path.join(root, 'cache')
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 })
  const now = Date.now()
  const iso = new Date(now).toISOString()

  // 1. Claude asking session with secret text that must be redacted identically
  const claudeSess = path.join(root, '.claude', 'sessions')
  const repo = path.join(root, 'proj-alpha')
  const claudeProj = path.join(root, '.claude', 'projects', repo.replaceAll('/', '-'))
  fs.mkdirSync(claudeSess, { recursive: true })
  fs.mkdirSync(claudeProj, { recursive: true })
  fs.mkdirSync(repo, { recursive: true })
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo, env: gitEnv }).status, 0)
  fs.writeFileSync(path.join(repo, 'index.js'), 'export const ok = 1\n')
  assert.equal(spawnSync('git', ['add', 'index.js'], { cwd: repo, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['commit', '-q', '-m', 'Add parity fixture'], { cwd: repo, env: gitEnv }).status, 0)

  const claudeSid = '11111111-1111-1111-1111-111111111111'
  fs.writeFileSync(path.join(claudeSess, `${process.pid}.json`), JSON.stringify({
    pid: process.pid,
    sessionId: claudeSid,
    cwd: repo,
    status: 'waiting',
    name: 'Audit sk-proj-SUPERSECRETKEY1234567890',
    waitingFor: 'Approve ghp_1234567890abcdefghij12345',
    startedAt: now - 120_000,
    updatedAt: now,
  }))
  fs.writeFileSync(path.join(claudeProj, `${claudeSid}.jsonl`), [
    JSON.stringify({ type: 'user', timestamp: iso, cwd: repo, message: { content: 'hi' } }),
    JSON.stringify({ type: 'assistant', timestamp: iso, cwd: repo, message: { model: 'claude-sonnet-4', content: [{ type: 'tool_use', id: 'tu1', name: 'AskUserQuestion', input: { questions: [{ header: 'confirm Bearer secret9999' }] } }] } }),
  ].join('\n') + '\n')

  // 2. Codex working rollout
  const d = new Date(now)
  const codexDir = path.join(root, '.codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'))
  fs.mkdirSync(codexDir, { recursive: true })
  const codexSid = '01a17000-0000-7000-8000-000000000001'
  fs.writeFileSync(path.join(codexDir, `rollout-2026-12-30T00-00-00-${codexSid}.jsonl`), [
    JSON.stringify({ timestamp: iso, type: 'session_meta', payload: { cwd: path.join(root, 'proj-beta') } }),
    JSON.stringify({ timestamp: iso, type: 'event_msg', payload: { type: 'task_started' } }),
    JSON.stringify({ timestamp: iso, type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: { command: 'cargo test' } } }),
  ].join('\n') + '\n')

  // 3. Gemini / Antigravity working
  const agLog = path.join(root, '.gemini', 'antigravity', 'brain', '22222222-2222-2222-2222-222222222222', '.system_generated', 'logs')
  fs.mkdirSync(agLog, { recursive: true })
  fs.writeFileSync(path.join(agLog, 'transcript.jsonl'), [
    JSON.stringify({ type: 'USER_INPUT', created_at: iso, source: 'USER_EXPLICIT', content: 'run' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso, status: 'RUNNING', tool_calls: [{ name: 'run_command', args: { toolSummary: 'Parity check' } }] }),
  ].join('\n') + '\n')

  // 4. Cursor working
  const curDir = path.join(root, '.cursor', 'projects', 'Users-test-cur', 'agent-transcripts')
  fs.mkdirSync(curDir, { recursive: true })
  fs.writeFileSync(path.join(curDir, 'cur1.jsonl'), JSON.stringify({
    role: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/Users/test/cur/a.rs' } }] },
  }) + '\n')

  // 5. Kimi working
  const kimiDir = path.join(root, '.kimi-code', 'sessions', 'proj_abc', 'ks1')
  fs.mkdirSync(kimiDir, { recursive: true })
  fs.writeFileSync(path.join(kimiDir, 'wire.jsonl'), JSON.stringify({
    type: 'turn.prompt',
    time: now,
    input: 'hello',
  }) + '\n')

  // 6. Grok working
  const grokDir = path.join(root, '.grok', 'sessions', '%2FUsers%2Ftest%2Fgrok', 'gs1')
  fs.mkdirSync(grokDir, { recursive: true })
  fs.writeFileSync(path.join(grokDir, 'updates.jsonl'), JSON.stringify({
    timestamp: iso,
    update: { sessionUpdate: 'tool_call', kind: 'edit', toolCallId: 'g1', title: 'edit file' },
  }) + '\n')

  // Populate a JS cache-v1.json checkpoint for fallback parity testing (no sqlite file)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const prevDayDate = new Date(now - 86_400_000)
  const prevDay = `${prevDayDate.getFullYear()}-${String(prevDayDate.getMonth() + 1).padStart(2, '0')}-${String(prevDayDate.getDate()).padStart(2, '0')}`
  fs.writeFileSync(path.join(cache, 'cache-v1.json'), JSON.stringify({
    v: 1,
    tz: 'UTC',
    files: {
      'claude:hist1': {
        kind: 'main',
        sid: 'hist1',
        ag: 'claude',
        cwds: { [repo]: 3 },
        models: { 'claude-sonnet-4': 2 },
        days: {
          [day]: { a: 600_000, p: 4, t: 9, k: { coding: 5, testing: 4 }, e: ['/a.js', '/b.js'], i: 1200, o: 300, h: { 10: 600_000 } },
          [prevDay]: { a: 300_000, p: 2, t: 3, k: { reading: 3 }, e: ['/c.js'], i: 500, o: 100, h: { 9: 300_000 } },
        },
      },
    },
  }))

  const env = {
    HOME: root,
    PATH: process.env.PATH,
    THEOFFICE_HOME: root,
    THEOFFICE_CACHE_DIR: cache,
    THEOFFICE_NO_OPEN: '1',
    THEOFFICE_NO_GIT: '1',
    THEOFFICE_NO_NOVI: '1',
  }
  return { root, cache, env, repo, now }
}

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', c => { body += c })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }))
    }).on('error', reject)
  })
}

async function startDaemon(t, env, shared = false) {
  const child = spawn(daemonBin, ['--port', '0', shared ? '--shared' : '--no-ready-file'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM') })
  const url = await new Promise((resolve, reject) => {
    let out = '', err = ''
    const timer = setTimeout(() => reject(new Error(`daemon timed out: ${err}`)), 5000)
    child.stderr.on('data', c => { err += c })
    child.stdout.on('data', c => { out += c; if (out.includes('\n')) { clearTimeout(timer); resolve(out.split('\n')[0].trim()) } })
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`daemon exited ${code}: ${err}`)) })
  })
  return url
}

test('office-core facts matches JS collect.mjs across views, pagination, agents, and redaction', built, async t => {
  const { root, cache, env, now } = makeFixture(t)
  const url = await startDaemon(t, env)
  const route = (p, params = {}) => {
    const u = new URL(url)
    u.pathname = p
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v))
    return u.href
  }

  // Test range & pagination parity across live/today/week/month/work/timelapse and back=0,1,2
  const cases = [
    { view: 'live', back: 0 },
    { view: 'today', back: 0 },
    { view: 'today', back: 1 },
    { view: 'today', back: 2 },
    { view: 'week', back: 0 },
    { view: 'week', back: 1 },
    { view: 'week', back: 2 },
    { view: 'month', back: 0 },
    { view: 'month', back: 1 },
    { view: 'month', back: 2 },
    { view: 'work', back: 0 },
    { view: 'timelapse', back: 0, range: 'week' },
  ]
  for (const c of cases) {
    const js = await collect({
      view: c.view === 'live' ? 'all' : c.view,
      back: c.back,
      range: c.range,
      timeline: c.view === 'timelapse',
      home: root,
      cacheDir: cache,
      now,
      novi: false, git: false,
      resetCache: false,
    })
    const rsRes = await get(route('/facts', { view: c.view, back: c.back, ...(c.range ? { range: c.range } : {}) }))
    assert.equal(rsRes.status, 200, `${c.view} back=${c.back}`)
    assert.doesNotMatch(rsRes.body, /SUPERSECRET|ghp_12345|Bearer secret9999/, `secret leak in ${c.view}`)
    const rs = JSON.parse(rsRes.body)

    assert.equal(rs.spec, js.spec)
    assert.deepEqual(Object.keys(rs).sort(), Object.keys(js).sort(), `top-level keys ${c.view} back=${c.back}`)
    assert.equal(rs.range.kind, js.range.kind, `range.kind ${c.view} back=${c.back}`)
    assert.deepEqual(rs.range.days, js.range.days, `range.days ${c.view} back=${c.back}`)
    assert.equal(rs.range.label, js.range.label, `range.label ${c.view} back=${c.back}`)
    assert.equal(rs.now.local_date, js.now.local_date)

    // Compare live agent set & counts
    const rsAgents = new Set(rs.live.desks.map(d => d.agent))
    const jsAgents = new Set(js.live.desks.map(d => d.agent))
    assert.deepEqual([...rsAgents].sort(), [...jsAgents].sort(), `agents ${c.view} back=${c.back}`)
    assert.equal(rs.live.counts.desks, js.live.counts.desks, `desks ${c.view}`)
    assert.equal(rs.live.counts.waiting, js.live.counts.waiting, `waiting ${c.view}`)

    if (c.view === 'timelapse') {
      assert.equal(rs.timeline.kind, js.timeline.kind)
      assert.equal(rs.timeline.slot_min, js.timeline.slot_min)
      assert.equal(rs.timeline.per_day, js.timeline.per_day)
      assert.equal(rs.timeline.slots, js.timeline.slots)
      assert.deepEqual(rs.timeline.days, js.timeline.days)
      assert.deepEqual(rs.timeline.desks, js.timeline.desks, 'newly active desks have no historical work yet')
    }
  }

  // Verify cache-v1.json fallback populates totals when history-v1.sqlite is absent.
  // (Write after JS collect(), which prunes synthetic entries without backing files on disk.)
  const fbCache = path.join(root, 'cache-fallback')
  fs.mkdirSync(fbCache, { recursive: true, mode: 0o700 })
  const d = new Date(now)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const prevDayDate = new Date(now - 86_400_000)
  const prevDay = `${prevDayDate.getFullYear()}-${String(prevDayDate.getMonth() + 1).padStart(2, '0')}-${String(prevDayDate.getDate()).padStart(2, '0')}`
  fs.writeFileSync(path.join(fbCache, 'cache-v1.json'), JSON.stringify({
    v: 1,
    tz: 'UTC',
    files: {
      'claude:hist1': {
        kind: 'main',
        sid: 'hist1',
        ag: 'claude',
        cwds: { [path.join(root, 'proj-alpha')]: 3 },
        models: { 'claude-sonnet-4': 2 },
        days: {
          [day]: { a: 600_000, p: 4, t: 9, k: { coding: 5, testing: 4 }, e: ['/a.js', '/b.js'], i: 1200, o: 300, h: { 10: 600_000 } },
          [prevDay]: { a: 300_000, p: 2, t: 3, k: { reading: 3 }, e: ['/c.js'], i: 500, o: 100, h: { 9: 300_000 } },
        },
      },
    },
  }))
  const fbUrl = await startDaemon(t, { ...env, THEOFFICE_CACHE_DIR: fbCache })
  const fbU = new URL(fbUrl)
  fbU.pathname = '/facts'
  fbU.searchParams.set('view', 'week')
  const weekRs = JSON.parse((await get(fbU.href)).body)
  assert.ok(weekRs.totals.prompts >= 6, `expected cache-v1.json fallback prompts >= 6, got ${weekRs.totals.prompts}`)
  assert.ok(weekRs.totals.agent_minutes >= 15, `expected cache-v1.json fallback agent_minutes >= 15, got ${weekRs.totals.agent_minutes}`)
})

test('native replay reads real sessions, helpers, meetings and commits on cold and warm starts', built, async t => {
  const fx = buildFakeClaude()
  t.after(() => cleanup(fx.root))
  // Match timeline.test.mjs, including the autumn clock change and a session
  // working yesterday that no longer has a live desk.
  const env = {
    HOME: fx.root, THEOFFICE_HOME: fx.root, THEOFFICE_CLAUDE_DIR: fx.claudeDir, THEOFFICE_CACHE_DIR: fx.cacheDir,
    THEOFFICE_AGENTS: 'claude', THEOFFICE_NOW: FROZEN, THEOFFICE_SKIP_PID_CHECK: '1',
    THEOFFICE_NODE: process.execPath, PATH: '/usr/bin:/bin', TZ: 'Europe/Paris',
  }
  const previousZone = process.env.TZ
  process.env.TZ = env.TZ
  t.after(() => {
    if (previousZone === undefined) delete process.env.TZ
    else process.env.TZ = previousZone
  })
  const expected = {}
  for (const range of ['yesterday', 'week', 'month']) {
    const js = await collect({ view: 'all', range, timeline: true, claudeDir: fx.claudeDir, now: FROZEN, cacheDir: null, novi: false })
    expected[range] = js.timeline
  }
  assert.equal(expected.yesterday.desks.length, 1)
  assert.deepEqual(expected.yesterday.desks[0].runs, [[94, 95]])
  assert.ok(expected.week.desks.some(d => d.interns) && expected.week.meetings.length && expected.week.commits.length)
  for (const pass of ['cold', 'warm']) {
    const url = await startDaemon(t, env, pass === 'warm')
    for (const range of ['yesterday', 'week', 'month']) {
      const target = new URL(url)
      target.pathname = '/facts'
      target.searchParams.set('view', 'timelapse')
      target.searchParams.set('range', range)
      const [a, b] = await Promise.all([get(target), fetch(target)])
      assert.equal(a.status, 200, pass + ' ' + range)
      assert.equal(b.status, 200)
      const revision = a.headers['x-office-revision']
      assert.equal(b.headers.get('x-office-revision'), revision)
      assert.equal(await b.text(), a.body)
      const facts = JSON.parse(a.body)
      assert.deepEqual(facts.timeline, expected[range], pass + ' ' + range)
      assert.ok(!a.body.includes(fx.root) && !a.body.includes(SID.D))
      assert.equal((await fetch(target, { headers: { 'X-Office-Revision': revision } })).status, 204)
    }
  }
})

test('unavailable replay reader leaves Live usable without synthesizing a timeline', built, async t => {
  const { root, env } = makeFixture(t)
  const url = await startDaemon(t, { ...env, THEOFFICE_NODE: '', PATH: root })
  const target = new URL(url)
  target.pathname = '/facts'
  target.searchParams.set('view', 'timelapse')
  const failed = await get(target)
  assert.equal(failed.status, 503)
  assert.ok(!failed.body.includes(root))
  target.searchParams.set('view', 'live')
  const live = await get(target)
  assert.equal(live.status, 200)
  assert.ok(JSON.parse(live.body).live.desks.length)
})
