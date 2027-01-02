import assert from 'node:assert/strict'
import { test } from 'node:test'
import vm from 'node:vm'
import { dashboardPreferences, dashboardSelection, renderDashboard, startDashboard } from '../plugin/lib/dashboard.mjs'
import { momentSchedule, momentScript } from '../plugin/lib/live-moments.mjs'
import { renderSvg } from '../plugin/lib/svg.mjs'
import { readDrawing } from '../site/voxel/drawing.js'
import { buildRelief, sampleParts } from '../site/voxel/relief.js'
import { SAMPLE, clone, emptyFacts } from './helpers/facts.mjs'

const browser = (facts, extra = {}) => renderSvg(facts, { surface: 'browser', width: 960, ...extra })
const cues = svg => [...new Set(Array.from(svg.matchAll(/data-cue="([^"]+)"/g), m => m[1]))].sort()

test('the animated Live drawing carries four scenes through the dashboard beat pass', async () => {
  const { plain, svg } = await renderDashboard({ view: 'live', width: 960 }, { collectFacts: async () => SAMPLE })
  assert.match(plain, /class="co-table"/)
  for (const sprite of ['window', 'pendant', 'spill', 'note', 'marker', 'card', 'heart', 'trot', 'nap']) {
    assert.ok(plain.includes('href="#to-co-' + sprite + '"'), sprite)
  }
  assert.deepEqual(cues(svg), cues(plain))
  assert.deepEqual(cues(svg).map(k => k.split('-')[0]), ['cat', 'coffee', 'handoff', 'huddle'])
  const keys = cues(svg).join('')
  for (const d of SAMPLE.live.desks) for (const p of [d, ...d.interns, ...d.meetings]) assert.ok(!keys.includes(p.id))
  assert.deepEqual(cues(browser(SAMPLE, { width: 640, theme: 'christmas', quiet: true })), cues(svg))
  assert.doesNotMatch(browser(SAMPLE, { animate: false }), /data-cue|<animate|<set\b/)
})

// Every browser and every player of these drawings shows what is written: so the art stays on its pixels only if nothing
// in it is smooth, neither a shape nor a move.
test('the live floors are pixels through and through: no slanted or curved edge, no move between two pixels', () => {
  for (const surface of [undefined, 'browser', 'voxel']) for (const hour of [1, 11, 18]) for (const theme of ['classic', 'christmas', 'nye']) {
    const svg = renderSvg({ ...SAMPLE, now: { ...SAMPLE.now, hour, is_night: hour === 1 } }, { surface, theme, width: 960 })
    for (const [, name, art] of svg.matchAll(/<g id="to-(co-\w+)">(.*?)<\/g>(?=<g id|<clipPath|<\/defs>)/gs)) {
      for (const [, d] of art.matchAll(/ d="([^"]+)"/g)) assert.match(d, /^(?:[Mm]-?\d+[ -]\d+|[hvHV]-?\d+|z|(?<=[hv]-?\d+) )+$/, `${name}: ${d}`)
    }
    for (const [tag] of svg.matchAll(/<animateMotion[^>]*>/g)) {
      assert.match(tag, / calcMode="discrete" values="(?:-?\d+ -?\d+;?)+"/, tag)
    }
  }
})

test('the envelope goes from the hand to the head of the helper, who hops under it', () => {
  const f = emptyFacts()
  const boss = clone(SAMPLE.live.desks.find(d => d.interns.length))
  f.live.desks = [boss]
  const places = tag => / values="([^"]+)"/.exec(tag)[1].split(';').map(p => p.split(' ').map(Number))
  for (const surface of ['browser', undefined]) {
    const svg = renderSvg(f, { surface, width: 960 })
    const note = /<use href="#to-co-note"[^>]*>.*?<\/use>/.exec(svg)[0]
    const way = places(/<animateMotion[^>]*>/.exec(note)[0])
    const hop = places(/<animateMotion[^>]*>/.exec(/<use href="#to-[\w-]*I\d"[^>]*><animateMotion.*?<\/use>/.exec(svg)[0])[0])
    // thrown up first, then down onto the head, where both lists are one
    const top = Math.min(...way.map(p => p[1]))
    assert.ok(top < way[0][1] && way.findIndex(p => p[1] === top) < way.length - hop.length)
    assert.deepEqual(way.slice(-hop.length), hop)
    assert.deepEqual(way.at(-1), [0, 0])
  }
})

