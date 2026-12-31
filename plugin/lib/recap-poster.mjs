// PURE: three of the Agent Recap's cards come out of a poster: a sheet of the card's own color drops over the one before,
// and the crew acts out what it says in big letters: they lift a word too heavy for one, type the longest prompt on a
// keyboard with a stuck key, or the year's busiest, as big as a house, wonders what kind of office this is. Then the poster
// is pulled up out of the way and stays as the card's title, and the picture under it plays.
import { FACES, widthOf } from './recap-type.mjs'
import { H, W, arcade, clamp, ease, ink, lerp, mix, rnd, span } from './recap-stage.mjs'
import { BEAT, act, giant, mini, person, seen } from './recap-set.mjs'
import { BARS, COATS, drip, rolling } from './recap-titles.mjs'
import { coatOf, sight, SIGHTS } from './recap-calendar.mjs'
import { frame } from './recap-scenes.mjs'

/** Seconds a poster stays up before its card; it starts to go LEAVE seconds before that. */
export const OPENING = 3.1, LEAVE = 0.34
/** How a card's title is dressed (lib/recap-titles.mjs): under the board its question hung on, on its poster, or in neon. */
export const lookOf = (name, facts) => (facts.ask[name] ? 'marquee' : Object.hasOwn(POSTERS, name) ? 'poster' : 'neon')
/** Whether a card comes out of its poster this time: `state.from` is 'poster', and the reader wants motion. */
export const opens = (name, state) => state.from === 'poster' && !state.still && Object.hasOwn(POSTERS, name)

const FOOT = 66 // the poster stops here once it is the card's title
/** A card at its second `t`, the poster it comes out of included. */
export function tell(g, name, t, state) {
  if (!opens(name, state)) { frame(g, name, t, state); return }
  const c = COATS[name] ?? coatOf(state.track.kind.id), s = t - OPENING
  if (s < 0) { opener(g, t, state, name, c); return }
  frame(g, name, s, { ...state, from: 'panel' })
  // it goes up, its bars hanging from it, and stays as the card's title
  const k = ease.both(span(s, 0, 0.5)), y = Math.round(lerp(H + 24, FOOT, k)), pitch = W / BARS
  if (k >= 1) return
  g.rect(0, FOOT, W, Math.max(0, y - FOOT), c)
  for (let i = 0; i < BARS; i++) {
    const d = Math.round(drip(i, t) * 18)
    g.rect(i * pitch, y, pitch - 1, d, c); g.rect(i * pitch, y + d, pitch - 1, 1, '#07040d', 0.35); g.rect(i * pitch, y + d + 2, pitch - 1, 2, c, 0.8)
  }
}

function opener(g, t, state, name, c) {
  seen(false, state.play?.at)
  if (state.spots) state.spots.length = 0
  // `leave`, how far what is on it has gone, so that the plain sheet is what goes up
  const dark = mix(c, '#120a26', 0.86), pitch = W / BARS
  POSTERS[name](g, t, state, { c, dark, pale: mix(c, '#ffffff', 0.3), tone: mix(c, '#ffffff', 0.14), leave: ease.in(span(t, OPENING - LEAVE, OPENING - 0.04)) })
  // it comes down over the card before it, a bar at a time
  if (state.behind && t < 0.5) for (let i = 0; i < BARS; i++) {
    const y = Math.round(H * (1 - ease.out(span(t, rnd(i, 31) * 0.16, 0.3 + rnd(i, 31) * 0.16))))
    if (y <= 0) continue
    g.inside(i * pitch, 0, pitch, y, () => g.put2(state.behind, 0, 0))
    g.rect(i * pitch, y - 2, pitch - 1, 2, '#fffaf0', 0.8)
  }
}
// a line in the sheet's dark ink, risen out of its own row `s` seconds ago, gone to the left as the poster empties
function line(g, words, x, y, s, size, { dark, pale, leave }) {
  if (s <= 0) return
  const up = Math.round((1 - ease.out(span(s, 0, 0.26))) * size * 14)
  g.inside(0, y - 3, W, size * 10 + size * 3, () => g.put2(arcade(words, { size, fill: [dark], edge: null, side: pale, depth: 1 }), x - Math.round(leave * 260), y + up))
}
const heavy = (dark, size) => ({ fill: ['#fffaf0'], edge: dark, side: dark, depth: size })

