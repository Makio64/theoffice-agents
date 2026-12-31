// PURE: the Agent Recap's scenes, each painted for a second `t` of its own on the stage (lib/recap-stage.mjs) with the
// shared set (lib/recap-set.mjs): the night the year is carried in, what the office says when there is nothing to show,
// and the eleven cards. A card's numbers stand inside its picture: floors as wide as their share, towers as tall as their
// month. `done` is the second its picture is whole, which a saved PNG and a reader who wants no motion see.
import { letters, widthOf, wrapTo } from './recap-type.mjs'
import { H, W, clamp, ease, lerp, mix, rnd, span } from './recap-stage.mjs'
import {
  BEAT, CREW, INKS, NIGHT, S, TOWER, act, agentColor, airship, answer, buzz, clouds, code, fallingStar, hint, inside, lamp, leap, lightWindow, mini, person, plate, pop, portrait, roofSign, seen, shopfront, signal,
  skyline, stars, street, tag, talk, tower, tune, windowAt,
} from './recap-set.mjs'
import { heading, landed, wear, worn } from './recap-titles.mjs'
import { over, since, spot, tapOn } from './recap-touch.mjs'
import { CARDS } from './recap-cards.mjs'
import { CALENDAR } from './recap-calendar.mjs'
import { quiz, unveil } from './recap-quiz.mjs'

// ---------------------------------------------------------------- the office at night: the loader, and the cover it becomes

const FLOORS = 5
const ROOF = 136 // the coping's row in the world, whose top is the sky over the headline
const LOW = 66 // how far down the camera starts: the street in view, and the whole sign over it
const DOOR = 108
const ALL = FLOORS * TOWER.across

const LIGHTS = ['#ffd36b', '#ffc25c', '#ffdf8a', '#ffb052', '#8fe3ff', '#ffd36b']
const warmth = (i, f) => LIGHTS[Math.floor(rnd(i * 3 + f, 17) * LIGHTS.length)]
// the order the crates light the windows in: any, the lower floors a little sooner
const ORDER = Array.from({ length: ALL }, (_, n) => n)
  .sort((a, b) => (rnd(a, 5) + (FLOORS - Math.floor(a / TOWER.across)) * 0.12) - (rnd(b, 5) + (FLOORS - Math.floor(b / TOWER.across)) * 0.12))
const RANK = ORDER.reduce((r, n, i) => { r[n] = i; return r }, [])
const rank = (i, f) => RANK[f * TOWER.across + i]
const EVERY = 0.85 // a crate comes in this often, and lights PER windows
const PER = 3
const FIRST = 1.1
// how many windows are lit `t` seconds into the reading: a few from the start; all lit, a wave of light keeps going up the
// floors until the year is in
export const carried = (t) => 6 + PER * Math.max(0, (t - FIRST) / EVERY)
const wave = (t, i, f) => (carried(t) > ALL ? 0.72 + 0.28 * Math.max(0, Math.sin(t * 3 - (FLOORS - f) * 0.9 - i * 0.18)) : 1)

// who of the cast stands at the nth window lit, if anyone
const guest = (n, crew) => (n % 7 === 2 && crew.length ? crew[n % crew.length] : null)

function night(g, t, camera) {
  g.sky(NIGHT, -camera * 0.35, 266 - camera * 0.2, 20)
  stars(g, t, { n: 70, h: 150 - camera * 0.5, y: -camera * 0.25 })
  fallingStar(g, t, 6.5, 14)
  clouds(g, t, 'night', { y: 50 - camera * 0.4, n: 3, h: 40 })
}
// The office calls its agents: the shadow of each by turns on the clouds, past the end of the roof's sign; `a`, how much of
// it is left when the lamp goes out. Another slide comes round every `EACH` seconds, or stays where `who` has put one.
const EACH = 2.2, TURN = 0.44
const callAt = (camera) => [219, 98 - camera, 15]
/** Where the loader's signal stands: x, y and radius. */
export const CALL = callAt(LOW)
function calling(g, t, camera, crew, { a = 1, who = null, ago = Infinity } = {}) {
  const n = Math.floor(t / EACH), s = who === null ? t - n * EACH : ago, at = who ?? n, turn = s < TURN && (who !== null || n) ? s / TURN : 1, y = ROOF - camera
  lamp(g, 202, y, a)
  signal(g, ...callAt(camera), t, crew[(((turn < 0.5 ? at - 1 : at) % crew.length) + crew.length) % crew.length], { from: [208, y - 9], a, turn })
}
// the year goes by over the roofs on an airship, and leaves when the camera goes up to them
function year(g, t, words, camera = LOW, gone = 0) {
  if (words) airship(g, ((t * 9 + 60) % (W + 130)) - 70 + ease.in(gone) * 260, 7 + Math.round(Math.sin(t * 0.7) * 2) + (LOW - camera) * 0.4, t, String(words))
}
// the sign's letters come on with the windows, one after another
const letter = (i, lit) => buzz(clamp((lit - (i + 0.6) * ALL / 9) / 1.6), i)

