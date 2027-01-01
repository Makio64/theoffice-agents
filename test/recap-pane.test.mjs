// The year told in the desktop's pane (lib/recap-pane.mjs, drawn by hooks/recap.tsx): a picture a tick, each painted a tick
// before it is seen, and the numbered lamps under it, as the browser recap has them.
import assert from 'node:assert/strict'
import test from 'node:test'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { deckOf } from '../plugin/lib/recap-deck.mjs'
import { LAMPS_H, lampAt, lamps } from '../plugin/lib/recap-lamps.mjs'
import { recapHeight, recapPane, recapScale } from '../plugin/lib/recap-pane.mjs'
import { PICTURE } from '../plugin/lib/recap-share.mjs'
import { answerOf } from '../plugin/scripts/recap.mjs'

const TICK = 16, WIDE = 760
const data = { ...sampleRecap(2026), sample: false }
const art = (({ atlas, kit }) => ({ atlas, kit }))(answerOf(data, { year: 2026, art: JSON.parse(JSON.stringify(recapAtlas())) }).art)
const CARDS = deckOf(data, art.kit).tracks.length
const asked = (over = {}) => ({ year: 2026, index: 0, share: null, isNamed: false, isOver: true, width: WIDE, room: 0, art, data, rev: 1, trouble: null, isEmpty: false, ...over })
/** A pane on `props`, and its clock: `run(ms)` ticks it that long, and gives the pictures that came up. */
function told(props = asked()) {
  const pane = recapPane(), seen = []
  let now = 1_000_000
  const at = { pane, seen, get now() { return now } }
  at.follow = (next) => pane.follow(next, now)
  at.tick = (ms = TICK) => { now += ms; const isNew = pane.tick(now); if (isNew) seen.push(pane.pictures[pane.shown].source); return isNew }
  at.run = (ms) => { const from = seen.length; for (const end = now + ms; now < end;) at.tick(); return seen.slice(from) }
  at.follow(props)
  pane.tick(now)
  return at
}
/** Where a lamp is, as the pointer is told: shares of the region from its middle. */
const lampSpot = (i, n = CARDS, { width, room } = asked()) => [(i - (n - 1) / 2) * 34 / width, (PICTURE.h * recapScale(width, room) / 2 - LAMPS_H / 2 + 23) / recapHeight(width, room)]

test('a tick is a picture, and the one that comes up was painted a tick before, where it could not be seen', () => {
  const at = told()
  at.tick()
  for (const index of [0, 1, 2, 1]) {
    at.follow(asked({ index }))
    for (let i = 0; i < 40; i++) {
      const { pane } = at, next = pane.pictures[1 - pane.shown]
      assert.equal(at.tick(), true, `card ${index + 1}, tick ${i}`)
      assert.equal(pane.pictures[pane.shown], next, 'the one that waited')
      assert.notEqual(pane.pictures[1 - pane.shown], next, 'and another waits')
    }
  }
  assert.ok(new Set(at.seen).size > at.seen.length * 0.8, 'hardly two alike')
})

test('a card told lives on at half the pace, and stands still once nobody has touched it for long', () => {
  const at = told()
  const loud = at.run(1600).length
  for (let i = 0; i < 100; i++) at.tick(100)
  const quiet = at.run(1600).length
  assert.deepEqual([loud, quiet], [100, 50])
  for (let s = 0; s < 70; s++) at.tick(1000)
  const last = at.pane.pictures[1 - at.pane.shown], { shown } = at.pane
  assert.deepEqual(at.run(1600), [])
  assert.ok([last, at.pane.pictures[shown]].every((p) => p.source), 'the last one stays')
  at.pane.point([0, 0], WIDE, at.now)
  assert.ok(at.run(1600).length >= 99, 'touched, it goes on')
})

test('two of the heaviest pictures fit in what a module may draw', () => {
  for (const over of [{ data: null, art: null }, {}, { index: 4 }, { share: 'year' }]) {
    const at = told(asked(over))
    let most = 0
    for (let i = 0; i < 250; i++) { at.tick(); most = Math.max(most, at.pane.pictures[0].source.length + at.pane.pictures[1].source.length) }
    assert.ok(most < 90_000, `${JSON.stringify(Object.keys(over))}: ${most}`)
  }
})