// each pixel's place around a point, or how far from it, once
const maps = new Map()
const map = (key, of) => { let m = maps.get(key); if (!m) { maps.set(key, m = new Float32Array(W * H)); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m[y * W + x] = of(x + 0.5, y + 0.5) } return m }
function twoTone(g, m, wide, shift, a, b) { const one = ink(a), two = ink(b); for (let i = 0; i < m.length; i++) g.px[i] = Math.floor((m[i] + shift) / wide) & 1 ? two : one }

// ---------------------------------------------------------------- nobody works alone: a word too heavy for one

const FLOOR = 288
// where each of the six stands in the end: three below, two on them, the first of all on top
const HEAP = [[0, 2], [-1, 0], [1, 0], [0, 0], [-0.5, 1], [0.5, 1]]
function lift(g, t, { data, crew }, o) {
  const { c, dark, tone, leave } = o, team = data.teams[0]?.agents.length ? data.teams[0].agents : crew, fall = Math.round(leave * 150)
  twoTone(g, map('around', (x, y) => (Math.atan2(y - 216, x - 120) / (2 * Math.PI) + 1) * 256), 8, t * 5 + 256, c, tone)
  g.rect(0, FLOOR + fall, W, H, mix(c, dark, 0.3)); g.rect(0, FLOOR + fall, W, 2, dark)
  line(g, 'Nobody', 14, 20, t - 0.34, 3, o); line(g, 'works', 14, 56, t - 0.54, 3, o)
  // it lands on one of them, who can hardly hold it; the others come running, and up it goes
  const hit = t - 1.02, up = (a, b) => ease.back(span(t, a, b)), height = up(1.5, 1.72) + up(1.76, 1.98), all = t > 2.02
  const bob = all ? Math.round(3 * Math.abs(Math.sin((t - 2.02) * BEAT * Math.PI))) : 0, shake = hit > 0 && t < 1.5 ? Math.round(Math.sin(t * 70)) : 0
  const at = (i, x, y, pose) => giant(g, team[i % team.length], Math.round(120 + x - 25), Math.round(FLOOR - 30 - y + fall), 2, pose)
  const TALL = 26, strain = { arms: ['raise', 'raise'], sink: hit > 0 && t < 1.5 ? 2 : 0, lid: hit > 0 && t < 1.5 ? 0.6 : all ? 0.7 : 0, eyes: [0, -2] }
  g.disc(120, FLOOR + 1 + fall, 34 + 50 * span(t, 1.2, 1.6), dark, 0.2, 0, 0.08)
  HEAP.forEach(([x, row], i) => {
    if (!i) return
    // the lower three run in, the next two hop on to them
    const from = 1.12 + (i > 3 ? 0.36 : 0) + (i % 3) * 0.05, k = span(t, from, from + 0.42), side = i === 3 ? (t < 1.5 ? -1 : 0) : Math.sign(x)
    if (k <= 0) return
    const way = (1 - ease.out(k)) * 170 * (side || -1), hop = row ? Math.sin(Math.PI * k) * 22 : 0, run = act.walk(t, i, 13)
    if (i === 3 && t < 1.46) { at(i, -56 - (1 - ease.out(k)) * 150, 0, { ...run, eyes: [3, 0] }); return }
    at(i, i === 3 ? lerp(-56, 0, up(1.46, 1.62)) : x * 56 + way, row * TALL * ease.out(k) + hop + bob, k < 1 ? { ...run, eyes: [-side * 3, 0], flip: side > 0 } : { arms: ['raise', 'raise'], eyes: [0, -2], lid: all && i % 2 ? 0.7 : 0 })
  })
  at(0, shake, height * TALL + bob, strain)
  // its helpers cannot reach, and cheer
  for (let i = 0; i < 8; i++) { const k = ease.out(span(t, 1.6 + i * 0.04, 2.1 + i * 0.04)), x = [8, 21, 34, 47, 184, 197, 210, 223][i] + (i < 4 ? -70 : 70) * (1 - k); if (k > 0) mini(g, team[(i + 1) % team.length], x, FLOOR - 6 + fall - Math.round(5 * Math.abs(Math.sin(t * 9 + i * 1.3)))) }
  const size = 6, wide = widthOf('bold', 'alone.') * size, x = Math.round(120 - wide / 2)
  if (t > 0.8) {
    const rest = FLOOR - 36 - size * 10 - 2, y = rest - height * TALL - bob + (hit > 0 && t < 1.5 ? 4 : 0) - Math.round((1 - ease.in(span(t, 0.8, 1.02))) * 230)
    g.put2(arcade('alone.', { size, ...heavy(dark, 5) }), x + shake - Math.round(leave * 280), Math.round(y))
    if (hit > 0 && hit < 0.36) for (const side of [-1, 1]) for (let i = 0; i < 5; i++) g.rect(120 + side * (wide / 2 + 4 + hit * (90 + i * 22)), rest + 46 - i * 8 * hit * 3, 4 - Math.floor(hit * 9), 3, '#fffaf0', 1 - hit * 2.6)
  }
}

