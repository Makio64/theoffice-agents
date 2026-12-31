import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { readyFile } from '../plugin/lib/shared-dashboard.mjs'
import { stopDashboard } from './helpers/stop-dashboard.mjs'
import { packagePlugin } from '../scripts/package-plugin.mjs'
import vm from 'node:vm'
import { createOfficeMcp, OFFICE_UI } from '../integrations/mcp/mcp-server.mjs'
import { startDashboard } from '../plugin/lib/dashboard.mjs'
import { fileURLToPath } from 'node:url'

function adapter() {
  let starts = 0
  const mcp = createOfficeMcp({ start: options => { starts++;return startDashboard({ ...options, renderer: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', text: 'synthetic office' }) }) } })
  return { mcp, starts: () => starts }
}

test('MCP discovery has a native conversation entrypoint and starts no activity reader', async t => {
  const { mcp, starts } = adapter();t.after(() => mcp.close())
  const init = await mcp.request('initialize', { protocolVersion: '2025-11-25' })
  assert.equal(init.protocolVersion, '2025-11-25')
  const { tools } = await mcp.request('tools/list')
  assert.equal(tools[0].name, 'open_office')
  assert.equal(tools[0]._meta.ui.resourceUri, OFFICE_UI)
  assert.deepEqual(tools[0]._meta['openai/ui'].entrypoints, [{ type: 'thread' }, { type: 'global' }])
  assert.deepEqual(tools[0]._meta['com.google.antigravity/ui'].entrypoints.map(entry => entry.type), ['aux_pane', 'global'])
  assert.match(tools[0].icons?.[0]?.src ?? '', /^data:image\/png;base64,/, 'Codex lists the entrypoints with the plugin icon')
  assert.equal(tools[0].annotations.openWorldHint, false)
  assert.equal(starts(), 0)
})

test('MCP rejects arbitrary inputs before starting a server, and never exposes activity in tool output', async t => {
  const { mcp, starts } = adapter();t.after(() => mcp.close())
  for (const args of [{ file: '/private/session' }, { view: 'bad' }, { view: 'live', back: 1 }, { view: 'month', back: 1.2 }, { range: 'today' }, { quiet: 'yes' }, { zoom: 1 }]) {
    assert.equal((await mcp.request('tools/call', { name: 'open_office', arguments: args })).isError, true)
  }
  assert.equal(starts(), 0)
  const result = await mcp.request('tools/call', { name: 'open_office', arguments: { view: 'month', back: 2 } })
  assert.equal(result.structuredContent.view, 'month')
  assert.equal(new URL(result.structuredContent.url).searchParams.get('back'), '2')
  assert.doesNotMatch(JSON.stringify(result), /synthetic office|<svg/)
  const page = await fetch(result.structuredContent.url)
  assert.equal(page.status, 200)
  assert.doesNotMatch(await page.text(), /id="stop"/)
  const narrow = await mcp.request('tools/call', { name: 'open_office', arguments: { quiet: true, zoom: false } })
  const flags = new URL(narrow.structuredContent.url).searchParams
  assert.equal(flags.get('quiet'), '1')
  assert.equal(flags.get('zoom'), '0')
})

test('MCP App resource shares its private loopback origin, bridges tool results, and closes cleanly', async t => {
  const { mcp, starts } = adapter();t.after(() => mcp.close())
  const { contents: [resource] } = await mcp.request('resources/read', { uri: OFFICE_UI })
  const opened = await mcp.request('tools/call', { name: 'open_office', arguments: { view: 'week' } })
  assert.equal(starts(), 1)
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
  assert.deepEqual(resource._meta.ui.csp.frameDomains, [new URL(opened.structuredContent.url).origin])
  const code = /<script>([\s\S]*?)<\/script>/.exec(resource.text)[1]
  assert.doesNotThrow(() => new vm.Script(code))
  const messages = [], callbacks = {}, frame = { addEventListener() {} }, fallback = {}
  const parent = { postMessage: value => messages.push(value) }
  vm.runInNewContext(code, { URL, parent, setTimeout() {}, window: { addEventListener: (name, callback) => { callbacks[name] = callback } }, document: { addEventListener() {}, getElementById: id => id === 'office' ? frame : fallback } })
  assert.equal(messages[0].method, 'ui/initialize')
  callbacks.message({ source: parent, data: { jsonrpc: '2.0', id: 'office-init', result: { hostContext: {} } } })
  assert.equal(messages[1].method, 'ui/notifications/initialized')
  callbacks.message({ source: {}, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { url: opened.structuredContent.url } } } })
  assert.equal(frame.src, undefined, 'messages from nested content cannot control the frame')
  callbacks.message({ source: parent, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { url: opened.structuredContent.url } } } })
  assert.equal(frame.src, opened.structuredContent.url)
  callbacks.message({ source: parent, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { structuredContent: { url: 'https://external.example/' } } } })
  assert.equal(frame.src, opened.structuredContent.url, 'tool data cannot redirect the panel to an external site')
  await mcp.close()
  await assert.rejects(fetch(opened.structuredContent.url))
})

