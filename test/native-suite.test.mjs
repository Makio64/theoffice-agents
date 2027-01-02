import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { renderSvg, renderTimelapse } from '../plugin/lib/svg.mjs'
import { permits } from './helpers/permits.mjs'
import { stopDashboard } from './helpers/stop-dashboard.mjs'

const binDir = fileURLToPath(new URL('../plugin/bin/', import.meta.url))
const mcpBin = path.join(binDir, 'office-mcp')
const daemonBin = path.join(binDir, 'office-daemon')
const built = { skip: !(fs.existsSync(mcpBin) && fs.existsSync(daemonBin)) && 'build native binaries first' }

function syntheticSixAgentHome(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-native-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cache = path.join(root, 'cache')
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 })
  const now = Date.now()
  const iso = new Date(now).toISOString()

  // 1. Claude: active asking session + decoy .key credential file that must never be exposed
  const claudeSess = path.join(root, '.claude', 'sessions')
  const claudeProj = path.join(root, '.claude', 'projects', '-Users-test-secretproj')
  fs.mkdirSync(claudeSess, { recursive: true })
  fs.mkdirSync(claudeProj, { recursive: true })
  const claudeSid = '11111111-1111-1111-1111-111111111111'
  fs.writeFileSync(path.join(claudeSess, `${process.pid}.json`), JSON.stringify({
    pid: process.pid,
    sessionId: claudeSid,
    cwd: '/Users/test/secretproj',
    status: 'waiting',
    name: 'Deploy sk-proj-SUPERSECRETKEY1234567890',
    waitingFor: 'Approve PGPASSWORD=hunter2',
    startedAt: now - 60_000,
    updatedAt: now,
  }))
  fs.writeFileSync(path.join(claudeSess, `${process.pid}.deadbeef.key`), 'MUST_NEVER_BE_READ_OR_EXPOSED')
  fs.writeFileSync(path.join(claudeProj, `${claudeSid}.jsonl`), JSON.stringify({
    type: 'assistant',
    timestamp: iso,
    message: { model: 'claude-sonnet-4', content: [{ type: 'tool_use', id: 'tu1', name: 'AskUserQuestion', input: { questions: [{ header: 'confirm ghp_1234567890abcdefghij12345' }] } }] },
  }) + '\n')

  // 2. Codex: active working rollout
  const d = new Date(now)
  const codexDir = path.join(root, '.codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'))
  fs.mkdirSync(codexDir, { recursive: true })
  const codexSid = '01a17000-0000-7000-8000-000000000001'
  fs.writeFileSync(path.join(codexDir, `rollout-2026-12-30T00-00-00-${codexSid}.jsonl`), [
    JSON.stringify({ timestamp: iso, type: 'session_meta', payload: { cwd: '/Users/test/codexrepo' } }),
    JSON.stringify({ timestamp: iso, type: 'event_msg', payload: { type: 'task_started' } }),
    JSON.stringify({ timestamp: iso, type: 'response_item', payload: { type: 'function_call', name: 'exec_command', call_id: 'c1', arguments: { command: 'cargo test' } } }),
  ].join('\n') + '\n')

  // 3. Gemini / Antigravity: active working transcript
  const agSid = '22222222-2222-2222-2222-222222222222'
  const agLogDir = path.join(root, '.gemini', 'antigravity', 'brain', agSid, '.system_generated', 'logs')
  fs.mkdirSync(agLogDir, { recursive: true })
  fs.writeFileSync(path.join(agLogDir, 'transcript.jsonl'), [
    JSON.stringify({ type: 'USER_INPUT', created_at: iso, source: 'USER_EXPLICIT', content: 'hi' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso, status: 'RUNNING', tool_calls: [{ name: 'run_command', args: { toolSummary: 'Bearer supersecrettoken9999' } }] }),
  ].join('\n') + '\n')

  // 4. Cursor: active working transcript
  const cursorDir = path.join(root, '.cursor', 'projects', 'Users-test-cur', 'agent-transcripts')
  fs.mkdirSync(cursorDir, { recursive: true })
  fs.writeFileSync(path.join(cursorDir, 'cur1.jsonl'), JSON.stringify({
    role: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/Users/test/cur/a.rs' } }] },
  }) + '\n')

  // 5. Kimi: active working wire.jsonl
  const kimiDir = path.join(root, '.kimi-code', 'sessions', 'proj_abc', 'ks1')
  fs.mkdirSync(kimiDir, { recursive: true })
  fs.writeFileSync(path.join(kimiDir, 'wire.jsonl'), JSON.stringify({
    type: 'turn.prompt',
    time: now,
    input: 'hello',
  }) + '\n')

  // 6. Grok: active working updates.jsonl
  const grokDir = path.join(root, '.grok', 'sessions', '%2FUsers%2Ftest%2Fgrok', 'gs1')
  fs.mkdirSync(grokDir, { recursive: true })
  fs.writeFileSync(path.join(grokDir, 'updates.jsonl'), JSON.stringify({
    timestamp: iso,
    update: { sessionUpdate: 'tool_call', kind: 'edit', toolCallId: 'g1', title: 'edit file' },
  }) + '\n')

  const env = {
    HOME: root,
    PATH: process.env.PATH,
    THEOFFICE_HOME: root,
    THEOFFICE_CACHE_DIR: cache,
    THEOFFICE_NO_OPEN: '1',
    THEOFFICE_NO_GIT: '1',
  }
  return { root, cache, env, claudeSess, claudeSid }
}

