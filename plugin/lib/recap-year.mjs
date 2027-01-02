// PURE: a whole year as one film to share: its biggest counts from the first picture, one more on each beat, its title lit in
// the building's windows, five of its cards one floor after the other, and the roof as the year turns, with where to get
// one's own. Cut on the beats of its score (sounds/recap-year.aac, 120 bpm), so it lasts the same whatever a year has in it.
// promo/recap.mjs paints its post with it, the recap's Share key a reader's own year.
import { deckOf } from './recap-deck.mjs'
import { frame, ride } from './recap-scenes.mjs'
import { NIGHT, act, burst, buzz, falling, giant, inside, lightWindow, person, roofSign, shopfront, skyline, stars, street, tower } from './recap-set.mjs'
import { NAMED, PICTURE, framed } from './recap-share.mjs'
import { H, Sheet, W, arcade, clamp, ease, ink, mix, rnd, span } from './recap-stage.mjs'
import { INK_ON_WHITE, marquee, rolling, wear } from './recap-titles.mjs'
import { FACES, maskOf, widthOf } from './recap-type.mjs'

const BEAT = 0.5, LIFT = 0.32 // a beat; the lift between two cards
// how many beats the counts have, the title, the cards together and the roof
const COUNTS = 6, TITLE = 3, FLOORS = 21, ROOF = 9
// the cards of a full year: the beats each has, the second it is come in on (past its empty stage), and how much faster than
// in the app it is told; then those that stand in for one a year does not have
const CUT = [['agents', 4, 0.75, 1.3], ['genres', 4, 0.9, 1.3], ['busiest', 5, 0.75, 2.1], ['beat', 4, 1.25, 1.2], ['type', 4, 0.6, 1.4]]
const SPARE = ['days', 'prompt', 'credits', 'projects', 'teams', 'solo', 'cover'], USUAL = [4, 0.75, 1.3]
/** How long the film is, and the second that shows its whole count: what a feed shows before it plays. */
export const YEAR = { seconds: (COUNTS + TITLE + FLOORS + ROOF) * BEAT, title: 0.55 }
/** When the other counts push in, the title comes, the cards end and the year turns, for the score. */
export const CUES = { hits: [2, 3, 4].map((beat) => beat * BEAT), title: COUNTS * BEAT, roof: (COUNTS + TITLE + FLOORS) * BEAT, turn: (COUNTS + TITLE + FLOORS + 1) * BEAT }

const GUESTS = ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']
const PARTY = ['#ff5fa8', '#ffd36b', '#7fd6e8', '#66e3b2', '#d287f4']

/** The cards of the film, as [id, beats, from, tempo], FLOORS beats in all: the cut's own, then others in the place of those a year lacks. */
export function cutOf(tracks) {
  const has = new Set(tracks.map((t) => t.id)), cut = CUT.filter(([id]) => has.has(id)).map((shot) => [...shot])
  for (const id of SPARE) if (cut.length < CUT.length && has.has(id)) cut.push([id, ...USUAL])
  cut.sort(([a], [b]) => tracks.findIndex((t) => t.id === a) - tracks.findIndex((t) => t.id === b))
  // what is over or missing goes round the cards, a beat each
  const sum = () => cut.reduce((n, [, beats]) => n + beats, 0)
  for (let i = cut.length - 1; cut.length && sum() !== FLOORS; i = (i || cut.length) - 1) cut[i][1] += Math.sign(FLOORS - sum())
  return cut
}

// ---- the counts: the first has the whole picture, and on each beat after its two another one pushes in under it