// those who carry the year in: from the left and the right by turns, a crate overhead, up the step and through the door
function carriers(g, t, y, crew, { last = Infinity, shown = 1 } = {}) {
  const n = Math.floor((t - FIRST) / EVERY)
  for (let i = Math.max(0, n - 1); i < Math.min(last, n + 8); i++) {
    const arrive = FIRST + i * EVERY, left = i % 2 === 0
    const k = t - arrive // seconds since it reached the door
    if (k > 0.35) continue
    const id = crew[i % crew.length]
    const x = left ? DOOR + Math.min(0, k) * 34 : DOOR - Math.min(0, k) * 34
    if (x < -30 || x > W + 6) continue
    const inn = clamp(k / 0.35), step = k > 0 ? -Math.round(5 * inn) : 0
    const p = act.carry(t, i)
    const a = (1 - inn) * shown
    person(g, id, x, y - 10 + step, p, { flip: !left, ground: k <= 0, a })
    g.put2(S.crate, x + 7, y - 21 + step + (p.dy ?? 0), { a })
    g.put2(S.crate, x + 7, y - 28 + step + (p.dy ?? 0), { a: i % 3 === 0 ? a : 0 })
  }
}

/** The year being read: `state.crew` carry it in, crate by crate, and the tower lights up. */
const loading = {
  done: 9,
  paint(g, t, state) {
    night(g, t, LOW)
    skyline(g, 262, t)
    const lit = carried(t), y = ROOF - LOW
    const base = tower(g, y, FLOORS, {
      windows: (s, i, f, wy) => {
        const n = rank(i, f)
        const k = clamp((lit - n) * 0.9)
        if (k <= 0) return
        const who = guest(n, state.crew)
        lightWindow(s, i, wy, warmth(i, f), { k: k * wave(t, i, f), who, bob: Math.floor(t * 2 + i) % 2, what: inside(i, f) })
      },
    })
    // the letter whose turn is next tries, now and then
    roofSign(g, 60, y - 48, t, { on: (i) => letter(i, lit) || (letter(i - 1, lit) === 1 || !i ? (rnd(Math.floor(t * 16), 3) < 0.16 ? 0.7 : 0) : 0), posts: 21 })
    g.put2(S['rf-tower'], 32, y - 24)
    g.put2(S['rf-antenna'], 188, y - 23)
    calling(g, t, LOW, state.crew)
    street(g, base, t, { foot: H })
    year(g, t, state.year)
    if (state.paused) rest(g, t, base, state.crew)
    else carriers(g, t, base, state.crew)
    if (state.say) dialogue(g, t, state)
  },
}
// the movers on a break: on their crates by the door, a mug each
function rest(g, t, y, crew) {
  for (const [x, dy] of [[150, 8], [161, 8], [155, 16], [196, 8], [52, 8], [63, 8]]) g.put2(S.crate, x, y + 5 - dy)
  crew.slice(0, 4).forEach((id, i) => {
    const x = [170, 28, 74, 206][i], sip = Math.floor(t / 2.4 + i * 0.7) % 3 === 0
    person(g, id, x, y - 9, { ...act.stand(t, i), arms: ['out', sip ? 'up' : 'out'], shut: sip }, { ground: true })
    const mx = x + 24, my = y - (sip ? 9 : 3), v = (t * 0.7 + i * 0.3) % 1
    g.rect(mx, my, 4, 4, ['#e07a61', '#55c5b1', '#eec96f', '#6f91dc'][i % 4]); g.rect(mx, my, 4, 1, '#ffffff', 0.5)
    g.dot(mx + 1 + Math.sin(v * 8), my - 1 - v * 8, '#ffffff', 0.7 * (1 - v))
  })
}

// the movers still outside fade with the lights
const caught = (g, t, y, { clock, movers, still }) => { if (clock && !still && t < 0.5) carriers(g, clock + t, y, movers, { shown: 1 - t / 0.5 }) }
// the box the loader leaves behind slides away before the next one comes
const goodbye = (g, t, { clock = 0, left, still }) => { if (left?.say && !still && t < 0.3) dialogue(g, clock + t, { ...left, gone: t / 0.3 }) }

/**
 * What the office says, in a box at the foot of the frame, by one of the cast (or `who`); typed letter by letter unless
 * `still`. `gone`, 0 to 1, how far it has slid away again; `room` is left free at its right, for a key.
 */
