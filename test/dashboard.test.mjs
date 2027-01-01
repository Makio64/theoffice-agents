import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { ACTIONS_VERSION, PAGE_MODULES, recapBuild, startDashboard, renderDashboard } from '../plugin/lib/dashboard.mjs'
import { monthStats } from '../plugin/lib/month-stats.mjs'
import { addressFor, dashboardArgs, detachDashboard, readyFile, recapReadyFile, runningDashboard } from '../plugin/scripts/dashboard.mjs'
import { SAMPLE, clone, emptyFacts, monthFacts, timelapseFacts } from './helpers/facts.mjs'
import { fileURLToPath } from 'node:url'
import { permits } from './helpers/permits.mjs'

const drawing = (view = 'live') => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${view}</text></svg>`, text: `${view} text`, label: 'This week', status: 'Office empty', generatedAt: '2026-11-05T00:00:00Z' })
function endpoint(url, query = {}) {
  const target = new URL(url)
  target.pathname = '/snapshot'
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, String(value))
  return target
}
async function rawRequest(url, { host, origin, method = 'GET', requestPath } = {}) {
  const target = new URL(url)
  return new Promise((resolve, reject) => {
    const req = http.request(target, { method, path: requestPath ?? `${target.pathname}${target.search}`, headers: { ...(host ? { Host: host } : {}), ...(origin ? { Origin: origin } : {}) } }, (res) => {
      let body = ''
      res.setEncoding('utf8').on('data', (chunk) => { body += chunk }).on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }))
    })
    req.on('error', reject).end()
  })
}

test('the capability URL serves the dashboard and existing renderer outputs, with no external assets', async (t) => {
  const seen = []
  const app = await startDashboard({ renderer: async (selection) => { seen.push(selection);return drawing(selection.view) } })
  t.after(() => app.close())
  const page = await fetch(app.url)
  assert.equal(page.status, 200)
  const html = await page.text()
  assert.match(html, /What they did/)
  assert.match(html, /Timelapse/)
  assert.match(html, /import\('\/lib\/'\+name\)/, 'the console is drawn by the pane\'s own modules, served here')
  assert.match(html, /Stop server/)
  assert.doesNotMatch(html, /<(?:script|link|img)\b[^>]*(?:src|href)=/)
  const script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)[1]
  assert.doesNotThrow(() => new vm.Script(script))
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/)
  assert.match(page.headers.get('content-security-policy'), /script-src 'nonce-[\w-]+' 'self';/)
  assert.doesNotMatch(page.headers.get('content-security-policy'), /frame-ancestors/)
  assert.equal(page.headers.get('x-frame-options'), null, 'the editor may embed this capability URL')
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(page.headers.get('access-control-allow-origin'), null)
  assert.equal(page.headers.get('cache-control'), 'no-store')
  const { revision, ...snapshot } = await (await fetch(endpoint(app.url, { view: 'today', back: 2 }))).json()
  assert.match(revision, /^[\w-]{16}$/)
  assert.deepEqual(snapshot, drawing('today'))
  assert.deepEqual(seen, [{ view: 'today', range: 'week', back: 2 }])
})

test('foreign origins, rebinding hosts, missing tokens, mutations and arbitrary queries are rejected before rendering', async (t) => {
  let calls = 0
  const app = await startDashboard({ renderer: async () => { calls++;return drawing() } })
  t.after(() => app.close())
  const target = endpoint(app.url)
  assert.equal((await rawRequest(target, { host: 'attacker.invalid' })).status, 403)
  assert.equal((await rawRequest(target, { origin: 'https://attacker.invalid' })).status, 403)
  assert.equal((await rawRequest(target, { requestPath: `http://attacker.invalid${target.pathname}${target.search}` })).status, 403)
  assert.equal((await fetch(new URL('/snapshot', app.url))).status, 403)
  assert.equal((await fetch(endpoint(app.url, { token: 'wrong' }))).status, 403)
  assert.equal((await rawRequest(target, { method: 'POST' })).status, 405)
  for (const query of [{ file: '/etc/passwd' }, { command: 'echo bad' }, { view: '../week' }, { view: 'unknown' }, { range: 'today' }, { back: '-1' }, { back: 'NaN' }, { back: '9999999' }, { back: '1;pwd' }, { view: 'live', back: 1 }]) {
    assert.equal((await fetch(endpoint(app.url, query))).status, 400, JSON.stringify(query))
  }
  const duplicate = endpoint(app.url);duplicate.searchParams.append('view', 'week');duplicate.searchParams.append('view', 'today')
  assert.equal((await fetch(duplicate)).status, 400)
  assert.equal((await fetch(new URL(`/unknown?${target.searchParams}`, app.url))).status, 404)
  assert.equal(calls, 0)
  assert.equal((await rawRequest(app.url, { method: 'HEAD' })).body, '')
})

test('concurrent requests share one render and different tabs never run collectors together', async (t) => {
  let release
  let announce
  const started = new Promise((resolve) => { announce = resolve })
  const gate = new Promise((resolve) => { release = resolve })
  let active = 0
  let maximum = 0
  const calls = []
  const app = await startDashboard({ renderer: async ({ view }) => {
    active++;maximum = Math.max(maximum, active);calls.push(view)
    if (view === 'live') { announce();await gate }
    active--;return drawing(view)
  } })
  t.after(() => app.close())
  const first = fetch(endpoint(app.url))
  await started
  const duplicate = fetch(endpoint(app.url))
  const other = fetch(endpoint(app.url, { view: 'month', back: 1 }))
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.deepEqual(calls, ['live'])
  release()
  const responses = await Promise.all([first, duplicate, other])
  for (const response of responses) assert.equal(response.status, 200)
  await Promise.all(responses.map((response) => response.json()))
  assert.equal(maximum, 1)
  assert.deepEqual(calls, ['live', 'month'])
  await (await fetch(endpoint(app.url))).json()
  assert.deepEqual(calls, ['live', 'month'], 'fresh snapshots are shared')
})

test('cached snapshots serialize once and gzip preserves the public drawing without caching private facts', async t => {
  let serializations = 0
  const data = { ...drawing(), svg: `<svg>${'<path d="M0 0h10v10z"/>'.repeat(1000)}</svg>`, facts: { secret: '/private/session' }, metadata: { toJSON() { serializations++;return 'same revision' } } }
  const app = await startDashboard({ renderer: async () => data })
  t.after(() => app.close())
  const target = endpoint(app.url)
  const plain = await (await fetch(target, { headers: { 'Accept-Encoding': 'identity' } })).json()
  const compressed = await new Promise((resolve, reject) => {
    const req = http.get(target, { headers: { 'Accept-Encoding': 'gzip' } }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk)).on('end', () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject)
  })
  assert.equal(serializations, 1, 'the fresh revision shares its serialized response across readers')
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.equal(compressed.headers['cache-control'], 'no-store')
  assert.equal(compressed.headers.etag, undefined)
  assert.deepEqual(JSON.parse(gunzipSync(compressed.body).toString()), plain)
  assert.equal(plain.svg, data.svg)
  assert.equal(plain.facts, undefined)
  assert.doesNotMatch(gunzipSync(compressed.body).toString(), /private\/session/)
})