function rawHttp(url, { host, origin, method = 'GET', body, headers = {} } = {}) {
  const target = new URL(url)
  return new Promise((resolve, reject) => {
    const req = http.request(target, {
      method,
      path: `${target.pathname}${target.search}`,
      headers: {
        ...(host ? { Host: host } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...headers,
      },
    }, res => {
      let data = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { data += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

async function startDaemon(t, env, extraArgs = ['--shared']) {
  const child = spawn(daemonBin, ['--port', '0', ...extraArgs], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM') })
  const url = await new Promise((resolve, reject) => {
    let out = '', err = ''
    const timer = setTimeout(() => reject(new Error(`daemon timed out: ${err}`)), 5000)
    child.stderr.on('data', c => { err += c })
    child.stdout.on('data', c => {
      out += c
      if (out.includes('\n')) {
        clearTimeout(timer)
        resolve(out.split('\n')[0].trim())
      }
    })
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`daemon exited ${code}: ${err}`)) })
  })
  return { child, url }
}

test('office-mcp serves all 6 agents natively without Node or daemon, enforces protocol and privacy', built, async t => {
  const { env } = syntheticSixAgentHome(t)
  const child = spawn(mcpBin, [], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM') })
  let stderr = ''
  child.stderr.on('data', c => { stderr += c })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let seq = 0
  const call = async (method, params) => {
    const id = ++seq
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    const { value } = await lines.next()
    const msg = JSON.parse(value)
    assert.equal(msg.id, id)
    return msg
  }

  const init = await call('initialize', { protocolVersion: '2025-11-25' })
  assert.equal(init.result.protocolVersion, '2025-11-25')
  assert.equal(init.result.serverInfo.name, 'theoffice')
  assert.equal(init.result.serverInfo.version, '2.0.7')
  assert.match(init.result.serverInfo.icons?.[0]?.src ?? '', /^data:image\/png;base64,/)
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')

  assert.deepEqual((await call('ping')).result, {})
  const tools = (await call('tools/list')).result.tools
  assert.deepEqual(tools.map(x => x.name), ['open_office', 'office_status'])
  assert.match(tools[0].icons?.[0]?.src ?? '', /^data:image\/png;base64,/)
  assert.equal((await call('resources/list')).result.resources[0].uri, 'ui://theoffice/dashboard.html')
  assert.deepEqual((await call('resources/templates/list')).result.resourceTemplates, [])

  // Malformed and invalid calls
  child.stdin.write('not-json\n')
  assert.equal(JSON.parse((await lines.next()).value).error.code, -32700)
  assert.equal((await call('no/such')).error.code, -32601)
  assert.equal((await call('tools/call', { name: 'bad_tool' })).error.code, -32602)
  assert.equal((await call('resources/read', { uri: 'ui://bad' })).error.code, -32602)
  assert.equal((await call('tools/call', { name: 'open_office', arguments: { file: '/etc/passwd' } })).result.isError, true)
  assert.equal((await call('tools/call', { name: 'open_office', arguments: { view: 'live', back: 1 } })).result.isError, true)
  assert.equal((await call('tools/call', { name: 'office_status', arguments: { extra: 1 } })).result.isError, true)

  // Real 6-agent headcount (no daemon running, zero Node spawn)
  const st = (await call('tools/call', { name: 'office_status', arguments: {} })).result
  assert.equal(st.structuredContent.counts.desks, 6)
  assert.equal(st.structuredContent.counts.asking, 1)
  assert.equal(st.structuredContent.counts.working, 5)
  for (const agent of ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']) {
    assert.equal(st.structuredContent.agents[agent].desks, 1, agent)
  }
  const dump = JSON.stringify(st)
  assert.doesNotMatch(dump, /SUPERSECRET|hunter2|MUST_NEVER_BE_READ|secretproj|codexrepo|ghp_|Bearer/)

  child.stdin.end()
  const [code, sig] = await once(child, 'exit')
  assert.equal(code, 0)
  assert.equal(sig, null)
  assert.equal(stderr, '')
})

test('office-daemon enforces ACTIONS_VERSION=6, token/origin security, /status, /snapshot, /preferences, SSE, and /shutdown', built, async t => {
  const { cache, env } = syntheticSixAgentHome(t)
  const { child, url } = await startDaemon(t, env, ['--shared'])
  const readyPath = path.join(cache, 'dashboard-ready.json')
  assert.equal(permits(readyPath, 0o600), 0o600)
  const ready = JSON.parse(fs.readFileSync(readyPath, 'utf8'))
  assert.equal(ready.version, '6')
  assert.equal(ready.url, url)
  assert.notEqual(ready.panelToken, new URL(url).searchParams.get('token'))
  const panelUrl = `http://127.0.0.1:${new URL(url).port}/?token=${ready.panelToken}`
  const route = (base, p, extra = {}) => {
    const u = new URL(base)
    u.pathname = p
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v))
    return u.href
  }

  // HEAD / returns ACTIONS_VERSION=6 and empty body
  const head = await rawHttp(panelUrl, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers['x-office-actions'], '6')
  assert.equal(head.body, '')

  // Security rejections
  assert.equal((await rawHttp(route(url, '/status'), { host: 'attacker.invalid' })).status, 403)
  assert.equal((await rawHttp(route(url, '/status'), { origin: 'https://attacker.invalid' })).status, 403)
  assert.equal((await rawHttp(route(url, '/status', { token: 'wrong' }))).status, 403)
  assert.equal((await rawHttp(route(panelUrl, '/attention'))).status, 403, 'panel token must not access /attention')
  assert.equal((await rawHttp(route(panelUrl, '/shutdown'), { method: 'POST', origin: new URL(url).origin })).status, 403)
  assert.equal((await rawHttp(route(url, '/shutdown'), { method: 'POST' })).status, 403, 'missing Origin rejected')

  // /conversation validates Origin, JSON Content-Type, key format, and returns 410 for unknown desk keys
  const convUrl = route(panelUrl, '/conversation')
  const origin = new URL(url).origin
  assert.equal((await rawHttp(convUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'A'.repeat(22) }) })).status, 403)
  assert.equal((await rawHttp(convUrl, { method: 'POST', origin, headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 400)
  assert.equal((await rawHttp(convUrl, { method: 'POST', origin, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'bad' }) })).status, 400)
  assert.equal((await rawHttp(convUrl, { method: 'POST', origin, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'A'.repeat(22) }) })).status, 410)

  // /status.svg renders pure-Rust pixel-art card with zero private titles/paths
  const svgRes = await rawHttp(route(panelUrl, '/status.svg'))
  assert.equal(svgRes.status, 200)
  assert.match(svgRes.headers['content-type'], /^image\/svg\+xml/)
  assert.match(svgRes.body, /^<svg .*<\/svg>$/s)
  assert.doesNotMatch(svgRes.body, /SUPERSECRET|hunter2|secretproj|codexrepo/)

  // /history returns safe read-only SQLite summary shape even when cache has no sqlite file
  const histRes = await rawHttp(route(panelUrl, '/history'))
  assert.equal(histRes.status, 200)
  assert.equal(JSON.parse(histRes.body).ok, false)

  // Pure client ES module server (/lib/*.mjs): allowlisted, ETag/304, gzip, and blocks server modules / traversal
  const modRes = await rawHttp(new URL('/lib/svg.mjs', url).href, { headers: { 'Accept-Encoding': 'gzip' } })
  assert.equal(modRes.status, 200)
  assert.equal((await rawHttp(new URL('/lib/svg-client.mjs', url).href)).status, 200)
  assert.equal((await rawHttp(new URL('/lib/svg-drawlist.mjs', url).href)).status, 200)
  assert.match(modRes.headers['content-type'], /^text\/javascript/)
  assert.equal(modRes.headers['content-encoding'], 'gzip')
  assert.ok(modRes.headers.etag)
  const mod304 = await rawHttp(new URL('/lib/svg.mjs', url).href, { headers: { 'If-None-Match': modRes.headers.etag } })
  assert.equal(mod304.status, 304)
  // Verify the entire transitive import closure of svg.mjs + svg-canvas.mjs + recap-player.mjs is served (200)
  const visited = new Set()
  const stack = ['svg.mjs', 'svg-canvas.mjs', 'svg-menu.mjs', 'svg-period.mjs', 'month-player.mjs', 'recap-player.mjs', 'recap-atlas.mjs', 'live-moments.mjs', 'conversation-list.mjs', 'timelapse-player.mjs']
  while (stack.length) {
    const name = stack.pop()
    if (visited.has(name)) continue
    visited.add(name)
    const r = await rawHttp(new URL(`/lib/${name}`, url).href)
    assert.equal(r.status, 200, `missing transitive module /lib/${name}`)
    for (const m of r.body.matchAll(/["']\.\/([\w-]+\.mjs)["']/g)) stack.push(m[1])
  }
  assert.equal((await rawHttp(new URL('/favicon.ico', url).href)).status, 204)
  for (const blocked of ['/lib/collect.mjs', '/lib/agents.mjs', '/lib/dashboard.mjs', '/lib/../scripts/office.mjs']) {
    const b = await rawHttp(new URL(blocked, url).href)
    assert.ok(b.status === 403 || b.status === 404, blocked + ' -> ' + b.status)
  }

  // GET / and GET /frame serve real zero-Node 2D pixel-art console + Canvas2D compositor importing /lib/*
  const dashHtml = await rawHttp(panelUrl)
  assert.equal(dashHtml.status, 200)
  for (const mod of ['svg.mjs', 'svg-menu.mjs', 'svg-period.mjs', 'period.mjs', 'svg-canvas.mjs', 'live-moments.mjs', 'conversation-list.mjs']) {
    assert.match(dashHtml.body, new RegExp(`from '/lib/${mod.replace('.', '\\.')}'`), `missing import ${mod}`)
  }
  assert.match(dashHtml.body, /apiUrl\('\/facts'/)
  assert.match(dashHtml.body, /\/conversations/)
  assert.match(dashHtml.body, /\/preferences/)
  assert.match(dashHtml.body, /\/conversation/)
  assert.match(dashHtml.body, /createCanvasRenderer/)
  assert.match(dashHtml.body, /renderer.*svg|#svg/)
  assert.match(dashHtml.body, /theoffice:changed/)
  assert.match(dashHtml.body, /theoffice:visibility/)
  assert.match(dashHtml.body, /event\.source !== parent/)
  assert.match(dashHtml.body, /disconnectEvents/)
  assert.doesNotMatch(dashHtml.body, /id="stop"/, 'panel token hides Stop button')
  assert.doesNotMatch(dashHtml.body, /id="recap"/, 'panel token cannot open a recap')
  assert.match((await rawHttp(url)).body, /<button id="recap"/, 'owner can still open the recap')
  const dashScript = /<script type="module" nonce="[^"]+">([\s\S]*?)<\/script>/.exec(dashHtml.body)?.[1]
  assert.ok(dashScript, 'inline dashboard module script present')
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '--check'], { input: dashScript, encoding: 'utf8' }).status, 0)

  // Verify iframe postMessage behavior: theoffice:visibility pauses Canvas2D & disconnects SSE; theoffice:changed posts to parent.
  {
    const vm = await import('node:vm')
    const posted = [], calls = []
    let msgHandler = null, opened = 0, closed = 0
    const parentObj = { postMessage: (msg, origin) => posted.push({ msg, origin }) }
    const winObj = {
      parent: parentObj,
      addEventListener: (ev, fn) => { if (ev === 'message') msgHandler = fn },
      matchMedia: () => ({ matches: false }),
    }
    const sandbox = {
      window: winObj,
      parent: parentObj,
      document: { hidden: false, addEventListener: () => {} },
      location: { origin: 'http://127.0.0.1:1', search: '?token=t' },
      history: { replaceState: () => {} },
      fetch: () => Promise.resolve({ ok: true, status: 204 }),
      EventSource: class {
        constructor() { opened++ }
        addEventListener() {}
        close() { closed++ }
      },
      URL, URLSearchParams, console,
      st: { view: 'live', range: 'week', backs: { today: 0, week: 0, month: 0 }, quiet: false, zoom: false, theme: 'auto' },
      useSvg: false, live: true, stopped: false, nativeVisible: true, es: null,
      curBack: () => 0, apiUrl: (r) => new URL(r, 'http://127.0.0.1:1'),
      foot: () => {}, refresh: () => calls.push('refresh'),
      art: { querySelector: () => null },
      canvasRenderer: { pause: () => calls.push('pause'), resume: () => calls.push('resume') },
    }
    const snippet = [
      'const isVisible = () => nativeVisible && !document.hidden;',
      dashScript.match(/function persist\(\) \{[\s\S]*?\n\}/)?.[0],
      dashScript.match(/function connectEvents\(\) \{[\s\S]*?\nwindow\.addEventListener\('pagehide'/)?.[0]?.replace(/\nwindow\.addEventListener\('pagehide'$/, ''),
    ].join('\n')
    assert.ok(snippet.includes('theoffice:changed') && snippet.includes('theoffice:visibility'))
    vm.runInNewContext(snippet + '\npersist();connectEvents();', sandbox)
    assert.equal(posted.length, 1)
    assert.equal(posted[0].msg.type, 'theoffice:changed')
    assert.equal(posted[0].origin, '*')
    assert.equal(opened, 1)
    assert.equal(closed, 0)
    // Foreign event.source must be ignored.
    msgHandler({ source: {}, data: { type: 'theoffice:visibility', visible: false } })
    assert.equal(closed, 0)
    // Parent hiding iframe pauses Canvas2D and disconnects SSE; showing resumes & reconnects.
    msgHandler({ source: parentObj, data: { type: 'theoffice:visibility', visible: false } })
    assert.equal(closed, 1)
    assert.ok(calls.includes('pause'))
    msgHandler({ source: parentObj, data: { type: 'theoffice:visibility', visible: true } })
    assert.equal(opened, 2)
    assert.ok(calls.includes('resume'))
    assert.ok(calls.includes('refresh'))
  }

  const frameHtml = await rawHttp(route(panelUrl, '/frame'))
  assert.equal(frameHtml.status, 200)
  assert.match(frameHtml.body, /\/lib\/svg\.mjs/)
  assert.match(frameHtml.body, /\/lib\/svg-canvas\.mjs/)
  assert.match(frameHtml.body, /createCanvasRenderer/)
  const frameScript = /<script type="module" nonce="[^"]+">([\s\S]*?)<\/script>/.exec(frameHtml.body)?.[1]
  assert.ok(frameScript, 'inline frame module script present')
  assert.equal(spawnSync(process.execPath, ['--input-type=module', '--check'], { input: frameScript, encoding: 'utf8' }).status, 0)

  // /conversations returns capability keys and grouped project rows with zero paths/secrets
  const convMetaRes = await rawHttp(route(panelUrl, '/conversations'))
  assert.equal(convMetaRes.status, 200)
  assert.match(convMetaRes.headers['x-office-revision'] ?? '', /^[0-9a-f]{16}$/)
  assert.doesNotMatch(convMetaRes.body, /SUPERSECRET|hunter2|MUST_NEVER_BE_READ|\/Users\/test\/secretproj|\/Users\/test\/codexrepo/)
  const convMeta = JSON.parse(convMetaRes.body)
  assert.ok(Array.isArray(convMeta.groups) && convMeta.groups.length >= 1)
  assert.equal(convMeta.groups.reduce((n, g) => n + g.conversations.length, 0), 6)
  assert.equal((await rawHttp(route(panelUrl, '/conversations'), { headers: { 'X-Office-Revision': convMetaRes.headers['x-office-revision'] } })).status, 204)

  // /facts emits full theoffice/1 JSON across all 6 views, supports gzip + 204 revision, and renders cleanly through JS svg.mjs
  assert.equal((await rawHttp(route(url, '/facts'), { host: 'attacker.invalid' })).status, 403)
  assert.equal((await rawHttp(route(url, '/facts'), { origin: 'https://attacker.invalid' })).status, 403)
  assert.equal((await rawHttp(route(panelUrl, '/facts', { view: 'bad' }))).status, 400)
  assert.equal((await rawHttp(route(panelUrl, '/facts', { renderer: 'bad' }))).status, 400)
  assert.equal((await rawHttp(route(panelUrl, '/facts', { renderer: 'canvas' }))).status, 200)
  for (const view of ['live', 'today', 'week', 'month', 'work', 'timelapse']) {
    const res = await rawHttp(route(panelUrl, '/facts', { view }))
    assert.equal(res.status, 200, view)
    assert.equal(res.headers['x-office-facts'], 'theoffice/1')
    assert.match(res.headers['x-office-revision'] ?? '', /^[0-9a-f]{16}$/)
    assert.doesNotMatch(res.body, /SUPERSECRET|hunter2|MUST_NEVER_BE_READ|supersecrettoken|ghp_/)
    const facts = JSON.parse(res.body)
    assert.equal(facts.spec, 'theoffice/1')
    assert.equal(facts.live.desks.length, 6)
    const svg = view === 'timelapse' ? renderTimelapse(facts, { width: 960, card: true }) : renderSvg(facts, { view: view === 'live' ? 'all' : view, width: 960, card: true })
    assert.match(svg, /^<svg /, view)
    const sameRev = await rawHttp(route(panelUrl, '/facts', { view }), { headers: { 'X-Office-Revision': res.headers['x-office-revision'] } })
    assert.equal(sameRev.status, 204)
    if (view === 'live') {
      for (const response of [res, sameRev]) {
        assert.equal(response.headers['x-office-conversations'], convMetaRes.headers['x-office-revision'])
      }
    }
  }
  const gzRes = await new Promise((resolve, reject) => {
    const target = new URL(route(panelUrl, '/facts', { view: 'month' }))
    const req = http.request(target, { headers: { 'Accept-Encoding': 'gzip' } }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.on('error', reject).end()
  })
  assert.equal(gzRes.status, 200)
  assert.equal(gzRes.headers['content-encoding'], 'gzip')
  assert.equal(JSON.parse(gunzipSync(gzRes.body).toString('utf8')).spec, 'theoffice/1')

  // /status matches schema and counts all 6 agents
  const statusRes = await rawHttp(route(panelUrl, '/status'))
  assert.equal(statusRes.status, 200)
  const statusJson = JSON.parse(statusRes.body)
  assert.equal(statusJson.structuredContent.counts.desks, 6)
  assert.equal(statusJson.structuredContent.counts.asking, 1)

  // /snapshot strips secrets/paths and returns 204 for matching X-Office-Revision
  const snapRes = await rawHttp(route(panelUrl, '/snapshot'))
  assert.equal(snapRes.status, 200)
  assert.doesNotMatch(snapRes.body, /SUPERSECRET|hunter2|MUST_NEVER_BE_READ|supersecrettoken|ghp_|_sid|source_file|\/Users\/test\/secretproj/)
  const snap = JSON.parse(snapRes.body)
  assert.equal(snap.live.desks.length, 6)
  const same = await rawHttp(route(panelUrl, '/snapshot'), { headers: { 'X-Office-Revision': snap.revision } })
  assert.equal(same.status, 204)
  assert.equal(same.body, '')

  // /preferences validation + private file persistence
  const prefs = { view: 'week', range: 'week', quiet: true, zoom: false, backs: { today: 0, week: 1, month: 0 } }
  assert.equal((await rawHttp(route(url, '/preferences'), { method: 'POST', origin: new URL(url).origin, body: JSON.stringify({ bad: 1 }) })).status, 400)
  const saved = await rawHttp(route(url, '/preferences'), { method: 'POST', origin: new URL(url).origin, body: JSON.stringify(prefs) })
  assert.equal(saved.status, 200)
  assert.equal(permits(path.join(cache, 'dashboard-preferences.json'), 0o600), 0o600)
  assert.deepEqual(JSON.parse((await rawHttp(route(url, '/preferences'))).body), prefs)

  // SSE /attention receives initial raised hand list
  const attCtrl = new AbortController()
  const attRes = await fetch(route(url, '/attention'), { signal: attCtrl.signal })
  assert.equal(attRes.status, 200)
  const attReader = attRes.body.getReader()
  let attText = ''
  while (!attText.includes('data:')) {
    const { value, done } = await attReader.read()
    if (done) break
    attText += Buffer.from(value).toString('utf8')
  }
  const hands = JSON.parse(/data: (.*)/.exec(attText)[1])
  assert.equal(hands.length, 1)
  assert.equal(hands[0].agent, 'claude')
  attCtrl.abort()

  // office-mcp reuses running daemon for open_office & resources/read
  const mcp = spawn(mcpBin, [], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  t.after(() => { if (mcp.exitCode === null) mcp.kill('SIGTERM') })
  const mcpLines = createInterface({ input: mcp.stdout })[Symbol.asyncIterator]()
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_office', arguments: { view: 'month', back: 2 } } }) + '\n')
  const openMsg = JSON.parse((await mcpLines.next()).value)
  assert.equal(openMsg.result.structuredContent.url, `${panelUrl}&view=month&back=2`)
  mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'ui://theoffice/dashboard.html' } }) + '\n')
  const resMsg = JSON.parse((await mcpLines.next()).value)
  assert.deepEqual(resMsg.result.contents[0]._meta.ui.csp.frameDomains, [new URL(url).origin])
  mcp.stdin.end()
  await once(mcp, 'exit')

  // Graceful POST /shutdown removes ready file and broadcasts bye
  const evCtrl = new AbortController()
  const evRes = await fetch(route(url, '/events'), { signal: evCtrl.signal })
  const evReader = evRes.body.getReader()
  const shut = await rawHttp(route(url, '/shutdown'), { method: 'POST', origin: new URL(url).origin })
  assert.equal(shut.status, 200)
  let evText = ''
  while (!evText.includes('event: bye')) {
    const { value, done } = await evReader.read()
    if (done) break
    evText += Buffer.from(value).toString('utf8')
  }
  assert.match(evText, /event: bye/)
  evCtrl.abort()
  const [exitCode] = await once(child, 'exit')
  assert.equal(exitCode, 0)
  assert.equal(fs.existsSync(readyPath), false)
})

