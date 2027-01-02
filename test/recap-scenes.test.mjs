import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { CAST } from '../plugin/lib/cast.mjs'
import { startDashboard } from '../plugin/lib/dashboard.mjs'
import { DEPARTMENT_WORK } from '../plugin/lib/model.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { recapFacts } from '../plugin/lib/recap-facts.mjs'
import { recapTracks } from '../plugin/lib/recap-page.mjs'
import { CALL, SCENES, carried, frame, ride, ticker } from '../plugin/lib/recap-scenes.mjs'
import { dress, person } from '../plugin/lib/recap-set.mjs'
import { H, Sheet, W } from '../plugin/lib/recap-stage.mjs'
import { INK_ON_WHITE, rolling, wear } from '../plugin/lib/recap-titles.mjs'
import { untouched } from '../plugin/lib/recap-touch.mjs'
import { fitTo, letters, maskOf, onForeign, widthOf } from '../plugin/lib/recap-type.mjs'

const LIB = new URL('../plugin/lib/', import.meta.url)
const ATLAS = JSON.stringify(recapAtlas())
const EVERYONE = Object.keys(CAST)
const KIT = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK }

// Before any sprite is in, a scene still paints: the page may open on it.
test('without its sprites a scene paints all the same', () => {
  const g = new Sheet()
  for (const name of Object.keys(SCENES)) frame(g, name, 1, stateFor(sampleRecap(2026), name))
  dress(JSON.parse(ATLAS))
})

const known = new Map()

/** What the player hands a scene (lib/recap-player.mjs). */
function stateFor(data, name, asks = 'agents') {
  if (!known.has(data)) known.set(data, { tracks: recapTracks(data, KIT), facts: recapFacts(data, KIT) })
  const { tracks, facts } = known.get(data), index = Math.max(0, tracks.findIndex((track) => track.id === name))
  const crew = data.agents.length ? data.agents.map((a) => a.agent).slice(0, 6) : ['claude']
  const ask = name === 'quiz' && (facts.ask[asks] ?? facts.ask.busiest)
  return {
    data, tracks, track: tracks[index], index, crew, year: 2026, marks: '2026', say: `Reading ${data.year} on this computer…`, facts, play: untouched(), spots: [],
    ...(ask && { ask, round: 2, of: 10, score: [true, false], picked: -1 }),
  }
}