function dialogue(g, t, { say, crew = ['claude'], who = null, still = false, gone = 0, room = 0 }) {
  // it slides up once there is something to wait for: a year already read never shows it
  const k = still ? 1 : ease.out(span(t, 0.3, 0.6)) * (1 - gone * gone)
  if (k <= 0) return
  t -= still ? 0 : 0.5
  const x = 5, w = W - 10, h = 39, y = H - h - 4 + Math.round((1 - k) * 52)
  const list = Array.isArray(say) ? say : [say]
  const each = 4.2, n = list.length > 1 ? Math.floor(t / each) : 0
  const words = list[Math.max(0, n) % list.length], since = Math.max(0, list.length > 1 ? t - n * each : t)
  const id = who?.id ?? crew[Math.max(0, n) % Math.max(1, crew.length)] ?? 'claude'
  plate(g, x, y, w, h)
  const all = letters(words), typed = still ? all.length : since * 34
  const talking = typed < all.length
  portrait(g, id, x + 5, y + 5, { ...act.stand(t, 4), legs: 0, dy: talking && Math.floor(t * 8) % 2 ? -1 : 0, eyes: talking ? [0, 0] : [2, 0] })
  tag(g, who?.name ?? CREW[id]?.who ?? 'Clawd', x + 43, y - 5, agentColor(id))
  let left = Math.floor(typed)
  const face = wrapTo('strong', words, w - 54 - room).length > 2 ? 'text' : 'strong', lines = wrapTo(face, words, w - 54 - room).slice(0, 2)
  lines.forEach((line, i) => {
    const part = letters(line).slice(0, Math.max(0, left)).join('')
    left -= letters(line).length + 1
    if (part) g.say(part, x + 45, y + (lines.length > 1 ? 11 : 17) + i * 12, { face, c: INKS.cream })
  })
  if (!talking && Math.floor(t * 2.4) % 2) g.shape([[x + w - 13, y + h - 10], [x + w - 6, y + h - 10], [x + w - 9.5, y + h - 6]], INKS.gold)
}
// ---- what the office looks like when there is no year to show

// what the movers had lit goes dark again, floor by floor, with a flicker
function lightsOut(g, i, f, y, t, { lit = 0, clock = 0, crew, still }) {
  const n = rank(i, f), k = 1 - span(t, 0.12 + f * 0.07, 0.4 + f * 0.07)
  if (!still && n < lit && k > 0 && rnd(Math.floor(t * 22), n) < 0.3 + k) lightWindow(g, i, y, warmth(i, f), { k: k * wave(clock + t, i, f), who: guest(n, crew), what: inside(i, f) })
}

// a pair of eyes at a dark window, blinking on its own time
function eyes(g, i, y, t, seed) {
  if ((t + rnd(seed, 1) * 5) % (2.4 + rnd(seed, 2) * 2) < 0.14 || rnd(Math.floor((t + rnd(seed, 3) * 9) / 3.1), seed) < 0.3) return
  const [x, top] = windowAt(i, y), look = Math.floor(rnd(Math.floor(t / 1.3), seed) * 3) - 1
  for (const dx of [3, 9]) { g.rect(x + dx + look, top + 8, 2, 2, '#fff8e4'); g.dot(x + dx + look + (look > 0 ? 1 : 0), top + 9, '#1a1430') }
}

// nobody to call, or no power to: the lamp goes out, and there is a moon after all
function moonrise(g, t, { clock, still, left }) {
  const dark = left && !still ? span(t, 0.3, 0.8) : 1
  g.put2(S.moon, 219, 32, { a: dark }); g.glow(219, 32, 24, '#c8d2ff', 0.22 * dark, 1, 4)
  if (dark < 1) calling(g, clock + t, LOW, left.crew, { a: 1 - dark }); else lamp(g, 202, ROOF - LOW, 0)
}