test('office-mcp survives Node execve (O_NONBLOCK) and delegates open_office to dashboard.mjs without deadlocking', built, async t => {
  // after hooks run in registration order. Shut down the detached child while
  // its private ready file still exists, before removing the synthetic home.
  t.after(() => stopDashboard(t, readyPath))
  const { cache, env } = syntheticSixAgentHome(t)
  const readyPath = path.join(cache, 'dashboard-ready.json')
  // Spawn via Node execve so stdin/stdout start with libuv's O_NONBLOCK flag.
  const child = spawn(process.execPath, ['-e', `process.execve(${JSON.stringify(mcpBin)}, [${JSON.stringify(mcpBin)}], process.env)`], {
    env: { ...env, THEOFFICE_NATIVE_DAEMON: '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  t.after(() => { if (child.exitCode === null) child.kill('SIGTERM') })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }) + '\n')
  assert.equal(JSON.parse((await lines.next()).value).id, 1)
  // Wait briefly so any premature EAGAIN exit would trigger before the second message.
  await new Promise(r => setTimeout(r, 40))
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n')
  assert.equal(JSON.parse((await lines.next()).value).id, 2)
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open_office', arguments: { view: 'week' } } }) + '\n')
  const openMsg = JSON.parse((await lines.next()).value)
  assert.equal(openMsg.id, 3)
  assert.match(openMsg.result.structuredContent.url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]{32}&view=week$/)
  child.stdin.end()
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
})

test('office-daemon runs git commits off the cold /facts path and notifies SSE on completion', built, async t => {
  const { root, env, claudeSess } = syntheticSixAgentHome(t)
  const repo = path.join(root, 'repo')
  fs.mkdirSync(repo, { recursive: true })
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: repo, env: gitEnv }).status, 0)
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hello\n')
  assert.equal(spawnSync('git', ['add', 'a.txt'], { cwd: repo, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['commit', '-q', '-m', 'Add fast git cache'], { cwd: repo, env: gitEnv }).status, 0)
  const sessPath = path.join(claudeSess, `${process.pid}.json`)
  const sess = JSON.parse(fs.readFileSync(sessPath, 'utf8'))
  sess.cwd = repo
  fs.writeFileSync(sessPath, JSON.stringify(sess))

  const { url } = await startDaemon(t, { ...env, THEOFFICE_NO_GIT: '0' }, ['--shared'])
  const route = (p, extra = {}) => {
    const u = new URL(url)
    u.pathname = p
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v))
    return u.href
  }
  const evCtrl = new AbortController()
  t.after(() => evCtrl.abort())
  const evRes = await fetch(route('/events'), { signal: evCtrl.signal })
  const evReader = evRes.body.getReader()

  const t0 = performance.now()
  const first = await rawHttp(route('/facts', { view: 'live' }))
  const firstMs = performance.now() - t0
  assert.equal(first.status, 200)
  assert.ok(firstMs < 500, `cold /facts took ${firstMs.toFixed(1)} ms`)
  const firstFacts = JSON.parse(first.body)
  assert.equal(firstFacts.spec, 'theoffice/1')

  // Wait for background git SSE notification (`why: "git"`).
  let gotChange = false
  const decoder = new TextDecoder()
  let buf = ''
  const sseTimer = setTimeout(() => evCtrl.abort(), 3000)
  try {
    while (!gotChange) {
      const { value, done } = await evReader.read()
      if (done) break
      buf += decoder.decode(value, { stream: true })
      if (buf.includes('"why":"git"')) gotChange = true
    }
  } catch {}
  clearTimeout(sseTimer)
  assert.equal(gotChange, true, `expected SSE why=git event, got: ${buf}`)
  const second = await rawHttp(route('/facts', { view: 'live' }))
  assert.equal(second.status, 200)
  const secondFacts = JSON.parse(second.body)
  const proj = secondFacts.projects.find(p => p.name === 'repo')
  assert.ok(proj, 'repo project present')
  assert.equal(proj.commits, 1)
  assert.equal(proj.top_commits[0].subject, 'Add fast git cache')
})