const LOOKS = [['#ff5fa8', 'claude'], ['#ffb62e', 'codex'], ['#2fc79a', 'gemini'], ['#4f8df5', 'kimi']]
/** The counts a year opens on: its minutes, then the first three of these it has. */
export function bandsOf({ agent_minutes, tool_calls, subagents, commits, files_edited, prompts, sessions, active_days }) {
  const more = [[tool_calls, 'TOOL CALLS'], [subagents, 'HELPERS'], [commits, 'COMMITS'], [files_edited, 'FILES EDITED', 'FILE EDITED'], [prompts, 'PROMPTS'], [sessions, 'SESSIONS'], [active_days, 'DAYS AT WORK', 'DAY AT WORK']]
  return [[agent_minutes || 0, 'MINUTES WORKED', 'MINUTE WORKED'], ...more.filter(([n]) => n >= 1).slice(0, 3)].map(([n, many, single = many.slice(0, -1)], i) =>
    ({ at: i ? i + 1 : 0, n: Math.round(n), words: Math.round(n) === 1 ? single : many, c: LOOKS[i][0], who: LOOKS[i][1] }))
}
const group = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ','), jump = (t) => Math.round(4 * Math.max(0, 1 - (t / BEAT % 1) * 3.2))
/** The largest size up to `most` at which a count fits `room` pixels. */
const sizeFor = (n, most, room) => { let k = most; while (k > 1 && widthOf('bold', group(n)) * k > room) k--; return k }
// the angle of every pixel from the middle of a row, in ninths of a half turn: worked out once, not at every picture
let angles = null
const angleAt = () => {
  if (!angles) {
    angles = new Float32Array(W * 2 * H)
    for (let y = -H; y < H; y++) for (let x = 0; x < W; x++) angles[(y + H) * W + x] = (Math.atan2(y, x - 120) / Math.PI + 1) * 9
  }
  return angles
}
/** Rays turning around (120, cy) in two tones, on rows `y0` to `y1`. */
function rays(g, cy, y0, y1, turn, a, b) {
  const A = ink(a), B = ink(b), at = angleAt(), lift = (H - Math.round(cy)) * W, whole = turn - Math.floor(turn / 2) * 2
  for (let i = Math.max(0, y0) * W; i < Math.min(H, y1) * W; i++) g.px[i] = Math.floor(at[i + lift] + whole) & 1 ? A : B
}
function band(g, { n, words, c, who }, i, y, h, t, whose) {
  const dark = mix(c, '#120a26', 0.86), mid = y + h / 2, whole = i === 0 ? span(h, 150, 290) : 0, left = i % 2 === 1
  g.inside(0, y, W, h, () => {
    rays(g, mid - 20 * whole, y, y + h, t * 2.4 * (left ? -1 : 1), c, mix(c, '#ffffff', 0.16))
    // it runs up to its count and stops within the beat
    const shown = group(n * (0.55 + 0.45 * ease.out(span(t, 0, i ? 0.2 : 0.4)))), up = jump(t)
    const paint = { fill: ['#ffffff', '#fffbe0', '#ffe9a6'], edge: dark, side: dark }
    if (whole > 0) {
      const size = sizeFor(n, 4, W - 12), big = arcade(shown, { size, ...paint }), under = arcade(words, { size: 2, ...paint, fill: ['#ffffff'] })
      const top = Math.round(Math.max(y + 12, mid - 70)), tab = widthOf('bold', whose) + 18, low = Math.round((4 - size) * 7)
      falling(g, t + 2, { n: 44, colors: ['#ffffff', '#ffd36b', '#7fd6e8', '#d287f4'], speed: 70, size: 3, seed: 8, flutter: true })
      ;['codex', 'gemini', 'claude'].forEach((id, j) => {
        const k = j === 2 ? 4 : 3, m = act.cheer((t + j * 0.08) * 2 / 1.9, 0)
        giant(g, id, [-7, 172, 70][j], y + h - 15 * k + 3 + (m.dy ?? 0) * 2 + Math.round((1 - whole) * 90), k, { ...m, shut: false, dy: 0, eyes: [0, -1] })
      })
      if (whole > 0.9) { g.rect(120 - tab / 2, top - 37, tab, 20, dark); g.put2(arcade(whose, { size: 1, fill: ['#ffe27a'], edge: dark, side: dark, depth: 0 }), Math.round(120 - widthOf('bold', whose) / 2), top - 32) }
      g.put2(big, Math.round(120 - widthOf('bold', shown) * size / 2), top + low - up); g.put2(under, Math.round(120 - widthOf('bold', words)), top + 56 - Math.round(up / 2))
      return
    }
    const size = sizeFor(n, 3, W - 54), num = arcade(shown, { size, ...paint }), wide = widthOf('bold', shown) * size, name = arcade(words, { size: 1, ...paint, fill: ['#ffffff'], depth: 2 })
    const k = wide > 160 ? 2 : 3, x = left ? W - 12 - wide : 12, top = Math.round(mid - 24 - up) + (3 - size) * 7
    const m = act.cheer(t * 2 / 1.9, 0)
    giant(g, who, left ? (k === 3 ? 4 : -6) : W - 25 * k + (k === 3 ? -4 : 6), Math.round(y + h - 15 * k + 2 + (m.dy ?? 0) * 1.4), k, { ...m, shut: false, dy: 0, flip: !left, eyes: [0, -1] })
    g.put2(num, x, top); g.put2(name, left ? W - 12 - widthOf('bold', words) : 13, top + 39 - (3 - size) * 7)
  })
  const flash = clamp(1 - t / 0.13)
  if (flash > 0 && i) g.rect(0, y, W, h, '#ffffff', flash * 0.9)
}
const wall = new Sheet()
function counts(g, t, bands, whose) {
  const come = bands.map(({ at }) => (at ? ease.back(span(t, at * BEAT - 0.03, at * BEAT + 0.17)) : 1)), all = come.reduce((a, b) => a + b, 0)
  let from = 0, sum = 0
  const edges = come.map((k) => { sum += k; const y = from, to = Math.round(sum / all * H); from = to; return [y, to - y] })
  edges.forEach(([y, h], i) => { if (h > 0) band(g, bands[i], i, y, h, t - bands[i].at * BEAT, whose) })
  edges.forEach(([y, h], i) => { if (i && h > 0) g.rect(0, y - 1, W, 3, '#120a26') })
  // they part to both sides, and the title is behind them
  const leave = ease.in(span(t, COUNTS * BEAT - 0.2, COUNTS * BEAT))
  if (leave <= 0) return
  wall.px.set(g.px)
  title(g, 0)
  const dx = Math.round(W * leave)
  edges.forEach(([y, h], i) => {
    for (let r = y; r < y + h && dx < W; r++) g.px.set(wall.px.subarray(r * W + (i % 2 ? 0 : dx), r * W + (i % 2 ? 0 : dx) + W - dx), r * W + (i % 2 ? dx : 0))
  })
}

