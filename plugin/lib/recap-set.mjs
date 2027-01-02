// PURE: the Agent Recap's set, shared by its scenes (lib/recap-scenes.mjs): the cast and what it can do (stand, type,
// walk, carry, dance to the beat, tell a fact), the night over the city, the office tower with its lit windows, its roof
// sign and its street, and the plates words stand on. Everything takes the second it is seen at (`t`) and paints that instant.
import { evenTo, widthOf } from './recap-type.mjs'
import { H, Sheet, W, clamp, ease, ink, lerp, mix, pixels, rampAt, rnd, span, unpack } from './recap-stage.mjs'
import { since, tapOn } from './recap-touch.mjs'

/** The office's sprites by name; empty until dress(), and painting a sprite that is not there paints nothing. */
export const S = {}
/** The cast by agent id (lib/recap-atlas.mjs). */
export const CREW = {}
let ARM = null
/** Hands the set its art, the atlas the page fetched. */
export function dress(atlas) {
  Object.assign(S, unpack(atlas))
  Object.assign(CREW, atlas.cast)
  ARM = atlas.arms
  figures.clear()
  giants.clear()
  shells.clear()
}

/** The night's own colors, shared by the scenes. */
export const INKS = {
  cream: '#fff4dc', dim: '#b9a98c', ink: '#120d1c', gold: '#ffcf2e', coral: '#e07a61', pink: '#ff5fa8', cyan: '#4fe3ff', mint: '#74ecb0', violet: '#a983f2',
  stoneHi: '#b29d7d', stone: '#8a765c', stoneLo: '#5c4c3b', bed: '#2b211b', wood: '#9a7b4f', plate: '#16110d', walk: '#58514a', walkLo: '#433d37', road: '#1b1922',
}
/** The colors projects take, in their order: the office's own. */
export const PROJECT = ['#55c5b1', '#d4a94f', '#c58fd8', '#9ab86a', '#6f91dc', '#7fd6e8', '#eec96f', '#e08fc0']
export const agentColor = (id) => CREW[id]?.color ?? '#d77757'

/** Beats a second: the whole recap keeps one tempo. */
export const BEAT = 1.9
/** 1 on the beat, falling to 0 before the next. */
export const pulse = (t, every = 1) => 1 - (t * BEAT / every) % 1

// ---------------------------------------------------------------- the cast

const figures = new Map()
const REST = ['out', 'out']
// a character in a pose, painted once: `arms` two shapes of the kit's ARM, `lift` how far each is raised, `eyes` where it
// looks, `shut`, `legs` null at a desk, 0 standing, 1 or 2 with its left or right feet up, `sink`, `drop` its shadow on
// the wall behind, `blind` without its eyes
function figure(id, { arms = REST, lift = [0, 0], eyes = [0, 0], shut = false, legs = 0, sink = 0, drop = false, blind = false }) {
  const key = `${id}|${arms}|${lift}|${eyes}|${shut}|${legs}|${sink}|${drop}|${blind}`
  let s = figures.get(key)
  if (s) return s
  if (figures.size > 1200) figures.clear()
  const who = CREW[id]
  s = new Sheet(48, 34)
  s.at(12, 14, () => {
    const body = S[`${id}-body`]
    if (drop) s.put2(body, 2, 1 + sink, { solid: '#05040c', a: 0.34 })
    s.put2(body, 0, sink)
    if (legs !== null) {
      for (const [side, x] of [[1, 0], [2, 13]]) s.inside(x, 12, 13, 3 + sink - (legs === side ? 1 : 0), () => s.put2(S[`${id}-legs`], 0, sink))
    }
    arms.forEach((shape, side) => {
      if (!shape) return
      // made of a few blocks but lit as one arm: down its outer side, and over the top of its hand alone
      const c = who.arm[side] ?? who.arm[0], hand = ARM[shape].length - 1
      ARM[shape].forEach(([x, y, w, h], i) => {
        const l = side ? 25 - x - w : x, t = y + sink - lift[side]
        s.rect(l, t, w, h, c)
        if (side) s.rect(l, t, w, h, '#120a26', 0.26)
        else { if (i === hand) s.rect(l, t, w, 1, '#ffe9c8', 0.24); s.rect(l, t, 1, h, '#c4f0ff', 0.3) }
      })
    })
    const far = who.reach
    const ex = clamp(eyes[0], -far, far), ey = clamp(eyes[1], -far, far)
    if (!blind) for (const [x, y, w, h] of who.eyes) s.rect(x + ex, (shut ? y + h - 1 : y) + ey + sink, w, shut ? 1 : h, who.eye)
  })
  s.x = -12
  s.y = -14
  figures.set(key, s)
  return s
}

let steady = false, gaze = null
/** How the frame is looked at: `still`, as a picture that keeps still, its lights without a flicker; `at`, the pointer over it, which those near it look at. */
export const seen = (still, at = null) => { steady = Boolean(still); gaze = still ? null : at }
// eyes that have nothing better to do follow the pointer, and those at a desk a pointer right beside them
function looking(p, x, y, flip) {
  if (!gaze || p.shut) return p
  const dx = gaze[0] - x - 13, dy = gaze[1] - y - 7
  if (Math.hypot(dx, dy) > (p.legs === null ? 34 : 96)) return p
  return { ...p, eyes: [clamp(Math.round(dx / 12), -2, 2) * (flip ? -1 : 1), clamp(Math.round(dy / 14), -2, 2)] }
}
/**
 * One of the cast in its 25 × 15 box at (x, y), feet at y + 15, in a pose (what an `act` returns: figure()'s, and `dy`,
 * how far off the ground). An agent the office has no character for is a robot. `flip`: mirrored; `ground`: its shadow.
 */
export function person(g, id, x, y, p = {}, { flip = false, ground = false, a = 1, tint = null, by = 0 } = {}) {
  if (!ARM) return
  if (ground) g.rect(x + 5, y + 15, 18, 1, '#000', 0.34 * a)
  if (!CREW[id]) { g.put2(S.robot, x + 8, y + 2 + (p.dy ?? 0), { a, tint, by }); return }
  g.put2(figure(id, looking(p, x, y, flip)), x, y + (p.dy ?? 0), { flip: flip ? 25 : 0, a, tint, by })
}
// A sheet twice or three times its size, its steps cut into slopes as they grow (Scale2x and Scale3x), so that it stays
// made of the stage's own small pixels. Where two colors cross, the paler goes through.
const pale = (c) => (c >>> 24 ? (c & 255) + (c >> 8 & 255) + (c >> 16 & 255) : -1)
function grown({ w, h, px }, k) {
  const out = new Sheet(w * k, h * k), at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : px[y * w + x])
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const e = at(x, y), b = at(x, y - 1), d = at(x - 1, y), f = at(x + 1, y), n = at(x, y + 1), a = at(x - 1, y - 1), c = at(x + 1, y - 1), g = at(x - 1, y + 1), i = at(x + 1, y + 1)
    const set = (dx, dy, to) => { out.px[(y * k + dy) * w * k + x * k + dx] = to }
    const plain = b === n || d === f, sloped = (one, two, past) => !plain && one === two && (past !== e || pale(one) > pale(e))
    const tl = sloped(d, b, a), tr = sloped(b, f, c), bl = sloped(d, n, g), br = sloped(n, f, i), z = k - 1
    set(0, 0, tl ? d : e); set(z, 0, tr ? f : e); set(0, z, bl ? d : e); set(z, z, br ? f : e)
    if (k < 3) continue
    set(1, 1, e)
    set(1, 0, (tl && e !== c) || (tr && e !== a) ? b : e); set(1, 2, (bl && e !== i) || (br && e !== g) ? n : e)
    set(0, 1, (tl && e !== g) || (bl && e !== a) ? d : e); set(2, 1, (tr && e !== i) || (br && e !== c) ? f : e)
  }
  return out
}
const giants = new Map()
/**
 * One of the cast `k` times as big (2, 3, 4 or 6), its box's top left at (x, y): a pose as person() takes it, but its eyes
 * go anywhere, not a pixel of its own at a time, and shut by degrees (`lid`, 0 to 1). `solid`: its shadow, in one color.
 */
