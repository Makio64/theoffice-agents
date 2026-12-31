import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { CAST } from '../plugin/lib/cast.mjs'
import { DEPARTMENT_WORK } from '../plugin/lib/model.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { calendar, recapFacts } from '../plugin/lib/recap-facts.mjs'
import { recapTracks } from '../plugin/lib/recap-page.mjs'
import { LEAVE, OPENING, lookOf, opens, tell } from '../plugin/lib/recap-poster.mjs'
import { DRUMS, ROUND } from '../plugin/lib/recap-quiz.mjs'
import { SCENES, frame } from '../plugin/lib/recap-scenes.mjs'
import { dress } from '../plugin/lib/recap-set.mjs'
import { H, Sheet, W } from '../plugin/lib/recap-stage.mjs'
import { LOOKS } from '../plugin/lib/recap-titles.mjs'
import { press, settle, spotAt, untouched } from '../plugin/lib/recap-touch.mjs'
import { fitTo, widthOf } from '../plugin/lib/recap-type.mjs'
import { flush, overlay, painted } from './helpers/recap-dialog.mjs'

const KIT = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK }
const year = (change = () => {}) => { const data = { ...structuredClone(sampleRecap(2026)), sample: false }; change(data); return data }
const SAMPLE = year()
const BARE = year((d) => {
  d.longest_prompt = d.longest_session = d.totals.commits = d.hours = d.daily = d.busiest_hour = d.busiest_day = null
  d.activities = d.teams = []
  d.monthly = Array(12).fill(0)
})
const ONE = year((d) => {
  d.agents = [{ agent: 'claude', minutes: 1, percent: 100, sessions: 1, subagents: 0 }]
  d.projects = [{ ...d.projects[0], minutes: 1, percent: 100, agents: ['claude'] }]
  d.teams = []
  d.activities = [{ kind: 'coding', calls: 1, percent: 100 }]
  d.monthly = [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  d.daily = d.daily.map((_, i) => (i === 64 ? 1 : null))
  d.hours = d.hours.map((_, i) => (i === 9 ? 1 : 0))
  d.longest_prompt.chars = d.longest_session.minutes = 1
  const one = { minutes: 1, sessions: 1, subagents: 0 }
  d.busiest_day = { day: '2026-03-06', ...one, agents: [{ agent: 'claude', ...one }], projects: [{ name: 'app', ...one }], desks: [{ agent: 'claude', project: 'app', minutes: 1, hours: [9] }], hours: d.hours.map((_, h) => (h === 9 ? one : { minutes: 0, sessions: 0, subagents: 0 })) }
  for (const key of Object.keys(d.totals)) d.totals[key] = 1
})
const TIED = year((d) => {
  for (const list of [d.agents, d.projects]) for (const x of list) x.minutes = 1000
  for (const x of d.activities) x.calls = 500
  d.monthly = d.monthly.map(() => 900)
  d.daily = d.daily.map((_, i) => (i < 364 ? 60 : null))
})
const CROWD = year((d) => {
  const day = d.busiest_day
  day.agents = [{ agent: 'claude', minutes: 9000, sessions: 24, subagents: 500 }, { agent: 'codex', minutes: 4000, sessions: 9, subagents: 243 }]
  Object.assign(day, { minutes: 13_000, sessions: 33, subagents: 743 })
  day.desks = Array.from({ length: 33 }, (_, i) => ({ agent: i < 24 ? 'claude' : 'codex', project: 'glyph-atlas', minutes: 600 - i, hours: [8 + i % 12] }))
  day.hours = day.hours.map((_, h) => (h < 8 || h > 20 ? { minutes: 0, sessions: 0, subagents: 0 } : { minutes: 1000, sessions: 3, subagents: 80 }))
})
const YEARS = { SAMPLE, BARE, ONE, TIED, CROWD }

dress(JSON.parse(JSON.stringify(recapAtlas())))
const whole = (g) => g.px.every((p) => p >>> 24 === 255)
function stateFor(data, id, more) {
  const tracks = recapTracks(data, KIT), index = tracks.findIndex((track) => track.id === id)
  return { data, tracks, track: tracks[index], index, crew: data.agents.map((a) => a.agent), year: data.year, marks: '2026', facts: recapFacts(data, KIT), play: untouched(), spots: [], ...more }
}

// ---- facts

test('facts and questions are arithmetic on the year, and stay away where it has no number', () => {
  const { cards, tell: says, ask, kind } = recapFacts(SAMPLE, KIT), hours = SAMPLE.totals.agent_minutes / 60
  assert.ok(cards.cover.includes(`That is ${Math.round(hours / 24)} days without a break.`))
  assert.ok(cards.cover.includes(`Or ${hours / 40} full-time weeks.`))
  assert.deepEqual(says('agents/0'), ['Codex', '548 sessions', '238 helpers'])
  assert.deepEqual(says('days/0')[0], 'Thu, Jan 1')
  assert.deepEqual(says('nothing/0'), [])
  assert.ok(cards.busiest.includes('26 hours of work in a day of 24.'))
  assert.deepEqual(says('desk/0'), ['Codex', 'island-tour-3d', '14h 6m'])
  assert.deepEqual(says('crowd'), ['16 helpers', 'Codex 5 · Claude 9 · Gemini 2'])
  assert.deepEqual(says('genres/1'), ['Adventure', 'Reading: 9,200 calls'])
  // two of the cards are asked first, whatever else there is to ask
  assert.deepEqual(Object.keys(ask), ['agents', 'busiest'])
  assert.equal(ask.agents.answer, 'Codex')
  assert.equal(ask.busiest.answer, '26h 3m')
  assert.equal(kind.id, 'night')
  assert.equal(calendar(SAMPLE).streak.days, 38)
  const bare = recapFacts(BARE, KIT)
  assert.deepEqual([bare.cards.prompt, bare.cards.solo, bare.cards.busiest, bare.cards.days, bare.cards.type], [[], [], [], [], []])
  assert.deepEqual(Object.keys(bare.ask), ['agents'])
  // nobody is asked what has two right answers, who worked the most where nobody else did, or how long a minute is
  assert.deepEqual(Object.keys(recapFacts(TIED, KIT).ask), ['busiest'])
  assert.deepEqual(Object.keys(recapFacts(year((d) => { d.agents.length = 1 }), KIT).ask), ['projects', 'busiest'])
  assert.deepEqual(recapFacts(ONE, KIT).ask, {})
})

test('every fact and question reads well, whatever the year holds', () => {
  for (const [what, data] of Object.entries(YEARS)) {
    const { cards, tell: says, ask, kind } = recapFacts(data, KIT)
    const spots = ['agents', 'projects', 'teams', 'genres', 'band', 'desk', 'beat', 'hours', 'days'].flatMap((id) => Array.from({ length: 366 }, (_, i) => says(`${id}/${i}`)))
    const all = [Object.values(cards), kind.name, kind.motto, kind.traits, spots, says('paper'), says('cat'), says('crowd'), Object.values(ask).map((q) => [q.ask, q.answer, q.options.map((o) => o.text)])].flat(Infinity)
    for (const words of all) assert.doesNotMatch(String(words), /NaN|undefined|null|Infinity|\b0 (?:days|hours|weeks)|^!?$/, `${what}: ${words}`)
    for (const [id, q] of Object.entries(ask)) {
      assert.ok(q.options.length >= 2 && q.options.length <= 4, `${what} ${id}`)
      assert.equal(new Set(q.options.map((o) => o.text)).size, q.options.length, `${what} ${id}: no answer twice`)
      assert.equal(q.options[q.right].text, q.answer)
    }
  }
})

test('neither its zeros nor its place gives a question\'s right figure away', () => {
  const place = [0, 0, 0], minutes = (text) => { const [, h, m] = /^(?:([\d,]+)h)? ?(?:(\d+)m)?$/.exec(text); return Number((h ?? '0').replace(',', '')) * 60 + Number(m ?? 0) }
  for (let y = 2020; y < 2050; y++) for (const most of [1563, 1200]) {
    const q = recapFacts(year((d) => { d.year = y; d.busiest_day.minutes = most }), KIT).ask.busiest, list = q.options.map((o) => minutes(o.text))
    assert.equal(list[q.right], most)
    // a round figure stands among round ones, another among others
    assert.ok(list.filter((n) => n % 100 === 0).length === (most === 1200 ? 3 : 0), `${y}: ${list}`)
    place[list.filter((n) => n < list[q.right]).length]++
  }
  assert.ok(place.every((n) => n > 10), `lowest, middle, highest: ${place}`)
})

test('with a single agent its card does not tell the cover\'s fact again', () => {
  const { cards } = recapFacts(year((d) => { d.agents = [{ ...d.agents[0], agent: 'claude', minutes: d.totals.agent_minutes, percent: 100, sessions: 100, subagents: 3500 }] }), KIT)
  assert.deepEqual(cards.agents, ['Claude brings 35 helpers to a session.', 'Claude clocked in for 100 sessions.'])
})

test('the facts carry no words of a prompt, and names only as they are', () => {
  const data = year((d) => { d.longest_prompt.text = 'private instructions'; d.projects[0].name = '<b>x</b>' })
  const { cards, ask, tell: says } = recapFacts(data, KIT)
  assert.doesNotMatch(JSON.stringify([cards, ask, says('paper')]), /private instructions/)
  assert.equal(says('projects/0')[0], '<b>x</b>')
})

// ---- the pictures, and what answers in them

/** Every word a frame says, and the box it stands in. */
class Reader extends Sheet {
  said = []
  say(s, x, y, o = {}) {
    const { face = 'text', align = 'left', max = 0, gap = 0, a = 1 } = o, words = max ? fitTo(face, s, max, gap) : String(s), w = widthOf(face, words, gap)
    const left = Math.round(align === 'right' ? x - w : align === 'center' ? x - w / 2 : x), top = Math.round(y)
    // a line of lights goes by behind a slot of its own height
    if (a > 0.3 && words.trim() && this.box[3] - this.box[1] !== 10) this.said.push({ words, left: left + this.ox, right: left + w + this.ox, top: top + this.oy, low: top + this.oy + (face === 'bold' ? 10 : face === 'tiny' ? 5 : 7) })
    return super.say(s, x, y, o)
  }
}
test('no two words of a card run into each other, however long its names and figures are', () => {
  const names = ['threejs-inception-map-of-paris', 'ultra-msdf-threejs-text-engine', 'a', 'WWWWWWWWWWWWWWWWWWWWWW', 'twitch-monsters', 'office'], crew = ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']
  const minutes = (i) => 72_035 - i * 9_001
  const LONG = year((d) => {
    d.projects = names.map((name, i) => ({ ...d.projects[i % 5], name, minutes: minutes(i), percent: [48.6, 28.4, 10.1, 5.2, 4.4, 1.3][i] }))
    d.teams = names.slice(0, 4).map((name, i) => ({ ...d.teams[i], name, minutes: minutes(i), subagents: 12_553, overlap_days: 236, agents: crew.slice(i) }))
    d.agents = crew.map((agent, i) => ({ agent, minutes: minutes(i), percent: [38.6, 28.4, 14.1, 10.2, 5.4, 3.3][i], sessions: 1200, subagents: 4000 }))
    Object.assign(d.totals, { agent_minutes: 1_284_035, tool_calls: 1_244_453, subagents: 12_553, prompts: 128_721, sessions: 11_175, projects: 136, teams: 129 })
    d.longest_prompt.chars = 1_204_788
    Object.assign(d.longest_session, { minutes: 9_999, project: names[0] })
    d.monthly = d.monthly.map((m) => m * 9)
    d.activities = ['delegating', 'terminal', 'talking', 'web', 'design', 'planning'].map((kind, i) => ({ kind, calls: 433_821 - i * 60_111, percent: [38.6, 28.4, 14.1, 10.2, 5.4, 3.3][i] }))
    d.busiest_day = structuredClone(CROWD.busiest_day)
    d.busiest_day.agents = crew.map((agent, i) => ({ agent, minutes: 9000, sessions: 120, subagents: 12_100 - i * 2000 }))
    Object.assign(d.busiest_day, { minutes: 143_000, sessions: 720, subagents: 42_600 })
  })
  for (const [what, data] of Object.entries({ SAMPLE, LONG })) for (const look of Object.keys(LOOKS)) for (const { id } of recapTracks(data, KIT)) {
    const g = new Reader()
    frame(g, id, SCENES[id].done + 0.9, stateFor(data, id, { look, marks: 'SAMPLE PARTIAL · 2026', hush: true }))
    g.said.forEach((a, i) => {
      assert.ok(a.left >= 0 && a.right <= W, `${what} ${look} ${id}: "${a.words}" leaves the screen`)
      for (const b of g.said.slice(i + 1)) if (b.words !== a.words && a.top < b.low && b.top < a.low) assert.ok(a.right + 2 <= b.left || b.right + 2 <= a.left, `${what} ${look} ${id}: "${a.words}" runs into "${b.words}"`)
    })
  }
})

test('every card in every look paints the whole screen, and each of its parts answers a tap', () => {
  const g = new Sheet(), before = new Uint32Array(W * H)
  for (const look of Object.keys(LOOKS)) for (const { id } of recapTracks(SAMPLE, KIT)) {
    const state = stateFor(SAMPLE, id, { look, hint: true }), t = SCENES[id].done + 1.5
    frame(g, id, t, state)
    assert.ok(whole(g), `${id}, ${look}`)
    const spots = [...state.spots]
    assert.ok(spots.length, `${id} has something to play with`)
    for (const s of spots) assert.ok(s.x + s.w > 0 && s.y + s.h > 0 && s.x < W && s.y < H, `${s.id} is on the screen`)
    if (look !== 'neon') continue
    // one of each sort: a tap, or a pull, is seen
    for (const s of new Map(spots.map((s) => [s.id.split('/')[0], s])).values()) {
      frame(g, id, t + 0.35, { ...state, play: untouched() })
      before.set(g.px)
      const play = untouched()
      if (s.slide) play.at = [s.x + s.w / 2, s.y + s.h / 2]
      else if (s.drag) play.slid[s.id] = { x: Math.max(-40, s.min[0]) || Math.min(40, s.max[0]), y: Math.max(-60, s.min[1]) || Math.min(60, s.max[1]) }
      else press(play, s, Math.round(s.x + s.w / 2), Math.round(s.y + s.h / 2), t)
      frame(g, id, t + 0.35, { ...state, play })
      assert.ok(whole(g), `${id} ${s.id}, touched`)
      let changed = 0
      for (let i = 0; i < before.length; i++) if (before[i] !== g.px[i]) changed++
      assert.ok(changed > 40, `${id}: ${s.id} answers (${changed})`)
    }
  }
})

test('everybody who worked on the busiest day is in the picture, up to what its floor can hold', () => {
  const g = new Sheet(), box = [0, 119, W, 250], heads = (data, hour = null) => {
    const state = stateFor(data, 'busiest', { hush: true, still: true })
    if (hour !== null) state.play.at = [12 + (hour + 0.5) * 9, 270]
    frame(g, 'busiest', 9, state)
    return { desks: new Set(state.spots.map((s) => s.id).filter((id) => id.startsWith('desk/'))).size, px: g.px.slice(box[1] * W, box[3] * W) }
  }
  // every main session has a desk that answers
  assert.equal(heads(SAMPLE).desks, 14)
  assert.equal(heads(ONE).desks, 1)
  const apart = (a, b) => a.reduce((n, p, i) => n + (p !== b[i] ? 1 : 0), 0)
  // an hour with nobody in is an emptier room, and one of the day's own is not
  painted.length = 0
  const full = heads(CROWD).px, night = heads(CROWD, 3).px
  assert.ok(painted.includes('Nobody in') && painted.includes('3 am'))
  assert.ok(apart(full, night) > 6000)
  assert.ok(!painted.some((w) => /down the hall/.test(w)), 'hundreds fit')
  painted.length = 0
  // and of a day no floor has room for, it says how many are not in the picture
  const more = [5000, 6000].map((helpers) => {
    painted.length = 0
    heads(year((d) => { d.busiest_day.agents = [{ agent: 'claude', minutes: 9000, sessions: 14, subagents: helpers }]; Object.assign(d.busiest_day, { sessions: 14, subagents: helpers }) }))
    return Number(/^\+([\d,]+) more down the hall$/.exec(painted.find((w) => /down the hall/.test(w)))[1].replace(',', ''))
  })
  assert.ok(more[0] > 0 && 5014 - more[0] > 776, `${5014 - more[0]} are in it`)
  assert.equal(more[1] - more[0], 1000)
})

test('the arcade has a game for every kind of work, and plays the one that is picked', () => {
  // two seconds after the tap below, when the title has changed over
  const g = new Sheet(), shot = (state, t = 10) => { frame(g, 'genres', t, state); return g.px.slice() }
  const state = stateFor(SAMPLE, 'genres'), before = shot(state)
  painted.length = 0
  press(state.play, { id: 'genres/2' }, 40, 249, 8)
  assert.notDeepEqual(shot(state), before)
  assert.ok(painted.includes('Tests: 18% of 40,000 tool calls'), 'its title is about that genre now')
  // left alone it goes round them all by itself
  painted.length = 0
  for (let t = 1; t < 46; t += 2) shot(stateFor(SAMPLE, 'genres'), t)
  assert.equal(new Set(painted.filter((w) => /^score [\d,]+$/.test(w))).size, SAMPLE.activities.length)
})

test('a part keeps its count of taps, and what was pulled goes home', () => {
  const play = untouched(), spots = [{ id: 'paper', x: 0, y: 0, w: 9, h: 9, drag: true, home: true }, { id: 'record', x: 0, y: 0, w: 5, h: 5, drag: true }]
  for (const t of [1, 1.2, 9]) press(play, { id: 'sign' }, 3, 4, t)
  assert.equal(play.taps.at(-1).n, 3)
  assert.equal(play.taps.length, 1, 'those long gone are forgotten')
  play.slid = { paper: { x: 0, y: -60 }, record: { x: 30, y: 0 } }
  play.held = 'paper'
  settle(play, spots, 0.1)
  assert.equal(play.slid.paper.y, -60, 'not while it is held')
  play.held = null
  for (let i = 0; i < 200 && settle(play, spots, 1 / 60); i++);
  assert.deepEqual(play.slid, { record: { x: 30, y: 0 } })
  assert.equal(spotAt(spots, 2, 2).id, 'record', 'the one on top')
})

test('a round of guessing: whole at any second, and its answers can be picked until one is', () => {
  const g = new Sheet(), behind = new Sheet()
  frame(behind, 'cover', 9, stateFor(SAMPLE, 'cover'))
  for (const data of [SAMPLE, TIED, CROWD]) for (const [id, ask] of Object.entries(recapFacts(data, KIT).ask)) {
    const state = stateFor(data, id, { ask, round: 2, of: 2, score: [true], picked: -1, behind })
    for (const t of [0, 0.3, 0.9, 3]) { state.spots.length = 0; frame(g, 'quiz', t, state); assert.ok(whole(g), `${id} at ${t}`) }
    assert.deepEqual(state.spots.map((s) => s.id), ask.options.map((_, i) => `option/${i}`))
    for (const s of [0.1, DRUMS, DRUMS + 0.5, ROUND]) {
      state.spots.length = 0
      frame(g, 'quiz', 3 + s, { ...state, picked: 0, at: 3 })
      assert.ok(whole(g) && !state.spots.length, `${id}, ${s}s after the pick`)
    }
  }
})

test('the corners say what it is and which year once the title has landed, never under a falling board', () => {
  const g = new Sheet(), bare = new Sheet(), behind = new Sheet(), facts = recapFacts(SAMPLE, KIT)
  behind.px.fill(0xff203040)
  const says = (name, t, state) => {
    frame(g, name, t, { ...state, spots: [], marks: '2026' })
    frame(bare, name, t, { ...state, spots: [], marks: '' })
    return Buffer.compare(Buffer.from(g.px.buffer), Buffer.from(bare.px.buffer)) !== 0
  }
  for (const { id } of recapTracks(SAMPLE, KIT)) {
    const state = stateFor(SAMPLE, id, { look: lookOf(id, facts) })
    assert.deepEqual([0, 0.1, 9].map((t) => says(id, t, state)), [false, false, true], id)
    assert.ok(says(id, 0, { ...state, still: true }), `${id}, for a reader who wants no motion`)
  }
  const round = stateFor(SAMPLE, 'agents', { ask: facts.ask.agents, round: 1, of: 2, score: [], picked: -1, behind })
  assert.deepEqual([0, 0.3, 0.5, 0.9].map((t) => says('quiz', t, round)), [false, false, false, true])
  assert.ok(says('quiz', 0, { ...round, hung: true }), 'a board that hangs there already has them beside it')
})

test('three cards come out of a poster, which leaves the card as it would have been', () => {
  const g = new Sheet(), card = new Sheet(), behind = new Sheet(), facts = recapFacts(SAMPLE, KIT)
  behind.px.fill(0xff203040)
  assert.deepEqual(recapTracks(SAMPLE, KIT).map(({ id }) => lookOf(id, facts)), ['neon', 'marquee', 'neon', 'poster', 'neon', 'poster', 'neon', 'marquee', 'neon', 'neon', 'poster', 'neon'])
  const SHORT = year((d) => { d.longest_prompt.chars = 90; d.agents.length = 1; d.teams.length = 1 })
  for (const data of [SAMPLE, ONE, SHORT]) for (const { id } of recapTracks(data, KIT)) {
    const state = stateFor(data, id, { look: 'poster', from: 'poster', behind })
    if (!opens(id, state)) { tell(g, id, 2, state); frame(card, id, 2, state); assert.deepEqual(g.px, card.px, `${id} has none`); continue }
    for (const t of [0, 0.2, 0.9, 1.4, 2.2, OPENING - LEAVE, OPENING - 0.1, OPENING + 0.2]) { g.px.fill(0); tell(g, id, t, state); assert.ok(whole(g), `${id} at ${t}`) }
    tell(g, id, OPENING + 5, state)
    frame(card, id, 5, { ...state, from: 'panel' })
    assert.deepEqual(g.px, card.px, `${id} once it is up`)
    // a reader who wants no motion gets the card at once
    assert.equal(opens(id, { ...state, still: true }), false)
  }
})

// ---- the dialog

const sample = async () => sampleRecap(2026)
const card = (app) => app.caption.textContent.match(/(\d+)\/12/)?.[1]

test('the keys play with a card for a reader without a pointer, and what it answers is said', async (t) => {
  const app = overlay(t, sample)
  await flush()
  app.click('Card 3: On heavy rotation')
  app.click('Play with this card')
  assert.match(app.caption.textContent, /^island-tour-3d\. [\d,]+ sessions\. [\d,]+ helpers$/)
  assert.equal(app.key(' '), true)
  assert.match(app.caption.textContent, /^glyph-atlas\. /)
  assert.ok(painted.includes('glyph-atlas'))
  // the arcade: a tap on a genre puts its game on, and says the same as the hand's key
  app.click('Card 5: Your top genres')
  app.touch([100, 238])
  assert.equal(app.caption.textContent, 'Adventure. Reading: 9,200 calls')
  assert.ok(painted.includes('Reading: 23% of 40,000 tool calls'))
})

test('two cards are asked first, by keys or a tap, and the credits count the right ones', async (t) => {
  const app = overlay(t, sample)
  await flush()
  const { ask } = recapFacts(sampleRecap(2026), KIT)
  assert.match(app.caption.textContent, /1\/12\. Your agents on repeat/, 'the show opens on its cover')
  app.click('Next card')
  assert.match(app.caption.textContent, /2\/12\. Question 1 of 2\. Who worked the most\?\. A: /)
  assert.ok(!painted.includes('Share of all agent time'), 'the card stays behind the curtain')
  app.key('abcd'[ask.agents.right])
  assert.equal(app.caption.textContent, 'That is right: Codex.')
  app.key('a')
  assert.equal(app.caption.textContent, 'That is right: Codex.', 'the first answer counts')
  app.click('See the card')
  assert.match(app.caption.textContent, /2\/12\. Your headliners/)
  app.click('Card 8: Your busiest day')
  assert.match(app.caption.textContent, /8\/12\. Question 2 of 2/)
  const wrong = (ask.busiest.right + 1) % 3
  app.click(`${'ABC'[wrong]}: ${ask.busiest.options[wrong].text}`)
  assert.equal(app.caption.textContent, 'Not quite. It was 26h 3m.')
  app.click('See the card')
  assert.match(app.caption.textContent, /8\/12\. Your busiest day/)
  // a card once asked is not asked again
  app.click('Card 2: Your headliners')
  assert.match(app.caption.textContent, /2\/12\. Your headliners/)
  app.key('End')
  assert.match(app.caption.textContent, /Guessed right · 1 of 2/)
  // but by the next one to see it, it is
  app.click('Replay recap')
  assert.equal(card(app), '1')
  app.click('Next card')
  assert.match(app.caption.textContent, /Question 1 of 2/)
})

test('a question that is skipped is not asked again, and nobody is told a score they did not play for', async (t) => {
  const app = overlay(t, sample)
  await flush()
  app.key('ArrowRight')
  app.click('Skip the question')
  assert.match(app.caption.textContent, /2\/12\. Your headliners/)
  app.key('ArrowLeft')
  app.key('ArrowRight')
  assert.match(app.caption.textContent, /2\/12\. Your headliners/)
  app.key('End')
  assert.doesNotMatch(app.caption.textContent, /Guessed right/)
})

test('the hours of the busiest day are read under a pointer', async (t) => {
  const app = overlay(t, sample)
  await flush()
  app.click('Card 8: Your busiest day')
  app.click('Skip the question')
  painted.length = 0
  app.touch([106, 270])
  assert.ok(painted.includes('10 am'))
  assert.ok(painted.some((w) => /^3h 12m · 2 sessions · 5 helpers$/.test(w)))
})

test('played: a guess ends in its card by itself', async (t) => {
  const app = overlay(t, sample, { still: false })
  await flush()
  app.run(2.4)
  app.key('ArrowRight')
  app.run(2)
  app.touch([120, 110])
  assert.match(app.caption.textContent, /^(That is right|Not quite)/)
  app.run(ROUND + 0.3, 0.05)
  assert.match(app.caption.textContent, /2\/12\. Your headliners/)
  app.key('Escape')
})

test('played: a card\'s poster is there the first time only, and a tap or a key takes it away', async (t) => {
  const app = overlay(t, sample, { still: false }), title = 'Project teams by total agent time'
  await flush()
  app.run(2.4)
  app.click('Card 4: The group acts')
  painted.length = 0
  app.run(1.5, 0.05)
  assert.ok(!painted.includes(title), 'its poster is up')
  app.touch([120, 150])
  app.run(1.6, 0.05)
  assert.ok(painted.includes(title))
  // the key on the right does the same, and only then goes on
  app.click('Card 6: The extended cut')
  app.run(0.8, 0.05)
  app.click('Next card')
  assert.equal(card(app), '6')
  app.click('Next card')
  assert.equal(card(app), '7')
  app.click('Card 4: The group acts')
  painted.length = 0
  app.run(2, 0.05)
  assert.ok(painted.includes(title), 'no poster the second time')
  // left alone, one goes by itself
  app.click('Card 11: Your office type')
  painted.length = 0
  app.run(OPENING + 1.6, 0.05)
  assert.ok(painted.includes('Your office type'))
  app.key('Escape')
  assert.equal(app.running, false)
})

test('a reader who wants no motion gets every card as the picture it ends on', async (t) => {
  const app = overlay(t, sample)
  await flush()
  assert.equal(app.running, false)
  assert.ok(painted.includes('Agent-minutes across 5 projects'))
  painted.length = 0
  app.click('Card 4: The group acts')
  assert.ok(painted.includes('Project teams by total agent time'), 'its poster does not stand in the way')
  assert.equal(card(app), '4')
})
