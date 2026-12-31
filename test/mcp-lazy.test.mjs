import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { registerHooks } from 'node:module'

// Other suites import the dashboard at module scope. Observe a fresh host here.
test('MCP discovery and shared status leave the server, collector and renderers unloaded', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-mcp-lazy-'))
  const previous = process.env
  process.env = { HOME: home, THEOFFICE_HOME: home, THEOFFICE_CACHE_DIR: home }
  t.after(() => { process.env = previous;fs.rmSync(home, { recursive: true, force: true }) })
  const loaded = new Set()
  const hook = registerHooks({
    load(url, context, next) {
      if (url.endsWith('/plugin/scripts/dashboard.mjs')) assert.fail('A warm transport must not launch another server')
      if (url.includes('/plugin/lib/')) loaded.add(path.basename(url))
      return next(url, context)
    },
  })
  t.after(() => hook.deregister())
  const { createOfficeMcp, OFFICE_UI } = await import('../integrations/mcp/mcp-server.mjs')
  const mcp = createOfficeMcp()
  t.after(() => mcp.close())
  for (const method of ['initialize', 'tools/list', 'resources/list', 'ping']) await mcp.request(method)
  const open = args => mcp.request('tools/call', { name: 'open_office', arguments: args })
  assert.equal((await open({ view: 'week', back: 521 })).isError, true)
  assert.deepEqual([...loaded], [])

  const { ACTIONS_VERSION, readyFile } = await import('../plugin/lib/shared-dashboard.mjs')
  const panelToken = 'p'.repeat(32)
  const seen = []
  const server = http.createServer((req, res) => {
    seen.push([req.method, req.url])
    if (req.method === 'HEAD') res.setHeader('X-Office-Actions', ACTIONS_VERSION)
    else res.writeHead(302, { Location: '/private' })
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}/?token=${'o'.repeat(32)}`
  fs.writeFileSync(readyFile(home), JSON.stringify({ pid: process.pid, version: ACTIONS_VERSION, url, panelToken }), { mode: 0o600 })
  assert.ok((await open({})).structuredContent.url.includes(panelToken))
  assert.ok((await mcp.request('resources/read', { uri: OFFICE_UI })).contents[0].text.includes(panelToken))
  const answer = await mcp.request('tools/call', { name: 'office_status' })
  assert.equal(answer.isError, true)
  assert.deepEqual(seen.filter(([method]) => method !== 'HEAD'), [['GET', '/status?token=' + panelToken]])
  assert.deepEqual([...loaded], ['shared-dashboard.mjs'])
})
