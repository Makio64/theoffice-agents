// PURE: the top of the Agent Recap's cards: a title, its lead and what the lead counts, in one of three looks: a neon sign
// hung from the frame, a cinema's lit marquee, or a poster's flat color. A lead's digits roll like a counter's and stop one
// after another; a name's letters drop in. Everything lands within the first 75 rows, whichever the look (ten more under a
// lead of size 3), and no line's tails touch the next.
import { FACES, widthOf } from './recap-type.mjs'
import { W, arcade, clamp, ease, ink, lerp, mix, neon, rnd, span } from './recap-stage.mjs'
import { BEAT, act, giant } from './recap-set.mjs'

const GOLD = ['#fffbe0', '#ffe27a', '#ffbf3f']
/** The colors of a name in lights: `c` from its palest to itself. */
export const shades = (c) => [mix(c, '#ffffff', 0.86), mix(c, '#ffffff', 0.58), mix(c, '#ffffff', 0.16)]

/** The posters' colors, by card; an office type's is its kind's (lib/recap-calendar.mjs). */
export const COATS = { teams: '#66e3b2', prompt: '#ffc93c' }

let look = 'neon', steady = false, hung = false, down = 0
/**
 * Which of the looks the titles take (LOOKS); whether the lights are to burn without a flicker, in a picture that stands
 * still; and whether the board they stand on is there already (`up`), so that it does not come in again.
 */
export function wear(name, still = false, up = false) { look = Object.hasOwn(LOOKS, name) ? name : 'neon'; steady = Boolean(still); hung = up; down = 0 }
export const worn = () => look
/** How far the title of this frame has come to rest, 0 to 1: what stands beside it comes in then, not under a falling board. */
export const landed = () => down

// ---------------------------------------------------------------- the lead

const digit = (c) => c >= '0' && c <= '9'
/**
 * Big letters at (x, y), the top of their capitals, coming in from second 0 of `t`: digits roll and settle from the left,
 * the rest drops into place, then a glint goes by now and then. `was`: the digits stood there before, and go on from
 * these at second `turn`. `paint` is arcade()'s colors. Returns their width.
 */
export function rolling(g, words, x, y, t, { size = 2, align = 'center', max = W - 14, paint = {}, was = null, turn = 0, face = 'bold' } = {}) {
  words = String(words)
  let k = size
  while (k > 1 && widthOf(face, words) * k > max) k--
  const wide = widthOf(face, words) * k
  if (wide > max) { g.say(words, x, y + 2, { face, c: paint.fill?.[1] ?? '#ffe27a', align, max, edge: '#140c26' }); return Math.min(wide, max) }
  let at = Math.round(align === 'center' ? x - wide / 2 : align === 'right' ? x - wide : x)
  const left = at, cap = FACES[face].cap * k, list = [...words], old = was === null ? null : [...String(was).padStart(list.length)]
  const done = 0.62 + list.length * 0.07
  if (steady || (t > done && (!old || t > turn + done))) {
    const s = arcade(words, { size: k, face, ...paint })
    g.put2(s, left, y)
    const v = (t - done) % 5.2
    if (!steady && v < 0.6) g.glint(s, left, y, v / 0.6 * (wide + 40) - 12, 4 + k)
    return wide
  }
  if (t < 0) return wide
  list.forEach((c, i) => {
    const w = widthOf(face, c)
    if (c !== ' ') {
      const s = (ch) => arcade(ch, { size: k, face, ...paint })
      if (digit(c)) {
        const to = Number(c), before = old && digit(old[i]) ? Number(old[i]) : null
        // whole turns of the wheel, more of them the further right, so that it stops on its own digit
        const goes = before === null ? to + 10 * (1 + Math.round(0.3 * i)) : to >= before ? to - before : to + 10 - before
        const from = before ?? 0, clock = before === null ? t : t - turn
        const p = from + (before === null ? goes - from : goes) * ease.out(span(clock, before === null ? 0.02 * i : 0, 0.5 + 0.07 * i)), n = Math.floor(p + 1e-6), v = p - n
        const pitch = cap + 6
        // in at its own window, a digit after the other going up
        g.inside(at - 2, y - 2, w * k + 4, cap + 4 + k, () => {
          const a = before === null ? clamp(t * 8 - i * 0.4) : 1
          g.put2(s(String(n % 10)), at, y - Math.round(v * pitch), { a })
          if (v > 0.02) g.put2(s(String((n + 1) % 10)), at, y + Math.round((1 - v) * pitch), { a })
        })
      } else {
        const v = span(t, 0.03 * i, 0.03 * i + 0.34)
        if (v > 0) g.put2(s(c), at, y - Math.round((1 - ease.bounce(v)) * 16), { a: clamp(v * 4) })
      }
    }
    at += (w + FACES[face].gap) * k
  })
  return wide
}