export function giant(g, id, x, y, k, { eyes = [0, 0], lid = 0, flip = false, a = 1, solid = null, ...pose } = {}) {
  if (!ARM) return
  const who = CREW[id], p = { ...pose, blind: true }, key = `${id}|${k}|${JSON.stringify(p)}`
  let s = giants.get(key)
  if (!s) {
    if (giants.size > 90) giants.clear()
    const small = who ? figure(id, p) : (() => { const r = new Sheet(48, 34); r.x = -12; r.y = -14; r.put2(S.robot, 20, 16); return r })()
    s = [k % 3 ? 0 : 3, k % 2 ? 0 : 2, k % 4 ? 0 : 2].filter(Boolean).reduce((from, by) => grown(from, by), small)
    s.x = small.x * k; s.y = small.y * k
    giants.set(key, s)
  }
  g.put2(s, x, y, { flip: flip ? 25 * k : 0, a, solid })
  if (!who || solid) return
  // an eye keeps its own size: corners off, a light in it, and a lid that comes down over it
  const far = who.reach * k, ex = clamp(eyes[0], -far, far) * (flip ? -1 : 1), ey = clamp(eyes[1], -far, far), r = k > 3 ? 1 : 0
  for (const [bx, by, bw, bh] of who.eyes) {
    const w = bw * k, h = Math.max(k > 3 ? 2 : 1, Math.round(bh * k * (1 - lid))), l = Math.round(x + (flip ? 25 - bx - bw : bx) * k + ex), t = Math.round(y + (by + bh + (p.sink ?? 0)) * k + ey) - h
    if (r && h > 4) { g.rect(l + r, t, w - 2 * r, h, who.eye, a); g.rect(l, t + r, w, h - 2 * r, who.eye, a) } else g.rect(l, t, w, h, who.eye, a)
    if (h > 2 * k && who.eye !== '#8ff0f7') { g.rect(l + Math.ceil(k / 2), t + Math.ceil(k / 2), Math.ceil(k / 2), Math.ceil(k / 2), '#ffffff', 0.92 * a); if (k > 3) g.rect(l + w - k + 1, t + h - k, Math.floor(k / 3), Math.floor(k / 3), '#ffffff', 0.5 * a) }
  }
}
/** One of the cast in a frame of its own, 33 × 29 at (x, y), on its color. */
export function portrait(g, id, x, y, pose) {
  g.rect(x, y, 33, 29, '#0c0812'); g.rect(x + 1, y + 1, 31, 27, mix(agentColor(id), '#0d1030', 0.72))
  for (let i = 0; i < 27; i += 2) g.rect(x + 1, y + 1 + i, 31, 1, '#ffffff', 0.03)
  g.inside(x + 1, y + 1, 31, 27, () => { g.glow(x + 16, y + 17, 17, agentColor(id), 0.2); person(g, id, x + 4, y + 12, pose); g.rect(x + 1, y + 27, 31, 1, '#000', 0.4) })
}
/** The small ones: a helper (11 × 6) or a passer-by far off (7 × 5). */
export const mini = (g, id, x, y, o) => g.put2(S[`${CREW[id] ? id : 'claude'}-mini`], x, y, o)
export const micro = (g, id, x, y, o) => g.put2(S[`${CREW[id] ? id : 'claude'}-micro`], x, y, o)

const blinks = (t, seed) => (t + rnd(seed, 3) * 9) % (3.4 + rnd(seed, 4) * 2) < 0.13
/** What the cast does: each takes the second and a seed of its own, so no two move in step, and returns the pose. */
export const act = {
  stand(t, seed = 0) {
    const look = Math.floor((t + rnd(seed) * 20) / 1.7)
    return { eyes: [[0, 0], [2, 0], [0, 0], [-2, 0], [0, -1]][Math.floor(rnd(look, seed) * 5)], shut: blinks(t, seed) }
  },
  type(t, seed = 0) {
    const k = Math.floor((t + rnd(seed) * 7) * 10)
    const pause = rnd(Math.floor(k / 14), seed) < 0.22
    return { arms: REST, lift: pause ? [0, 0] : [rnd(k, seed) < 0.42 ? -1 : 0, rnd(k, seed + 9) < 0.42 ? -1 : 0], eyes: pause ? [0, -1] : [-2, rnd(Math.floor(k / 9), seed + 5) < 0.3 ? 2 : 0], shut: blinks(t, seed), legs: null, drop: true }
  },
  walk(t, seed = 0, speed = 7) {
    const k = Math.floor(t * speed + rnd(seed) * 4) % 4
    return { eyes: [2, 0], legs: [1, 0, 2, 0][k], dy: k % 2 ? 0 : -1, shut: blinks(t, seed) }
  },
  carry(t, seed = 0) { return { ...act.walk(t, seed), arms: ['raise', 'raise'] } },
  wave(t, seed = 0) { return { arms: ['out', 'high'], lift: [0, Math.floor(t * 5 + seed) % 2], shut: blinks(t, seed) } },
  cheer(t, seed = 0) {
    const k = (t * BEAT + rnd(seed)) % 1
    return { arms: ['raise', 'raise'], shut: k < 0.6, eyes: [0, -1], dy: -Math.round(5 * Math.max(0, Math.sin(k * Math.PI))) }
  },
  // four moves, changed every four beats: a bop, arms up, one hand high and then the other, a point at the sky
  dance(t, seed = 0) {
    const beat = t * BEAT, n = Math.floor(beat), k = beat % 1
    const step = Math.floor(rnd(Math.floor(n / 4), seed) * 4)
    const up = -Math.round(3 * Math.max(0, Math.sin(k * Math.PI)))
    const legs = [1, 0, 2, 0][n % 4]
    if (step === 0) return { arms: n % 2 ? ['up', 'out'] : ['out', 'up'], legs, dy: k < 0.5 ? -1 : 0, shut: n % 4 === 3 }
    if (step === 1) return { arms: ['raise', 'raise'], lift: k < 0.5 ? [0, 0] : [-2, -2], dy: up, shut: true, eyes: [0, -1] }
    if (step === 2) return { arms: n % 2 ? ['high', 'out'] : ['out', 'high'], lift: [k < 0.5 ? 1 : 0, k < 0.5 ? 1 : 0], legs, dy: Math.round(up / 2), eyes: [n % 2 ? -2 : 2, 0] }
    return { arms: n % 2 ? ['point', 'up'] : ['up', 'point'], legs, dy: k < 0.5 ? -1 : 0, eyes: [n % 2 ? -2 : 2, -1] }
  },
  doze(t, seed = 0) { return { arms: ['droop', 'droop'], shut: true, sink: (t * 0.55 + rnd(seed)) % 1 < 0.5 ? 1 : 2, legs: null } },
  bow(t) { const k = clamp(Math.sin(t * 2) * 1.6, 0, 1); return { sink: Math.round(2 * k), shut: k > 0.3 } },
}

// ---------------------------------------------------------------- the night over the city

export const NIGHT = [[0, '#050818'], [0.3, '#0d1438'], [0.55, '#1f2355'], [0.76, '#3a2a63'], [0.9, '#5d3565'], [1, '#8a4a68']]
export const DUSK = [[0, '#141a4e'], [0.28, '#3a2f7c'], [0.5, '#7a4392'], [0.68, '#c4557f'], [0.84, '#f0826a'], [1, '#ffc46a']]
export const DAWN = [[0, '#27418f'], [0.35, '#6a78c4'], [0.6, '#b39bd0'], [0.8, '#f0b4bb'], [1, '#ffe0a0']]
export const DAY = [[0, '#2f78d0'], [0.45, '#5ba4e6'], [0.8, '#a6d4f4'], [1, '#e2f2f0']]

