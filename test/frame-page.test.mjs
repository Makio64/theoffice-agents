// Exercise the shipped frame controller with a clock and network we can advance independently.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { framePage } from '../plugin/lib/frame-page.mjs'

const flush = () => new Promise(resolve => setImmediate(resolve))

function frame({ hidden = false, canAbort = true, events = true } = {}) {
  const streams = [], requests = [], drawings = [], timers = new Map()
  const window = new EventTarget(), document = new EventTarget()
  Object.assign(window, { innerWidth: 1024, innerHeight: 768 })
  const svg = { pauseAnimations() { this.paused = true }, unpauseAnimations() { this.paused = false }, getCurrentTime: () => 0 }
  const stage = {
    set innerHTML(value) { drawings.push(value); this.firstElementChild = svg },
    querySelector: () => stage.firstElementChild,
    setAttribute() {},
  }
  const bar = Object.assign(new EventTarget(), { querySelectorAll: () => [] })
  const elements = { stage, bar, note: {} }
  Object.assign(document, { hidden, documentElement: {}, body: { className: '', classList: { remove() {}, add() {} } }, getElementById: id => elements[id] })
  class Stream extends EventTarget {
    constructor() { super(); streams.push(this) }
    emit(name) { this.dispatchEvent(new Event(name)) }
    close() { this.closed = true }
  }
  function fetch(url, options) {
    return new Promise(resolve => requests.push({
      url: new URL(url), signal: options.signal, validator: options.headers?.['X-Office-Revision'],
      async answer(revision, build) {
        resolve({ ok: true, status: revision ? 200 : 204, headers: { get: () => build },
          json: () => ({ revision, svg: '<svg>' + revision + '</svg>' }) })
        await flush()
      },
    }))
  }
  function timer(callback, ms) { timers.set(callback, ms); return callback }
  function cancel(callback) { timers.delete(callback) }
  let reloads = 0
  const html = framePage({ nonce: 'x', rotate: 1 })
  const script = /<script nonce="x">([\s\S]*)<\/script>/.exec(html)[1]
  vm.runInNewContext(script, {
    window, document, navigator: { userAgent: '' }, URL, fetch,
    location: { href: 'http://127.0.0.1:3375/frame?token=private', reload() { reloads++ } },
    sessionStorage: { getItem() {}, setItem() {} },
    EventSource: events ? Stream : undefined, AbortController: canAbort ? AbortController : undefined,
    setTimeout: timer, clearTimeout: cancel, setInterval: timer, clearInterval: cancel,
  })
  return {
    streams, requests, drawings, svg, window, get reloads() { return reloads },
    visible(value) { document.hidden = !value; document.dispatchEvent(new Event('visibilitychange')) },
    key(key) { document.dispatchEvent(Object.assign(new Event('keydown'), { key })) },
    run(ms) { for (const [callback, wait] of [...timers]) if (ms === wait) { timers.delete(callback); callback() } },
  }
}

test('the frame reads once on open and revalidates on reconnect', async () => {
  const { streams, requests, drawings } = frame()
  streams[0].emit('open')
  await requests[0].answer('live')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].validator, undefined)
  streams[0].emit('error')
  streams[0].emit('open')
  assert.equal(requests[1].validator, 'live')
  await requests[1].answer(null)
  assert.deepEqual(drawings, ['<svg>live</svg>'])
})

test('switching to a prefetched tab shows it immediately and keeps its animation on 204 or unchanged 200', async () => {
  const app = frame()
  const { requests, drawings } = app
  await requests[0].answer('A')
  app.run(2500)
  assert.equal(requests[1].url.searchParams.get('view'), 'today')
  assert.equal(requests[1].validator, undefined)
  await requests[1].answer('B')
  app.key('2')
  assert.equal(requests[2].validator, 'B')
  assert.deepEqual(drawings, ['<svg>A</svg>', '<svg>B</svg>'])
  await requests[2].answer(null, 'new-build')
  assert.equal(app.reloads, 1, 'a newer page is noticed on a 204')
  app.key('1')
  assert.equal(requests[3].validator, 'A')
  await requests[3].answer('A')
  assert.deepEqual(drawings, ['<svg>A</svg>', '<svg>B</svg>', '<svg>A</svg>'])
  app.window.innerWidth = 900
  app.window.dispatchEvent(new Event('resize'))
  app.run(250)
  assert.equal(requests[4].validator, undefined, 'a different screen size needs its own drawing')
})

test('a hidden frame stops its stream, rotation, polling, prefetch and animation until shown once', async () => {
  const app = frame({ hidden: true })
  const { streams, requests, drawings, svg } = app
  assert.equal(streams.length, 0)
  assert.equal(requests.length, 0)
  app.visible(true)
  streams[0].emit('open')
  await requests[0].answer('A')
  app.visible(false)
  assert.ok(streams[0].closed)
  assert.ok(svg.paused)
  assert.ok(requests[0].signal.aborted)
  streams[0].emit('change')
  for (const ms of [2500, 5000, 60000, 120000]) app.run(ms)
  assert.equal(requests.length, 1)
  app.visible(true)
  app.window.dispatchEvent(new Event('pageshow'))
  streams[1].emit('open')
  await requests[1].answer(null)
  assert.equal(streams.length, 2)
  assert.equal(requests.length, 2)
  assert.equal(requests[1].validator, 'A')
  assert.deepEqual(drawings, ['<svg>A</svg>'])
  assert.equal(svg.paused, false)
  app.run(60000)
  assert.equal(requests[2].url.searchParams.get('view'), 'today')
})

test('an older frame ignores late answers from before sleep, and polls only while visible', async () => {
  const app = frame({ canAbort: false, events: false })
  const { requests, drawings } = app
  app.window.dispatchEvent(new Event('pagehide'))
  app.window.dispatchEvent(new Event('pageshow'))
  await requests[1].answer('B')
  await requests[0].answer('A')
  assert.deepEqual(drawings, ['<svg>B</svg>'])
  app.run(5000)
  assert.equal(requests[2].validator, 'B')
  await requests[2].answer(null)
  app.visible(false)
  app.run(5000)
  assert.equal(requests.length, 3)
})