// ---------------------------------------------------------------- neon

/** Tubes bent into words, centered on `x`: they stutter on from second 0 of `t`, then hum. Returns their width. */
export function neonWords(g, words, x, y, t, { glass = '#ff5fa8', face = 'tube' } = {}) {
  const on = neon(words, { glass, face }), left = Math.round(x - on.wide / 2)
  const k = steady ? 1 : t < 0 ? 0 : t > 0.7 ? 1 : rnd(Math.floor(t * 18), 77) < 0.25 + t ? 1 : 0
  if (k < 1) { g.put2(neon(words, { glass, face, on: false }).tube, left, y); return on.wide }
  // the hum is in the light around the letters; the letters themselves never dim
  g.put2(on.light, left, y, { mode: 1, a: steady ? 1 : 0.85 + 0.15 * Math.sin(t * 9) })
  g.put2(on.tube, left, y)
  return on.wide
}
/** A dark board for a sign to hang on, its rim catching the light of what it carries. */
function board(g, x, y, w, h, c = '#8a78b0') {
  const hi = mix('#2c2140', c, 0.34)
  g.rect(x + 1, y, w - 2, h, '#07040d'); g.rect(x, y + 1, w, h - 2, '#07040d')
  g.rect(x + 2, y + 1, w - 4, 1, hi); g.rect(x + 1, y + 2, 1, h - 4, hi); g.rect(x + w - 2, y + 2, 1, h - 4, '#1c1428'); g.rect(x + 2, y + h - 2, w - 4, 1, '#1c1428')
  g.rect(x + 2, y + 2, w - 4, h - 4, '#110a1b')
}
// what a board hangs by from the frame's edge, between the recap's name and its year
const RODS = [72, 166]
export function rods(g, y, at = RODS) { for (const x of at) { g.rect(x, 0, 2, Math.max(0, y), '#1a1224'); g.rect(x, 0, 1, Math.max(0, y), '#54456e') } }
function neonHead(g, t, { title, lead, caption, glass, paint, size, was, turn, from }) {
  const wide = widthOf('tube', title), w = wide + 20, x = Math.round(120 - w / 2)
  const drop = steady ? 1 : ease.bounce(span(t, 0, 0.42)), y = 13 - Math.round((1 - drop) * 44)
  if (steady || t > 0) {
    rods(g, y, w < 126 ? [x + 12, x + w - 14] : RODS)
    board(g, x, y, w, 19, glass)
    neonWords(g, title, 120, y + 4, t - 0.4, { glass })
  }
  rolling(g, lead, 120, 35, t - from - 0.55, { size, paint, was, turn: turn - 0.55 })
  under(g, caption, 120, 45 + size * 10 + (size > 2 ? 1 : 0), t - from - 1.05)
}
// what the lead counts, on whatever is behind it
function under(g, words, x, y, t, o = {}) {
  const k = steady ? 1 : span(t, 0, 0.3)
  if (k > 0) g.say(words, x, y, { face: widthOf('strong', words) > 230 ? 'text' : 'strong', align: 'center', c: '#fff4dc', edge: '#0b0820', a: k, max: 232, ...o })
}

