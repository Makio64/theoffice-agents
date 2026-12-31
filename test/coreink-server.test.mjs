import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { startCanvas } from '../integrations/coreink/server.mjs'
import { renderCanvas } from '../integrations/coreink/canvas.mjs'
import { SAMPLE, emptyFacts } from './helpers/facts.mjs'

test('a screen can only read the device-specific snapshot and no request selects files or views', async t => {
  let reads = 0
  const app = await startCanvas({ collectFacts: async () => { reads++;return SAMPLE } })
  t.after(() => app.close())
  assert.deepEqual(app.addresses, [])
  const preview = new URL(app.url)
  preview.pathname = '/'
  assert.match(await (await fetch(preview)).text(), /<canvas width="200" height="200"/)
  for (const pathname of ['/snapshot', '/frame', '/shutdown', '/preferences', '/events']) {
    const target = new URL(app.url)
    target.pathname = pathname
    assert.equal((await fetch(target)).status, 404)
  }
  for (const suffix of ['&token=duplicate', '&view=live', 'x']) assert.equal((await fetch(app.url + suffix)).status, 403)
  assert.equal((await fetch(app.url, { method: 'POST' })).status, 405)
  assert.equal((await fetch(app.url, { headers: { Origin: 'https://other.example' } })).status, 403)
  const wrongHost = await new Promise((resolve, reject) => {
    http.get(app.url, { headers: { Host: 'other.example:' + app.port } }, res => { res.resume();resolve(res.statusCode) }).once('error', reject)
  })
  assert.equal(wrongHost, 403)
  assert.equal(reads, 0)
  const [a, b] = await Promise.all([fetch(app.url), fetch(app.url)])
  assert.equal(reads, 1)
  assert.equal(a.headers.get('content-length'), '5000')
  assert.equal(a.headers.get('content-encoding'), null)
  assert.equal(a.headers.get('cache-control'), 'no-store')
  assert.deepEqual(Buffer.from(await a.arrayBuffer()), renderCanvas(SAMPLE))
  assert.equal(b.headers.get('etag'), a.headers.get('etag'))
  await b.arrayBuffer()
})

test('a screen asleep across collections needs new bytes only when visible pixels change', async t => {
  let facts = SAMPLE
  const app = await startCanvas({ cacheMs: 0, collectFacts: async opts => {
    assert.deepEqual(opts, { view: 'live', firstLight: true })
    return facts
  } })
  t.after(() => app.close())
  const tag = (await fetch(app.url, { method: 'HEAD' })).headers.get('etag')
  assert.match(tag, /^"[0-9a-f]{16}"$/)
  const check = () => fetch(app.url, { headers: { 'If-None-Match': tag } })
  facts = { ...SAMPLE, generated_at: new Date().toISOString(), projects: [] }
  const unchanged = await check()
  assert.equal(unchanged.status, 304)
  assert.equal((await unchanged.arrayBuffer()).byteLength, 0)
  facts = { error: 'private' }
  assert.equal((await check()).status, 503)
  facts = emptyFacts()
  const updated = await check()
  assert.equal(updated.status, 200)
  assert.notEqual(updated.headers.get('etag'), tag)
  assert.deepEqual(Buffer.from(await updated.arrayBuffer()), renderCanvas(facts))
})