test('a pane, which starts over with every drawing, throws the envelope only for a helper who just came in', () => {
  const f = emptyFacts()
  const boss = clone(SAMPLE.live.desks.find(d => d.interns.length))
  f.live.desks = [boss]
  const now = Date.parse(f.now.iso)
  const pane = (seconds, clockAt = now) => {
    for (const i of boss.interns) i.started_at = new Date(now - seconds * 1000).toISOString()
    return renderSvg(f, { width: 960, card: true, liveClock: true, clockAt })
  }
  const thrown = svg => svg.includes('href="#to-co-note"')
  assert.ok(thrown(pane(3)))
  assert.ok(!thrown(pane(300)))
  // compared with a later answer at the clock it was drawn from, the same drawing: nothing to redraw once it has played
  assert.equal(pane(3), renderSvg({ ...f, now: { ...f.now, iso: new Date(now + 300_000).toISOString() } }, { width: 960, card: true, liveClock: true, clockAt: now }))
  // one that stands alone, a file or a page, plays what it shows
  assert.ok(thrown(renderSvg(f, { width: 960 })))
})

test('a helper, a completed step, a pair on break and a warm screen each need their own evidence', () => {
  const f = emptyFacts()
  assert.deepEqual(cues(browser(f)), [])
  const only = (...desks) => cues(browser({ ...f, live: { ...f.live, desks } }))
  const desks = clone(SAMPLE.live.desks)
  const meeting = desks.find(d => d.meetings.length)
  const boss = desks.find(d => d.interns.length)
  const asking = desks.find(d => d.state === 'asking')
  const rest = desks.filter(d => d.idle_reason === 'break')
  assert.deepEqual(only(asking, rest[0]), [])
  assert.match(only(...rest)[0], /^coffee-/)
  assert.deepEqual(only(...rest), only(...rest.reverse()))
  assert.match(only(boss).join(), /^cat,handoff-/)
  boss.interns.forEach(i => { i.type = 'workflow-subagent' })
  assert.deepEqual(only(boss), ['cat'])
  assert.ok(only(meeting).some(k => /^huddle-\w+-5$/.test(k)))
  meeting.meetings[0].agents_done = 0
  assert.deepEqual(only(meeting), ['cat'])
})