// ---------------------------------------------------------------- a cinema's marquee

/** The lit front of a cinema, `w` × `h` at (x, y): red, its bulbs running round, and inside the white board letters hang on. */
export function marquee(g, x, y, w, h, t, { lit = 1 } = {}) {
  g.rect(x + 1, y, w - 2, h, '#1c0710'); g.rect(x, y + 1, w, h - 2, '#1c0710')
  g.rect(x + 1, y + 1, w - 2, h - 2, '#c23a2e'); g.rect(x + 1, y + 1, w - 2, 1, '#f58a6a'); g.rect(x + 1, y + 1, 1, h - 2, '#e25a44'); g.rect(x + 1, y + h - 2, w - 2, 1, '#7a1a1e'); g.rect(x + w - 2, y + 1, 1, h - 2, '#8a2222')
  g.rect(x + 5, y + 5, w - 10, h - 10, '#4a1016')
  for (let j = 6; j < h - 6; j++) {
    const k = Math.abs(j - h / 2) / (h / 2)
    g.rect(x + 6, y + j, w - 12, 1, mix(mix('#fffaea', '#ffe3a4', k * k), '#3a2030', (1 - lit) * 0.7))
  }
  for (let j = 14; j < h - 8; j += 4) g.rect(x + 6, y + j, w - 12, 1, '#c89a5a', 0.13)
  const nx = Math.round((w - 6) / 7), ny = Math.max(1, Math.round((h - 6) / 7)), px = (w - 6) / nx, py = (h - 6) / ny
  const bulbs = []
  for (let i = 0; i < nx; i++) bulbs.push([x + 2 + i * px, y + 2])
  for (let i = 0; i < ny; i++) bulbs.push([x + w - 4, y + 2 + i * py])
  for (let i = nx; i > 0; i--) bulbs.push([x + 2 + i * px, y + h - 4])
  for (let i = ny; i > 0; i--) bulbs.push([x + 2, y + 2 + i * py])
  bulbs.forEach(([bx, by], i) => {
    const on = lit > 0.5 && (steady ? i % 3 !== 0 : (i - Math.floor(t * 8)) % 3 !== 0)
    g.rect(bx, by, 2, 2, on ? '#fff3b0' : '#8f5a3a'); g.dot(bx, by, on ? '#ffffff' : '#b87a4c')
    if (on) g.glow(bx + 1, by + 1, 3.4, '#ffcf6b', 0.3, 1, 2)
  })
}
/** How tall the board is with a lead of the usual size: every line of it clear of the tails of the one above. */
export const MARQUEE = 63
/** A lead's colors on the white of the board. */
export const INK_ON_WHITE = { fill: ['#241a2e'], edge: null, side: '#c9a878', depth: 1 }
function marqueeHead(g, t, { title, lead, caption, size, was, turn }) {
  const h = MARQUEE - 20 + size * 10, w = 222, x = 9
  const y = 12 - Math.round((1 - (steady || hung ? 1 : ease.bounce(span(t, 0, 0.5)))) * 90)
  if (!steady && !hung && t <= 0) return
  rods(g, y)
  marquee(g, x, y, w, h, t, { lit: steady || hung ? 1 : t < 0.5 ? 0 : t > 0.9 ? 1 : rnd(Math.floor(t * 20), 5) < 0.6 ? 1 : 0.2 })
  if (y < 12) return
  g.say(title, 120, y + 8, { face: 'strong', align: 'center', c: '#c02a22', max: w - 16 })
  rolling(g, lead, 120, y + 19, t - 0.6, { size, max: w - 22, paint: INK_ON_WHITE, was, turn: turn - 0.6 })
  const k = steady ? 1 : span(t, 1, 1.3)
  if (k > 0) g.say(caption, 120, y + h - 16, { face: widthOf('strong', caption) > w - 18 ? 'text' : 'strong', align: 'center', c: '#6a4a3a', a: k, max: w - 16 })
}