function client(t, script, env) {
  const child = spawn(process.execPath, [script], { cwd: env.HOME, env })
  const ended = once(child, 'exit')
  t.after(() => { if (child.exitCode === null) child.kill() })
  let stderr = '', id = 0
  child.stderr.on('data', chunk => { stderr += chunk })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  return {
    async call(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
      const { value } = await lines.next()
      assert.ok(value, stderr || 'MCP ended before sending a reply')
      const response = JSON.parse(value)
      assert.equal(response.id, id)
      return response
    },
    async close() {
      child.stdin.end()
      assert.deepEqual(await ended, [0, null])
      assert.equal(stderr, '')
    },
  }
}

test('two real stdio hosts share one panel and leave it running for the browser on disconnect', { timeout: 30000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-mcp-'))
  const cache = path.join(home, 'cache')
  const file = readyFile(cache)
  const env = {
    HOME: home, PATH: process.env.PATH, THEOFFICE_HOME: home, THEOFFICE_CACHE_DIR: cache,
    THEOFFICE_NO_OPEN: '1', THEOFFICE_NO_NOVI: '1', THEOFFICE_NO_GIT: '1', THEOFFICE_AGENTS: 'codex,gemini',
  }
  t.after(async () => {
    try { await stopDashboard(t, file) }
    finally { fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }) }
  })
  const bundle = packagePlugin(path.join(home, 'Portable plugin'))
  const codex = client(t, fileURLToPath(new URL('../integrations/mcp/mcp.mjs', import.meta.url)), env)
  const antigravity = client(t, path.join(bundle, 'scripts/mcp.mjs'), env)
  const init = await codex.call('initialize', { protocolVersion: '2025-03-26' })
  assert.equal(init.result.protocolVersion, '2025-03-26')
  assert.equal((await codex.call('unknown/method')).error.code, -32601)
  const status = async host => (await host.call('tools/call', { name: 'office_status' })).result
  const before = await status(codex)
  assert.equal(before.structuredContent.counts.desks, 0)
  assert.equal(fs.existsSync(file), false, 'headcount alone starts no listener')

  const [opened, resource] = await Promise.all([
    codex.call('tools/call', { name: 'open_office', arguments: { view: 'month', back: 2 } }),
    antigravity.call('resources/read', { uri: OFFICE_UI }),
  ])
  const ready = JSON.parse(fs.readFileSync(file, 'utf8'))
  const month = new URL(opened.result.structuredContent.url)
  const owner = new URL(ready.url)
  assert.equal(month.origin, owner.origin)
  assert.equal(month.searchParams.get('token'), ready.panelToken)
  assert.ok(resource.result.contents[0].text.includes(ready.panelToken))
  assert.ok(!JSON.stringify([opened, resource]).includes(owner.searchParams.get('token')))
  assert.equal((await fetch(month)).status, 200)
  const shutdown = new URL('/shutdown', owner)
  shutdown.searchParams.set('token', ready.panelToken)
  assert.equal((await fetch(shutdown, { method: 'POST', headers: { Origin: owner.origin } })).status, 403)

  await codex.close()
  const replay = await antigravity.call('tools/call', { name: 'open_office', arguments: { view: 'timelapse' } })
  const url = new URL(replay.result.structuredContent.url)
  assert.equal(url.origin, month.origin)
  assert.equal((await fetch(url)).status, 200)
  assert.deepEqual(await status(antigravity), before)
  await antigravity.close()
  assert.equal((await fetch(month, { method: 'HEAD' })).status, 200)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, ready.pid)
})

