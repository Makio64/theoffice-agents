// Run the native daemon's actual controller even on hosts that don't build Rust.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import * as client from '../plugin/lib/svg-client.mjs'
import { Element, Stream } from './helpers/dashboard-dom.mjs'
import { clone, SAMPLE, timelapseFacts, todayFacts } from './helpers/facts.mjs'

const rust = readFileSync(new URL('../native/office-daemon/src/main.rs', import.meta.url), 'utf8')
const controller = /const DASHBOARD_JS: &str = r#"([\s\S]*?)"#;/.exec(rust)[1]
  .replace(/^import .* from '\/lib\/.*';$/gm, '')
  .replace("import('/lib/recap-player.mjs')", 'Promise.resolve(player)')
const settle = () => new Promise(resolve => setImmediate(resolve))

async function browser({ owner = false } = {}) {
  const window = new Element(), document = new Element(), elements = new Map(), timers = new Map()
  const requests = [], drawings = [], recaps = []
  const el = id => {
    if (!owner && (id === 'recap' || id === 'stop')) return null
    if (!elements.has(id)) {
      const element = new Element('div', id)
      if (id.startsWith('deck-')) element.append(new Element('img'))
      elements.set(id, element)
    }
    return elements.get(id)
  }
  Object.assign(document, { head: el('head'), body: el('body'), getElementById: el, createElement: tag => new Element(tag) })
  el('console').clientWidth = 900
  const live = clone(SAMPLE)
  const desk = live.live.desks.find(d => d.state === 'working')
  const keys = { [desk.id]: 'a'.repeat(22) }
  const state = { rev: 1, links: 1, failed: false }
  let resize, seq = 0, hold
  async function fetch(url, { headers, signal } = {}) {
    if (url.pathname === '/preferences') return { ok: true }
    const view = url.searchParams.get('view')
    const conditional = headers['X-Office-Revision']
    requests.push({ path: url.pathname, view, conditional, signal })
    const links = url.pathname === '/conversations'
    const rev = links ? 'links-' + state.links : view + '-' + state.rev
    const data = links ? { keys, groups: [{ id: 1 }] } : view === 'today' ? todayFacts()
      : view === 'timelapse' ? timelapseFacts(url.searchParams.get('range')) : live
    const response = state.failed ? new Response(null, { status: 503 }) :
      new Response(conditional === rev ? null : JSON.stringify(data), {
        status: conditional === rev ? 204 : 200,
        headers: { 'X-Office-Revision': rev, 'X-Office-Conversations': 'links-' + state.links },
      })
    if (hold) { const wait = hold; hold = null; await wait }
    return response
  }
  Stream.all = []
  const context = {
    ...client, window, document, fetch, URL, URLSearchParams, EventSource: Stream, AbortController,
    location: new URL('http://127.0.0.1:1234/?token=local&view=live'), history: { replaceState() {} },
    ResizeObserver: class { constructor(f) { resize = f } observe() {} },
    requestAnimationFrame: f => { timers.set(++seq, f); return seq },
    setTimeout: f => { timers.set(++seq, f); return seq }, clearTimeout: id => timers.delete(id),
    mountConversations: el => ({ update(groups) { el.hidden = !groups?.length } }),
    renderSvg(facts, options) {
      drawings.push({ ...options, link: options.conversation?.(desk)?.key })
      return client.renderSvg(facts, options)
    },
    player: { async warm() {}, openRecap(kit, load, current, { first }) { recaps.push([current, first]) } },
  }
  vm.runInNewContext(controller, context)
  await settle()
  return {
    el, live, desk, keys, state, requests, drawings, recaps,
    key(key) { document.dispatch('keydown', { key, preventDefault() {} }) },
    update() { Stream.all.at(-1).emit('change') },
    hold() { const wait = Promise.withResolvers(); hold = wait.promise; return wait.resolve },
    resize(width) {
      el('console').clientWidth = width
      resize()
      for (const callback of timers.values()) callback()
      timers.clear()
    },
  }
}

test('native Live fetches once on boot and redraws local controls, including during a pending 204', async () => {
  const app = await browser()
  app.resize(900)
  assert.deepEqual(app.requests.map(r => r.path), ['/facts', '/conversations'])
  assert.equal(app.drawings.length, 1)
  const release = app.hold()
  app.update()
  app.key('q')
  assert.equal(app.drawings.at(-1).quiet, true)
  release()
  await settle()
  assert.equal(app.drawings.length, 2)
  assert.equal(app.requests.at(-1).conditional, 'live-1')
  app.key('z')
  assert.equal(app.drawings.at(-1).scale, 2.5)
  app.el('theme').value = 'nye'
  app.el('theme').dispatch('change')
  assert.equal(app.drawings.at(-1).theme, 'nye')
  app.resize(720)
  assert.equal(app.drawings.at(-1).width, 720)
  assert.equal(app.drawings.at(-1).link, app.keys[app.desk.id])
  await settle()
  assert.equal(app.requests.length, 3, 'only the explicit update needs a data request')
})

test('native Live ignores token timestamps but keeps desk changes and rotated links', async () => {
  const app = await browser()
  app.live.generated_at = app.live.range.to = app.live.now.iso = app.desk.last_seen = app.desk.activity.since = '2026-10-26T00:40:14.000Z'
  app.state.rev++
  app.update()
  await settle()
  assert.equal(app.drawings.length, 1)
  assert.equal(app.requests.length, 3)
  app.desk.state = 'asking'
  app.state.rev++
  app.state.links++
  app.update()
  await settle()
  assert.equal(app.drawings.length, 2)
  assert.equal(app.requests.at(-1).conditional, 'links-1')
  app.keys[app.desk.id] = 'b'.repeat(22)
  app.state.links++
  app.update()
  await settle()
  assert.equal(app.drawings.at(-1).link, 'b'.repeat(22), 'a facts 204 can still change the target')
})

test('late Live replies cannot restore the list or drawing after moving to Today', async () => {
  const app = await browser()
  const release = app.hold()
  app.state.rev++
  app.state.links++
  app.update()
  const previous = app.requests.at(-1)
  app.key('2')
  await settle()
  assert.equal(previous.signal.aborted, true)
  assert.equal(app.drawings.at(-1).view, 'today')
  release()
  await settle()
  assert.equal(app.el('conversations').hidden, true)
  assert.equal(app.drawings.length, 2)
})

test('native replay shows a read failure, supports manual retry and ignores Live nudges', async () => {
  const app = await browser()
  app.state.failed = true
  app.key('6')
  await settle()
  assert.match(app.el('info').textContent, /replay.*retry/)
  app.state.failed = false
  app.key('w')
  await settle()
  assert.doesNotMatch(app.el('info').textContent, /retry/)
  assert.ok(app.el('info').textContent.includes(timelapseFacts('week').timeline.desks.length + ' sessions'))
  assert.doesNotMatch(app.el('info').textContent, /busy|asking/)
  assert.match(app.el('art').innerHTML, /^<svg/)
  const count = app.requests.length
  app.update()
  await settle()
  assert.equal(app.requests.length, count)
})

test('native owner recap opens on last year in January and this year thereafter', async () => {
  const app = await browser({ owner: true })
  for (const day of ['2027-01-30', '2027-02-01']) {
    app.live.now.local_date = day
    app.state.rev++
    app.update()
    await settle()
    app.el('recap').click()
    await settle()
  }
  assert.deepEqual(app.recaps, [[2027, 2026], [2027, 2027]])
})