test('a failed render returns a generic error and the next request can recover', async (t) => {
  let calls = 0
  const app = await startDashboard({ cacheMs: 0, renderer: async () => {
    if (++calls === 2) throw new Error('private session title and /private/path')
    return drawing()
  } })
  t.after(() => app.close())
  assert.equal((await fetch(endpoint(app.url))).status, 200)
  const failure = await fetch(endpoint(app.url))
  assert.equal(failure.status, 503)
  assert.doesNotMatch(await failure.text(), /private/)
  assert.equal((await fetch(endpoint(app.url))).status, 200)
})

test('all six views reuse the office renderers without collecting real machine activity', async () => {
  for (const view of ['live', 'today', 'week', 'month', 'work', 'timelapse']) {
    const options = []
    const result = await renderDashboard({ view, range: 'yesterday', back: 0 }, { collectFacts: async (opts) => { options.push(opts);return emptyFacts() } })
    assert.match(result.svg, /^<svg /, view)
    assert.equal(typeof result.text, 'string')
    assert.ok(result.text.length > 20)
    assert.ok(result.status)
    assert.equal(options.length, 1)
    if (view === 'timelapse') assert.deepEqual(options[0], { view: 'all', range: 'yesterday', timeline: true, novi: false, series: true })
    else assert.equal(options[0].view, view === 'live' ? 'all' : view)
  }
  let calls = 0
  await renderDashboard({ view: 'live', range: 'week', back: 0 }, { collectFacts: async (opts) => {
    if (++calls === 1) throw new Error('bad cache')
    assert.equal(opts.resetCache, true)
    return emptyFacts()
  } })
  assert.equal(calls, 2)
})

test('/facts enforces capability auth, strips local home/cache paths, shares revision 204, and refuses frame tokens', async t => {
  const facts = {
    ...emptyFacts(),
    sources: { claude_dir: '/secret/.claude', homes: [{ agent: 'claude', dir: '/secret/.claude' }], watch: ['/secret/w.jsonl'], cache_path: '/secret/cache.json', files_scanned: 3, files_from_cache: 2, git_repos: 1, novi: 'absent', ms: { total: 4 } },
  }
  const app = await startDashboard({ port: 0, frame: { token: 'f'.repeat(32), lan: false }, renderer: async () => ({ ...drawing('facts-1'), facts }) })
  t.after(() => app.close())
  const owner = new URL(app.url)
  const factsUrl = new URL('/facts', owner)
  factsUrl.searchParams.set('token', owner.searchParams.get('token'))
  assert.equal((await fetch(new URL('/facts?token=bad', owner))).status, 403)
  assert.equal((await fetch(new URL('/facts?token=' + 'f'.repeat(32), owner))).status, 403)
  const res = await fetch(factsUrl)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-office-facts'), 'theoffice/1')
  const rev = res.headers.get('x-office-revision')
  const body = await res.json()
  assert.ok(rev && rev.length > 0)
  assert.equal(body.spec, 'theoffice/1')
  assert.equal(body.sources.claude_dir, undefined)
  assert.equal(body.sources.homes, undefined)
  assert.equal(body.sources.watch, undefined)
  assert.equal(body.sources.cache_path, undefined)
  assert.equal(body.sources.files_scanned, 3)
  assert.equal((await fetch(factsUrl, { headers: { 'X-Office-Revision': rev } })).status, 204)
  assert.equal((await fetch(new URL('/?renderer=svg&token=' + owner.searchParams.get('token'), owner))).status, 200)
  assert.equal((await fetch(new URL('/?renderer=invalid&token=' + owner.searchParams.get('token'), owner))).status, 400)
})

test('/facts with default renderer skips loading svg.mjs/ascii.mjs entirely and returns flat theoffice/1 JSON', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-facts-nosvg-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const app = await startDashboard({ port: 0, preferenceFile: null, watcher: null, collectFacts: async () => emptyFacts() })
  t.after(() => app.close())
  const owner = new URL(app.url)
  const factsUrl = new URL('/facts?view=live&token=' + owner.searchParams.get('token'), owner)
  const res = await fetch(factsUrl)
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-office-facts'), 'theoffice/1')
  const rev = res.headers.get('x-office-revision')
  const body = await res.json()
  assert.equal(body.spec, 'theoffice/1')
  assert.equal((await fetch(factsUrl, { headers: { 'X-Office-Revision': rev } })).status, 204)
})

test('the score of a year\'s film is served beside the page\'s modules, as it is, and nothing else of its folder', async t => {
  const app = await startDashboard({ port: 0, preferenceFile: null, watcher: null, collectFacts: async () => emptyFacts() })
  t.after(() => app.close())
  const res = await fetch(new URL('/lib/recap-year.aac', app.url), { headers: { 'Accept-Encoding': 'gzip' } })
  assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('content-encoding')], [200, 'audio/aac', null])
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(fs.readFileSync(new URL('../plugin/sounds/recap-year.aac', import.meta.url))))
  for (const name of ['page.mp3', 'README.md', '..%2Fsounds%2Fpage.mp3']) assert.equal((await fetch(new URL(`/lib/${name}`, app.url))).ok, false)
})