// ---------------------------------------------------------------- a poster

// the poster's foot: an equalizer hung upside down, sixteen bars of it, longest where the beat is
export const BARS = 16
export const drip = (i, t) => {
  const v = t * BEAT * 2, n = Math.floor(v), at = (b) => 0.25 + 0.75 * rnd(i, b * 7 + 71) * (b % 4 === 0 ? 1 : 0.7)
  return lerp(at(n), at(n + 1), (v - n) ** 2)
}
function posterHead(g, t, { title, lead, caption, color, size, was, turn, star }) {
  const h = 47 + size * 10, k = steady || hung ? 1 : ease.out(span(t, 0, 0.36)), dark = mix(color, '#120a26', 0.84), c = ink(color)
  const y = Math.round(h * k), pitch = W / BARS
  if (y <= 0) return
  g.rect(0, 0, W, y, c)
  for (let i = 0; i < BARS; i++) {
    const d = Math.round((steady ? 0.2 + 0.8 * rnd(i, 72) : drip(i, t)) * (size > 2 ? 10 : 16) * k)
    g.rect(i * pitch, y, pitch - 1, d, c); g.rect(i * pitch, y + d, pitch - 1, 1, '#07040d', 0.35)
    g.rect(i * pitch, y + d + 2, pitch - 1, 2, c, 0.8)
  }
  // whose card it is, twice its size, leans in at the poster's edge and waves
  const in2 = steady ? 1 : ease.back(span(t, 0.3, 0.8))
  if (star && in2 > 0) {
    const wave = steady ? { arms: ['high', 'out'] } : act.wave(t, 3), pose = { arms: ['high', 'out'], lift: [wave.lift?.[1] ?? 0, 0] }, x = W - 43 + Math.round((1 - in2) * 60), at = y - 30
    g.inside(0, 0, W, y, () => {
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 2]]) giant(g, star, x + dx, at + dy, 2, { ...pose, solid: dark })
      giant(g, star, x, at, 2, { ...pose, eyes: [-2, -1], lid: wave.shut ? 0.8 : 0 })
    })
  }
  g.say(title, 10, 11, { face: 'bold', c: dark, max: 186 })
  rolling(g, lead, 10, 26, t - 0.3, { size, align: 'left', max: 178, paint: { fill: ['#fffaf0'], edge: dark, side: dark, depth: size }, was, turn: turn - 0.3 })
  const a = steady ? 1 : span(t, 0.8, 1.1)
  if (a > 0) g.say(caption, 10, 36 + size * 10 + (size > 2 ? 1 : 0), { face: widthOf('strong', caption) > 186 ? 'text' : 'strong', c: dark, a, max: 188 })
}

export const LOOKS = { neon: neonHead, marquee: marqueeHead, poster: posterHead }
const LANDS = { neon: [0.3, 0.44], marquee: [0.42, 0.56], poster: [0.12, 0.3] }
/**
 * A card's title, its lead and what the lead counts, from second `t` of its coming. `glass` is the title's light in neon,
 * `color` the card's own on a poster, `fill` the lead's colors; `was` and `turn`, as rolling() takes them; `from`, how
 * much later than the title a new lead comes in under it.
 */
export function heading(g, t, track, { glass = '#ff5fa8', color = COATS[track.id] ?? glass, fill = GOLD, size = 2, was = null, turn = 0, from = 0 } = {}) {
  down = steady || hung ? 1 : span(t, ...LANDS[look])
  LOOKS[look](g, t, { title: track.title, lead: track.lead, caption: track.caption, glass, color, paint: { fill }, size, was, turn, from, star: track.people?.[0] })
}