/** Nobody came in that year: the office shut, one night light on, leaves in the street and the cat waiting at the door. */
const closed = {
  done: 3.4,
  paint(g, t, state) {
    const clock = t + (state.clock ?? 0)
    night(g, clock, LOW)
    moonrise(g, t, state)
    skyline(g, 262, clock)
    year(g, clock, state.year)
    const y = ROOF - LOW
    // the loader left it open: its two windows go dark, then the door, and the sign comes down on its chain
    const ago = (at) => (state.clock && !state.still ? t - at : 9), asleep = span(ago(1.1), 0, 0.5)
    const base = tower(g, y, FLOORS, {
      open: false, name: '#8a7434',
      windows: (s, i, f, wy) => {
        lightsOut(s, i, f, wy, t, state)
        if (f === 1 && i === 5 && asleep) lightWindow(s, i, wy, '#8f8fe0', { k: (0.6 + 0.1 * Math.sin(t * 1.4)) * asleep, what: 1 })
      },
    })
    for (const [x, w, at] of [[0, 90, 0.25], [158, W - 158, 0.42], [90, 68, 0.6]]) if (ago(at) < 0) g.inside(x, base - TOWER.front, w, TOWER.front, () => shopfront(g, base))
    for (let i = 0; i < 3; i++) { const v = (t * 0.3 + i / 3) % 1; g.say('z', 152 + v * 9, y + 38 - v * 15, { face: v > 0.5 ? 'text' : 'tiny', c: '#dfe6ff', a: Math.min(1, v * 6, (1 - v) * 3) * asleep }) }
    roofSign(g, 60, y - 48, t, { on: (i) => (state.still ? 0 : letter(i, state.lit ?? 0) * (span(t, 0.1 + i * 0.07, 0.4 + i * 0.07) < rnd(Math.floor(t * 20), i) ? 1 : 0)), posts: 21 })
    g.put2(S['rf-tower'], 32, y - 24); g.put2(S['rf-antenna'], 188, y - 23)
    street(g, base, t, { open: ago(0.6) < 0, foot: H })
    caught(g, t, base, state)
    // the shop's own sign on its chain, a little loose in the wind, more so when it has just come down
    const down = ago(0.5), swing = Math.round(Math.sin(t * (down < 2 ? 7 : 1.7)) * (1.2 + 4 * Math.exp(-3 * Math.max(0, down)))), sy = base - 27 - Math.round(26 * (1 - ease.bounce(span(down, 0, 0.5))))
    if (down > 0) g.inside(80, base - 35, 80, 36, () => {
      g.line(120, base - 35, 108 + swing, sy, '#a89878'); g.line(120, base - 35, 132 + swing, sy, '#a89878')
      g.rect(104 + swing, sy, 33, 11, '#1a0f0c'); g.rect(105 + swing, sy + 1, 31, 9, '#c2452f'); g.rect(105 + swing, sy + 1, 31, 1, '#f08468'); g.rect(105 + swing, sy + 9, 31, 1, '#8a2c1e')
      g.say('CLOSED', 120.5 + swing, sy + 3, { face: 'tiny', align: 'center', c: '#fff4dc' })
    })
    // the cat comes along, and sits down to wait
    const come = span(t, 0.2, 2.2), cx = lerp(-16, 88, come)
    if (come < 1) g.put2(S['co-trot'], cx, base - 6 - (Math.floor(t * 8) % 2), { flip: 12 })
    else { g.put2(S.cat, 88, base - 6); if (Math.floor(t / 2.6) % 2) g.put2(S['co-heart'], 90, base - 17 - Math.round((t % 2.6) * 2), { a: clamp(2.6 - (t % 2.6)) * 0.9 }) }
    for (let i = 0; i < 9; i++) {
      const v = (t * (0.1 + rnd(i, 81) * 0.08) + rnd(i, 82)) % 1, lx = -10 + v * (W + 20), hop = Math.abs(Math.sin(v * 22 + i)) * (5 + rnd(i, 83) * 9)
      g.rect(lx, base - 2 - hop, 2, Math.floor(t * 7 + i) % 2 ? 1 : 2, ['#c8743a', '#a8552e', '#d9a04a'][i % 3])
    }
    goodbye(g, t, state)
    if (state.say) dialogue(g, t, state)
  },
}