test('office-daemon serves /waiting, /lib/recap-atlas.json, /recap, /export, /player and resists malformed/oversized/symlink/SSE churn', built, async t => {
  const { root, cache, env } = syntheticSixAgentHome(t)
  const net = await import('node:net')
  // Write a cache-v1.json checkpoint (no sqlite) and symlink decoy that must never be followed
  const d = new Date()
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const realSecret = path.join(root, 'secret.txt')
  fs.writeFileSync(realSecret, 'MUST_NEVER_BE_FOLLOWED')
  const symCache = path.join(cache, 'cache-v1-cold.json')
  try { fs.symlinkSync(realSecret, symCache) } catch {}
  fs.writeFileSync(path.join(cache, 'cache-v1.json'), JSON.stringify({
    v: 1,
    tz: 'UTC',
    files: {
      'claude:r1': {
        kind: 'main',
        sid: 'r1',
        ag: 'claude',
        cwds: { [path.join(root, 'alpha')]: 2 },
        days: { [day]: { a: 600_000, p: 3, t: 5, k: { coding: 5 }, e: ['/a.rs'], h: { 10: 600_000 } } },
      },
    },
  }))

  const { child, url } = await startDaemon(t, env, ['--shared'])
  const ready = JSON.parse(fs.readFileSync(path.join(cache, 'dashboard-ready.json'), 'utf8'))
  const panelUrl = `http://127.0.0.1:${new URL(url).port}/?token=${ready.panelToken}`
  const route = (base, p, extra = {}) => {
    const u = new URL(base)
    u.pathname = p
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v))
    return u.href
  }

  // /waiting allowed for both owner & panel tokens
  for (const base of [url, panelUrl]) {
    const w = await rawHttp(route(base, '/waiting', { view: 'month' }))
    assert.equal(w.status, 200)
    assert.match(w.headers['content-type'], /^image\/svg\+xml/)
    assert.match(w.body, /READING THE MONTH/)
  }

  // /lib/recap-atlas.json serves baked sprite atlas (gzip + plain + 304)
  const atlasGz = await new Promise((resolve, reject) => {
    http.request(new URL('/lib/recap-atlas.json', url), { headers: { 'Accept-Encoding': 'gzip' } }, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    }).on('error', reject).end()
  })
  assert.equal(atlasGz.status, 200)
  assert.equal(atlasGz.headers['content-encoding'], 'gzip')
  assert.ok(JSON.parse(gunzipSync(atlasGz.body).toString('utf8')))
  const atlasPlain = await rawHttp(new URL('/lib/recap-atlas.json', url).href)
  assert.equal(atlasPlain.status, 200)
  assert.ok(JSON.parse(atlasPlain.body))
  const atlas304 = await rawHttp(new URL('/lib/recap-atlas.json', url).href, { headers: { 'If-None-Match': atlasGz.headers.etag } })
  assert.equal(atlas304.status, 304)

  // the score of a year's film, from sounds/, as it is (it is compressed already); nothing else of that folder
  const score = await fetch(new URL('/lib/recap-year.aac', url), { headers: { 'Accept-Encoding': 'gzip' } })
  assert.deepEqual([score.status, score.headers.get('content-type'), score.headers.get('content-encoding')], [200, 'audio/aac', null])
  assert.ok(Buffer.from(await score.arrayBuffer()).equals(fs.readFileSync(new URL('../plugin/sounds/recap-year.aac', import.meta.url))))
  assert.equal((await rawHttp(new URL('/lib/page.mp3', url).href)).status, 404)

  // /recap owner-only, validates year, reads cache-v1.json fallback (symlink ignored!)
  assert.equal((await rawHttp(route(panelUrl, '/recap', { year: d.getFullYear() }))).status, 403)
  assert.equal((await rawHttp(route(url, '/recap', { year: 1999 }))).status, 400)
  assert.equal((await rawHttp(route(url, '/recap', { year: d.getFullYear() + 1 }))).status, 400)
  const recap = await rawHttp(route(url, '/recap', { year: d.getFullYear() }))
  assert.equal(recap.status, 200)
  assert.doesNotMatch(recap.body, /MUST_NEVER_BE_FOLLOWED/)
  const recapJson = JSON.parse(recap.body)
  assert.equal(recapJson.year, d.getFullYear())
  assert.equal(recapJson.totals.prompts, 3)
  assert.equal(recapJson.totals.agent_minutes, 10)

  // /export & /player owner-only, bounded versions ring, CSV/JSON/HTML + 410 unknown revision
  assert.equal((await rawHttp(route(panelUrl, '/export', { revision: '0'.repeat(16), part: 'stats', format: 'json' }))).status, 403)
  assert.equal((await rawHttp(route(url, '/export', { revision: '0'.repeat(16), part: 'stats', format: 'json' }))).status, 410)
  const monthFacts = await rawHttp(route(url, '/facts', { view: 'month' }))
  const mRev = monthFacts.headers['x-office-revision']
  const expJson = await rawHttp(route(url, '/export', { revision: mRev, part: 'stats', format: 'json' }))
  assert.equal(expJson.status, 200)
  assert.equal(JSON.parse(expJson.body).spec, 'theoffice/1')
  const expCsv = await rawHttp(route(url, '/export', { revision: mRev, part: 'stats', format: 'csv' }))
  assert.equal(expCsv.status, 200)
  assert.match(expCsv.headers['content-type'], /^text\/csv/)
  assert.match(expCsv.body, /^project,sessions,subagents/)
  const expHtml = await rawHttp(route(url, '/export', { revision: mRev, part: 'whole', format: 'html' }))
  assert.equal(expHtml.status, 200)
  assert.match(expHtml.body, /renderSvg/)
  assert.equal((await rawHttp(route(url, '/player', { revision: mRev }))).status, 400, 'month revision has no replay')

  // A cached page can outlive the four most recent export revisions.
  const older = route(url, '/facts', { view: 'month', back: 1 })
  const revision = (await rawHttp(older)).headers['x-office-revision']
  for (let back = 2; back <= 5; back++) await rawHttp(route(url, '/facts', { view: 'month', back }))
  assert.equal((await rawHttp(older, { headers: { 'X-Office-Revision': revision } })).status, 204)
  assert.equal((await rawHttp(route(url, '/export', { revision, part: 'stats', format: 'json' }))).status, 200)

  const tlFacts = await rawHttp(route(url, '/facts', { view: 'timelapse' }))
  const tlRev = tlFacts.headers['x-office-revision']
  const playerRes = await rawHttp(route(url, '/player', { revision: tlRev }))
  assert.equal(playerRes.status, 200)
  assert.match(playerRes.body, /renderTimelapse/)

  // Security hardening: malformed HTTP, invalid UTF-8 percent-escape, oversized POST body
  const port = Number(new URL(url).port)
  const rawSend = payload => new Promise(resolve => {
    const sock = net.connect(port, '127.0.0.1', () => sock.end(payload))
    let data = ''
    sock.setTimeout(500, () => sock.destroy())
    sock.on('data', c => { data += c })
    sock.on('close', () => resolve(data))
    sock.on('error', () => resolve(data))
  })
  await rawSend('GARBAGE NOT HTTP\r\n\r\n')
  await rawSend(`GET /%ff%fe?token=x HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`)
  await rawSend(`POST /preferences?token=${new URL(url).searchParams.get('token')} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nContent-Length: 99999\r\n\r\n${'x'.repeat(1024)}`)

  // Daemon still healthy after malformed requests
  assert.equal((await rawHttp(route(url, '/status'))).status, 200)

  // Rapid 100× SSE connect/disconnect churn leaves daemon healthy and responsive
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => {
      const sock = net.connect(port, '127.0.0.1', () => {
        sock.write(`GET /events?token=${new URL(url).searchParams.get('token')} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`)
      })
      sock.once('data', () => { sock.destroy(); resolve() })
      sock.on('error', resolve)
      sock.setTimeout(300, () => { sock.destroy(); resolve() })
    })
  }
  assert.equal((await rawHttp(route(url, '/status'))).status, 200)
  assert.equal(child.exitCode, null)
})