test('quick headcounts distinguish waiting on people and agents without loading history or returning names', async t => {
  let reads = 0
  const mcp = createOfficeMcp({ start: () => assert.fail('no dashboard'), collectFacts: async options => {
    assert.deepEqual(options, { view: 'live', firstLight: true })
    reads++
    return { live: { desks: [
      { agent: 'codex', state: 'asking', project: 'private', title: 'private' },
      { agent: 'gemini', state: 'waiting_on_agents', interns: [{ description: 'private' }] },
      { agent: 'codex', state: 'working', activity: { label: 'private' } },
    ] } }
  } })
  t.after(() => mcp.close())
  const call = args => mcp.request('tools/call', { name: 'office_status', arguments: args })
  assert.equal((await call({ path: '/etc' })).isError, true)
  assert.equal(reads, 0)
  const answer = await call({})
  assert.doesNotMatch(JSON.stringify(answer), /private|token=|<svg/)
  assert.equal(answer.structuredContent.counts.desks, 3)
  assert.equal(answer.structuredContent.agents.codex.asking, 1)
  assert.equal(answer.structuredContent.agents.codex.working, 1)
  assert.equal(answer.structuredContent.agents.gemini.waiting, 1)
  assert.equal(answer.structuredContent.agents.gemini.interns, 1)
  assert.match(answer.content[0].text, /codex .*1 asking you/)
  assert.match(answer.content[0].text, /gemini — 1 desk, .*1 intern\./)
})

test('the lightweight headcount matches the live drawing, including idle classes and partial meetings', async t => {
  const { officeCounts } = await import('../plugin/lib/svg.mjs')
  const facts = { now: { iso: '2026-12-28T12:00:00Z' }, live: { desks: [
    { agent: 'codex', state: 'working', activity: { kind: 'thinking' } },
    { agent: 'gemini', state: 'idle', idle_reason: 'error' },
    { agent: 'gemini', state: 'idle', idle_reason: 'break' },
    { agent: 'codex', state: 'idle', idle_reason: 'break', last_seen: '2026-12-27T12:00:00Z' },
    { agent: 'codex', state: 'idle', idle_reason: 'stalled' },
    { state: 'waiting_on_agents', interns: [null, {}], meetings: [{ agents_running: 3 }, {}, null] },
  ] } }
  const mcp = createOfficeMcp({ collectFacts: () => facts })
  t.after(() => mcp.close())
  const { structuredContent } = await mcp.request('tools/call', { name: 'office_status' })
  assert.deepEqual(structuredContent.counts, officeCounts(facts))
  assert.equal(structuredContent.agents.claude.meetingAgents, 3)
})

test('mcp.mjs hands stdio straight to trusted native office-mcp by default when built, and THEOFFICE_MCP_JS=1 keeps JS fallback', { skip: !fs.existsSync(fileURLToPath(new URL('../plugin/bin/office-mcp', import.meta.url))) || !process.getuid || !process.execve }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-native-mcp-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const env = { HOME: home, PATH: process.env.PATH, THEOFFICE_HOME: home, THEOFFICE_CACHE_DIR: home, THEOFFICE_NO_OPEN: '1' }
  const host = client(t, fileURLToPath(new URL('../integrations/mcp/mcp.mjs', import.meta.url)), env)
  const init = await host.call('initialize', { protocolVersion: '2025-06-18' })
  assert.equal(init.result.protocolVersion, '2025-06-18')
  assert.match(init.result.serverInfo.icons?.[0]?.src ?? '', /^data:image\/png;base64,/)
  const listed = await host.call('tools/list')
  assert.match(listed.result.tools[0].icons?.[0]?.src ?? '', /^data:image\/png;base64,/)
  const st = await host.call('tools/call', { name: 'office_status' })
  assert.equal(st.result.structuredContent.counts.desks, 0)
  await host.close()
  const jsHost = client(t, fileURLToPath(new URL('../integrations/mcp/mcp.mjs', import.meta.url)), { ...env, THEOFFICE_MCP_JS: '1' })
  assert.equal((await jsHost.call('tools/call', { name: 'office_status' })).result.structuredContent.counts.desks, 0)
  await jsHost.close()
})