// ---------------------------------------------------------------- the longest prompt: a keyboard, and one key that sticks

const KEYS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm']
const KEY = { w: 22, pitch: 23, top: 13, front: 9, rows: [210, 237, 264], left: [5, 16, 28] }
// a key's box, by its letter
const keyAt = (letter) => { const row = KEYS.findIndex((r) => r.includes(letter)); return row < 0 ? null : [KEY.left[row] + KEYS[row].indexOf(letter) * KEY.pitch, KEY.rows[row]] }
function cap(g, x, y, w, letter, down, { hot = false, color = '#fff4dc', taken = false } = {}) {
  const d = Math.round(down * 4), face = hot ? '#ff9d7a' : down > 0.3 ? '#ffe9a8' : color, side = mix(face, '#5a2a4a', 0.62)
  g.rect(x - 1, y + 2, w + 2, KEY.top + KEY.front, '#120a1a')
  g.rect(x, y + d + KEY.top - 1, w, KEY.front - d + 1, side); g.rect(x, y + KEY.top + KEY.front, w, 1, '#120a1a')
  g.rect(x + 1, y + d, w - 2, KEY.top, face); g.rect(x, y + d + 1, w, KEY.top - 1, face)
  g.rect(x + 1, y + d, w - 2, 1, '#ffffff', 0.85); g.rect(x + 2, y + d + 2, w - 4, KEY.top - 4, '#ffffff', 0.22)
  if (!taken) g.say(letter.toUpperCase(), x + 4, y + d + 4, { face: 'tiny', c: '#5a2a4a' })
  else if (KEY.front - d > 6) g.say(letter.toUpperCase(), x + w / 2 + 0.5, y + d + KEY.top + 1, { face: 'tiny', align: 'center', c: '#fffaf0' })
}
const LONG = 23, STUCK = 1.04 // the letters of the word, and when its o goes down and stays
// what is typed, letter by letter, and when
const typing = (long) => (long
  ? ['l', ...Array(LONG - 4).fill('o'), 'n', 'g', '.'].map((letter, i) => [letter, i === 0 ? 0.84 : i < LONG - 3 ? STUCK + 1.1 * ((i - 1) / (LONG - 4)) ** 0.62 : 2.24 + (i - LONG + 3) * 0.09])
  : [...'short.'].map((letter, i) => [letter, 0.9 + i * 0.17]))
