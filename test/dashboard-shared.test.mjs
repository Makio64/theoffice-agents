import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ACTIONS_VERSION, startDashboard } from '../plugin/lib/dashboard.mjs'
import { emptyFacts, monthFacts, timelapseFacts } from './helpers/facts.mjs'

const sharedToken = 'x'.repeat(32)

function endpoint(app, pathname, args = {}) {
  const url = new URL(pathname, app.url)
  url.search = new URLSearchParams({ token: sharedToken, ...args })
  return url
}

test('shared panels can read and interact without owner privileges or private headcount data', async t => {
  let reads = 0
  let change
  const app = await startDashboard({
    sharedToken, watcher: ({ onChange }) => { change = onChange;return { stop() {} } },
    collectFacts: async () => {
      reads++
      const facts = emptyFacts()
      facts.live.desks = [{ agent: 'codex', state: 'asking', title: 'secret', project: 'private' }]
      return facts
    },
  })
  t.after(() => app.close())
  const panel = endpoint(app, '/')
  const page = await fetch(panel)
  assert.equal(page.headers.get('x-office-actions'), ACTIONS_VERSION)
  const html = await page.text()
  assert.ok(!html.includes(new URL(app.url).searchParams.get('token')))
  assert.doesNotMatch(html, /id="stop"/)
  assert.match(await (await fetch(app.url)).text(), />Pause view</)
  const post = { method: 'POST', headers: { Origin: panel.origin } }
  for (const route of ['/stop', '/restart', '/shutdown']) {
    assert.equal((await fetch(endpoint(app, route), post)).status, 403)
  }
  assert.equal((await fetch(endpoint(app, '/attention'))).status, 403)
  const status = endpoint(app, '/status')
  assert.equal((await fetch(status, post)).status, 405)
  assert.equal((await fetch(endpoint(app, '/status', { view: 'month' }))).status, 400)
  assert.equal((await fetch(endpoint(app, '/status', { token: 'no' }))).status, 403)
  assert.equal(reads, 0)
  const stream = await fetch(endpoint(app, '/events'))
  t.after(() => stream.body.cancel())
  const batch = await Promise.all([fetch(status), fetch(status)])
  for (const response of batch) {
    const result = await response.json()
    assert.equal(result.structuredContent.counts.asking, 1)
    assert.doesNotMatch(JSON.stringify(result), /private|secret/)
  }
  assert.equal(reads, 1)
  change('sessions')
  assert.equal((await fetch(status)).status, 200)
  assert.equal(reads, 2)
})

test('shared headcounts recover after a failed read and reuse a recent live scan', async t => {
  let reads = 0
  const app = await startDashboard({ sharedToken, collectFacts: async () => {
    if (++reads === 1) throw Error('private details')
    return emptyFacts()
  } })
  t.after(() => app.close())
  const status = endpoint(app, '/status')
  const bad = await fetch(status)
  assert.equal(bad.status, 503)
  assert.doesNotMatch(await bad.text(), /private/)
  assert.equal((await fetch(endpoint(app, '/snapshot'))).status, 200)
  assert.equal((await fetch(status)).status, 200)
  assert.equal(reads, 2)
})

test('current period views share a history read across widths and file activity, keeping other periods independent', async t => {
  let reads = 0, change
  const app = await startDashboard({
    sharedToken, watcher: ({ onChange }) => { change = onChange;return { stop() {} } },
    collectFacts: async () => { reads++;return emptyFacts() },
    renderer: async (selection, { collectFacts }) => ({
      facts: await collectFacts({ view: selection.view, back: selection.back }), svg: '<svg/>', text: 'ok',
    }),
  })
  t.after(() => app.close())
  const stream = await fetch(endpoint(app, '/events'))
  t.after(() => stream.body.cancel())
  async function snapshot(width, back = 0) {
    return (await (await fetch(endpoint(app, '/snapshot', { view: 'week', width, back }))).json()).revision
  }
  const [first, second] = await Promise.all([snapshot(720), snapshot(960)])
  assert.ok(first && second && first !== second)
  assert.equal(reads, 1)
  change('others')
  assert.equal(await snapshot(720), first)
  assert.equal(reads, 1)
  assert.ok(await snapshot(720, 1))
  assert.equal(reads, 2)
})

test('Live, Week and Work share one full collection in either order, never across pages', async t => {
  for (const first of ['live', 'week', 'work']) {
    const reads = []
    const app = await startDashboard({
      sharedToken, watcher: null, cacheMs: 60_000,
      collectFacts: options => { reads.push(options);return emptyFacts() },
    })
    t.after(() => app.close())
    async function draw(view, back = 0) {
      const result = await fetch(endpoint(app, '/snapshot', { view, back }))
      assert.equal(result.status, 200)
      return (await result.json()).revision
    }
    await draw(first)
    const revisions = await Promise.all(['week', 'live', 'work'].map(view => draw(view)))
    assert.equal(new Set(revisions).size, 3)
    assert.equal(reads.length, 1)
    assert.equal(reads[0].deskSources, true)
    await draw('week', 1)
    await draw('work', 1)
    assert.equal(reads.length, 2)
    await draw('week', 2)
    await draw('today')
    assert.equal(reads.length, 4)
  }
})