const HOURS = [[0, NIGHT], [5, NIGHT], [6.6, DAWN], [9, DAY], [16.4, DAY], [18.6, DUSK], [20.6, NIGHT], [24, NIGHT]]
/** The sky at `h` o'clock, 0 to 24. */
export function skyAt(h) {
  let i = 1
  while (i < HOURS.length - 1 && h > HOURS[i][0]) i++
  const [a, from] = HOURS[i - 1], [b, to] = HOURS[i], k = clamp((h - a) / (b - a))
  return [0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => [v, mix(rampAt(from, v), rampAt(to, v), k)])
}
export function stars(g, t, { n = 60, x = 0, y = 0, w = W, h = 130, seed = 1, a = 1 } = {}) {
  for (let i = 0; i < n; i++) {
    const sx = x + Math.floor(rnd(i, seed) * w), sy = y + Math.floor(rnd(i, seed + 1) ** 1.4 * h)
    if (w === W && sy < 12 && (sx < 80 || sx > 130)) continue // the recap's name and its year are read there
    const big = rnd(i, seed + 2) < 0.1
    const k = (0.55 + 0.45 * Math.sin(t * (0.8 + rnd(i, seed + 3) * 2) + i)) * a * (1 - 0.6 * (sy - y) / h)
    g.dot(sx, sy, rnd(i, seed + 4) < 0.2 ? '#9fc0ff' : '#fff6e0', k)
    if (big) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.dot(sx + dx, sy + dy, '#cfdcff', k * 0.42)
  }
}
/** Now and then a star falls: one every `every` seconds, along a line of its own. */
export function fallingStar(g, t, every = 7, y = 20) {
  const n = Math.floor(t / every), k = (t % every) / 0.7
  if (k > 1) return
  const x0 = 30 + rnd(n, 71) * 170, y0 = y + rnd(n, 72) * 40, dir = rnd(n, 73) < 0.5 ? -1 : 1
  for (let i = 0; i < 12; i++) g.dot(x0 + dir * (k * 60 - i * 2), y0 + k * 26 - i * 0.9, '#fff', (1 - i / 12) * (1 - k * 0.5) * 0.9, 1)
}

/**
 * The office calls one of the cast: a lamp on a roof (`from`) throws its shadow on the clouds, in a disc of light `r`
 * across around (cx, cy). `turn`, 0 to 1: how far its slide has come round. Without one, a prompt waits in the light.
 */
export function signal(g, cx, cy, r, t, id = null, { from = null, a = 1, turn = 1 } = {}) {
  if (a <= 0) return
  // the clouds it lands on, warm where it does
  for (const [dx, dy, name] of [[-r - 15, 1, 'puff-night'], [-3, 7, 'puff-night'], [r - 9, -8, 'puffS-night']]) g.put2(S[name], cx + dx + Math.sin(t * 0.3 + dx) * 2, cy + dy, { tint: '#9a7494', by: 0.34 * a, a })
  if (from) {
    const [x, y] = from, far = Math.hypot(cx - x, cy - y) || 1, nx = (y - cy) / far, ny = (cx - x) / far
    for (const [wide, much] of [[r, 0.2], [r * 0.6, 0.16]]) g.shape([[x + nx, y + ny], [x - nx, y - ny], [cx - nx * wide, cy - ny * wide], [cx + nx * wide, cy + ny * wide]], '#ffe6a0', much * a, 1)
  }
  g.glow(cx + 0.5, cy + 0.5, r * 1.8, '#ffcf6b', 0.24 * a, 1, 4)
  g.disc(cx + 0.5, cy + 0.5, r + 0.5, '#f0bf62', a); g.disc(cx + 0.5, cy + 0.5, r - 1, '#ffe39a', a); g.disc(cx - 0.5, cy - 0.5, r - 3.5, '#fff1c2', a)
  // and those that go by in it
  for (let j = 3 - r; j < r - 1; j += 5) {
    const w = Math.sqrt(r * r - j * j) - 3, l = (t * (3 + rnd(j, 4) * 3) + rnd(j, 5) * 60) % (4 * w) - 2 * w
    g.rect(cx + clamp(l, -w, w), cy + j, Math.min(w * 0.9, w - clamp(l, -w, w)), 2, '#f2cf86', 0.5 * a)
  }
  if (!id || !ARM) {
    const k = r > 24 ? 2 : 1, x = Math.round(cx) - 7 * k, y = Math.round(cy) - 4 * k
    for (let i = 0; i < 5; i++) g.rect(x + (i < 3 ? i : 4 - i) * k, y + 2 * i * k, 3 * k, 2 * k, SHADOW, a)
    if (Math.floor(t * 2.2) % 2 || t < 0.4) g.rect(x + 7 * k, y + 8 * k, 7 * k, 2 * k, SHADOW, a)
    return
  }
  // squeezed about its middle as it turns, a column at a time
  const wide = Math.abs(Math.cos(turn * Math.PI)), slide = shadow(id, r > 24 ? 2 : 1), w = Math.round(slide.w * wide), left = Math.round(cx + 0.5 - w / 2), top = Math.round(cy) - (slide.h >> 1) + 1
  for (let i = 0; i < w; i++) {
    const from = Math.min(slide.w - 1, Math.floor((i + 0.5) / wide))
    for (let j = 0; j < slide.h; j++) if (slide.px[j * slide.w + from] >>> 24) g.dot(left + i, top + j, slide.px[j * slide.w + from], a)
  }
}
const SHADOW = '#3a2c62'
// one of the cast cut out of a slide, its eyes left open
function shadow(id, k) {
  return kept(`shadow|${id}|${k}`, 25 * k, 16 * k, (s) => {
    const who = CREW[id]
    if (k > 1) giant(s, id, 0, k, k, { solid: SHADOW }); else if (who) s.put2(figure(id, { blind: true }), 0, 1, { solid: SHADOW }); else s.put2(S.robot, 8, 3, { solid: SHADOW })
    for (const [x, y, w, h] of who?.eyes ?? []) s.rect(x * k, (y + 1) * k, w * k, h * k, '#fff1c2')
  })
}
/** The signal's lamp on a roof at row `y`, turned up to its right: its light leaves it at (x + 6, y - 9). */
export function lamp(g, x, y, on = 1) {
  g.rect(x - 2, y - 2, 8, 2, '#2b2730'); g.rect(x - 2, y - 2, 8, 1, '#4a4458'); g.rect(x + 1, y - 4, 2, 2, '#4a4458')
  g.shape([[x - 3, y - 7], [x + 2, y - 12], [x + 7, y - 7], [x + 2, y - 2]], '#6b6478'); g.line(x - 2, y - 7, x + 2, y - 11, '#a89fc0')
  g.line(x + 3, y - 12, x + 8, y - 7, on > 0.5 ? '#fff6cf' : '#8a83a6')
  if (on > 0) g.glow(x + 6, y - 9, 8, '#ffe6a0', 0.5 * on)
}

const shells = new Map()
/** A sheet painted once and kept: scenery that does not move. */
export function kept(key, w, h, paint) {
  let s = shells.get(key)
  if (!s) { shells.set(key, s = new Sheet(w, h)); paint(s) }
  return s
}