const year = (change) => { const data = { ...structuredClone(sampleRecap(2026)), sample: false }; change(data); return data }
const YEARS = {
  sample: sampleRecap(2026),
  'one agent on one project': year((d) => {
    d.agents = [{ agent: 'claude', minutes: 1, percent: 100, sessions: 1, subagents: 0 }]
    d.projects = [{ ...d.projects[0], minutes: 1, percent: 100, agents: ['claude'] }]
    d.teams = []
    d.activities = [{ kind: 'coding', calls: 1, percent: 100 }]
    d.monthly = [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    d.longest_prompt.chars = 1
    d.longest_session.minutes = 1
    d.busiest_day = {
      day: '2026-03-06', minutes: 1, sessions: 1, subagents: 0, agents: [{ agent: 'claude', minutes: 1, sessions: 1, subagents: 0 }], projects: [{ name: 'app', minutes: 1, sessions: 1, subagents: 0 }],
      desks: [{ agent: 'claude', project: 'app', minutes: 1, hours: [9] }], hours: Array.from({ length: 24 }, (_, h) => ({ minutes: h === 9 ? 1 : 0, sessions: h === 9 ? 1 : 0, subagents: 0 })),
    }
    for (const key of Object.keys(d.totals)) d.totals[key] = 1
  }),
  'everyone, and more': year((d) => {
    d.agents = [...EVERYONE, 'someone-new'].map((agent, i) => ({ agent, minutes: 9e6 - i * 1e6, percent: 40 - i * 5, sessions: 9, subagents: 1e5 }))
    d.projects = Array.from({ length: 9 }, (_, i) => ({ ...d.projects[i % 5], minutes: 9000, name: 'a-name-that-goes-on-and-on-'.repeat(i + 1), agents: EVERYONE }))
    d.teams = d.projects
    d.monthly = d.monthly.map((m) => m * 1e4)
    d.longest_prompt.chars = 987_654_321
    d.longest_session = { project: '日本語 العربية 🚀', agent: 'someone-new', minutes: 60 * 24 * 30, day: '2026-02-28' }
    // a day no office has room for: all of them, and helpers by the thousand
    d.busiest_day.agents = d.agents.map(({ agent }) => ({ agent, minutes: 9e4, sessions: 60, subagents: 4_000 }))
    Object.assign(d.busiest_day, { minutes: 9e5, sessions: 60 * d.agents.length, subagents: 4_000 * d.agents.length })
    d.busiest_day.desks = Array.from({ length: 160 }, (_, i) => ({ agent: d.agents[i % d.agents.length].agent, project: `p${i}`, minutes: 900 - i, hours: [i % 24] }))
    d.busiest_day.hours = d.busiest_day.hours.map(() => ({ minutes: 4e4, sessions: 200, subagents: 3_000 }))
    for (const key of Object.keys(d.totals)) d.totals[key] = 123_456_789
  }),
  'only what cannot be missing': year((d) => { d.longest_prompt = d.longest_session = d.totals.commits = d.busiest_day = null; d.activities = d.teams = []; d.monthly = Array(12).fill(0) }),
}

test('every scene paints the whole screen, at any second, whatever the year holds', () => {
  const g = new Sheet()
  for (const [what, data] of Object.entries(YEARS)) {
    for (const name of ['loading', 'closed', 'outage', ...recapTracks(data).map((track) => track.id)]) {
      for (const t of [0, 0.4, 1.1, SCENES[name].done, SCENES[name].done + 7.3, 300]) {
        for (const still of [false, true]) {
          g.px.fill(0)
          frame(g, name, t, { ...stateFor(data, name), still })
          assert.ok(g.px.every((p) => p >>> 24 === 255), `${name} at ${t}s, ${what}`)
        }
      }
    }
  }
})

test('a second of a scene is one picture: a card saves as it was seen', () => {
  const a = new Sheet(), b = new Sheet()
  for (const name of Object.keys(SCENES)) {
    frame(a, name, 1.7, stateFor(YEARS.sample, name))
    frame(b, 'credits', 9, stateFor(YEARS.sample, 'credits'))
    frame(b, name, 1.7, stateFor(YEARS.sample, name))
    assert.deepEqual(a.px, b.px, name)
  }
})

test('in the credits nobody walks on air: the cast and the helpers stay on the roof, from one stair hut to the other', (t) => {
  const { put2 } = Sheet.prototype, roof = 263, seen = []
  t.after(() => Object.assign(Sheet.prototype, { put2 }))
  Sheet.prototype.put2 = function (sprite, x, y, o) { if (y > roof - 40 && y < roof && o?.a !== 0) seen.push([x, x + sprite.w / 2]); return put2.call(this, sprite, x, y, o) }
  const g = new Sheet()
  for (const data of Object.values(YEARS)) for (let s = 0; s < 24; s += 0.1) frame(g, 'credits', s, stateFor(data, 'credits'))
  assert.ok(seen.length > 1000)
  assert.deepEqual(seen.filter(([from, to]) => from < 24 || to > 216), [], 'the roof is 28 to 212 wide, its coping a little more')
})

test('a raised arm is one arm: lit down its outer side and on its hand, not at every joint', () => {
  const g = new Sheet(), { arms } = JSON.parse(ATLAS)
  for (const id of EVERYONE) for (const shape of ['high', 'up', 'raise']) {
    g.fill('#204060')
    person(g, id, 100, 100, { arms: [shape, 'out'] })
    const at = (x, y) => g.px[(100 + y) * W + 100 + x], [x, y, w] = arms[shape].at(-1), c = at(x + w - 1, y + 1)
    for (const [l, t, , h] of arms[shape]) for (let j = 0; j < h; j++) if (t + j !== y) assert.equal(at(l + 1, t + j), c, `${id}, ${shape}, ${l + 1} ${t + j}`)
    assert.notEqual(at(x + 1, y), c, 'the top of the hand is lit')
  }
})

test('a number rolls to a stop on its own digits: nothing changes when it comes to rest', () => {
  wear('neon')
  const at = (words, t, o) => { const g = new Sheet(); g.fill('#204060'); rolling(g, words, 120, 35, t, o); return g.px }
  const looks = [{ size: 2 }, { size: 3 }, { size: 2, max: 200, paint: INK_ON_WHITE }, { size: 2, align: 'left', max: 178, paint: { fill: ['#fffaf0'], edge: '#2a1030', side: '#2a1030', depth: 2 } }]
  for (const words of ['798,924', '13,315h 24m', '1,262 projects', '72h 6m', '2026', '1,234,567,890', '0', 'Claude']) {
    const end = 0.62 + words.length * 0.07
    for (const o of looks) assert.deepEqual(at(words, end - 0.001, o), at(words, end + 1, o), `${words}, ${JSON.stringify(o)}`)
    // and when it goes on from another number
    for (const was of ['5', '402h 51m', '1,999,999']) assert.deepEqual(at(words, 9 + end - 0.001, { was, turn: 9 }), at(words, end + 1), `${was} to ${words}`)
  }
})

test('the scenes ask only for sprites that are baked, and every agent has its own', (t) => {
  const { put2, tile } = Sheet.prototype
  t.after(() => Object.assign(Sheet.prototype, { put2, tile }))
  let scene
  Sheet.prototype.put2 = function (sprite, ...rest) { assert.ok(sprite, `${scene} asks for a sprite there is none of`); return put2.call(this, sprite, ...rest) }
  Sheet.prototype.tile = function (sprite, ...rest) { assert.ok(sprite, `${scene} asks for a paper there is none of`); return tile.call(this, sprite, ...rest) }
  const g = new Sheet(), kinds = ['coding', 'reading', 'testing', 'terminal', 'design', 'delegating', 'web', 'planning', 'talking', 'tools', 'something else']
  for (const data of Object.values(YEARS)) for (scene of ['loading', 'closed', 'outage', ...recapTracks(data).map((track) => track.id)]) {
    for (const s of [0, 0.7, 1.9, 3.3, 5, 9.4, 14]) frame(g, scene, s, stateFor(data, scene))
  }
  // each kind of work is a game of its own, which goes on for as long as it is watched
  for (const kind of kinds) {
    scene = 'genres'
    const state = stateFor(year((d) => { d.activities = [{ kind, calls: 1, percent: 100 }] }), scene)
    for (let s = 1; s < 20; s += 1.3) { g.px.fill(0); frame(g, scene, s, state); assert.ok(g.px.every((p) => p >>> 24 === 255), `${kind} at ${s}s`) }
  }
  scene = 'ticker'
  for (const s of [0, 1, 4]) ticker(new Sheet(W, 19), s, { words: 'Reading older activity…', count: '12 left', crew: EVERYONE })
  const { crew } = JSON.parse(ATLAS)
  if (crew) for (const id of EVERYONE) assert.ok(crew[id], id)
})

test('the words of the sample year all fit', (t) => {
  const { say } = Sheet.prototype
  t.after(() => { Sheet.prototype.say = say })
  let scene
  Sheet.prototype.say = function (words, x, y, o = {}) {
    if (o.max && !String(words).endsWith('…')) assert.equal(fitTo(o.face ?? 'text', words, o.max, o.gap), String(words), scene)
    return say.call(this, words, x, y, o)
  }
  const g = new Sheet()
  for (scene of recapTracks(YEARS.sample).map((track) => track.id)) frame(g, scene, SCENES[scene].done, stateFor(YEARS.sample, scene))
})

// how much of the picture is another color, from 0 to 1
const change = (a, b) => {
  let n = 0
  for (let i = 0; i < a.px.length; i++) {
    const p = a.px[i], q = b.px[i]
    if (Math.abs((p & 255) - (q & 255)) + Math.abs((p >> 8 & 255) - (q >> 8 & 255)) + Math.abs((p >> 16 & 255) - (q >> 16 & 255)) > 60) n++
  }
  return n / a.px.length
}

test('the loader runs on into the cover without a cut, and into the street it closes on', () => {
  const a = new Sheet(), b = new Sheet(), loader = { crew: EVERYONE, say: 'Reading 2026 on this computer…', year: 2026 }
  for (const clock of [1.3, 4, 11.7]) {
    frame(a, 'loading', clock, loader)
    const from = { clock, movers: loader.crew, lit: carried(clock), left: loader }
    frame(b, 'cover', 1 / 60, { ...stateFor(YEARS.sample, 'cover'), ...from, from: 'street' })
    assert.ok(change(a, b) < 0.03, `cover after ${clock}s: ${change(a, b)}`)
    frame(b, 'closed', 1 / 60, { ...from, crew: loader.crew, year: 2026, say: 'No local agent activity found for 2026.' })
    assert.ok(change(a, b) < 0.03, `closed after ${clock}s: ${change(a, b)}`)
  }
  // the call the player sends up from the dark is the loader's
  assert.ok(CALL[0] < W + CALL[2] && CALL[1] > -CALL[2])
})

test('the lift leaves from one card and lands on the other, up or down', () => {
  const from = new Sheet(), to = new Sheet(), g = new Sheet()
  frame(from, 'agents', 5, stateFor(YEARS.sample, 'agents'))
  frame(to, 'projects', 0, stateFor(YEARS.sample, 'projects'))
  for (const dir of [1, -1]) {
    ride(g, 0, from, to, dir, 'Floor 3')
    assert.deepEqual(g.px, from.px)
    ride(g, 1, from, to, dir, 'Floor 3')
    assert.deepEqual(g.px, to.px)
    ride(g, 0.5, from, to, dir, 'Floor 3')
    assert.ok(change(g, from) > 0.2 && change(g, to) > 0.2)
  }
})

test('lettering: accents, twins, whole phrases, and nothing that turns a line around', (t) => {
  assert.deepEqual(letters('md2epub'), [...'md2epub'])
  assert.deepEqual(letters('Größe'), [...'Grösse'])
  // Cyrillic and Greek letters that look like a Latin one are drawn as it
  assert.equal(letters('СОВА').join(''), 'COBA')
  assert.equal(widthOf('text', 'РОСА'), widthOf('text', 'POCA'))
  // scripts whose letters join stay whole; kanji and emoji go one by one
  assert.deepEqual(letters('العربية مشروع x'), ['العربية مشروع', ' ', 'x'])
  assert.deepEqual(letters('हिन्दी'), ['हिन्दी'])
  assert.deepEqual(letters('日本 app'), ['日', '本', ' ', 'a', 'p', 'p'])
  assert.deepEqual(letters('👩‍💻x'), ['👩‍💻', 'x'])
  assert.equal(letters('a\u202egnp.exe').join(''), 'agnp.exe')

  const asked = []
  t.after(() => onForeign(null))
  onForeign((letter, cap) => { asked.push(letter); return Array(cap).fill('#'.repeat(letter.length * 4)) })
  widthOf('text', '日本日本')
  maskOf('text', '日本日本')
  assert.deepEqual(asked, ['日', '本'], 'the browser is asked once a letter')
  for (const words of ['a-really-long-project-name', '日本語プロジェクト設計', 'العربية مشروع طويل جدا', 'WWWWWWWWWWWW']) {
    const cut = fitTo('text', words, 40)
    assert.ok(cut.endsWith('…') && cut.length > 1, cut)
    assert.ok(widthOf('text', cut) <= 40, cut)
  }
})

test('the server hands the page the recap\'s modules and its sprites, and nothing they do not name', async (t) => {
  const app = await startDashboard({ renderer: async () => ({ svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', label: '', now: {}, facts: {} }), watcher: null, preferenceFile: null })
  t.after(() => app.close())
  const seen = new Set(), queue = ['recap-player.mjs']
  while (queue.length) {
    const name = queue.shift()
    if (seen.has(name)) continue
    seen.add(name)
    const response = await fetch(new URL(`/lib/${name}`, app.url))
    assert.equal(response.status, 200, name)
    const source = await response.text()
    assert.equal(source, fs.readFileSync(new URL(name, LIB), 'utf8'))
    for (const [, from] of source.matchAll(/^import\b[^'"]*['"]([^'"]+)['"]/gm)) {
      assert.match(from, /^\.\/recap-[a-z]+\.mjs$/, `${name} imports only the recap's parts`)
      queue.push(from.slice(2))
    }
  }
  assert.ok(seen.size >= 6)
  const sprites = await fetch(new URL('/lib/recap-atlas.json', app.url))
  assert.equal(sprites.status, 200)
  assert.match(sprites.headers.get('content-type'), /^application\/json/)
  assert.equal(await sprites.text(), ATLAS)
  assert.ok(ATLAS.length < 80_000, `${ATLAS.length} bytes of sprites`)
  // the baker stays on the server
  assert.notEqual((await fetch(new URL('/lib/recap-atlas.mjs', app.url))).status, 200)
})