// Drive the serialized controller from the exact markup used by the dashboard.
// The fake clock counts gestures even when a new <svg> replaces the old one.
function host(reduced = false) {
  let clock = 1000, timer, paused = false
  const events = []
  const moments = vm.runInNewContext(momentScript, {
    Date: { now: () => clock * 1000 },
    window: { matchMedia: () => ({ matches: reduced }) },
    setTimeout(fn, ms) { timer = { fn, ms } }, clearTimeout() { timer = undefined },
  })
  function render(svg, seconds = 0) {
    clock += seconds
    events.length = 0
    const root = { pauseAnimations() { paused = true } }
    moments({
      querySelector() { return root },
      querySelectorAll(selector) {
        const tags = selector === '[data-cue]' ? /<[^<>]* data-cue=[^<>]*>/g : /<[^<>]* data-helpers=[^<>]*>/g
        return Array.from(svg.matchAll(tags), ([raw]) => {
          const attrs = Object.fromEntries(Array.from(raw.matchAll(/([\w-]+)="([^"]*)"/g), ([, k, v]) => [k, v]))
          return { getAttribute: k => attrs[k], beginElementAt: delay => events.push({ key: attrs['data-cue'], delay }) }
        })
      },
    })
    return [...new Set(events.map(e => e.key))].sort()
  }
  return { render, events, get timer() { return timer }, get paused() { return paused } }
}

test('redraws resume gestures, ignore departing helpers and celebrate only forward progress', () => {
  const page = host()
  const f = clone(SAMPLE)
  const meeting = f.live.desks.find(d => d.meetings.length).meetings[0]
  const interns = f.live.desks.find(d => d.interns.length).interns
  const svg = browser(f)
  assert.deepEqual(page.render(svg), cues(svg))
  assert.ok(page.timer.ms >= 72_000)
  page.render(browser(f, { theme: 'nye' }), 1)
  assert.ok(page.events.some(e => e.delay < 0))
  assert.deepEqual(page.render(svg, 20), [])
  interns.pop()
  meeting.agents_done--
  assert.deepEqual(page.render(browser(f)), [])
  interns.push({ ...interns[0], id: 'another', started_at: f.now.iso })
  meeting.agents_done = 6
  const newKeys = page.render(browser(f))
  assert.match(newKeys.join(), /^handoff-\w+,huddle-\w+-6$/)
  assert.ok(!cues(svg).includes(newKeys[0]))
  assert.deepEqual(page.render(browser(emptyFacts())), [])
  assert.equal(page.timer, undefined)
  const still = host(true)
  assert.deepEqual(still.render(svg), [])
  assert.equal(still.paused, true)
  assert.equal(still.timer, undefined)
})

test('only named styles reach the live renderer and preference store', () => {
  const settings = { view: 'live', range: 'week', quiet: false, backs: { today: 0, week: 0, month: 0 } }
  for (const theme of ['auto', 'classic', 'christmas', 'nye']) {
    assert.equal(dashboardSelection(new URLSearchParams({ theme })).theme, theme)
    assert.deepEqual(dashboardPreferences({ ...settings, theme }), { ...settings, theme })
  }
  assert.throws(() => dashboardSelection(new URLSearchParams('theme=classic&theme=nye')))
  assert.throws(() => dashboardPreferences({ ...settings, theme: '../bad' }))
  assert.equal(dashboardSelection(new URLSearchParams('view=month&theme=nye')).theme, undefined)
})

test('a voxel snapshot can trigger a new handoff minutes into the city clock without replaying the previous one', () => {
  const schedule = momentSchedule()
  const f = emptyFacts()
  const boss = clone(SAMPLE.live.desks.find(d => d.interns.length))
  f.live.desks = [boss]
  function noteAt(elapsed) {
    const text = renderSvg(f, { surface: 'voxel', width: 640 })
    const drawing = readDrawing(text, { prefix: 'to-', schedule, elapsed })
    const part = drawing.ops.find(o => o.tags.includes('co-note')).part
    const { parts } = buildRelief(drawing)
    return sampleParts(parts, elapsed + 1)[part].alpha
  }
  assert.equal(noteAt(80), 1)
  assert.equal(noteAt(100), 0)
  boss.interns.push({ ...boss.interns[0], id: 'new', started_at: SAMPLE.now.iso })
  assert.equal(noteAt(110), 1)
})

test('only the local dashboard can ask for a year, sharing the same partial and final results', async t => {
  const frame = { token: 'frameframeframeframeframeframe01', lan: false }
  const finish = Promise.withResolvers()
  const year = new Date().getFullYear()
  let calls = 0
  const app = await startDashboard({ preferenceFile: null, watcher: null, frame, collectFacts: async () => SAMPLE,
    collectYear: async opts => {
      calls++
      if (opts.year !== year) throw new Error('secret path')
      opts.onPreview({ year, partial: true })
      return finish.promise
    } })
  t.after(() => app.close())
  const which = new URL(app.url)
  which.pathname = '/recap'
  which.searchParams.set('year', year)
  const tablet = new URL(which)
  tablet.searchParams.set('token', frame.token)
  assert.equal((await fetch(app.url)).status, 200)
  assert.equal((await fetch(tablet)).status, 403)
  assert.equal((await fetch(which, { method: 'POST' })).status, 405)
  for (const suffix of ['&path=bad', '&year=2012', '0', 'x']) assert.equal((await fetch(which + suffix)).status, 400)
  assert.equal(calls, 0)
  const partials = await Promise.all([fetch(which), fetch(which)])
  for (const p of partials) assert.deepEqual(await p.json(), { year, partial: true })
  finish.resolve({ year, prompts_measured: 14 })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(await (await fetch(which)).json(), { year, prompts_measured: 14 })
  assert.equal(calls, 1)
  which.searchParams.set('year', year - 1)
  const error = await fetch(which)
  assert.equal(error.status, 500)
  assert.doesNotMatch(await error.text(), /secret/)
})

test('switching years pauses a long read, polling stays cheap and the server stops unfinished work', async t => {
  const seen = []
  const app = await startDashboard({ preferenceFile: null, watcher: null,
    collectYear: ({ year, signal, onPreview }) => new Promise((resolve, reject) => {
      seen.push(signal)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      onPreview({ year, partial: true, remaining: 50 })
    }) })
  t.after(() => app.close())
  const read = async (year, poll = false) => {
    const url = new URL(app.url)
    url.pathname = '/recap'
    url.searchParams.set('year', year)
    return (await fetch(url, poll ? { headers: { 'X-Office-Poll': '1' } } : {})).json()
  }
  assert.ok((await read(2020)).partial)
  assert.equal((await read(2019)).year, 2019)
  assert.ok(seen[0].aborted)
  assert.ok((await read(2020, true)).paused)
  assert.equal(seen.length, 2)
  assert.ok(!(await read(2020)).paused)
  assert.equal(seen.length, 3)
  await app.close()
  assert.ok(seen.every(signal => signal.aborted))
})