// the city far off (two depths), its windows lit here and there; `ground` is where it stands
function cityBack(key, w, h, seed, { wide, tall, body, edge, lights, some }) {
  return kept(key, w, h, (s) => {
    for (let x = -4, i = 0; x < w; i++) {
      const bw = Math.round(wide[0] + rnd(i, seed) * wide[1]), bh = Math.round(tall[0] + rnd(i, seed + 1) ** 1.6 * tall[1])
      const top = h - bh, c = body[Math.floor(rnd(i, seed + 2) * body.length)]
      s.rect(x, top, bw, bh, c)
      s.rect(x, top, 1, bh, edge)
      s.rect(x, top, bw, 1, edge)
      const cap = rnd(i, seed + 3)
      if (cap < 0.25) { s.rect(x + 3, top - 4, bw - 6, 4, c); s.rect(x + 3, top - 4, bw - 6, 1, edge) }
      else if (cap < 0.45) s.rect(x + (bw >> 1), top - 9, 1, 9, c)
      else if (cap < 0.55) s.shape([[x + 2, top], [x + bw / 2, top - 8], [x + bw - 2, top]], c)
      for (let wy = top + 4; wy < h - 2; wy += 4) for (let wx = x + 3; wx < x + bw - 3; wx += 4) {
        if (rnd(wx * 7 + i, wy + seed) < some) s.rect(wx, wy, 2, 2, lights[Math.floor(rnd(wx, wy * 3 + seed) * lights.length)], 0.85)
      }
      x += bw + (rnd(i, seed + 4) < 0.3 ? 2 : -1)
    }
  })
}
/** An airship at (x, y), 62 × 25, going right: `words` run in lights along its side. */
export function airship(g, x, y, t, words, { a = 1 } = {}) {
  const hull = kept('hull', 62, 25, (s) => {
    for (let j = 0; j < 19; j++) {
      const k = (j - 9) / 9.6, half = Math.sqrt(1 - k * k) * 27, l = Math.round(33 - half), r = Math.round(33 + half * 0.98)
      const c = j < 2 ? '#fff4dc' : j < 6 ? '#efe2c4' : j < 12 ? '#d9c6a2' : j < 16 ? '#a98f74' : '#7a6458'
      s.rect(l, j, r - l, 1, c)
      s.rect(l, j, 1, 1, '#5a4636'); s.rect(r - 1, j, 1, 1, '#5a4636')
      // its nose and its tail in the office's coral
      s.rect(Math.max(l, 51), j, Math.max(0, r - Math.max(l, 51)), 1, mix(c, '#e0604a', 0.62)); s.rect(l, j, Math.max(0, 11 - l), 1, mix(c, '#e0604a', 0.62))
    }
    s.shape([[0, 1], [6, 3], [12, 8], [3, 8]], '#c8503c'); s.shape([[0, 18], [6, 16], [12, 11], [3, 11]], '#8a3a34'); s.rect(1, 8, 9, 2, '#e8745c')
    s.rect(25, 19, 17, 1, '#3a2c26'); s.rect(26, 20, 15, 4, '#4a3a32'); s.rect(26, 20, 15, 1, '#7a6458'); s.rect(28, 24, 11, 1, '#241a16')
    for (let i = 0; i < 4; i++) s.rect(28 + i * 3, 21, 2, 2, '#ffd98a')
    s.rect(15, 4, 34, 11, '#120b1c'); s.rect(15, 4, 34, 1, '#4a3a5c'); s.rect(15, 14, 34, 1, '#07040d')
  })
  x = Math.round(x); y = Math.round(y)
  g.put2(hull, x, y, { a })
  g.say(words, x + 32, y + 6, { face: 'strong', align: 'center', c: '#ffd36b', a, max: 32 })
  g.glow(x + 32, y + 9, 24, '#ffb52e', 0.1 * a, 0.5, 3)
  if (Math.floor(t * 14) % 2) g.rect(x + 23, y + 19, 1, 6, '#cfc8e6', 0.7 * a); else g.rect(x + 23, y + 21, 1, 2, '#cfc8e6', 0.7 * a)
  if (Math.floor(t * 1.4) % 2) { g.dot(x + 33, y + 24, '#ff5a4a', a); g.glow(x + 33.5, y + 24.5, 4, '#ff5a4a', 0.5 * a) }
}

/** The city behind the office, standing on row `y`: two rows of towers and the beacons on the tallest. `x` pans it, `tint` and `by` sink it in the day's haze. */
export function skyline(g, y, t, { x = 0, a = 1, dusk = false, tint = null, by = 0 } = {}) {
  const far = cityBack(`far${dusk}`, 320, 110, 11, { wide: [10, 20], tall: [28, 66], body: dusk ? ['#6a3f7c', '#613a76'] : ['#2a2350', '#251f49'], edge: dusk ? '#8b5190' : '#3a3168', lights: ['#d49a5c', '#f0c070', '#c47f4f'], some: 0.16 })
  const near = cityBack(`near${dusk}`, 320, 110, 29, { wide: [16, 26], tall: [14, 44], body: dusk ? ['#33214f', '#2d1d48'] : ['#15122b', '#181432', '#120f26'], edge: dusk ? '#4c3168' : '#27214a', lights: ['#f2c46a', '#ffe08f', '#e39a4a', '#7fd6e8', '#e08fc0'], some: 0.3 })
  const haze = by > 0.02 ? tint : null
  g.put2(far, -40 - Math.round(x * 0.35), y - 110, { a, tint: haze, by: Math.min(1, by * 1.25) })
  g.put2(near, -40 - Math.round(x * 0.7), y - 110, { a, tint: haze, by })
  g.rect(0, y, W, Math.max(0, H - y), dusk ? '#2d1d48' : '#120f26')
  for (const [bx, by, n] of [[22, -83, 0], [214, -76, 1]]) if (Math.floor(t * 1.2 + n * 0.5) % 2) { g.dot(bx - x * 0.35, y + by, '#ff5a4a'); g.glow(bx - x * 0.35 + 0.5, y + by + 0.5, 4, '#ff5a4a', 0.4) }
}
export function clouds(g, t, tint, { y = 30, n = 3, speed = 3, seed = 5, h = 50 } = {}) {
  for (let i = 0; i < n; i++) {
    const s = S[`${['puff', 'streak', 'puffS'][Math.floor(rnd(i, seed) * 3)]}-${tint}`]
    if (!s) return
    const run = W + 60, x = ((rnd(i, seed + 1) * run + t * speed * (0.6 + rnd(i, seed + 2))) % run) - 45
    g.put2(s, x, y + rnd(i, seed + 3) * h)
  }
}

// ---------------------------------------------------------------- the tower

/** The tower: its left edge, width, how tall a floor is, how many windows across, how tall its street front is. */
export const TOWER = { x: 30, w: 180, floor: 22, across: 8, front: 50, crown: 11 }
const BLOCK = 20 // a window and its share of the wall

/** A window's 15 × 14 box on the wall, for column `i` and the row whose top is `y`. */
export const windowAt = (i, y) => [TOWER.x + 10 + i * BLOCK + 3, y + 4]