test('the lamps: one a card, numbered, those told amber, the one on screen lit, those to come dark; they turn with the card', () => {
  const inks = (svg) => Object.fromEntries([...svg.matchAll(/<path fill="(#\w+)"[^>]* d="([^"]+)"/g)].map(([, ink, d]) => [ink, d.match(/M/g).length]))
  const row = inks(lamps({ n: 12, at: 4, wide: WIDE }))
  // a face is three rects (its corners are cut)
  assert.deepEqual([row['#33271a'], row['#f6d860'], row['#14100c']], [4 * 3, 3, 7 * 3])
  assert.equal(row['#fff3c0'], 1, 'the light on top of the lit one')
  const over = inks(lamps({ n: 12, at: 4, over: 9, held: 2, wide: WIDE }))
  assert.deepEqual([over['#5a4526'], over['#8a6a35'], over['#33271a'], over['#14100c']], [3, 3, 3 * 3, 6 * 3])
  assert.equal(inks(lamps({ n: 12, at: 4, over: 4, wide: WIDE }))['#5a4526'], undefined, 'the lit one has nothing to say to a pointer')

  const at = told()
  for (const index of [0, 3, CARDS - 1]) {
    at.follow(asked({ index }))
    at.run(64)
    assert.ok(at.seen.at(-1).includes(lamps({ n: CARDS, at: index, wide: WIDE })), `card ${index + 1}`)
  }
  at.follow(asked({ index: CARDS - 1, share: 'card' }))
  at.run(64)
  assert.doesNotMatch(at.seen.at(-1), /#f6d860/, 'none while it is shared, as no arrow')
})

test('while a year is read a light runs along twelve of them; they stay dark when there is nothing to tell', () => {
  const lit = (run) => { const svg = lamps({ n: 0, run, wide: WIDE }); return Number(svg.match(/fill="#f6d860" d="M(-?[\d.]+)/)?.[1] ?? NaN) }
  const first = lit(0)
  assert.deepEqual([0.18, 0.36, 1.44, 1.63].map((t) => Math.round((lit(t + 0.01) - first) / 17)), [1, 2, 8, 0])
  assert.ok(Number.isNaN(lit(null)))
  const at = told(asked({ data: null, art: null }))
  at.run(300)
  assert.match(at.seen.at(-1), /#f6d860/)
  at.follow(asked({ data: null, trouble: 'The recap of 2026 could not be read.' }))
  at.run(300)
  assert.doesNotMatch(at.seen.at(-1), /#f6d860/)
  assert.equal(at.pane.point(lampSpot(3, 12), WIDE, at.now, true), null, 'and none can be pressed')
})

test('a press of a lamp asks for its card, at every width; the one on screen asks for nothing', () => {
  for (const [width, room] of [[320, 0], [500, 480], [760, 0], [1116, 700]]) {
    const at = told(asked({ width, room, index: 2 })), slot = Math.min(17, (width / 2 - 10) / CARDS)
    for (let i = 0; i < CARDS; i++) {
      const spot = lampSpot(i, CARDS, { width, room })
      spot[0] = (i - (CARDS - 1) / 2) * slot * 2 / width
      assert.ok(Math.abs(spot[0]) < 0.5)
      assert.deepEqual(at.pane.point(spot, width, at.now, true), i === 2 ? null : { card: i }, `${width}: ${i + 1}`)
      assert.equal(at.pane.point(spot, width, at.now), null, 'a hover asks for nothing')
    }
    assert.deepEqual(at.pane.point([(PICTURE.w * recapScale(width, room) / 2 + 20) / width, 0], width, at.now, true), { step: 1 })
  }
  assert.deepEqual([lampAt(12, -300, 20, WIDE), lampAt(12, 300, 20, WIDE), lampAt(12, 0, 2, WIDE), lampAt(12, 0, LAMPS_H + 1, WIDE), lampAt(0, 0, 20, WIDE)], [-1, -1, -1, -1, -1])
  const at = told()
  at.pane.point(lampSpot(5), WIDE, at.now, true)
  at.run(64)
  assert.match(at.seen.at(-1), /#8a6a35/, 'held down')
  at.pane.release()
  at.run(64)
  assert.match(at.seen.at(-1), /#5a4526/, 'let go, the pointer still on it')
  at.pane.point(null, WIDE, at.now)
  at.run(64)
  assert.doesNotMatch(at.seen.at(-1), /#8a6a35|#5a4526/)
})

test('the arrow keys turn the cards, Home and End go to both ends, as in the browser; any other key is the pane\'s', () => {
  const keys = (props) => { const at = told(asked(props)); return ['left', 'right', 'home', 'end'].map((k) => at.pane.key(k, at.now)) }
  assert.deepEqual(keys({ index: 0 }), [null, { step: 1 }, null, { card: CARDS - 1 }])
  assert.deepEqual(keys({ index: 3 }), [{ step: -1 }, { step: 1 }, { card: 0 }, { card: CARDS - 1 }])
  assert.deepEqual(keys({ index: CARDS - 1 }), [{ step: -1 }, null, { card: 0 }, null], 'the last card is the end')
  assert.deepEqual(keys({ index: 3, share: 'year' }), [null, null, null, null])
  assert.deepEqual(keys({ data: null }), [null, null, null, null])
  const at = told()
  assert.deepEqual(['n', '3', 'space'].map((k) => at.pane.key(k, at.now)), [{ key: 'n' }, { key: '3' }, { key: 'space' }])
})

test('the picture is as large as the pane shows whole, its lamps with it, never under its own size', () => {
  assert.deepEqual([[760, 0], [760, 760], [760, 690], [760, 500], [760, 200], [420, 2000], [320, 0]].map(([w, room]) => recapScale(w, room)), [2, 2, 1.5, 1.25, 1, 1, 1])
  for (const room of [480, 600, 700, 800]) assert.ok(recapHeight(760, room) <= room + 16)
})