test('PAGE_MODULES has zero node:* imports, closes cleanly over svg-client.mjs, and gates svg-client on default renderer', async t => {
  const libDir = new URL('../plugin/lib/', import.meta.url)
  const allowed = new Set(PAGE_MODULES)
  assert.equal(allowed.size, PAGE_MODULES.length, 'no duplicate PAGE_MODULES entries')
  for (const name of PAGE_MODULES) {
    const src = fs.readFileSync(new URL(name, libDir), 'utf8')
    assert.doesNotMatch(src, /['"]node:[^'"]+['"]/, `${name} must not import node:*`)
    for (const m of src.matchAll(/^[ \t]*(?:import|export)\s+(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
      const spec = m[1]
      assert.ok(spec.startsWith('./') && spec.endsWith('.mjs'), `${name} unexpected import ${spec}`)
      const target = path.posix.normalize(spec)
      assert.ok(allowed.has(target), `${name} imports ${target} which is missing from PAGE_MODULES`)
    }
    for (const m of src.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      const spec = m[1]
      assert.ok(spec.startsWith('./') && spec.endsWith('.mjs'), `${name} unexpected dynamic import ${spec}`)
      const target = path.posix.normalize(spec)
      assert.ok(allowed.has(target), `${name} dynamically imports ${target} which is missing from PAGE_MODULES`)
    }
  }
  const realApp = await startDashboard({ port: 0, preferenceFile: null, watcher: null, collectFacts: async () => emptyFacts() })
  t.after(() => realApp.close())
  for (const name of PAGE_MODULES) {
    const res = await fetch(new URL(`/lib/${name}`, realApp.url))
    assert.equal(res.status, 200, `/lib/${name}`)
  }
  const customApp = await startDashboard({ port: 0, preferenceFile: null, watcher: null, renderer: async () => drawing() })
  t.after(() => customApp.close())
  assert.equal((await fetch(new URL('/lib/svg-client.mjs', customApp.url))).status, 404)
  const customToken = new URL(customApp.url).searchParams.get('token')
  assert.equal((await fetch(new URL('/facts?token=' + customToken, customApp.url))).status, 404)
})

test('renderDashboard skips ASCII text when includeText is false and reuses unchanged/tool-only drawings without repainting', async () => {
  const facts = {
    ...emptyFacts(),
    now: { iso: '2026-12-30T10:01:00.000Z', local_date: '2026-12-30', local_time: '10:01', hour: 10, weekday: 'Wed', is_night: false },
    live: { counts: { desks: 1, busy: 1, idle: 0, waiting: 0, interns: 0, meetings: 0, meeting_agents: 0 }, desks: [{ id: 'd1', agent: 'claude', project: 'app', title: 'work', state: 'working', idle_reason: null, activity: { kind: 'coding', tool: 'Edit', label: 'a.mjs', since: '2026-12-30T10:00:00.000Z' }, started_at: '2026-12-30T10:00:00.000Z', last_seen: '2026-12-30T10:01:00.000Z', interns: [], meetings: [] }], recently_left: [] },
    projects: [{ name: 'app', path: '/app', worktrees: [], live: { desks: 1, busy: 1, idle: 0, waiting: 0, interns: 0, meetings: 0 }, sessions: 1, subagents: 0, workflows: 0, desk_minutes: 1, agent_minutes: 1, agents: { claude: 1 }, prompts: 1, tool_calls: 2, files_edited: 1, commits: 0, additions: 0, deletions: 0, tokens_in: 10, tokens_out: 10, activity: { coding: 2 }, intern_types: {}, models: {}, per_day: {}, per_hour: Array(24).fill(0), titles: ['work'], top_commits: [] }],
    totals: { projects: 1, sessions: 1, subagents: 0, workflows: 0, desk_minutes: 1, agent_minutes: 1, prompts: 1, tool_calls: 2, files_edited: 1, commits: 0, additions: 0, deletions: 0, tokens_in: 10, tokens_out: 10, activity: { coding: 2 }, intern_types: {}, models: {}, agents: { claude: 1 } },
  }
  const now = Date.parse('2026-12-30T10:01:00.000Z')
  const first = await renderDashboard({ view: 'live', range: 'week', back: 0 }, { collectFacts: async () => facts, now, includeText: false })
  assert.equal(first.text, '')
  assert.match(first.svg, /^<svg /)
  const sameWindow = { ...facts, generated_at: '2026-12-30T10:02:00.000Z', now: { ...facts.now, iso: '2026-12-30T10:02:00.000Z', local_time: '10:02' } }
  assert.equal(await renderDashboard({ view: 'live', range: 'week', back: 0 }, { collectFacts: async () => sameWindow, previous: first, now: now + 90_000, includeText: false }), first)
  const toolOnly = {
    ...sameWindow,
    live: { ...facts.live, desks: [{ ...facts.live.desks[0], activity: { kind: 'testing', tool: 'Bash', label: 'npm test', since: '2026-12-30T10:01:30.000Z' } }] },
    projects: [{ ...facts.projects[0], tool_calls: 3, activity: { coding: 2, testing: 1 } }],
    totals: { ...facts.totals, tool_calls: 3, activity: { coding: 2, testing: 1 } },
  }
  assert.equal(await renderDashboard({ view: 'live', range: 'week', back: 0 }, { collectFacts: async () => toolOnly, previous: first, now: now + 30_000, includeText: false }), first)
  const asking = { ...toolOnly, live: { ...facts.live, desks: [{ ...facts.live.desks[0], state: 'asking' }] } }
  assert.notEqual(await renderDashboard({ view: 'live', range: 'week', back: 0 }, { collectFacts: async () => asking, previous: first, now: now + 30_000, includeText: false }), first)
})

test('foreground startup prints the capability URL first and SIGTERM closes the server', async (t) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../plugin/scripts/dashboard.mjs', import.meta.url)), '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill() })
  const url = await new Promise((resolve, reject) => {
    let stdout = ''
    const timer = setTimeout(() => reject(new Error('startup timed out')), 5000)
    child.stdout.on('data', (chunk) => { stdout += chunk;if (stdout.includes('\n')) { clearTimeout(timer);resolve(stdout.split('\n')[0]) } })
    child.once('error', reject)
  })
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+$/)
  assert.equal((await fetch(url)).status, 200)
  const exited = once(child, 'exit')
  child.kill('SIGTERM')
  // Windows has no SIGTERM to catch: the kill ends the process there, so only that it stopped is asked
  if (process.platform === 'win32') await exited
  else assert.deepEqual(await exited, [0, null])
  await assert.rejects(fetch(url))
})

test('detached startup reports readiness over IPC, releases the parent, and keeps a reachable server', async (t) => {
  const { url, pid } = await detachDashboard()
  t.after(() => { try { process.kill(pid, 'SIGTERM') } catch {} })
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+$/)
  assert.ok(Number.isInteger(pid))
  assert.equal((await fetch(url)).status, 200)
})

test('only a capability-protected same-origin POST can stop its own dashboard', async (t) => {
  const app = await startDashboard({ renderer: async () => drawing() })
  t.after(() => app.close())
  assert.equal(app.isClosed, false)
  const url = new URL(app.url);url.pathname = '/shutdown'
  assert.equal((await fetch(url)).status, 405)
  assert.equal((await fetch(url, { method: 'POST' })).status, 403)
  assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://attacker.invalid' } })).status, 403)
  assert.equal((await fetch(app.url)).status, 200, 'unauthorized attempts leave the dashboard running')
  assert.equal(app.isClosed, false)
  const response = await fetch(url, { method: 'POST', headers: { Origin: url.origin } })
  assert.equal(response.status, 200)
  assert.match(await response.text(), /stopped/)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(app.isClosed, true, 'the Stop route updates authoritative local state')
  await app.close()
  await assert.rejects(fetch(app.url))
})