// ---- the title: a wall of windows, some of which spell

const CW = 4, CH = 5, COLS = W / CW, ROWS = 38
let lit = null
const spelled = () => {
  if (lit) return lit
  lit = new Map()
  ;['DISCOVER', 'YOUR', 'AGENTS’', 'YEAR!'].map((line) => maskOf('text', line, 1)).forEach((m, l) => {
    const left = Math.round((COLS - m.w) / 2)
    for (let y = 0; y < FACES.text.cap; y++) for (let x = 0; x < m.w; x++) if (m.on[(y + m.top) * m.w + x]) lit.set(`${left + x},${2 + l * 9 + y}`, { l, x })
  })
  return lit
}
function hat(g, x, y, flip = false) {
  for (const [c, rows] of [['#ffce62', [[5, 0, 1], [4, 1, 3], [4, 4, 3], [3, 6, 5]]], ['#d287f4', [[5, 2, 1], [4, 3, 3], [3, 5, 5], [2, 7, 7]]]]) for (const [rx, ry, w] of rows) g.rect(flip ? x + 25 - 3 - rx - w : x + 3 + rx, y - 7 + ry, w, 1, c)
}
function guest(g, id, x, y, pose, flip = false) { person(g, id, x, y, pose, { flip, ground: true }); hat(g, x, y + (pose.dy ?? 0) + (pose.sink ?? 0), flip) }
function title(g, t) {
  const words = spelled()
  g.fill('#141848')
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const px = x * CW, py = y * CH + 1, word = words.get(`${x},${y}`)
    g.rect(px, py, 3, 4, '#1d2362'); g.rect(px, py, 3, 1, '#262d78')
    // a word on each quarter of a beat
    const at = word && word.l * 0.125 + word.x * 0.002 + rnd(x, y) * 0.04
    if (word && t >= at) {
      // a wave of color goes through the words on every beat once they are all there
      const wave = t > 0.5 ? clamp(1 - Math.abs(((t - 0.5) / BEAT % 1) * 70 - word.x - word.l * 6) / 8) : 0, fresh = clamp(1 - (t - at) * 6)
      const c = mix(mix('#ffd36b', PARTY[Math.floor((t - 0.5) / BEAT) % 5] ?? '#fff', wave * 0.85), '#ffffff', fresh * 0.8)
      g.rect(px - 1, py - 1, 5, 6, c, 0.16, 1); g.rect(px, py, 3, 4, c); g.rect(px, py, 3, 1, mix(c, '#ffffff', 0.55))
    } else if (!word && rnd(x * 7 + y * 131, Math.floor(t * 7 + rnd(x, y) * 7)) < 0.25 * clamp(1 - t * 2) + 0.012) g.rect(px, py, 3, 4, rnd(x, y) < 0.5 ? '#c98f3f' : '#5f74d8', 0.85)
  }
  g.rect(0, 193, W, 1, '#6a5a4a'); g.rect(0, 194, W, 6, '#3a2c26')
  shopfront(g, 250); street(g, 250, t)
  GUESTS.forEach((id, i) => guest(g, id, [14, 52, 92, 130, 168, 206][i], 241, act.dance(t * 2 / 1.9, i * 5 + 1), i >= 3))
}