function type(g, t, { data, crew }, o) {
  const { c, dark, tone, leave } = o, { chars, agent } = data.longest_prompt, long = chars >= 1000, list = typing(long), fall = Math.round(leave * 120), ends = list.at(-1)[1]
  // the sheet is the printer's own paper, on its way
  const feed = Math.floor(t * 26)
  for (let y = 0; y < H; y++) g.rect(0, y, W, 1, Math.floor((y + feed) / 14) % 2 ? tone : c)
  for (let y = 6 - feed % 14; y < H; y += 14) for (const x of [4, W - 8]) { g.rect(x + 1, y, 2, 4, dark, 0.34); g.rect(x, y + 1, 4, 2, dark, 0.34) }
  line(g, long ? 'One prompt got' : 'You kept your', 16, 18, t - 0.3, 2, o)
  if (!long) line(g, 'prompts', 16, 44, t - 0.44, 2, o)
  // the word, as it is typed: three lines of it when the key sticks
  const size = long ? 4 : 5, room = 212
  let x = 16, y = long ? 41 : 82
  for (const [letter, when] of list) {
    const w = (widthOf('bold', letter) + FACES.bold.gap) * size
    if (x + w - size > 16 + room) { x = 16; y += size * 10 + 9 }
    const s = t - when
    if (s >= 0) g.put2(arcade(letter, { size, ...heavy(dark, 3) }), x - Math.round(leave * 280), y - Math.round((1 - ease.out(span(s, 0, 0.09))) * 14))
    x += w
  }
  // the keyboard, and one of the crew on each key it takes
  g.at(0, Math.round((1 - ease.back(span(t, 0.3, 0.72))) * 110) + fall, () => {
    g.rect(0, KEY.rows[0] - 7, W, 120, '#120a1a'); g.rect(0, KEY.rows[0] - 6, W, 120, '#4a3358'); g.rect(0, KEY.rows[0] - 6, W, 2, '#7a5a8a')
    const stuck = long && t >= STUCK && t < 2.24, last = (l) => list.reduce((best, [letter, when]) => (letter === l && when <= t ? when : best), -9)
    const down = (l) => (l === 'o' && stuck ? 1 : clamp(1 - (t - last(l)) / 0.16))
    const uses = [...new Set(list.map(([letter]) => letter))].filter((l) => l !== '.'), who = ['o', ...uses.filter((l) => l !== 'o')], others = crew.filter((id) => id !== agent), cast = [agent, ...(others.length ? others : [agent])]
    KEYS.forEach((row, r) => {
      ;[...row].forEach((l, i) => cap(g, KEY.left[r] + i * KEY.pitch, KEY.rows[r], KEY.w, l, down(l), { hot: l === 'o' && stuck && Math.floor(t * 14) % 2 === 0, taken: who.includes(l) }))
      if (r === 2) cap(g, KEY.left[2] + 7 * KEY.pitch, KEY.rows[2], 46, 'enter', clamp(1 - Math.abs(t - ends - 0.1) / 0.14), { color: '#ff8f70' })
      // those on this row, behind the keys of the next
      who.forEach((l, i) => {
        const at = keyAt(l)
        if (!at || KEYS.findIndex((k) => k.includes(l)) !== r) return
        const next = list.find(([letter, when]) => letter === l && when > t)?.[1] ?? Infinity, d = down(l), jump = l === 'o' && stuck ? 0 : next - t < 0.3 ? Math.round(Math.sin(clamp((0.3 - next + t) / 0.3) * Math.PI) * 15) : t > ends + 0.12 ? Math.round(6 * Math.abs(Math.sin((t - ends) * 11 + i))) : 0
        const pose = l === 'o' && stuck ? { arms: ['mouse', 'mouse'], sink: 1, eyes: [Math.floor(t * 9) % 2 ? 2 : -2, 1], dy: Math.floor(t * 24) % 2 ? -1 : 0 } : jump ? { arms: ['raise', 'raise'], shut: t > ends, legs: 1 } : { ...act.stand(t, i), eyes: stuck ? [keyAt('o')[0] > at[0] ? 2 : -2, r ? -1 : 0] : [0, -1] }
        person(g, cast[i % cast.length], at[0] - 1, at[1] + d * 4 + 10 - 15 - jump, pose, { ground: !jump })
        if (l === 'o' && stuck) for (let n = 0; n < 4; n++) { const v = (t * 3.4 + n / 4) % 1; g.rect(at[0] + 11 + (n % 2 ? 1 : -1) * (13 + v * 10), at[1] - 6 - v * 12 + v * v * 18, 2, 2, '#fffaf0', 1 - v) }
      })
    })
  })
}