test('native-hot-v1.txt detects new dirs, renamed transcripts, and deleted sessions with zero stale desks, and shutdown preserves foreign ready file', built, async t => {
  const { root, cache, env } = syntheticSixAgentHome(t)
  const now = Date.now()
  const iso = new Date(now).toISOString()

  const readCounts = async (extraArgs = ['--no-ready-file']) => {
    const { child, url } = await startDaemon(t, env, extraArgs)
    const u = new URL(url)
    u.pathname = '/status'
    const res = await rawHttp(u.href)
    assert.equal(res.status, 200)
    const json = JSON.parse(res.body)
    child.kill('SIGTERM')
    await once(child, 'exit')
    return json.structuredContent
  }

  // Run 1 writes 0o600 native-hot-v1.txt with 6 desks.
  const c1 = await readCounts()
  assert.equal(c1.counts.desks, 6)
  assert.equal(permits(path.join(cache, 'native-hot-v1.txt'), 0o600), 0o600)

  // (a) Add a brand-new Antigravity session dir -> must be detected immediately on cold boot.
  const newAg = path.join(root, '.gemini', 'antigravity', 'brain', '33333333-3333-3333-3333-333333333333', '.system_generated', 'logs')
  fs.mkdirSync(newAg, { recursive: true })
  fs.writeFileSync(path.join(newAg, 'transcript.jsonl'), [
    JSON.stringify({ type: 'USER_INPUT', created_at: iso, source: 'USER_EXPLICIT', content: 'hi' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: iso, status: 'RUNNING', tool_calls: [{ name: 'run_command', args: { toolSummary: 'ok' } }] }),
  ].join('\n') + '\n')
  const c2 = await readCounts()
  assert.equal(c2.counts.desks, 7)
  assert.equal(c2.agents.gemini.desks, 2)

  // (b) Rename Cursor transcript file -> still 1 Cursor desk (no ghost duplicate).
  const curDir = path.join(root, '.cursor', 'projects', 'Users-test-cur', 'agent-transcripts')
  fs.renameSync(path.join(curDir, 'cur1.jsonl'), path.join(curDir, 'cur2.jsonl'))
  const c3 = await readCounts()
  assert.equal(c3.counts.desks, 7)
  assert.equal(c3.agents.cursor.desks, 1)

  // (c) Delete Codex rollout -> immediately drops from 7 -> 6 with zero stale desk.
  const d = new Date(now)
  const codexDir = path.join(root, '.codex', 'sessions', String(d.getUTCFullYear()), String(d.getUTCMonth() + 1).padStart(2, '0'), String(d.getUTCDate()).padStart(2, '0'))
  fs.rmSync(codexDir, { recursive: true, force: true })
  const c4 = await readCounts()
  assert.equal(c4.counts.desks, 6)
  assert.equal(c4.agents.codex, undefined)

  // --idle flag + ready file PID ownership guard: shutting down daemon must leave foreign PID record intact.
  const { child, url } = await startDaemon(t, env, ['--shared', '--idle', '1'])
  const readyPath = path.join(cache, 'dashboard-ready.json')
  const foreign = { url: 'http://127.0.0.1:1/?token=' + 'x'.repeat(32), pid: 999999, panelToken: 'y'.repeat(32), version: '6' }
  fs.writeFileSync(readyPath, JSON.stringify(foreign), { mode: 0o600 })
  const u = new URL(url)
  u.pathname = '/shutdown'
  assert.equal((await rawHttp(u.href, { method: 'POST', origin: u.origin })).status, 200)
  await once(child, 'exit')
  assert.equal(JSON.parse(fs.readFileSync(readyPath, 'utf8')).pid, 999999)
})