// a window's panes, lit in a color or dark, and what stands behind them
const GLASS = '#ffd36b'
function pane(color, inside) {
  return kept(`pane|${color}|${inside}`, 15, 14, (s) => {
    s.rect(0, 0, 15, 14, '#241a16')
    const lit = color !== null
    const ramp = lit ? [mix(color, '#ffffff', 0.72), mix(color, '#ffffff', 0.5), mix(color, '#ffffff', 0.22), ink(color), mix(color, '#7a2f1a', 0.22)]
      : ['#1a2450', '#18204a', '#161c42', '#13183a', '#111533'].map(ink)
    for (let y = 1; y < 13; y++) s.rect(1, y, 13, 1, ramp[Math.min(4, Math.floor((y - 1) / 2.5))])
    if (!lit) { s.line(3, 7, 7, 3, '#3a4a86', 0.55); s.line(9, 11, 12, 8, '#3a4a86', 0.35) }
    const shade = lit ? mix(color, '#2a1020', 0.62) : ink('#0c1029')
    if (inside === 1) { s.rect(9, 8, 4, 1, '#4f8a3f'); s.rect(10, 6, 1, 4, '#6fae4c'); s.rect(12, 6, 1, 2, '#6fae4c'); s.rect(10, 10, 3, 3, '#b5593a') }
    if (inside === 2) { s.rect(1, 1, 3, 12, mix(color ?? '#1a2450', '#b0403a', 0.5)); s.rect(11, 1, 3, 12, mix(color ?? '#1a2450', '#b0403a', 0.5)); s.rect(3, 1, 1, 12, shade, 0.4) }
    if (inside === 3) for (let y = 1; y < 7; y += 2) s.rect(1, y, 13, 1, shade, 0.7)
    if (inside === 4) { s.rect(2, 8, 6, 4, '#1c2438'); if (lit) { s.rect(3, 9, 4, 2, '#7fe0ff') } s.rect(2, 12, 11, 1, shade) }
    if (inside === 5) { s.rect(9, 1, 1, 3, shade); s.rect(7, 4, 5, 1, shade); if (lit) s.rect(8, 5, 3, 1, '#ffffff') }
    if (inside === 6) { s.rect(8, 9, 4, 4, '#241a28'); s.dot(8, 8, '#241a28'); s.dot(11, 8, '#241a28'); s.rect(12, 11, 1, 2, '#241a28'); if (lit) { s.dot(9, 10, '#ffe27a'); s.dot(11, 10, '#ffe27a') } }
    s.rect(7, 1, 1, 12, '#241a16')
    s.rect(1, 5, 13, 1, '#241a16')
  })
}
/** What stands behind a window: a plant, curtains, a blind, a screen, a lamp, the cat, or nothing much. */
export const inside = (i, row) => [5, 1, 3, 4, 2, 0, 5, 4, 6, 1, 5][Math.floor(rnd(i, row * 13 + 5) * 11)]

/** A window at column `i`: lit in `color` (null: dark), with `who` of the cast at it; `k` how bright, as it comes on. */
export function lightWindow(g, i, y, color = GLASS, { k = 1, who = null, bob = 0, what = 0 } = {}) {
  const [x, top] = windowAt(i, y)
  if (color === null || k <= 0) { g.put2(pane(null, what), x, top); return }
  g.shine(x - 3, top - 1, 21, 17, color, 0.07 * k)
  g.shine(x - 2, top - 2, 19, 19, color, 0.1 * k)
  g.shine(x - 1, top - 1, 17, 17, color, 0.12 * k)
  if (k < 1) g.put2(pane(null, what), x, top)
  g.put2(pane(color, who ? 0 : what), x, top, { a: k })
  if (who) {
    g.inside(x + 1, top + 1, 13, 12, () => mini(g, who, x + 2, top + 7 - bob))
    g.rect(x + 7, top + 1, 1, 5, '#241a16')
  }
}

// the tower's walls, from the roof's coping to the foot of its floors: brick, stone at the corners, a course between
// floors, every window dark
function shell(floors) {
  const { x, w, floor, crown, across } = TOWER
  const h = crown + floors * floor + TOWER.front
  return kept(`shell${floors}`, W, h, (s) => {
    s.rect(x, 0, w, h, '#5a4334')
    s.tile(S.brick, x, 0, w, h)
    // the night falls down the wall: darker away from the street's lamps
    for (let i = 0; i < 6; i++) s.rect(x, crown + i * floors * floor / 6, w, floors * floor / 6 + 1, '#0b0718', 0.42 - i * 0.05)
    s.rect(x, h - TOWER.front, w, TOWER.front, '#0b0718', 0.16)
    for (let y = crown; y < h; y += 12) for (const side of [0, 1]) {
      const at = (dx, bw) => (side ? x + w - dx - bw : x + dx)
      s.rect(at(0, 8), y, 8, 6, INKS.stone); s.rect(at(0, 8), y, 8, 1, INKS.stoneHi); s.rect(at(0, 8), y + 5, 8, 1, INKS.stoneLo)
      s.rect(at(0, 5), y + 6, 5, 6, INKS.stone); s.rect(at(0, 5), y + 6, 5, 1, INKS.stoneHi); s.rect(at(0, 5), y + 11, 5, 1, INKS.stoneLo)
    }
    s.rect(x, crown, 8, h, '#0b0718', 0.28)
    s.rect(x + w - 8, crown, 8, h, '#0b0718', 0.4)
    for (let f = 0; f < floors; f++) {
      const y = crown + f * floor
      for (let i = 0; i < across; i++) {
        const [wx, wy] = windowAt(i, y)
        s.rect(wx - 1, wy - 2, 17, 2, INKS.stoneLo); s.rect(wx - 1, wy - 2, 17, 1, INKS.stone)
        s.put2(pane(null, inside(i, f)), wx, wy)
        s.rect(wx - 2, wy + 14, 19, 2, INKS.stoneLo); s.rect(wx - 2, wy + 14, 19, 1, INKS.stone)
        s.rect(wx - 1, wy + 16, 17, 1, '#000', 0.3)
      }
    }
    // the crown: a coping, the molding under it, its dentils and their shadow
    s.rect(x - 4, 0, w + 8, 1, INKS.stoneHi); s.rect(x - 4, 1, w + 8, 2, INKS.stone); s.rect(x - 2, 3, w + 4, 1, INKS.stoneLo)
    s.rect(x - 2, 4, w + 4, 3, INKS.bed)
    for (let i = x - 1; i < x + w + 1; i += 4) { s.rect(i, 4, 2, 3, INKS.stone); s.rect(i, 4, 2, 1, INKS.stoneHi) }
    s.rect(x - 3, 7, w + 6, 1, INKS.stoneHi); s.rect(x - 3, 8, w + 6, 1, INKS.stone); s.rect(x - 1, 9, w + 2, 1, INKS.stoneLo)
    s.rect(x, 10, w, 2, '#000', 0.4)
    // the string course over the street front
    const y = crown + floors * floor
    s.rect(x - 2, y - 2, w + 4, 1, INKS.stoneHi); s.rect(x - 2, y - 1, w + 4, 2, INKS.stone); s.rect(x, y + 1, w, 1, '#000', 0.35)
  })
}

/**
 * The tower with its coping at row `y`: its walls and dark windows, then what `windows(g, column, floor, y)` paints on
 * each, and its street front, open or shut. Returns the row the street is at.
 */
export function tower(g, y, floors, { windows = null, open = true, name = INKS.gold } = {}) {
  g.put2(shell(floors), 0, y)
  if (windows) for (let f = 0; f < floors; f++) for (let i = 0; i < TOWER.across; i++) windows(g, i, f, y + TOWER.crown + f * TOWER.floor)
  const street = y + TOWER.crown + floors * TOWER.floor + TOWER.front
  shopfront(g, street, open, name)
  return street
}
/** The ground floor, standing on row `y`: its windows and its door, lit or shut, and the name over them. */
export function shopfront(g, y, open = true, name = INKS.gold) {
  g.put2(S[open ? 'front' : 'front-shut'], 0, y - TOWER.front)
  g.say('THE OFFICE', 120, y - TOWER.front + 3, { face: 'tiny', align: 'center', c: name, gap: 1 })
}