test('browser Stop retires all work and keeps only an authenticated local restart', async t => {
  let watches = 0, stops = 0, renders = 0
  const scanning = Promise.withResolvers()
  const app = await startDashboard({
    renderer: async () => drawing(String(++renders)), preferenceFile: null,
    watcher: () => { watches++;return { stop() { stops++ } } },
    collectYear: ({ signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
      scanning.resolve(signal)
    }),
  })
  t.after(() => app.close())
  const target = (path, params) => routeOf(app.url, path, params)
  const post = { method: 'POST', headers: { Origin: new URL(app.url).origin } }
  for (const route of ['/stop', '/restart']) {
    const url = target(route)
    assert.equal((await fetch(url, { headers: post.headers })).status, 405)
    assert.equal((await fetch(url, { method: 'POST' })).status, 403)
    assert.equal((await fetch(url, { method: 'POST', headers: { Origin: 'https://elsewhere.invalid' } })).status, 403)
    assert.equal((await fetch(target(route, { token: 'other' }), post)).status, 403)
    assert.equal((await fetch(url + '&token=duplicate', post)).status, 400)
  }
  const page = await listen(app.url)
  const { revision } = await json(endpoint(app.url))
  const story = fetch(target('/recap', { year: 2025 }))
  const signal = await scanning.promise
  const response = await fetch(target('/stop'), post)
  assert.equal(response.status, 204)
  const deadline = response.headers.get('X-Office-Restart-Until')
  assert.ok(+deadline > Date.now() && +deadline <= Date.now() + 30 * 60_000)
  assert.ok((await page.next(/event: stopped/)).includes(`data: ${deadline}`))
  assert.equal(signal.aborted, true)
  assert.equal((await story).status, 503)
  assert.equal(app.listeners, 0)
  assert.equal(stops, 1)
  assert.match(await (await fetch(app.url)).text(), /<button id="stop" type="button">Restart server/)
  assert.match(await (await fetch(target('/events'))).text(), /event: stopped/)
  for (const route of ['/snapshot', '/recap', '/attention', '/preferences', '/export', '/player', '/waiting', '/conversation']) {
    const response = await fetch(target(route))
    assert.equal(response.status, 503, route)
    assert.equal(response.headers.get('X-Office-Restart-Until'), deadline)
  }
  assert.equal(renders, 1)
  assert.equal(watches, 1)
  assert.equal((await fetch(target('/restart'), post)).status, 204)
  const resumed = await listen(app.url)
  assert.equal(watches, 2)
  assert.notEqual((await json(endpoint(app.url))).revision, revision)
  assert.equal((await fetch(target('/export', { revision }))).status, 410)
  resumed.close()
  assert.equal((await fetch(target('/stop'), post)).status, 204)
  assert.equal((await fetch(target('/shutdown'), post)).status, 200)
  await app.whenClosed
})

test('restarting rejects a late drawing from the retired run and preserves the idle deadline', async t => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  const app = await startDashboard({ idleMs: 300, renderer: async ({ back }) => {
    if (back) { started.resolve();await finish.promise }
    return drawing()
  } })
  t.after(() => { finish.resolve();return app.close() })
  const post = path => fetch(routeOf(app.url, path), { method: 'POST', headers: { Origin: new URL(app.url).origin } })
  const pending = fetch(endpoint(app.url, { view: 'week', back: 1 }))
  await started.promise
  await post('/stop')
  await post('/restart')
  finish.resolve()
  assert.equal((await pending).status, 503)
  assert.equal((await fetch(endpoint(app.url))).status, 200)
  await post('/stop')
  assert.ok(await until(() => app.isClosed))
})

test('browser lifecycle controls do not take over hosts or frames', async t => {
  for (const options of [{ stoppable: false }, { hostTokens: ['a-managed-application-token'] }, { frame: { token: 'F'.repeat(32), lan: false } }]) {
    const app = await startDashboard(options)
    t.after(() => app.close())
    for (const route of ['/stop', '/restart']) {
      const url = routeOf(app.url, route)
      assert.equal((await fetch(url, { method: 'POST', headers: { Origin: url.origin } })).status, 403)
    }
  }
})

test('the launcher rejects malformed ports and unsupported flags', () => {
  assert.deepEqual(dashboardArgs(['--port', '0', '--open', '--detach']), { port: 0, open: true, detach: true, child: false, reuse: false, idleMs: 0 })
  assert.deepEqual(dashboardArgs(['--detach', '--reuse']), { port: 0, open: false, detach: true, child: false, reuse: true, idleMs: 30 * 60_000 }, 'a reused server stops itself when left alone')
  assert.equal(dashboardArgs(['--reuse', '--idle', '0']).idleMs, 0)
  assert.equal(dashboardArgs(['--idle', '5']).idleMs, 5 * 60_000)
  assert.equal(dashboardArgs(['--zoom']).selection.zoom, true)
  for (const args of [['--port'], ['--port', '1;echo'], ['--port', '-1'], ['--port', '65536'], ['--host', '0.0.0.0'], ['--child'], ['--idle'], ['--idle', '-1'], ['--idle', '1.5']]) assert.throws(() => dashboardArgs(args))
})

test('explicit start views, calendar pages and quiet mode survive detached startup', async (t) => {
  const options = dashboardArgs(['--view', 'month', '--back', '2'])
  assert.deepEqual(options.selection, { view: 'month', range: 'week', back: 2 })
  assert.deepEqual(dashboardArgs(['--view', 'timelapse', '--range', 'yesterday']).selection, { view: 'timelapse', range: 'yesterday', back: 0 })
  assert.equal(dashboardArgs(['--quiet']).selection.quiet, true)
  for (const args of [['--view'], ['--view', '../month'], ['--view', 'month', '--back', '-1'], ['--back', '1'], ['--range', 'today']]) assert.throws(() => dashboardArgs(args))
  const { url, pid } = await detachDashboard(0, options.selection)
  t.after(() => { try { process.kill(pid, 'SIGTERM') } catch {} })
  const parsed = new URL(url)
  assert.equal(parsed.searchParams.get('view'), 'month')
  assert.equal(parsed.searchParams.get('back'), '2')
  assert.equal((await fetch(url)).status, 200)
})

function versionUrl(url, route, revision, extra = {}) {
  const target = new URL(url)
  target.pathname = route
  target.searchParams.set('revision', revision)
  for (const [key, value] of Object.entries(extra)) target.searchParams.set(key, value)
  return target
}
function assertPlayerPolicy(response, html) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  assert.equal(scripts.length, 1)
  const hash = createHash('sha256').update(scripts[0][1]).digest('base64')
  assert.ok(response.headers.get('content-security-policy').includes(`'sha256-${hash}'`), 'HTTP policy permits the exact existing player script')
  assert.match(response.headers.get('content-security-policy'), /img-src blob: data:/)
  assert.match(response.headers.get('content-security-policy'), /media-src blob:/)
}