test('a long historical read leaves the shared menu responsive without opening history twice', { timeout: 10_000 }, async t => {
  const started = Promise.withResolvers()
  const gate = Promise.withResolvers()
  const reads = []
  const app = await startDashboard({
    sharedToken, watcher: null,
    collectFacts: async options => {
      reads.push(options)
      if (options.view !== 'month') return emptyFacts()
      started.resolve()
      await gate.promise
      return monthFacts()
    },
  })
  t.after(() => { gate.resolve();return app.close() })
  const pending = fetch(endpoint(app, '/snapshot', { view: 'month' }))
  await started.promise
  const url = new URL(app.url)
  url.pathname = '/attention'
  const stream = await fetch(url, { signal: AbortSignal.timeout(5000) })
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  while (!text.includes('data: []')) {
    const message = await reader.read()
    assert.ok(!message.done)
    text += message.value
  }
  assert.equal(reads.length, 2)
  assert.equal(reads[1].firstLight, true)
  const status = await fetch(endpoint(app, '/status'), { signal: AbortSignal.timeout(5000) })
  assert.equal(status.status, 200)
  assert.equal(reads[2].firstLight, true)
  assert.equal(reads[2].deskSources, undefined)
  assert.equal(reads.filter(r => r.view === 'month').length, 1)
  gate.resolve()
  assert.equal((await pending).status, 200)
  await reader.cancel()
})

function hiddenTimers(t) {
  const timers = new Map()
  const schedule = globalThis.setTimeout, cancel = globalThis.clearTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 8_000) return schedule(fn, ms, ...args)
    const handle = { unref() {}, refresh() { return this } }
    timers.set(handle, fn)
    return handle
  })
  t.mock.method(globalThis, 'clearTimeout', handle => { if (!timers.delete(handle)) cancel(handle) })
  return {
    timers, schedule,
    expire() {
      assert.equal(timers.size, 1)
      const [handle, fn] = timers.entries().next().value
      timers.delete(handle)
      fn()
    },
  }
}

test('idle cleanup drops large drawings after the last view, preserving a quick switch', async t => {
  const { timers, schedule, expire } = hiddenTimers(t)
  let renders = 0
  const app = await startDashboard({
    sharedToken, watcher: null, cacheMs: 120_000,
    renderer: async () => ({ svg: '<svg/>', text: String(++renders) }),
  })
  t.after(() => app.close())
  const snapshot = async () => (await (await fetch(endpoint(app, '/snapshot'))).json()).revision
  const first = await snapshot()
  assert.equal(timers.size, 1)
  const stream = await fetch(endpoint(app, '/events'))
  assert.equal(timers.size, 0)
  assert.equal(await snapshot(), first)
  await stream.body.cancel()
  for (let i = 0; i < 50 && !timers.size; i++) await new Promise(resolve => schedule(resolve, 10))
  expire()
  assert.notEqual(await snapshot(), first)
  assert.equal(renders, 2)
})

test('hidden month and replay revisions still export exactly without another history read', async t => {
  const { expire } = hiddenTimers(t)
  let reads = 0
  const app = await startDashboard({ sharedToken, watcher: null, collectFacts: ({ view }) => {
    reads++
    const facts = view === 'month' ? monthFacts() : timelapseFacts('week')
    facts.sources = { privateTranscript: 'x'.repeat(65_536) }
    return facts
  } })
  t.after(() => app.close())
  for (const view of ['month', 'timelapse']) {
    const { revision } = await (await fetch(endpoint(app, '/snapshot', { view }))).json()
    const url = view === 'month' ? endpoint(app, '/export', { revision, format: 'svg' }) : endpoint(app, '/player', { revision })
    const before = await fetch(url)
    assert.equal(before.status, 200)
    const original = await before.text()
    expire()
    const after = await fetch(url)
    assert.equal(after.status, 200)
    assert.equal(await after.text(), original)
    expire()
  }
  assert.equal(reads, 2)
})

test('a hidden recap can stop after its first preview and a late result cannot refill the cache', async t => {
  const { expire } = hiddenTimers(t)
  const done = Promise.withResolvers()
  let started = 0, signal
  const app = await startDashboard({ sharedToken, watcher: null, collectYear: options => {
    if (++started > 1) return { finished: true }
    signal = options.signal
    options.onPreview({ partial: true })
    return done.promise
  } })
  t.after(() => app.close())
  const url = endpoint(app, '/recap', { year: 2020 })
  assert.deepEqual(await (await fetch(url)).json(), { partial: true })
  expire()
  assert.ok(signal.aborted)
  done.resolve({ late: true })
  assert.deepEqual(await (await fetch(url)).json(), { finished: true })
  assert.equal(started, 2)
})

test('a pending native session event survives the switch from tray to Live and back', async t => {
  const modes = [], reads = []
  const trayWatch = { pending: true }
  const app = await startDashboard({
    sharedToken,
    watcher: ({ sources }) => {
      return {
        get trayWatch() { return sources().alertsOnly ? trayWatch : null },
        modeChanged() { modes.push(sources().alertsOnly) },
        stop() {},
      }
    },
    collectFacts: options => { reads.push(options);return emptyFacts() },
  })
  t.after(() => app.close())
  const url = new URL(app.url)
  url.pathname = '/attention'
  const tray = await fetch(url)
  t.after(() => tray.body.cancel())
  const view = await fetch(endpoint(app, '/events'))
  assert.equal((await fetch(endpoint(app, '/snapshot'))).status, 200)
  assert.equal(reads.find(read => !read.firstLight).freshSessions, true)
  await view.body.cancel()
  for (let i = 0; i < 50 && modes.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(modes, [true, false, true])
})