/** The sidewalk at row `y`, its lamps and pots, and the street under it down to the frame's foot, wet, mirroring the front. */
export function street(g, y, t, { open = true, wet = 0.62, foot = H } = {}) {
  g.rect(0, y, W, 7, INKS.walk)
  g.rect(0, y, W, 1, '#7a7064')
  for (let x = 6; x < W; x += 24) g.rect(x, y + 1, 1, 5, INKS.walkLo)
  g.rect(0, y + 6, W, 2, INKS.walkLo)
  // the lamps' posts, which the office paints too dark for a night this black
  for (const x of [85, 154]) { g.rect(x + 1, y - 42, 1, 42, '#3a3540'); g.rect(x, y - 3, 3, 3, '#2b2730') }
  g.put2(S[open ? 'front-street' : 'front-shut-street'], 0, y - TOWER.front)
  g.rect(0, y + 8, W, Math.max(0, foot - y - 8), INKS.road)
  g.mirror(y + 8, foot - y - 8, t, INKS.road, { a: wet, wave: 2 })
  for (let x = -10; x < W; x += 34) g.rect(x, y + 27, 18, 2, '#8a7a4c', 0.55)
}

/**
 * The office's roof sign, its box's top left at (x, y), 121 × 27: THE OFFICE in the letters every view of it wears.
 * `on(letter)`: how lit each of its nine is, 0 to 1; `posts`: how far down to the roof its legs reach.
 */
export function roofSign(g, x, y, t, { on = () => 1, posts = 14 } = {}) {
  for (const px of [14, 60, 106]) {
    g.rect(x + px, y + 27, 2, posts, '#3b332d'); g.rect(x + px, y + 27, 1, posts, '#5a4d42')
  }
  for (const [a, b] of [[14, 60], [60, 106]]) { g.line(x + a, y + 27 + posts - 1, x + b, y + 28, '#3b332d'); g.line(x + a, y + 28, x + b, y + 27 + posts - 1, '#3b332d') }
  g.rect(x, y, 121, 27, '#17110d')
  g.rect(x, y, 121, 1, '#4a3a2c'); g.rect(x, y + 26, 121, 1, '#0a0705'); g.rect(x, y, 1, 27, '#3b2d22'); g.rect(x + 120, y, 1, 27, '#0a0705')
  const all = nine()
  if (!all) return
  let sum = 0
  // the bulbs around it chase each other once it is lit
  const bulbs = []
  for (let i = 3; i < 119; i += 6) bulbs.push([x + i, y + 2], [x + i, y + 24])
  all.forEach((l, i) => {
    const k = on(i)
    sum += k / all.length
    g.put2(l.off, x + 13, y + 5)
    if (k <= 0) return
    g.put2(l.light, x + 13, y + 5, { mode: 1, a: k })
    g.put2(l.tube, x + 13, y + 5, { a: k })
  })
  bulbs.forEach(([bx, by], i) => {
    const lit = sum > 0.95 && (Math.floor(t * 6) + (i >> 1)) % 3 === 0
    g.dot(bx, by, lit ? '#fff2b0' : '#6b5426')
    if (lit) g.glow(bx + 0.5, by + 0.5, 2.5, '#ffcf6b', 0.4)
  })
  if (sum > 0.3) g.glow(x + 60, y + 15, 96, '#ffb52e', 0.17 * sum, 0.44, 5)
}
// the sign's letters one by one, as tubes and their light, cut from the kit's two words by their gaps
let letterSet = null
function nine() {
  if (letterSet || !S['neon-0']) return letterSet
  const out = []
  for (const word of [S['neon-0'], S['neon-1']]) {
    const ink = (x) => { for (let y = 0; y < word.h; y++) if (word.px[y * word.w + x] >>> 24) return true; return false }
    for (let x = 0; x < word.w;) {
      if (!ink(x)) { x++; continue }
      let w = 1
      while (x + w < word.w && ink(x + w)) w++
      out.push(tubes((i, j) => word.px[j * word.w + x + i] >>> 24, w, word.h, word.x + x, word.y))
      x += w
    }
  }
  return letterSet = out
}
function tubes(on, w, h, x, y) {
  const pad = 5, tube = new Sheet(w + 2 * pad, h + 2 * pad), light = new Sheet(w + 2 * pad, h + 2 * pad), off = new Sheet(w + 2 * pad, h + 2 * pad)
  const near = (i, j, r) => { for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (Math.abs(a) + Math.abs(b) <= r + (r > 1 ? 1 : 1) && i + a >= 0 && j + b >= 0 && i + a < w && j + b < h && on(i + a, j + b)) return true; return false }
  for (let j = -pad; j < h + pad; j++) for (let i = -pad; i < w + pad; i++) {
    const at = [i + pad, j + pad]
    if (i >= 0 && j >= 0 && i < w && j < h && on(i, j)) { tube.dot(...at, '#fffbe0'); off.dot(...at, '#6b5b34') }
    else if (near(i, j, 1)) { tube.dot(...at, '#ffcf2e'); off.dot(...at, '#3d3322') }
    else if (near(i, j, 2)) light.dot(...at, '#ffcf2e', 0.34)
    else if (near(i, j, 3)) light.dot(...at, '#ffb52e', 0.2)
    else if (near(i, j, 4)) light.dot(...at, '#ff9d2e', 0.1)
  }
  for (const s of [tube, light, off]) { s.x = x - pad; s.y = y - pad }
  return { tube, light, off }
}

/** A tube coming on: dead, a few false starts, then lit. `k` how far along (0..1), `seed` its own stutter. */
export function buzz(k, seed = 0) {
  if (k <= 0) return 0
  if (k >= 1) return 1
  return rnd(Math.floor(k * 14), seed + 41) < k * 0.9 ? 1 : 0.12
}

// ---------------------------------------------------------------- words on things

const FRAME = { o: '#0c0812', b: '#c9a24a', B: '#f3dc8e', d: '#7a5d22', p: '#1b1420', q: '#241b2b' }
/** A dark plate with a brass rim, its corners notched, for words to stand on. */
export function plate(g, x, y, w, h, { rim = FRAME.b, hi = FRAME.B, lo = FRAME.d, face = FRAME.p, a = 1 } = {}) {
  g.rect(x + 1, y, w - 2, h, FRAME.o, a)
  g.rect(x, y + 1, w, h - 2, FRAME.o, a)
  g.rect(x + 2, y + 1, w - 4, 1, hi, a); g.rect(x + 2, y + h - 2, w - 4, 1, lo, a)
  g.rect(x + 1, y + 2, 1, h - 4, rim, a); g.rect(x + w - 2, y + 2, 1, h - 4, lo, a)
  g.rect(x + 2, y + 2, w - 4, h - 4, face, a)
  g.rect(x + 2, y + 2, w - 4, 1, '#ffffff', 0.06 * a)
}
/** A small sign in a color, dark words on it: a floor's name, a room's. Returns its width. */
export function tag(g, words, x, y, c, { max = 0, align = 'left', ink: letters = '#1a1220' } = {}) {
  const w = Math.min(max || 999, widthOf('text', words) + 8)
  const l = align === 'right' ? x - w : align === 'center' ? Math.round(x - w / 2) : x
  g.rect(l + 1, y, w - 2, 11, mix(c, '#000000', 0.35))
  g.rect(l, y + 1, w, 9, mix(c, '#000000', 0.35))
  g.rect(l + 1, y, w - 2, 10, c)
  g.rect(l, y + 1, w, 8, c)
  g.rect(l + 1, y, w - 2, 1, mix(c, '#ffffff', 0.45))
  g.say(words, l + 4, y + 2, { c: letters, max: w - 8 })
  return w
}

/** Paper, petals, leaves or snow on the air: `n` flakes falling through a box, each on its own sway. */
export function falling(g, t, { n = 40, x = 0, y = 0, w = W, h = H, colors, speed = 22, sway = 6, size = 1, seed = 1, a = 1, flutter = false } = {}) {
  for (let i = 0; i < n; i++) {
    const s = speed * (0.6 + rnd(i, seed) * 0.8), life = h / s
    const k = ((t / life) + rnd(i, seed + 1)) % 1
    const fx = x + ((rnd(i, seed + 2) * w + Math.sin(t * (1 + rnd(i, seed + 3)) + i) * sway) % w + w) % w
    const c = colors[i % colors.length]
    const thin = flutter && Math.floor(t * 6 + i) % 3 === 0
    g.rect(fx, y + k * h, thin ? 1 : size, thin ? size : flutter ? Math.max(1, size - 1) : size, c, a)
  }
}