// ---- the roof at midnight

const DIGITS = [
  ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'], ['####.', '....#', '....#', '.###.', '#....', '#....', '#####'],
  ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'], ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'], ['#####', '#....', '#....', '####.', '....#', '....#', '####.'],
  ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], ['#####', '....#', '....#', '...#.', '..#..', '..#..', '..#..'], ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
]
function bulbs(g, digit, x, y, t, on = 1) {
  const rows = DIGITS[digit], C = 9, at = (i, j) => rows[j]?.[i] === '#', cells = rows.flatMap((row, j) => [...row].flatMap((c, i) => (c === '#' ? [[i, j]] : [])))
  for (const [i, j] of cells) g.rect(x + i * C - 1, y + j * C - 1, C + 5, C + 5, '#140b1f')
  for (const [i, j] of cells) {
    const X = x + i * C, Y = y + j * C
    g.rect(X, Y, C, C, '#6a3588'); g.rect(X, Y, C, 2, '#7d44a0')
    if (!at(i, j - 1)) g.rect(X, Y, C, 1, '#ffe59a'); if (!at(i - 1, j)) g.rect(X, Y, 1, C, '#f2bd55')
    if (!at(i, j + 1)) g.rect(X, Y + C - 1, C, 1, '#a86a2c'); if (!at(i + 1, j)) g.rect(X + C - 1, Y, 1, C, '#a86a2c')
  }
  for (const [i, j] of cells) {
    const X = x + i * C + 3, Y = y + j * C + 3, lit = on * ((i + j + Math.floor(t / 0.25)) % 2 ? 1 : 0.62)
    g.rect(X - 2, Y - 1, 7, 5, '#ffb84a', 0.34 * lit, 1); g.rect(X - 1, Y - 2, 5, 7, '#ffb84a', 0.34 * lit, 1)
    g.rect(X, Y, 3, 3, mix('#7a4c2a', '#ffe27a', lit)); g.rect(X + 1, Y + 1, 1, 1, mix('#c98a45', '#fffdf0', lit))
  }
}
const ADDRESS = 'theoffice.makio.io'
const TURN = BEAT // the second the year turns
const ROCKETS = [[0.5, 44, 40, 0], [0.55, 196, 36, 1], [1, 120, 40, 2], [1.25, 18, 140, 3], [1.5, 222, 136, 4], [1.75, 200, 30, 2], [2.25, 28, 34, 1], [2.5, 214, 40, 0], [2.75, 30, 150, 2], [3, 212, 156, 3], [3.25, 16, 44, 4], [3.25, 226, 48, 1], [3.5, 34, 138, 0], [3.6, 208, 142, 2], [4, 20, 60, 3], [4, 220, 60, 4]]
function roof(g, t, year, over) {
  g.sky(NIGHT, 0, 300); stars(g, t, { n: 70, h: 180 }); skyline(g, 236, t)
  for (const [at, x, y, c] of ROCKETS) burst(g, x, y, (t - at) / 1.3, [PARTY[c], PARTY[(c + 1) % 5], '#ffffff'], { r: 42, seed: at * 20 + x, rays: 22 })
  const y = 216, go = t - TURN
  tower(g, y, 4)
  // the building's windows come on from the middle as the year turns, each in one of the party's colors, and swap on the beat
  for (let f = 0; f < 4; f++) for (let i = 0; i < 8; i++) {
    const on = go - Math.abs(i - 3.5) * 0.05 - f * 0.08
    if (on > 0) lightWindow(g, i, y + 11 + f * 22, PARTY[(i + f * 2 + Math.floor(Math.max(0, go) / BEAT)) % 5], { k: clamp(on * 6), who: inside(i, f) < 6 ? GUESTS[inside(i, f)] : null, bob: t })
  }
  // a digit the next year has too hops; one that changes falls off, and the new one drops in. A year still going only lights up
  const now = [...String(year)].map(Number), next = over ? [...String(year + 1)].map(Number) : now
  now.forEach((digit, n) => {
    const x = 22 + n * 51
    if (digit === next[n]) { bulbs(g, digit, x, 62 - Math.round(3 * Math.max(0, Math.sin(clamp((go - 0.05 * n) * 3) * Math.PI))), t, over || go >= 0 ? 1 : 0.15); return }
    if (go < 0) { bulbs(g, digit, x, 62, t); return }
    if (go < 0.6) bulbs(g, digit, x, Math.round(62 + 900 * go * go), t, 0.3)
    if (go > 0.1) bulbs(g, next[n], x, Math.round(62 - 130 * (1 - ease.bounce(span(go, 0.1, 0.5)))), t)
  })
  roofSign(g, 60, 150, t, { on: (i) => buzz(span(t, i * 0.03, 0.3 + i * 0.03), i), posts: 40 })
  const spots = [30, 58, 86, 130, 158, 186]
  GUESTS.forEach((id, i) => guest(g, id, spots[i], y - 15, go > 0 ? act.cheer(t * 2 / 1.9, i * 3) : { eyes: [i < 3 ? 2 : -2, -1], arms: ['out', 'out'] }, i >= 3))
  if (go > 0) falling(g, go, { n: 60, colors: PARTY, speed: 46, size: 2, seed: 8, flutter: true, a: clamp(go * 4) })
  wear('neon')
  if (t > 1.45) rolling(g, 'DISCOVER YOURS', 120, 22, t - 1.45, { size: 2, max: W })
  // where: a cinema's board let down over the front on the next beat
  const top = H - Math.round(52 * ease.bounce(span(t, 1.9, 2.3)))
  if (t > 1.9) { marquee(g, 3, top, 234, 44, t); g.put2(arcade(ADDRESS, { size: 2, ...INK_ON_WHITE }), 120 - widthOf('bold', ADDRESS), top + 11) }
}