test('unreadable agents and invalid counters never become an all-clear or leak a value', async () => {
  for (const facts of [{ live: { desks: [] }, notes: ['other agents unreadable'] },
    { live: { desks: [{ meetings: [{ agents_running: 'private' }] }] } }]) {
    const mcp = createOfficeMcp({ collectFacts: async () => facts })
    const answer = await mcp.request('tools/call', { name: 'office_status' })
    assert.equal(answer.isError, true)
    assert.doesNotMatch(JSON.stringify(answer), /private/)
    await mcp.close()
  }
})

test('native navigation respects Codex links, updates an Antigravity tab once, pauses and tears down', async t => {
  const { mcp } = adapter()
  t.after(() => mcp.close())
  const resource = (await mcp.request('resources/read', { uri: OFFICE_UI })).contents[0]
  const open = async args => (await mcp.request('tools/call', { name: 'open_office', arguments: args })).structuredContent
  const live = await open({})
  const navigations = [], visibility = [], fallback = {}, events = {}
  const parent = { postMessage() {} }
  const frame = {
    addEventListener() {},
    contentWindow: { postMessage(msg, origin) { visibility.push([msg.visible, origin]) } },
    set src(value) { navigations.push(value) }, get src() { return navigations.at(-1) },
    removeAttribute(attr) { assert.equal(attr, 'src');navigations.push(null) },
  }
  const document = { addEventListener() {}, getElementById: key => key === 'office' ? frame : fallback }
  vm.runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(resource.text)[1], {
    URL, parent, window: { addEventListener: (key, fn) => { events[key] = fn } }, document,
    setTimeout(fn) { events.timeout = fn }, clearTimeout() {},
    IntersectionObserver: class { constructor(fn) { events.observe = fn } observe() {} },
  })
  const emit = body => events.message({ source: parent, data: { jsonrpc: '2.0', ...body } })
  const context = url => ({ 'openai/deepLink': { url } })
  const tool = result => emit({ method: 'ui/notifications/tool-result', params: { structuredContent: result } })
  const go = url => emit({ method: 'openai/notifications/navigate', params: { url } })
  emit({ id: 'office-init', result: { hostContext: context('/?view=month&back=1') } })
  tool(live)
  events.timeout()
  assert.equal(navigations.length, 1)
  assert.equal(frame.src, (await open({ view: 'month', back: 1 })).url)
  const path = '/?view=timelapse&range=yesterday'
  go(path)
  emit({ method: 'ui/notifications/host-context-changed', params: context(path) })
  assert.equal(navigations.length, 2, 'the compatibility event does not reload the page')
  assert.equal(frame.src, (await open({ view: 'timelapse', range: 'yesterday' })).url)
  tool(live)
  tool(live)
  assert.equal(navigations.length, 3)
  assert.equal(fallback.href, live.url)
  for (const url of ['//evil.example/', '/shutdown', '/?view=week&back=9999', '/?view=oops', '/?token=bad', '/?view=live&view=week', '/?view=week#fragment']) go(url)
  tool({ url: live.url.replace('/?', '/shutdown?') })
  assert.equal(navigations.length, 3)
  for (const isIntersecting of [false, true]) events.observe([{ isIntersecting }])
  const origin = new URL(live.url).origin
  assert.deepEqual(visibility, [[false, origin], [true, origin]])
  events.message({ source: frame.contentWindow, origin, data: { type: 'theoffice:changed' } })
  tool(live)
  assert.equal(navigations.length, 4, 'a click inside the office lets a later launch return to Live')
  emit({ method: 'ui/resource-teardown', id: 42 })
  go('/?view=today')
  assert.equal(frame.src, null)
})