/** A rocket's burst at (x, y), `k` 0 to 1 through its life. */
export function burst(g, x, y, k, colors, { r = 26, seed = 0, rays = 18 } = {}) {
  if (k <= 0 || k >= 1) return
  const reachOut = ease.out(k) * r
  if (k < 0.1) g.glow(x, y, r * 0.5 * (1 - k * 5), colors[0], 0.6, 1, 4)
  g.glow(x, y, r * 1.25, colors[0], 0.16 * (1 - k), 1, 5)
  for (let i = 0; i < rays; i++) {
    const at = i / rays * Math.PI * 2 + rnd(seed) * 6, far = reachOut * (0.62 + 0.38 * rnd(i, seed))
    for (let j = 0; j < 4; j++) {
      const d = far - j * 2.4 * (1 - k * 0.6)
      if (d < 1) continue
      const px = x + Math.cos(at) * d, py = y + Math.sin(at) * d * 0.94 + k * k * 12
      const spark = k > 0.6 && rnd(i * 5 + j, Math.floor(k * 30) + seed) < 0.5
      // the head of a ray is two pixels wide while it is young
      if (!spark) g.rect(px, py, j ? 1 : k < 0.55 ? 2 : 1, j ? 1 : k < 0.55 ? 2 : 1, j ? colors[(i + (j >> 1)) % colors.length] : '#ffffff', (1 - k * 0.85) * (1 - j * 0.16) + 0.08, 1)
    }
  }
}

// ---------------------------------------------------------------- what the cast says

const PAPER = '#fffaf0', LINE = '#1a1030'
/**
 * What somebody says, `t` seconds since they began: a bubble whose tail comes down (or up, `below`) to (x, y). `words` is a
 * sentence, or short lines, the first of them set strong. It opens in three sizes and is gone after `life`; `side` moves
 * its box along, and it never leaves the frame. Returns its box.
 */
export function bubble(g, words, x, y, t, { life = Infinity, max = 112, side = 0, below = false } = {}) {
  if (!words?.length || t < 0 || t >= life) return null
  const list = Array.isArray(words) ? words.map((line, i) => [line, i ? 'text' : 'strong']) : evenTo('text', words, max).map((line) => [line, 'text'])
  const w = Math.min(W - 6, Math.max(...list.map(([line, face]) => widthOf(face, line))) + 11), h = list.length * 10 + 6
  const l = Math.round(clamp(x - w / 2 + side, 3, W - 3 - w)), top = Math.round(below ? y + 5 : y - 5 - h)
  const box = (bx, by, bw, bh) => {
    g.rect(bx + 1, by + bh, bw - 1, 1, '#07040d', 0.4)
    g.rect(bx + 1, by, bw - 2, bh, LINE); g.rect(bx, by + 1, bw, bh - 2, LINE)
    g.rect(bx + 2, by + 1, bw - 4, bh - 2, PAPER); g.rect(bx + 1, by + 2, bw - 2, bh - 4, PAPER); g.rect(bx + 2, by + bh - 2, bw - 4, 1, '#dccfb8')
  }
  const k = steady ? 1 : Math.min(t / 0.13, (life - t) / 0.1)
  if (k < 1) {
    const s = k < 0.5 ? 0.35 : 0.75, bw = Math.max(9, Math.round(w * s)), bh = Math.max(7, Math.round(h * s))
    box(clamp(Math.round(lerp(x, l + w / 2, s) - bw / 2), 3, W - 3 - bw), below ? y + 5 : y - 5 - bh, bw, bh)
    return null
  }
  box(l, top, w, h)
  // the tail, a step a row, toward who is speaking
  const root = clamp(Math.round(x), l + 6, l + w - 7), lean = clamp(Math.round(x) - root, -4, 4)
  for (let j = -1; j < 5; j++) {
    const half = Math.max(0, 2 - (j >> 1)), tx = root + Math.round(lean * Math.max(0, j) / 4), ty = below ? top - 1 - j : top + h + j
    g.rect(tx - half - 1, ty, 2 * half + 3, 1, LINE); if (j < 4) g.rect(tx - half, ty, 2 * half + 1, 1, PAPER)
  }
  list.forEach(([line, face], i) => g.say(line, l + 6, top + 4 + i * 10, { face, c: face === 'strong' ? '#241634' : '#3a2a4c', max: w - 11 }))
  return [l, top, w, h]
}

/** How far off the ground a tap has sent somebody. */
export const leap = (state, t, id, high = 24) => { const s = since(state, t, id) / 0.62; return s < 1 ? Math.round(4 * high * s * (1 - s)) : 0 }
/** What flies off somebody who was tapped `s` seconds ago: paper in its colors, up and out and down again. */
export function pop(g, s, x, y, colors, { n = 16, seed = 0, far = 58 } = {}) {
  if (s < 0 || s > 1.4) return
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (rnd(i, seed + 11) - 0.5) * 2.5, v = far * (0.5 + rnd(i, seed + 12) * 0.7), thin = Math.floor(s * 16 + i) % 3 === 0
    g.rect(x + Math.cos(a) * v * s, y + Math.sin(a) * v * s + 74 * s * s, thin ? 1 : 2, 2, colors[i % colors.length], clamp((1.4 - s) * 3))
  }
}
const NOTE = [['.##', '.#.#', '.#..', '##..', '##..'], ['.####', '.#..#', '.#..#', '##.##', '##.##']]
const NOTES = ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0', '#120b22'].map((c) => ({ '#': c }))
/** A note in the air, the `i`th of a tune. */
export const note = (g, x, y, i, a = 1) => { g.rows(NOTE[i % 2], NOTES[4], x, y + 1, { a: a * 0.6 }); g.rows(NOTE[i % 2], NOTES[i % 4], x, y, { a }) }
const CODE = [
  ['.##.##.', '.#...#.', '#.....#', '.#...#.', '.##.##.'], ['#......', '.#.....', '..#....', '.#.....', '#..####'], ['..#...#.#..', '.#....#..#.', '#....#....#', '.#..#....#.', '..#.#...#..'],
  ['......#', '.....##', '##..##.', '.####..', '..##...'], ['.#.#.', '#####', '.#.#.', '#####', '.#.#.'], ['#.#.#', '.###.', '#####', '.###.', '#.#.#'],
]
/** A bit of code in the air: braces, a prompt, a tag, a check, a hash, a spark. */
export const code = (g, x, y, i, a = 1) => { g.rows(CODE[i % 6], NOTES[4], x, y + 1, { a: a * 0.6 }); g.rows(CODE[i % 6], NOTES[i % 4], x, y, { a }) }
/** Notes (or `what` else) thrown up from (x, y), `s` seconds ago. */
export function tune(g, s, x, y, seed = 0, n = 9, what = note) {
  if (s < 0 || s > 1.5) return
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (rnd(i, seed) - 0.5) * 2.2, far = 44 + rnd(i, seed + 7) * 40
    what(g, x + Math.cos(a) * far * s, y + Math.sin(a) * far * s + 58 * s * s, i + seed, clamp((1.5 - s) * 3))
  }
}
const HAND = ['....kk.....', '...kwwk....', '...kwwk....', '...kwwkkk..', '...kwwkwwk.', '.kkkwwkwwkk', 'kwwkwwwwwwk', 'kwwwwwwwwwk', '.kwwwwwwwwk', '..kwwwwwwwk', '..kwwwwwwk.', '...kwwwwwk.', '...kkkkkkk.']
const HAND_INK = { k: '#1a1030', w: '#fffaf0' }
/**
 * For a reader who has not touched the card yet: a hand comes to one of its parts (its middle, or `where`) from second
 * `from`, and shows what it does. Over what is read by sliding it goes to and fro, its words under it, off what it reads.
 */