/** The office could not be read: the power is out, the sign spits sparks and somebody is already up at it. */
const outage = {
  done: 2.6,
  paint(g, t, state) {
    const clock = t + (state.clock ?? 0)
    night(g, clock, LOW)
    moonrise(g, t, state)
    skyline(g, 262, clock)
    year(g, clock, state.year)
    const y = ROOF - LOW, crew = state.crew.length ? state.crew : ['claude']
    // somebody below has a torch, and looks along the windows: whoever it finds is seen
    const tx = 40, ty = y + 160, sweep = 0.5 + 0.5 * Math.sin(t * 0.62 - 0.5), lx = 78 + sweep * 116, ly = y + 66 - Math.sin(t * 0.9) * 32
    const base = tower(g, y, FLOORS, {
      open: false, name: '#6b5426',
      windows: (s, i, f, wy) => {
        const n = i + f * 8, home = rnd(i * 5 + f, 91) < 0.34, [wx, top] = windowAt(i, wy), near = clamp((25 - Math.hypot(wx + 7 - lx, top + 7 - ly)) / 8)
        if (near > 0) lightWindow(s, i, wy, '#e8d49a', { k: 0.75 * near, who: home ? crew[n % crew.length] : null, what: inside(i, f) })
        else if (home && t > 0.9) eyes(s, i, wy, t, n)
        lightsOut(s, i, f, wy, t, state)
      },
    })
    // three of its letters still try
    const zap = (i) => rnd(Math.floor(t * 15) + i * 3, 92) < 0.34 && rnd(Math.floor(t * 1.4), i + 93) < 0.7
    roofSign(g, 60, y - 48, t, { on: (i) => (!state.still && t < 0.05 ? letter(i, state.lit ?? 0) : [0, 4, 7].includes(i) && zap(i) ? 0.9 : 0), posts: 21 })
    g.put2(S['rf-tower'], 32, y - 24); g.put2(S['rf-antenna'], 188, y - 23)
    // sparks from the sixth letter, in bursts
    const every = 1.35, n = Math.floor(t / every), spat = t - n * every
    const sx = 137, sy = y - 32
    if (spat < 0.1) { g.glow(sx, sy, 22, '#bfe8ff', 0.7, 1, 3); g.rect(sx - 2, sy - 2, 5, 5, '#ffffff') }
    for (let i = 0; i < 16; i++) {
      const v = spat - rnd(i, n) * 0.12
      if (v < 0 || v > 0.75) continue
      const a = rnd(i, n + 7) * Math.PI * 2, far = 26 + rnd(i, n + 3) * 34
      g.dot(sx + Math.cos(a) * far * v, sy + Math.sin(a) * far * v * 0.7 + 70 * v * v, i % 3 ? '#ffd36b' : '#ffffff', 1 - v / 0.8, 1)
    }
    g.put2(S['wk-ladder'], 146, y - 33)
    person(g, crew[0], 140, y - 41, { arms: ['up', 'mouse'], lift: [Math.floor(t * 6) % 2, 0], eyes: [-2, -1], shut: spat < 0.16, legs: Math.floor(t * 2) % 2 }, { flip: false })
    street(g, base, t, { open: false, wet: 0.4, foot: H })
    caught(g, t, base, state)
    person(g, crew[1 % crew.length], tx, base - 11, { arms: ['out', 'point'], eyes: [2, -1], shut: act.stand(t, 3).shut }, { ground: true })
    g.rect(tx + 27, base - 7, 4, 3, '#3a3540'); g.rect(tx + 30, base - 8, 2, 5, '#fff2b0')
    const far = Math.hypot(lx - tx - 32, ly - ty), nx = (ly - ty) / far, ny = -(lx - tx - 32) / far
    for (const r of [22, 13]) g.shape([[tx + 32 + nx, ty + ny], [tx + 32 - nx, ty - ny], [lx - nx * r, ly - ny * r], [lx + nx * r, ly + ny * r]], '#ffeeb0', 0.09, 1)
    g.disc(lx, ly, 22, '#ffeeb0', 0.2, 1); g.disc(lx, ly, 15, '#ffeeb0', 0.14, 1)
    goodbye(g, t, state)
    if (state.say) dialogue(g, t, state)
  },
}