test('month exports keep the visible revision, crop rooms, and never expose source facts or arbitrary files', async (t) => {
  const firstFacts = monthFacts()
  firstFacts.sources = { privateTranscript: '/private/session/transcript.jsonl' }
  let facts = firstFacts
  let calls = 0
  const app = await startDashboard({ cacheMs: 0, renderer: async (selection) => {
    calls++
    return renderDashboard(selection, { collectFacts: async () => facts })
  } })
  t.after(() => app.close())
  const first = await (await fetch(endpoint(app.url, { view: 'month', back: 1 }))).json()
  assert.equal(first.facts, undefined)
  assert.doesNotMatch(JSON.stringify(first), /privateTranscript|\/private\/session/)
  const exportUrl = (extra = {}) => versionUrl(app.url, '/export', first.revision, extra)
  const json = await fetch(exportUrl({ part: 'stats', format: 'json' }))
  assert.equal(json.status, 200)
  assert.match(json.headers.get('content-disposition'), /^attachment; filename="theoffice-month-[\w-]+-stats\.json"$/)
  assert.deepEqual(await json.json(), monthStats(firstFacts))
  facts = { ...monthFacts(), totals: { ...monthFacts().totals, agent_minutes: 999999 } }
  const newer = await (await fetch(endpoint(app.url, { view: 'month', back: 1 }))).json()
  assert.notEqual(newer.revision, first.revision)
  const original = await (await fetch(exportUrl({ part: 'stats', format: 'json' }))).json()
  assert.equal(original.totals.agent_minutes, firstFacts.totals.agent_minutes)
  assert.notEqual(original.totals.agent_minutes, facts.totals.agent_minutes)
  const csv = await fetch(exportUrl({ part: 'stats', format: 'csv' }))
  assert.match(csv.headers.get('content-type'), /^text\/csv/)
  assert.match(await csv.text(), /date,weekday,agent_hours/)
  for (const part of ['calendar', 'directory', 'whole']) {
    const svg = await fetch(exportUrl({ part, format: 'svg' }))
    assert.equal(svg.status, 200, part)
    assert.match(svg.headers.get('content-type'), /^image\/svg\+xml/)
    const markup = await svg.text()
    assert.match(markup, /^<svg /)
    assert.match(svg.headers.get('content-disposition'), /\.svg"$/)
    const page = await fetch(exportUrl({ part, format: 'html' }))
    const html = await page.text()
    assert.equal(page.status, 200)
    assert.match(html, /Save PNG/)
    assert.match(html, /Save GIF/)
    assert.match(html, /Save video/)
    assertPlayerPolicy(page, html)
  }
  for (const query of [{ part: '../secrets' }, { format: 'exe' }, { file: '/etc/passwd' }, { command: 'cat /etc/passwd' }, { part: 'stats', format: 'gif' }]) assert.equal((await fetch(exportUrl(query))).status, 400)
  assert.equal((await fetch(versionUrl(app.url, '/export', 'abcdefghijklmnop'))).status, 410)
  const withoutToken = exportUrl();withoutToken.searchParams.delete('token')
  assert.equal((await fetch(withoutToken)).status, 403)
  assert.equal((await fetch(exportUrl(), { method: 'POST' })).status, 405)
  assert.equal(calls, 2, 'exports reuse retained facts without collecting again')
})

test('the timelapse route serves the existing scrubber, speed controls and GIF/video/SVG exporter', async (t) => {
  const app = await startDashboard({ renderer: (selection) => renderDashboard(selection, { collectFacts: async () => timelapseFacts('week') }) })
  t.after(() => app.close())
  const snapshot = await (await fetch(endpoint(app.url, { view: 'timelapse', range: 'week' }))).json()
  const response = await fetch(versionUrl(app.url, '/player', snapshot.revision))
  assert.equal(response.status, 200)
  const html = await response.text()
  for (const element of ['tl-play', 'tl-scrub', 'tl-gif', 'tl-video', 'tl-svg']) assert.ok(html.includes(`id="${element}"`))
  assertPlayerPolicy(response, html)
  assert.equal((await fetch(versionUrl(app.url, '/player', snapshot.revision, { file: '/etc/passwd' }))).status, 400)
  assert.equal((await fetch(versionUrl(app.url, '/export', snapshot.revision, { part: 'stats', format: 'json' }))).status, 400)
})

test('native pane preferences survive a changed server port in private cache storage', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-preferences-'))
  const preferenceFile = path.join(folder, 'private', 'dashboard-preferences.json')
  let app = await startDashboard({ preferenceFile, renderer: async () => drawing() })
  t.after(async () => { await app.close();fs.rmSync(folder, { recursive: true, force: true }) })
  const target = new URL(app.url);target.pathname = '/preferences'
  const preferences = { view: 'month', range: 'yesterday', quiet: true, backs: { today: 3, week: 1, month: 2 } }
  assert.equal(await (await fetch(target)).json(), null)
  assert.equal((await fetch(target, { method: 'POST', body: JSON.stringify(preferences) })).status, 403)
  assert.equal(fs.existsSync(preferenceFile), false)
  const post = (body, url = target) => fetch(url, { method: 'POST', headers: { Origin: url.origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  assert.equal((await post(preferences)).status, 200)
  assert.equal(permits(path.dirname(preferenceFile), 0o700), 0o700)
  assert.equal(permits(preferenceFile, 0o600), 0o600)
  assert.deepEqual(JSON.parse(fs.readFileSync(preferenceFile, 'utf8')), preferences)
  for (const invalid of [{ ...preferences, command: 'pwd' }, { ...preferences, file: '/etc/passwd' }, { ...preferences, view: '../month' }, { ...preferences, backs: { today: -1, week: 0, month: 0 } }, { ...preferences, quiet: 'yes' }, { ...preferences, filler: 'x'.repeat(5000) }]) assert.equal((await post(invalid)).status, 400)
  const arbitrary = new URL(target);arbitrary.searchParams.set('file', '/etc/passwd')
  assert.equal((await post(preferences, arbitrary)).status, 400)
  await app.close()
  app = await startDashboard({ preferenceFile, renderer: async () => drawing() })
  const restored = new URL(app.url);restored.pathname = '/preferences'
  assert.deepEqual(await (await fetch(restored)).json(), preferences)
})

const json = async (url) => (await fetch(url)).json()
const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, ms = 2000) {
  for (const end = Date.now() + ms; Date.now() < end; await tick()) if (check()) return true
  return check()
}
function routeOf(url, route, query = {}) {
  const target = new URL(url)
  target.pathname = route
  for (const key of [...target.searchParams.keys()]) if (key !== 'token') target.searchParams.delete(key)
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, String(value))
  return target
}
/** Opens the event stream; `next(pattern)` reads it until what came so far matches. */
async function listen(url) {
  const controller = new AbortController()
  const response = await fetch(routeOf(url, '/events'), { signal: controller.signal })
  const reader = response.body.getReader()
  let text = ''
  return {
    response,
    async next(pattern) {
      while (!pattern.test(text)) {
        const { value, done } = await reader.read()
        if (done) break
        text += Buffer.from(value).toString()
      }
      const said = text
      text = ''
      return said
    },
    close() { controller.abort() },
  }
}

test('zoom, width and quiet reach the drawing as the pane draws them, within bounds', async (t) => {
  const seen = []
  const app = await startDashboard({ renderer: async (selection) => { seen.push(selection);return drawing(selection.view) } })
  t.after(() => app.close())
  for (const [query, expected] of [
    [{ view: 'live', quiet: 1, zoom: 1, width: 640 }, { view: 'live', range: 'week', back: 0, quiet: true, zoom: true, width: 640 }],
    [{ view: 'week', quiet: 1, back: 1 }, { view: 'week', range: 'week', back: 1 }],
    [{ view: 'timelapse', range: 'month', zoom: 0, width: 2400 }, { view: 'timelapse', range: 'month', back: 0, width: 2400 }],
  ]) {
    assert.equal((await fetch(endpoint(app.url, query))).status, 200, JSON.stringify(query))
    assert.deepEqual(seen.at(-1), expected)
  }
  for (const query of [{ width: 100 }, { width: 5000 }, { width: '640px' }, { width: '0640' }, { width: '' }, { zoom: 2 }, { zoom: 'yes' }]) {
    assert.equal((await fetch(endpoint(app.url, query))).status, 400, JSON.stringify(query))
  }
  const facts = clone(SAMPLE)
  const plain = await renderDashboard({ view: 'live', range: 'week', back: 0, width: 640 }, { collectFacts: async () => facts })
  const zoomed = await renderDashboard({ view: 'live', range: 'week', back: 0, width: 640, zoom: true }, { collectFacts: async () => facts })
  assert.match(plain.svg, /^<svg [^>]*width="640"/)
  assert.notEqual(zoomed.svg, plain.svg, 'Zoom draws the art bigger')
  assert.equal(plain.today, facts.now.local_date)
  assert.match(plain.alt, /^The Office, the live office/)
})

test('the same office comes back as the same drawing; a desk changing tools waits a minute; a hand going up does not', async () => {
  const facts = clone(SAMPLE)
  const now = Date.parse(facts.now.iso)
  const selection = { view: 'live', range: 'week', back: 0 }
  const render = (f, at, previous) => renderDashboard(selection, { collectFacts: async () => f, now: at, ...(previous ? { previous } : {}) })
  const first = await render(facts, now)
  assert.equal(await render(clone(facts), now + 5_000, first), first)
  const busy = clone(facts)
  const desk = busy.live.desks.findIndex((d) => d.state === 'working')
  busy.live.desks[desk].activity = { ...busy.live.desks[desk].activity, kind: 'reading', tool: 'Read', label: 'another-file.md' }
  assert.equal(await render(busy, now + 10_000, first), first, 'a new tool within the minute is not worth a reload')
  const later = await render(busy, now + 61_000, first)
  assert.notEqual(later, first, 'after the minute it is drawn')
  assert.notEqual(later.svg, first.svg)
  const asking = clone(facts)
  asking.live.desks[desk].state = 'asking'
  assert.notEqual(await render(asking, now + 10_000, first), first, 'a hand going up is drawn at once')
})

test('a nudge drops the drawings of now, a drawing that comes out the same keeps its revision, and the watch runs while a page listens', async (t) => {
  let tell = null
  let watches = 0
  let stops = 0
  const watcher = ({ onChange }) => { watches++;tell = onChange;return { stop() { stops++ } } }
  let calls = 0
  let same = true
  const app = await startDashboard({ watcher, renderer: async (selection, { previous } = {}) => {
    calls++
    return previous && same ? previous : drawing(`${selection.view} ${calls}`)
  } })
  t.after(() => app.close())
  const first = await json(endpoint(app.url))
  assert.equal(watches, 0, 'nothing is watched until a page listens')
  const page = await listen(app.url)
  assert.equal(page.response.status, 200)
  assert.match(page.response.headers.get('content-type'), /^text\/event-stream/)
  assert.equal(page.response.headers.get('cache-control'), 'no-store')
  await page.next(/retry: 3000/)
  assert.equal(watches, 1)
  assert.equal((await json(endpoint(app.url))).revision, first.revision)
  assert.equal(calls, 1, 'without a nudge the drawing is served from the cache')
  tell('state')
  assert.match(await page.next(/event: change/), /data: \{"why":"state"\}/)
  assert.equal((await json(endpoint(app.url))).revision, first.revision, 'the same drawing keeps its revision')
  assert.equal(calls, 2, 'the nudge dropped the cached drawing')
  same = false
  tell('activity')
  await page.next(/activity/)
  const moved = await json(endpoint(app.url))
  assert.notEqual(moved.revision, first.revision)
  assert.equal(moved.svg, drawing('live 3').svg)
  const past = endpoint(app.url, { view: 'week', back: 1 })
  const page1 = await json(past)
  tell('beat')
  await page.next(/beat/)
  assert.equal((await json(past)).revision, page1.revision, 'a page of the past stays as it was read')
  const second = await listen(app.url)
  await second.next(/retry/)
  assert.equal(watches, 1, 'one watch for every page')
  page.close()
  await tick(50)
  assert.equal(stops, 0, 'another page still listens')
  second.close()
  assert.ok(await until(() => stops === 1), 'the watch stops when the last page leaves')
  for (const query of [{ view: 'week' }, { file: '/etc/passwd' }]) assert.equal((await fetch(routeOf(app.url, '/events', query))).status, 400)
  const withoutToken = routeOf(app.url, '/events');withoutToken.searchParams.delete('token')
  assert.equal((await fetch(withoutToken)).status, 403)
  assert.equal((await rawRequest(routeOf(app.url, '/events'), { origin: 'https://attacker.invalid' })).status, 403)
})

test('closing the server says goodbye on every open stream and does not wait on them', async () => {
  const app = await startDashboard({ watcher: () => ({ stop() {} }), renderer: async () => drawing() })
  const page = await listen(app.url)
  await page.next(/retry/)
  const closed = app.close()
  assert.match(await page.next(/event: bye/), /event: bye/)
  await Promise.race([closed, tick(2000).then(() => { throw new Error('close waited on an open stream') })])
  assert.equal(app.isClosed, true)
})

test('the console modules are served as they are, to this server\'s own host, and nothing else of lib/', async (t) => {
  const app = await startDashboard({ renderer: async () => drawing() })
  t.after(() => app.close())
  const lib = new URL('../plugin/lib/', import.meta.url)
  for (const name of ['svg-menu.mjs', 'svg-period.mjs', 'svg-console.mjs', 'period.mjs']) {
    const response = await fetch(new URL(`/lib/${name}`, app.url))
    assert.equal(response.status, 200, name)
    assert.match(response.headers.get('content-type'), /^text\/javascript/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const source = await response.text()
    assert.equal(source, fs.readFileSync(new URL(name, lib), 'utf8'))
    for (const [, from] of source.matchAll(/^import\b[^'"]*['"]([^'"]+)['"]/gm)) assert.match(from, /^\.\/(svg-console|period)\.mjs$/, `${name} imports only the console's parts`)
  }
  for (const name of ['collect.mjs', 'dashboard.mjs', 'cache.mjs', 'svg-menu.mjs?x=1', '%2e%2e/scripts/office.mjs', 'svg-menu.js']) {
    assert.notEqual((await fetch(new URL(`/lib/${name}`, app.url))).status, 200, name)
  }
  assert.equal((await rawRequest(new URL('/lib/svg-menu.mjs', app.url), { host: 'attacker.invalid' })).status, 403)
  assert.equal((await rawRequest(new URL('/lib/svg-menu.mjs', app.url), { method: 'POST' })).status, 405)
})

test('the waiting room is the pane\'s own drawing, a card at the width asked', async (t) => {
  const app = await startDashboard({ renderer: async () => drawing() })
  t.after(() => app.close())
  for (const [query, kind] of [[{ view: 'month' }, 'month'], [{ view: 'today' }, 'today'], [{ view: 'week', back: 2 }, 'past'], [{ view: 'live' }, 'week']]) {
    const response = await fetch(routeOf(app.url, '/waiting', { ...query, width: 640 }))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^image\/svg\+xml/)
    const svg = await response.text()
    assert.match(svg, /^<svg [^>]*width="640"/)
    assert.ok(svg.includes(`data-loading="${kind}"`), kind)
  }
  assert.equal((await fetch(routeOf(app.url, '/waiting', { width: 9 }))).status, 400)
})

test('a server left with no page stops itself after idleMs; a listening page keeps it', async () => {
  const app = await startDashboard({ watcher: () => ({ stop() {} }), renderer: async () => drawing(), idleMs: 60 })
  const page = await listen(app.url)
  await page.next(/retry/)
  await tick(250)
  assert.equal(app.isClosed, false, 'an open page keeps the server')
  page.close()
  await Promise.race([app.whenClosed, tick(3000)])
  assert.equal(app.isClosed, true)
  await assert.rejects(fetch(app.url))
  await assert.rejects(startDashboard({ idleMs: -1 }))
})

test('--reuse finds the running server, hands it back on the tab asked for, and lets go of one that no longer answers', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-ready-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = readyFile(dir)
  assert.equal(await runningDashboard(file), null)
  const app = await startDashboard({ renderer: async () => drawing() })
  fs.writeFileSync(file, JSON.stringify({ url: app.url, pid: process.pid }))
  assert.equal(await runningDashboard(file), app.url)
  const month = new URL(addressFor(app.url, { view: 'month', range: 'week', back: 1 }))
  assert.equal(month.searchParams.get('token'), new URL(app.url).searchParams.get('token'))
  assert.equal(month.searchParams.get('view'), 'month')
  assert.equal(month.searchParams.get('back'), '1')
  assert.equal(new URL(addressFor(month.href)).searchParams.has('view'), false, 'no tab asked: the page opens where it was left')
  await app.close()
  assert.equal(await runningDashboard(file), null)
  for (const url of ['https://example.com/?token=' + 'a'.repeat(32), 'http://127.0.0.1:1/other?token=' + 'a'.repeat(32), 'http://127.0.0.1:1/?token=short']) {
    fs.writeFileSync(file, JSON.stringify({ url }))
    assert.equal(await runningDashboard(file), null, url)
  }
})

test('--recap takes no tab, port or frame, and always outlives its launcher', () => {
  const options = dashboardArgs(['--recap', '--open'])
  assert.deepEqual([options.recap, options.open, options.detach, options.reuse, options.idleMs], [true, true, true, false, 30 * 60_000])
  assert.equal(dashboardArgs(['--recap', '--idle', '5']).idleMs, 5 * 60_000)
  assert.equal(dashboardArgs(['--open']).recap, undefined)
  for (const more of [['--view', 'week'], ['--back', '1'], ['--quiet'], ['--zoom'], ['--port', '0'], ['--reuse'], ['--frame'], ['--frame', '--status'], ['--json']]) {
    assert.throws(() => dashboardArgs(['--recap', ...more]), /^Error: Usage: /, more.join(' '))
  }
})

test('--recap opens the shared server only when it ships this very recap, else one of its own, found again by the next press', { skip: process.platform === 'win32' && 'permissions' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-recap-'))
  const script = fileURLToPath(new URL('../plugin/scripts/dashboard.mjs', import.meta.url))
  const env = { ...process.env, THEOFFICE_CACHE_DIR: dir, THEOFFICE_NO_OPEN: '1' }
  const ports = new Set()
  const recap = async () => {
    const child = spawn(process.execPath, [script, '--recap', '--open'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    await once(child, 'exit')
    assert.match(out, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]{32}#recap\n$/)
    const url = new URL(out.trim())
    ports.add(url.href)
    return url
  }
  t.after(async () => {
    for (const href of ports) await fetch(routeOf(href, '/shutdown'), { method: 'POST', headers: { Origin: new URL(href).origin } }).catch(() => {})
    fs.rmSync(dir, { recursive: true, force: true })
  })
  // an older copy of The Office, or the native server: it speaks the shared protocol and names no recap, or another
  const marks = [undefined, 'another-recap']
  const older = http.createServer((req, res) => {
    res.setHeader('X-Office-Actions', ACTIONS_VERSION)
    if (marks[0]) res.setHeader('X-Office-Recap', marks[0])
    res.end()
  })
  older.listen(0, '127.0.0.1')
  await once(older, 'listening')
  t.after(() => older.close())
  const old = `http://127.0.0.1:${older.address().port}/?token=${'o'.repeat(32)}`
  fs.writeFileSync(readyFile(dir), JSON.stringify({ url: old, pid: process.pid }), { mode: 0o600 })
  assert.equal(await runningDashboard(readyFile(dir)), old)
  const own = await recap()
  assert.notEqual(own.port, new URL(old).port)
  assert.equal(permits(recapReadyFile(readyFile(dir)), 0o600), 0o600)
  assert.equal((await fetch(own, { method: 'HEAD' })).headers.get('x-office-recap'), recapBuild())
  marks.shift()
  assert.equal((await recap()).href, own.href, 'the next press finds it again')
  assert.equal(JSON.parse(fs.readFileSync(readyFile(dir), 'utf8')).url, old, 'the shared address is left alone')

  // the shared server of this very copy is opened as it is
  const app = await startDashboard({ renderer: async () => drawing() })
  t.after(() => app.close())
  fs.writeFileSync(readyFile(dir), JSON.stringify({ url: app.url, pid: process.pid }), { mode: 0o600 })
  assert.equal((await recap()).port, new URL(app.url).port)
})

test('two launches with --reuse share one server and its address stays private', { skip: process.platform === 'win32' && 'permissions' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-reuse-'))
  const script = fileURLToPath(new URL('../plugin/scripts/dashboard.mjs', import.meta.url))
  const env = { ...process.env, THEOFFICE_CACHE_DIR: dir, THEOFFICE_NO_OPEN: '1' }
  const launch = async (...args) => {
    const child = spawn(process.execPath, [script, '--detach', '--reuse', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (chunk) => { out += chunk })
    await once(child, 'exit')
    return out.trim()
  }
  const first = await launch('--view', 'week')
  const ready = JSON.parse(fs.readFileSync(readyFile(dir), 'utf8'))
  t.after(() => { try { process.kill(ready.pid, 'SIGTERM') } catch {} fs.rmSync(dir, { recursive: true, force: true }) })
  assert.equal(permits(readyFile(dir), 0o600), 0o600)
  const second = await launch('--view', 'month', '--back', '1')
  assert.equal(new URL(second).port, new URL(first).port)
  assert.equal(new URL(second).searchParams.get('token'), new URL(first).searchParams.get('token'))
  assert.equal(new URL(second).searchParams.get('view'), 'month')
  assert.equal((await fetch(second)).status, 200)
  process.kill(ready.pid, 'SIGTERM')
  assert.ok(await until(() => !fs.existsSync(readyFile(dir)), 3000), 'a stopped server forgets its address')
})

test('matching revisions skip the body only for the authorized drawing, including the frame build header', async t => {
  const token = 'f'.repeat(32)
  const app = await startDashboard({ renderer: async selection => drawing(selection.view), frame: { token, lan: false } })
  t.after(() => app.close())
  const target = endpoint(app.url, { token, screen: '2360x1640' })
  const first = await fetch(target)
  const { revision } = await first.json()
  const headers = { 'X-Office-Revision': revision }
  const same = await fetch(target, { headers })
  assert.equal(same.status, 204)
  assert.equal(await same.text(), '')
  assert.equal(same.headers.get('cache-control'), 'no-store')
  assert.ok(same.headers.get('x-office-page'))
  assert.equal(same.headers.get('x-office-page'), first.headers.get('x-office-page'))
  assert.equal((await fetch(endpoint(target, { view: 'week' }), { headers })).status, 200)
  assert.equal((await fetch(endpoint(target, { token: 'wrong' }), { headers })).status, 403)
  const page = await fetch(new URL(app.framePath, app.url), { headers: { 'Accept-Encoding': 'gzip' } })
  assert.equal(page.headers.get('content-encoding'), 'gzip')
  assert.match(await page.text(), /id="stage"/)
})

test('Live panes share a collection across widths until an activity notification', async t => {
  let nudge, reads = []
  const app = await startDashboard({
    watcher: ({ onChange }) => { nudge = onChange;return { stop() {} } },
    collectFacts: async options => { reads.push(options.view);return emptyFacts() },
    cacheMs: 60_000,
  })
  t.after(() => app.close())
  const ctrl = new AbortController()
  const events = new URL(app.url)
  events.pathname = '/events'
  await fetch(events, { signal: ctrl.signal })
  t.after(() => ctrl.abort())
  const snapshot = async query => {
    const response = await fetch(endpoint(app.url, query))
    assert.equal(response.status, 200)
    return response.json()
  }
  const [small, wide] = await Promise.all([snapshot({ width: 460 }), snapshot({ width: 940, zoom: 1 })])
  assert.notEqual(small.svg, wide.svg)
  await snapshot({ view: 'today' })
  await snapshot({ width: 940, quiet: 1 })
  assert.deepEqual(reads, ['all', 'today'])
  nudge('others')
  await snapshot({ width: 460 })
  assert.deepEqual(reads, ['all', 'today', 'all'])
})

test('client-rendered exports retain the selected Month and Timelapse after another read', async t => {
  let calls = 0
  const original = monthFacts()
  let current = original
  const app = await startDashboard({ sharedToken: 'p'.repeat(32), watcher: null, preferenceFile: null, cacheMs: 0,
    collectFacts: options => { calls++;return options.timeline ? timelapseFacts(options.range) : current },
  })
  t.after(() => app.close())
  const revision = async (view, back = 0) => {
    const url = endpoint(app.url, { view, back })
    url.pathname = '/facts'
    const response = await fetch(url)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).spec, 'theoffice/1')
    return response.headers.get('x-office-revision')
  }
  const originalRev = await revision('month', 1)
  current = { ...original, totals: { ...original.totals, agent_minutes: 999999 } }
  assert.notEqual(await revision('month', 2), originalRev)
  const playerRev = await revision('timelapse')
  const stats = format => fetch(versionUrl(app.url, '/export', originalRev, { part: 'stats', format }))
  assert.deepEqual(await (await stats('json')).json(), monthStats(original))
  assert.match(await (await stats('html')).text(), /<svg /)
  const player = await fetch(versionUrl(app.url, '/player', playerRev))
  assert.equal(player.status, 200)
  assert.match(await player.text(), /id="tl-scrub"/)
  assert.equal(calls, 3, 'exports reuse their saved facts')
})

test('returning to a cached Month restores its export after other views fill the revision history', async t => {
  const facts = monthFacts()
  const app = await startDashboard({ watcher: null, preferenceFile: null, cacheMs: 60_000, collectFacts: () => facts })
  t.after(() => app.close())
  const first = endpoint(app.url, { view: 'month', back: 1 })
  const { revision } = await (await fetch(first)).json()
  for (let back = 2; back <= 13; back++) {
    const next = endpoint(app.url, { view: 'month', back })
    next.pathname = '/facts'
    assert.equal((await fetch(next, { method: 'HEAD' })).status, 200)
  }
  first.pathname = '/facts'
  const res = await fetch(first, { headers: { 'X-Office-Revision': revision } })
  assert.equal(res.status, 204, 'the original page is still cached')
  assert.equal((await fetch(versionUrl(app.url, '/export', revision, { part: 'stats', format: 'json' }))).status, 200)
})