export function hint(g, t, state, from, id, words, where = null) {
  const s = state.hint && !steady ? (t - from) % 11 : -1, at = state.spots?.find((p) => p.id === id)
  if (t < from || s < 0 || s > 3 || !at || state.play.used || state.play.taps.length) return
  const [cx, cy] = where ?? [at.x + at.w / 2, at.y + at.h / 2], a = Math.min(1, s * 6, (3 - s) * 6), down = (s * 1.6) % 1
  const drag = at.drag ? Math.sin(s * 3.2) * 12 : 0, dx = at.slide ? Math.sin(s * 2.6) * 30 : at.min?.[0] === at.max?.[0] ? 0 : drag, dy = at.drag && !dx ? drag : 0
  const taps = !at.drag && !at.slide, x = Math.round(clamp(cx - 4 + dx, 2, W - 13)), y = Math.round(cy + (taps && down >= 0.3 ? 3 : 0) + dy)
  if (taps && down < 0.4) for (let i = 0; i < 8; i++) { const v = i / 8 * Math.PI * 2 + 0.4, r = 3 + down * 14; g.rect(cx + Math.cos(v) * r, cy + Math.sin(v) * r, 1, 1, '#fff8dc', a * (1 - down * 2)) }
  const w = widthOf('text', words) + 9, left = Math.round(clamp(at.slide ? cx - w / 2 : x + 14 + w > W - 4 ? x - w - 3 : x + 14, 4, W - 4 - w)), top = y + (at.slide ? 13 : 0)
  g.rect(left + 1, top + 1, w - 2, 13, '#1a1030', a); g.rect(left, top + 2, w, 11, '#1a1030', a); g.rect(left + 1, top + 2, w - 2, 11, '#ffcf2e', a); g.rect(left + 1, top + 2, w - 2, 1, '#fff3b0', a)
  g.say(words, left + 5, top + 4, { c: '#1a1030', a })
  g.put2(pixels(HAND, HAND_INK), x, y, { a })
}

const TELL = 5.6, TOLD = 4.7
/**
 * The card's facts (lib/recap-facts.mjs), told by the cast one after another from second `from`: `at(n)` says where the nth
 * is told, `[x, y, bubble's options]`. A picture that stands still keeps the first; a tap's answer comes before them all.
 */
export function talk(g, t, state, from, at) {
  const facts = state.hush ? [] : state.facts?.cards[state.track?.id] ?? []
  if (!facts.length || answering(state, t) || (!steady && t < from)) return
  const n = steady ? 0 : Math.floor((t - from) / TELL), [x, y, o] = at(n)
  bubble(g, facts[n % facts.length], x, y, steady ? 1 : t - from - n * TELL, { life: steady ? Infinity : TOLD, ...o })
}
const ANSWER = 3.4
const answering = (state, t) => { const last = state.play?.taps.findLast((tap) => state.facts?.tell(tap.id).length); return last && t - last.t < ANSWER ? last : null }
/** What a part of the picture answers when it is tapped, told at (x, y): only the last one asked is heard. `join`: in two lines at most. */
export function answer(g, t, state, id, x, y, { join = false, ...o } = {}) {
  if (!tapOn(state, id) || answering(state, t) !== tapOn(state, id)) return
  const [name, ...rest] = state.facts.tell(id)
  bubble(g, join && rest.length ? [name, rest.join(' · ')] : [name, ...rest], x, y, steady ? 1 : since(state, t, id), { life: steady ? Infinity : ANSWER, ...o })
}

const CROWN = ['g.....g.....g', 'gg...ggg...gg', 'ggg.ggggg.ggg', 'ggggggggggggg', 'gGcGGGrGGGcGg', 'ggggggggggggg', 'ddddddddddddd']
const CROWN_INK = { g: '#ffd84a', G: '#ffeb9a', c: '#4fe3ff', r: '#ff5f7a', d: '#c88a1e' }
export const crown = (g, x, y, t) => {
  g.put2(pixels(CROWN, CROWN_INK), x, y)
  const s = Math.floor(t * 3) % 9
  if (s < 3) { const [sx, sy] = [[2, 1], [10, 2], [6, 0]][s]; g.dot(x + sx, y + sy, '#ffffff'); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.dot(x + sx + a, y + sy + b, '#fff6c8', 0.7) }
}

// ---------------------------------------------------------------- furniture

/** A desk with one of the cast at it, in the office's 48 × 36 box. */
export function desk(g, x, y, id, t, seed, kind = 'coding', high = true) {
  g.put2(S['rm-chair'], x, y)
  person(g, id, x + 22, y + 12, act.type(t, seed))
  g.put2(S[`rm-m${kind}`], x, y)
  g.shine(x + 5, y + 10, 16, 10, '#9fe8ff', 0.05 + 0.05 * rnd(Math.floor(t * 9), seed))
  g.put2(S['rm-desk'], x, y)
  g.put2(S['rm-kb'], x, y)
  // something of its own beside the screen, or on top of it where the ceiling is high enough
  const own = high ? ['lv-cactus', 'lv-duck', 'lv-succ', 'lv-dino', 'lv-books', 'lv-globe'] : ['lv-succ', 'lv-books']
  g.put2(S[own[seed % own.length]], x, y)
}
/**
 * What stands on a roof at `y` with `room` rows of sky between it and the words above: the garden and the hut; with more,
 * the sign and the crew dancing under it; with more yet, the call for the first of them on the clouds.
 */
export function rooftop(g, y, room, t, crew) {
  if (room > 116) { lamp(g, 22, y); signal(g, 48, y - room + 30, 19, t, crew[0], { from: [28, y - 9], a: span(t, 0.4, 0.9) }) }
  if (room > 62) {
    roofSign(g, 60, y - 48, t, { on: (i) => buzz(span(t, 0.5 + i * 0.07, 0.9 + i * 0.07), i), posts: 21 })
    crew.slice(0, 4).forEach((id, i) => {
      const k = ease.out(span(t, 1 + i * 0.15, 1.7 + i * 0.15)), at = [88, 134, 54, 168][i], from = i % 2 ? W + 10 : -34
      if (k > 0) person(g, id, lerp(from, at, k) - 12 + (i % 2 ? 12 : 0), y - 15, k < 1 ? act.walk(t, i, 9) : act.dance(t, i * 5 + 1), { flip: i % 2 === 1, ground: true })
    })
  }
  if (room > 30) { g.put2(S['rf-garden'], 14, y - 12); g.put2(S['rf-hut'], 200, y - 16) }
}
/** A tower cut open: its two walls, stone at the corners, and its coping. */
export function shaft(g, x, y, w, h, wall) {
  for (const l of [x, x + w - wall]) {
    g.rect(l, y, wall, h, '#5a4334')
    for (let j = 0; j < h; j += 12) { g.rect(l, y + j, wall, 6, INKS.stone); g.rect(l, y + j, wall, 1, INKS.stoneHi); g.rect(l, y + j + 5, wall, 1, INKS.stoneLo) }
    g.rect(l + (l === x ? wall - 1 : 0), y, 1, h, '#000', 0.4)
  }
  g.rect(x - 3, y - 5, w + 6, 1, INKS.stoneHi); g.rect(x - 3, y - 4, w + 6, 2, INKS.stone); g.rect(x - 1, y - 2, w + 2, 2, INKS.stoneLo)
  for (let i = x; i < x + w; i += 4) g.rect(i, y - 2, 2, 2, INKS.stone)
}
