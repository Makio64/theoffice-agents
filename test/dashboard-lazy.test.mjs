import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import { basename } from 'node:path'

// Keep this test in a separate process from tests that import the renderers.
test('the launcher, reuse probe and menu stream leave drawings, players and page assets unloaded', async t => {
  const loaded = new Set()
  const hook = registerHooks({
    load(url, context, next) {
      if (url.includes('/plugin/lib/')) loaded.add(basename(url))
      return next(url, context)
    },
  })
  t.after(() => hook.deregister())
  const reads = []
  const read = fs.readFileSync
  t.mock.method(fs, 'readFileSync', function (file, ...args) {
    if (typeof file === 'string' && basename(file) === 'svg-menu.mjs') reads.push(file)
    return read(file, ...args)
  })
  await import('../plugin/scripts/dashboard.mjs')
  const { startDashboard } = await import('../plugin/lib/dashboard.mjs')
  const app = await startDashboard({ collectFacts: () => ({ live: { desks: [] } }), watcher: null, preferenceFile: null })
  t.after(() => app.close())
  assert.equal((await fetch(app.url, { method: 'HEAD' })).status, 200)
  const url = new URL(app.url)
  url.pathname = '/attention'
  const stream = await fetch(url, { signal: AbortSignal.timeout(10000) })
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  while (!text.includes('data: []')) {
    const { value, done } = await reader.read()
    assert.equal(done, false)
    text += value
  }
  await reader.cancel()
  assert.equal(reads.length, 0)
  assert.deepEqual([...loaded].filter(name => /^(?:svg|ascii|annual-recap|recap|http-response)|-(?:page|player)\.mjs$/.test(name)), [])

  assert.equal((await fetch(app.url)).status, 200)
  assert.ok(loaded.has('dashboard-page.mjs'))
  assert.ok(!loaded.has('recap-atlas.mjs') && !loaded.has('recap-player.mjs'), 'the recap waits to be asked for')
  assert.equal(reads.length, 0)
  for (let i = 0; i < 2; i++) {
    const response = await fetch(new URL('/lib/svg-menu.mjs', app.url))
    assert.equal(response.status, 200)
    assert.match(await response.text(), /renderMenu/)
  }
  assert.equal(reads.length, 1)
})