// ---- the cut

/**
 * The film of a year (annualRecap()'s, or what unnamed() leaves of it): `at(t)` paints its picture at second `t` in the
 * office's window frame, each call over the last. `over`, whether that year is, so that the next one comes on the roof.
 * `cards` are those it shows, `named` whether one of them names a project. The sprites are dressed beforehand (dress()).
 */
export function yearFilm(data, kit, { over = true } = {}) {
  const deck = deckOf(data, kit), { tracks } = deck, cut = cutOf(tracks), bands = bandsOf(data.totals), whose = data.sample ? `SAMPLE · ${data.year}` : `MY AGENTS IN ${data.year}`
  // the counts and the title are cut to; a lift goes up to each card and to the roof
  const shots = [{ at: 0, paint: (g, t) => counts(g, t, bands, whose) }, { at: CUES.title, paint: title }]
  let at = (COUNTS + TITLE) * BEAT
  for (const [id, beats, from, tempo] of cut) {
    const index = tracks.findIndex((track) => track.id === id), state = deck.state(index)
    shots.push({ at, words: `Floor ${index + 1}`, paint: (g, t) => frame(g, id, from + Math.max(0, t) * tempo, state) })
    at += beats * BEAT
  }
  shots.push({ at: CUES.roof, words: 'Roof', paint: (g, t) => roof(g, t, data.year, over) })
  const one = new Sheet(), two = new Sheet(), art = new Sheet(), picture = new Sheet(PICTURE.w, PICTURE.h)
  return {
    seconds: YEAR.seconds, cards: cut.map(([id]) => id), named: cut.some(([id]) => NAMED.has(id)), cuts: shots.slice(2).map((s) => s.at),
    at(t) {
      const n = shots.findIndex((s) => s.words && Math.abs(s.at - t) < LIFT / 2), now = shots[n] ?? shots.findLast((s) => s.at <= t)
      if (n > 0) {
        const before = shots[n - 1]
        before.paint(one, t - before.at); now.paint(two, t - now.at)
        ride(art, (t - now.at + LIFT / 2) / LIFT, one, two, -1, now.words)
      } else now.paint(art, t - now.at)
      return framed(art, picture)
    },
  }
}
