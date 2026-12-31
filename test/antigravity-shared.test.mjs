import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { readReady, readyIsLive, stopReady } from '../integrations/antigravity/sidecar.mjs'
import { startDashboard } from '../plugin/lib/dashboard.mjs'
import { ACTIONS_VERSION, readyFile } from '../plugin/lib/shared-dashboard.mjs'
import { packagePlugin } from '../scripts/package-plugin.mjs'

test('the legacy App port relays only panel traffic and stopping it leaves the shared dashboard up', { timeout: 15000 }, async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-shared-sidecar-'))
  const data = path.join(home, 'sidecar')
  const panelToken = 'p'.repeat(32)
  const appToken = 'antigravity-ui-token'
  let renders = 0
  const app = await startDashboard({
    sharedToken: panelToken, watcher: null, preferenceFile: null,
    renderer: async () => {
      renders++
      return { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', text: 'from shared renderer', facts: { spec: 'theoffice/1', sources: { files_scanned: 1 } } }
    },
  })
  t.after(async () => {
    await app.close()
    fs.rmSync(home, { recursive: true, force: true })
  })
  fs.writeFileSync(readyFile(home), JSON.stringify({ pid: process.pid, version: ACTIONS_VERSION, url: app.url, panelToken }), { mode: 0o600 })
  const bundle = packagePlugin(path.join(home, 'Legacy plugin'), { sidecar: true })
  const probe = net.createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const child = spawn(process.execPath, [path.join(bundle, 'integrations/antigravity/sidecar.mjs')], {
    cwd: home, env: {
      HOME: home, THEOFFICE_HOME: home, THEOFFICE_CACHE_DIR: home, ANTIGRAVITY_EXECUTABLE_DATA_DIR: data,
      ANTIGRAVITY_SIDECAR_WEB_PORT: String(port), ANTIGRAVITY_SIDECAR_UI_TOKEN: appToken,
    },
  })
  const ended = once(child, 'exit')
  t.after(() => { if (child.exitCode === null) child.kill() })
  await once(child.stdout, 'data')
  const ready = readReady(data)
  assert.equal(ready.pane, port)
  assert.equal(await readyIsLive(ready), true)
  const origin = 'http://127.0.0.1:' + port
  const route = name => origin + name + '?token=' + appToken + '&conversationId=private'
  const page = await fetch(route('/'))
  assert.equal(page.status, 200)
  const html = await page.text()
  assert.match(html, /<title>The Office<\/title>/)
  const ownerToken = new URL(app.url).searchParams.get('token')
  for (const token of [ownerToken, panelToken]) {
    assert.ok(!JSON.stringify(ready).includes(token))
    assert.ok(!html.includes(token))
    assert.equal((await fetch(origin + '/?token=' + token)).status, 403)
  }
  assert.equal((await fetch(route('/') + '&token=' + appToken)).status, 403)
  assert.equal((await fetch(route('/snapshot'), { headers: { Origin: 'https://example.org' } })).status, 403)
  const forged = await new Promise((resolve, reject) => {
    http.get(route('/snapshot'), { headers: { Host: 'example.org' } }, res => { res.resume();resolve(res.statusCode) }).on('error', reject)
  })
  assert.equal(forged, 403)
  assert.equal((await fetch(route('/shutdown'), { method: 'POST', headers: { Origin: origin } })).status, 403)
  assert.equal((await fetch(route('/history'))).status, 403)
  assert.equal((await fetch(route('/conversation'), { method: 'POST' })).status, 403)
  assert.equal((await fetch(origin + '/lib/svg-menu.mjs')).status, 200)
  assert.equal((await fetch(origin + '/lib/recap-atlas.json')).status, 200)
  assert.equal(renders, 0)
  const snapshot = await fetch(route('/snapshot').replace('127.0.0.1', 'localhost'))
  assert.equal((await snapshot.json()).text, 'from shared renderer')
  assert.equal(renders, 1)
  const factsRes = await fetch(route('/facts'))
  assert.equal(factsRes.status, 200)
  assert.equal(factsRes.headers.get('x-office-facts'), 'theoffice/1')
  assert.equal(factsRes.headers.get('cache-control'), 'no-store')
  assert.equal((await factsRes.json()).spec, 'theoffice/1')
  assert.equal(renders, 1, '/facts reuses cached snapshot')

  const stream = await fetch(route('/events'), { headers: { Origin: origin } })
  assert.equal(stream.status, 200)
  assert.equal(app.listeners, 1)
  assert.equal(await stopReady(data), true)
  assert.deepEqual(await ended, [0, null])
  await stream.body.cancel().catch(() => {})
  await t.waitFor(() => app.listeners === 0)
  assert.equal(readReady(data), null)
  // A stale or misplaced record must never let the stop helper shut down
  // the shared listener, even if it names its private management address.
  fs.writeFileSync(path.join(data, 'ready.json'), JSON.stringify({ ...ready, pid: process.pid, url: app.url }))
  assert.equal(await stopReady(data), false)
  assert.equal((await fetch(app.url, { method: 'HEAD' })).status, 200)
})
