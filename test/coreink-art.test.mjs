import assert from 'node:assert/strict'
import test from 'node:test'
import { AGENT_IDS } from '../plugin/lib/cast.mjs'
import { renderCanvas } from '../integrations/coreink/canvas.mjs'
import { SAMPLE, clone, emptyFacts, stressFacts } from './helpers/facts.mjs'

const pixel = (image, x, y) => (image[25 * y + Math.floor(x / 8)] >> (7 - x % 8)) & 1
const draw = (...desks) => renderCanvas({ live: { desks } })

test('CoreInk packs 200 rows of 200 pixels with the leftmost ink in the high bit', () => {
  const image = renderCanvas(emptyFacts())
  assert.ok(Buffer.isBuffer(image))
  assert.equal(image.length, 5000)
  // The roof spans x=5…194, with five white pixels on either side.
  assert.deepEqual([...image.subarray(30 * 25, 31 * 25)], [0x07, ...Array(23).fill(0xff), 0xe0])
  assert.deepEqual(image, draw())
})

test('CoreInk distinguishes an agent asking you from one waiting on other agents', () => {
  const image = renderCanvas(SAMPLE)
  // Sample a pixel from each 4×4 block of the big counters. ASK is white on black when raised.
  const read = i => Array.from({ length: 6 }, (_, y) => {
    const row = [0, 1, 2, 3].map(x => pixel(image, 20 + 48 * i + x * 4, 152 + y * 4) ^ Number(i === 1))
    return Number.parseInt(row.join(''), 2).toString(16)
  }).join('')
  assert.deepEqual([0, 1, 2, 3].map(read), ['f8e11e', '262227', '262227', 'e1611e']) // 5 busy, 1 ask, 1 wait, 3 idle
  assert.equal(pixel(draw({ state: 'waiting_on_agents' }), 54, 148), 0)
  assert.equal(pixel(draw({ state: 'asking' }), 54, 148), 1)
})

test('CoreInk shows only agent types, states and counts, independent of order or private fields', () => {
  const facts = clone(SAMPLE)
  // This mixed cast is also the picture in docs/images/coreink.png.
  facts.live.desks.forEach((desk, i) => { desk.agent = AGENT_IDS[i % AGENT_IDS.length] })
  const original = renderCanvas(facts)
  const stripped = facts.live.desks.map(({ agent, state, idle_reason, interns }) => ({
    agent, state, idle_reason, interns: Array(interns.length).fill({}),
  }))
  assert.deepEqual(draw(...stripped.reverse()), original)
  assert.deepEqual(draw(...stressFacts().live.desks.reverse()), renderCanvas(stressFacts()))
  const desk = { state: 'working' }
  assert.equal(new Set(AGENT_IDS.map(agent => draw({ ...desk, agent }).toString('hex'))).size, AGENT_IDS.length)
  assert.deepEqual(draw({ ...desk, agent: 'unrecognized' }), draw(desk))
  assert.notDeepEqual(draw({ ...desk, interns: [{}] }), draw(desk))
  assert.notDeepEqual(draw({ state: 'idle', idle_reason: 'error' }), draw({ state: 'idle', idle_reason: 'stopped' }))
})

test('all desks count even beyond twelve seats, and the first window prioritizes questions', () => {
  const busy = Array(12).fill({ state: 'working' })
  const more = draw(...busy, ...busy)
  assert.deepEqual(more.subarray(0, 130 * 25), draw(...busy).subarray(0, 130 * 25))
  assert.notDeepEqual(more.subarray(147 * 25), draw(...busy).subarray(147 * 25))
  const question = { state: 'asking' }
  const crowded = draw(...busy, question)
  // The first occupant's raised hand.
  assert.equal(pixel(crowded, 49, 40), 1)
  assert.deepEqual(crowded, draw(question, ...busy))
  assert.equal(draw(...Array(1001).fill(question)).length, 5000)
})