// ---------------------------------------------------------------- what kind of office are you: somebody big is wondering

function wonder(g, t, state, o) {
  const { c, tone, dark, leave } = o, { crew } = state, rise = ease.back(span(t, 0.34, 0.9)), top = Math.round(lerp(H + 20, 222, rise) + leave * 110)
  twoTone(g, map('far', (x, y) => Math.hypot(x - 120, (y - 262) * 1.05)), 22, 440 - t * 20, c, tone)
  line(g, 'So what kind', 14, 18, t - 0.4, 2, o); line(g, 'of office', 14, 42, t - 0.62, 2, o)
  if (t > 0.92) rolling(g, 'are you?', 14 - Math.round(leave * 280), 72, t - 0.92, { size: 4, align: 'left', max: W - 24, paint: heavy(dark, 3) })
  // it reads along, thinks, and looks at whoever is there
  const at = state.play?.at, look = t < 0.62 ? [-9, -9] : t < 0.92 ? [2, -9] : t < 1.3 ? [7, -7] : t < 2.3 ? [10, -6] : at ? [clamp((at[0] - 120) / 9, -12, 12), clamp((at[1] - 260) / 14, -8, 8)] : [0, 2]
  const blink = Math.abs(t - 1.32) < 0.07 || Math.abs(t - 2.36) < 0.08 ? 1 : t > 1.34 && t < 2.3 ? 0.24 : 0
  giant(g, crew[0], 45, top, 6, { eyes: look, lid: blink, arms: t > 1.36 && t < 2.4 ? ['out', 'up'] : ['out', 'out'] })
  // what it could be: one kind after another, faster than anyone can choose, then nobody knows
  const s = t - 1.3
  if (s <= 0 || leave >= 1) return
  const k = ease.back(span(s, 0.1, 0.36)), x = 146 + Math.round(leave * 200), y = 134 + Math.round((1 - k) * 40)
  for (const [i, [px, py, r]] of [[186, 214, 3], [180, 203, 5]].entries()) if (s > i * 0.08) { g.disc(px + leave * 200, py, r + 1.5, dark); g.disc(px + leave * 200, py, r, '#fffaf0') }
  if (k <= 0) return
  g.rect(x + 3, y + 3, 66, 60, dark, 0.34); g.rect(x, y, 66, 60, dark); g.rect(x + 1, y + 1, 64, 58, '#fffaf0'); g.rect(x + 6, y + 5, 54, 50, dark)
  const n = Math.floor(s * 9)
  if (s < 1.02) sight(g, SIGHTS[(n * 5) % SIGHTS.length], x + 7, y + 6, t, crew[n % crew.length], crew)
  else { g.rect(x + 7, y + 6, 52, 48, mix(c, dark, 0.72)); const mark = arcade('?', { size: 4, ...heavy(dark, 2) }); g.put2(mark, x + 33 - mark.wide / 2, y + 10 - Math.round(4 * Math.max(0, Math.sin((s - 1.02) * 9)) * (s < 1.4 ? 1 : 0))) }
}

const POSTERS = { teams: lift, prompt: type, type: wonder }