/** The strip over the cards while the rest of the year is read, 240 × 19: the movers go by with a crate each, or rest on theirs, or hop once it is all in (`done`); `room` is left free at its end, for a key. */
export function ticker(g, t, { words, count = '', paused = false, done = false, crew = ['claude'], room = 0 }) {
  const stage = 50, list = crew.length ? crew : ['claude']
  g.rect(0, 0, W, 19, '#0c0a12'); g.rect(0, 0, stage, 19, '#171233')
  for (let i = 0; i < 9; i++) g.dot(rnd(i, 95) * stage, 1 + rnd(i, 96) * 9, '#cfdcff', 0.35 + 0.3 * Math.sin(t * 2 + i))
  g.rect(0, 17, stage, 2, '#58514a'); g.rect(0, 17, stage, 1, '#7a7064')
  g.inside(0, 0, stage, 19, () => {
    if (done) {
      for (const [x, y] of [[18, 9], [18, 1]]) g.put2(S.crate, x, y)
      for (const [i, x] of [2, 30, 40].entries()) mini(g, list[i % list.length], x, 11 - Math.round(5 * Math.max(0, Math.sin(t * 11 - i * 1.4))))
      for (let i = 0; i < 12; i++) { const v = (t * 0.9 + rnd(i, 61)) % 1; g.dot(rnd(i, 62) * stage + Math.sin(v * 9 + i) * 2, v * 17, ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0'][i % 4]) }
    } else if (paused) {
      for (const [x, y] of [[2, 9], [13, 9], [7, 1]]) g.put2(S.crate, x, y)
      mini(g, list[0], 24, 11); mini(g, list[1 % list.length], 38, 11)
      const v = (t * 0.7) % 1
      for (const x of [34, 48]) { g.rect(x, 13, 3, 3, '#e07a61'); g.dot(x + 1, 12 - v * 7, '#ffffff', 0.8 * (1 - v)) }
    } else for (let i = 0; i < 4; i++) {
      const at = t * 16 + i * 18, x = (at % 72) - 14, up = Math.floor(t * 7 + i) % 2
      mini(g, list[(i + Math.floor(at / 72) * 4) % list.length], x, 11 - up); g.put2(S.crate, x + 1, 3 - up)
    }
  })
  g.rect(stage, 0, 1, 19, '#c9a24a'); g.rect(stage + 1, 0, 1, 19, '#7a5d22')
  const wide = count ? g.say(count, W - 5, 6, { align: 'right', c: '#ffe27a', max: 80 }) : 0
  g.say(words, stage + 8, 6, { c: done ? '#a6ff5c' : paused ? '#ffe27a' : '#ffb35c', max: W - stage - 14 - room - (wide ? wide + 6 : 0) })
}

// ---- the cover: the camera goes up the lit tower to its roof, where the crew plays

// The lead's desk on the roof, 36 × 9: two screens turned to it, and what it types running along the front.
function bench(g, x, y, t) {
  g.rect(x, y + 3, 36, 2, '#c08a56'); g.rect(x, y + 3, 36, 1, '#eabc84'); g.rect(x + 1, y + 5, 34, 4, '#16101f'); g.rect(x + 1, y + 5, 34, 1, '#07040d')
  for (const l of [x + 1, x + 25]) {
    g.rect(l, y - 4, 10, 7, '#0f0b16'); g.rect(l + 1, y - 3, 8, 5, '#6b6478'); g.rect(l + 1, y - 3, 8, 1, '#a89fc0'); g.rect(l + 4, y - 1, 2, 2, '#8ff0f7')
    g.glow(l + 5, y - 5, 6, '#8fe3ff', 0.26 + 0.08 * Math.sin(t * 7 + l), 0.7, 2)
  }
  const at = Math.floor(t * 9)
  for (const [row, seed] of [[6, 1], [8, 5]]) for (let i = 0; i < 32; i++) { const word = Math.floor((i + at) / 5); if ((i + at) % 5 < 1 + Math.floor(rnd(word, seed) * 4)) g.dot(x + 2 + i, y + row, ['#74ecb0', '#ff8fc8', '#ffcf2e', '#8fe3ff'][Math.floor(rnd(word, seed + 1) * 4)]) }
}

// how tall each of the front's bars of windows stands on this beat, 0 to FLOORS
const bar = (i, t) => {
  const b = Math.floor(t * BEAT * 2), k = (t * BEAT * 2) % 1
  const at = (n) => 0.8 + rnd(i, n) * (FLOORS - 1.4) + (n % 4 === 0 ? 1 : 0)
  return lerp(at(b), at(b + 1), k * k) - 0.4 * k
}
const METER = ['#4fe3c8', '#7fe58a', '#ffd84a', '#ff9d4a', '#ff5fa8']
// where the crew stands on the roof, from the middle out: closer together the more there are, and always centered
const roofSpots = (n) => Array.from({ length: n }, (_, i) => Math.round(120 + ((i % 2 ? -1 : 1) * Math.ceil(i / 2) + (n % 2 ? 0 : 0.5)) * (n > 5 ? 26 : 31)))

const cover = {
  done: 4.4,
  paint(g, t, state) {
    const { data, track, crew } = state
    const rise = state.from === 'street' ? ease.both(span(t, 0.35, 1.7)) : 1, camera = Math.round(LOW * (1 - rise))
    const at = state.from === 'street' ? t : t + 1.1
    const y = ROOF - camera
    // the night goes on where the loader left it, but the signal now stays on the year's busiest, until a tap calls the next
    const clock = t + (state.clock ?? 0), calls = tapOn(state, 'signal')?.n ?? 0
    night(g, clock, camera)
    skyline(g, 270 - camera * 0.09, clock)
    calling(g, clock, camera, crew, { who: calls, ago: calls ? since(state, t, 'signal') : t })
    spot(state, 'signal', 202, 81, 34, 34)
    if (rise < 1) year(g, clock, state.year, camera, span(t, 0.2, 1.4))
    // searchlights from the roof's ends, thrown wide of the words
    const beams = span(at, 1.2, 2)
    if (beams > 0) for (const [x, side] of [[46, -1], [194, 1]]) g.beam(x, y - 2, Math.PI - side * (0.62 + 0.3 * Math.sin(t * 0.7 + side)), 190, side > 0 ? '#ffd9a0' : '#a8c8ff', 0.26 * beams, 0.1)
    const risen = span(at, 0, 0.75) * (FLOORS + 1)
    const party = span(at, 1.4, 2.2), list = party ? crew : state.movers ?? crew
    const base = tower(g, y, FLOORS, {
      windows: (s, i, f, wy) => {
        const up = FLOORS - f // 1 at the lowest floor
        const n = rank(i, f)
        const was = state.from === 'street' ? clamp((state.lit - n) * 0.9) : 0
        const on = Math.max(was * lerp(wave(clock, i, f), 1, span(t, 0, 0.5)), clamp(risen - up + 1))
        if (on <= 0) return
        const [wx, top] = windowAt(i, wy), id = `win/${f * TOWER.across + i}`
        spot(state, id, wx - 2, top - 2, 19, 19)
        // somebody knocked: they come to the window, and throw a handful of code out of it
        const knock = since(state, t, id)
        if (knock < 1.6) {
          lightWindow(s, i, wy, METER[(tapOn(state, id).n + i) % METER.length], { who: list[(n + tapOn(state, id).n) % list.length], bob: Math.round(5 * Math.abs(Math.sin(knock * 7)) * (1 - knock / 1.6)) })
          if (knock < 0.12) s.shine(wx, top, 15, 14, '#ffffff', 0.7)
          return
        }
        const beat = bar(i, t) >= up - 0.5, head = bar(i, t) < up + 0.5
        const who = guest(n, list), what = inside(i, f)
        if (!party) lightWindow(s, i, wy, warmth(i, f), { k: on, who, what })
        else if (beat) lightWindow(s, i, wy, mix(warmth(i, f), METER[up - 1], party), { k: head ? 1 : 0.94, who, what, bob: Math.floor(t * BEAT * 2) % 2 })
        else if (party < 1) lightWindow(s, i, wy, warmth(i, f), { k: on * (1 - party), who, what })
        else lightWindow(s, i, wy, '#3d4a8c', { k: 0.5, who, what })
        if (over(state, id)) s.shine(wx, top, 15, 14, '#ffffff', 0.22)
      },
    })
    const cast = crew.slice(0, 6), spots = roofSpots(cast.length)
    if (cast.length < 6) g.put2(S['rf-tower'], 32, y - 24)
    g.put2(S['rf-antenna'], 188, y - 23)
    const off = since(state, t, 'sign')
    roofSign(g, 60, y - 48, t, { on: (i) => (off < 0.25 ? 0 : off < 3 ? buzz(span(off, 0.3 + i * 0.09, 0.62 + i * 0.09), i) : Math.max(state.from === 'street' ? letter(i, state.lit) : 0, buzz(span(at, 0.15 + i * 0.09, 0.55 + i * 0.09), i))), posts: 21 })
    spot(state, 'sign', 60, y - 48, 121, 27)
    // the crew comes up: the busiest is at work there too, the rest dance on either side
    const ground = y - 15
    cast.forEach((id, i) => {
      const k = span(at, 1.5 + i * 0.12, 1.95 + i * 0.12)
      if (k <= 0) return
      const p = i === 0 ? { ...act.dance(t, 3), arms: Math.floor(t * BEAT * 2) % 2 ? ['mouse', 'out'] : ['out', 'mouse'], legs: 0, eyes: [0, 2], shut: false } : act.dance(t, i * 7 + 1)
      const hop = leap(state, t, `agents/${i}`)
      person(g, id, spots[i] - 12, ground - Math.round(Math.sin(k * Math.PI) * 12) - (i === 0 ? 5 : 0) - hop, hop ? { arms: ['raise', 'raise'], shut: true, legs: Math.floor(t * 12) % 3 } : p, { flip: i % 2 === 1, ground: i > 0 })
      if (i === 0) bench(g, spots[0] - 18, y - 9, t)
      pop(g, since(state, t, `agents/${i}`), spots[i], ground, [agentColor(id), mix(agentColor(id), '#ffffff', 0.5), '#ffcf2e'], { seed: i })
      spot(state, `agents/${i}`, spots[i] - 12, ground - 8, 25, 23)
    })
    if (camera) {
      street(g, base, t, { foot: H })
      // the last of the movers are still on their way in as the camera leaves them
      if (state.clock) carriers(g, clock, base, state.movers ?? crew, { last: Math.floor((state.clock - FIRST) / EVERY) + 6 })
    }
    if (at > 1.6) typed(g, t, y)
    thrown(g, t, state, y)
    goodbye(g, t, state)

    // the headline, over the sky; when more of the year has been read since, the number goes on from where it stood
    const total = (d) => (d.agent_minutes || d.sessions).toLocaleString('en-US')
    if (at > 1.2) heading(g, at - 1.25, track, { size: 3, was: state.was ? total(state.was) : null, turn: (state.turn ?? 0) + (at - t) - 1.25 })
    cast.forEach((id, i) => answer(g, t, state, `agents/${i}`, spots[i], y + 2, { below: true }))
    // the facts come from the windows
    hint(g, t, state, 4.6, 'win/18', 'Tap a window')
    talk(g, t, state, (state.hint ? 8 : 5) + t - at, (n) => { const [i, f] = [[2, 1], [5, 2], [1, 3]][n % 3], [wx, top] = windowAt(i, y + TOWER.crown + f * TOWER.floor); return [wx + 7, top + 2] })
  },
}

// what is written up there goes up in the air, past the tower's sides
function typed(g, t, y) {
  for (let i = 0; i < 6; i++) {
    const k = (t * 0.3 + i / 6) % 1, turn = Math.floor(t * 0.3 + i / 6)
    code(g, (i % 2 ? 206 : 6) + rnd(i, turn) * 22 + Math.sin(k * 7 + i) * 4, y - 6 - k * 44, i + turn, Math.min(1, k * 6, (1 - k) * 2.4))
  }
}
// what comes out of a window somebody knocked at
function thrown(g, t, state, y) {
  for (const tap of state.play?.taps ?? []) {
    const s = t - tap.t
    if (!tap.id.startsWith('win/') || s < 0 || s > 1.5) continue
    const n = Number(tap.id.slice(4)), [wx, top] = windowAt(n % TOWER.across, y + TOWER.crown + Math.floor(n / TOWER.across) * TOWER.floor)
    tune(g, s, wx + 5, top + 4, tap.n + n, 9, code)
  }
}

// ---------------------------------------------------------------- a frame, and the lift between two

/** A scene's frame at its second `t`, and over a card the marks that say what it is and what it counts: `state.marks`. */
export function frame(g, name, t, state) {
  seen(state.still, state.play?.at)
  wear(state.look, state.still, state.from === 'curtain' || state.from === 'panel')
  if (state.spots) state.spots.length = 0
  SCENES[name].paint(g, t, state)
  unveil(g, t, state)
  if (state.marks) {
    // they come in as the title comes to rest, and beside a question once its board has
    const asks = name === 'quiz', a = state.still || (asks && state.behind && state.hung) ? 1 : asks ? span(t, 0.62, 0.76) : landed(), poster = worn() === 'poster' && !asks
    if (!poster) g.say('AGENT RECAP', 7, 3, { c: '#cbbfe0', edge: '#0a0820', a })
    // beside a poster's title there is room for the year alone: what else there is to say of it stands over it
    const [year, more] = poster ? state.marks.split(' · ').reverse() : [state.marks]
    if (more) g.say(more, W - 10, 4, { align: 'right', c: '#1a1026', a })
    g.say(year, W - (poster ? 10 : 7), poster ? 14 : 3, { face: poster ? 'strong' : 'text', align: 'right', c: poster ? '#1a1026' : '#ffd36b', edge: poster ? null : '#0a0820', a })
  }
  // where a finger just was
  if (!state.still) for (const tap of state.play?.taps ?? []) {
    const s = (t - tap.t) / 0.32
    if (s >= 0 && s < 1) for (let i = 0; i < 12; i++) { const v = i / 12 * Math.PI * 2, r = 3 + ease.out(s) * 8; g.rect(tap.x + Math.cos(v) * r - 0.5, tap.y + Math.sin(v) * r - 0.5, s < 0.5 ? 2 : 1, s < 0.5 ? 2 : 1, '#fff8dc', 1 - s) }
  }
}

const SLAB = 30 // the floor between two cards
/**
 * The lift from a card to the next, `k` of the way (0 to 1): two frames, `from` and `to`, with a floor's slab between
 * them and its number on the slab. `dir` 1 goes down, -1 up.
 */
export function ride(g, k, from, to, dir, words) {
  const run = H + SLAB, off = Math.round(ease.both(clamp(k)) * run)
  g.put2(from, 0, -dir * off)
  g.put2(to, 0, dir * (run - off))
  const y = dir > 0 ? H - off : off - SLAB
  g.rect(0, y, W, SLAB, '#17120f')
  g.rect(0, y, W, 1, INKS.stoneHi); g.rect(0, y + 1, W, 3, INKS.stone); g.rect(0, y + 4, W, 1, INKS.stoneLo)
  g.rect(0, y + SLAB - 5, W, 1, INKS.stoneHi); g.rect(0, y + SLAB - 4, W, 3, INKS.stone); g.rect(0, y + SLAB - 1, W, 1, INKS.stoneLo)
  for (let x = 4; x < W; x += 22) { g.rect(x, y + 5, 3, SLAB - 10, '#2b231e'); g.rect(x, y + 5, 1, SLAB - 10, '#4a3d33') }
  for (const [py, c] of [[9, '#b5593a'], [19, '#4f7a86']]) { g.rect(0, y + py, W, 2, c); g.rect(0, y + py, W, 1, mix(c, '#ffffff', 0.35)); g.rect(0, y + py + 2, W, 1, '#000', 0.4) }
  // whoever lives between the floors
  g.put2(S['co-trot'], 20 + k * 34, y + SLAB - 11 - (Math.floor(k * 9) % 2), { flip: 12 })
  const wide = Math.max(58, widthOf('strong', words) + 34), x = Math.round(120 - wide / 2)
  plate(g, x, y + 6, wide, 18)
  g.say(words, 120, y + 11, { face: 'strong', align: 'center', c: '#ffb35c' })
  for (const ax of [x + 6, x + wide - 13]) {
    const step = Math.floor(k * 8) % 2
    g.shape(dir > 0 ? [[ax, y + 12 + step], [ax + 7, y + 12 + step], [ax + 3.5, y + 17 + step]] : [[ax, y + 18 - step], [ax + 7, y + 18 - step], [ax + 3.5, y + 13 - step]], '#ffcf2e')
  }
}

/** Every scene by name: `{ done, paint(sheet, t, state) }`; `done`, the second its picture is whole. */
export const SCENES = { loading, closed, outage, quiz, cover, ...CARDS, ...CALENDAR }
