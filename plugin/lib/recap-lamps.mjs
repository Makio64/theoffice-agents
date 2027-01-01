// PURE: the numbered lamps under a card, as the browser recap has them (lib/recap-player.mjs, `.lamps`): one a card, the
// one on screen lit, those already told amber, those to come dark; a press of one goes to its card. While a year is read a
// light runs along twelve of them. Drawn as shapes, not pixels: they keep their size whatever the picture over them has.
import { C, paint } from './svg-console.mjs'
import { maskOf } from './recap-type.mjs'

const U = 2 // a unit of the console's, in CSS px
const SLOT = 17, FACE = [11, 9], DECK = 17 // what a lamp takes of the row, its face, the row's own plate
const GAP = 3 // between the picture and the plate
/** The room they take under the picture, in CSS px. */
export const LAMPS_H = (GAP + DECK) * U
const COUNT = 12 // a full year's: as many run while it is read
const STEP = 0.18, ROUND = 1.62 // the light goes on a lamp every so often, and starts again

// digit, face: to come, told, under the pointer, held down, on screen
const LOOKS = { dark: ['#7d6c50', '#14100c'], past: ['#c9a24a', '#33271a'], over: ['#fff4dc', '#5a4526'], held: ['#fff4dc', '#8a6a35'], on: ['#2a211b', '#f6d860'] }

/** How wide a lamp's place is, in units: a narrow pane's row keeps to its width. */
const slotIn = (n, wide) => Math.min(SLOT, (wide / U - 10) / n)
const leftOf = (i, n, slot) => Math.round((i - (n - 1) / 2) * slot * U - FACE[0]) / U

const digits = new Map()
/** A number in the recap's tiny capitals as rects from its own corner, and its width. */
function digit(n) {
  if (!digits.has(n)) {
    const { w, h, on, top } = maskOf('tiny', String(n)), rects = []
    for (let y = top; y < h; y++) for (let x = 0; x < w; x++) {
      if (!on[y * w + x]) continue
      const from = x
      while (x + 1 < w && on[y * w + x + 1]) x++
      rects.push([from, y - top, x + 1 - from, 1])
    }
    digits.set(n, { w, rects })
  }
  return digits.get(n)
}

/**
 * The row, as SVG around its own middle (x 0), from the picture's foot (y 0) down. `n`: how many cards, none yet: a year
 * being read, `run` the second of it, or nothing to tell (null); `at`: the card on screen; `over`, `held`: the lamp under
 * the pointer and the one a button is down on, or -1; `wide`: the room, in CSS px.
 */
export function lamps({ n, at = -1, over = -1, held = -1, run = null, wide }) {
  const count = n || COUNT, slot = slotIn(count, wide), half = Math.ceil(count * slot / 2) + 3, y = GAP + (DECK - FACE[1]) / 2
  const rects = [[-half + 1, GAP, half * 2 - 2, DECK, C.plate], [-half, GAP + 1, half * 2, DECK - 2, C.plate]], faces = [], words = []
  for (let i = 0; i < count; i++) {
    const x = leftOf(i, count, slot), since = run === null ? -1 : run - i * STEP, lit = since < 0 ? 1 : since % ROUND
    const look = n ? (i === held && i !== at ? 'held' : i === at ? 'on' : i === over ? 'over' : i < at ? 'past' : 'dark') : lit < STEP ? 'on' : lit < STEP * 2 ? 'past' : 'dark'
    const [ink, face] = LOOKS[look], { w, rects: of } = digit(i + 1)
    if (look === 'on' && n) rects.push([x - 2, y - 2, FACE[0] + 4, FACE[1] + 4, '#ffb35c/.2'])
    faces.push([x + 1, y, FACE[0] - 2, FACE[1], face], [x, y + 1, 1, FACE[1] - 2, face], [x + FACE[0] - 1, y + 1, 1, FACE[1] - 2, face])
    if (look === 'on' && n) faces.push([x + 1, y, FACE[0] - 2, 1, C.litHi])
    for (const [dx, dy, long] of of) words.push([x + (FACE[0] - w) / 2 + dx, y + 2 + dy, long, 1, ink])
  }
  return `<g transform="scale(${U})" shape-rendering="crispEdges">${paint(rects)}${paint(faces)}${paint(words)}</g>`
}

/** The lamp at `x` from the row's middle and `y` from the picture's foot, in CSS px, of a year of `n` cards, or -1. */
export function lampAt(n, x, y, wide) {
  if (!n || y < GAP * U || y > LAMPS_H) return -1
  const i = Math.floor(x / (slotIn(n, wide) * U) + n / 2)
  return i >= 0 && i < n ? i : -1
}
