/**
 * The city round the office: the street it stands on, its neighbours wall to wall, two skylines behind, and the block's
 * cut face beside the office's own basement. Built on the drawing's grid (one unit an art pixel) in the pixel site's
 * own city paint (site/sky.js WALLS and CITY, copied here: that module reads files the site's build writes), as boxes
 * in relief.js's form: `{ x, y, w, h, z, t, c }`, x and y the drawing's (y down, the street at `footY`), `z` the front
 * towards the street, `t` how far back it goes.
 *
 * Across the street, from the office's front (z = depth) towards the viewer: the far sidewalk (STREET.walk), the road
 * a pixel lower (STREET.road), then the near sidewalk, which is the top of the block's cut face: the drawing's own
 * underground stands there (relief.js `cut`), and the earth beside it carries its strata on (`edges`).
 * And the neighbourhood's own life (`movers`): cars both ways, and the cast taking it easy round the block: on the
 * benches, at the coffee cart, on a roof under a string of lights, legs dangling over the cut, at a window.
 * Pure and seeded: the same city on every visit.
 */
import { CAST } from '../../plugin/lib/cast.mjs'

const CREW = ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']
/**
 * One of the cast as boxes about its feet: x centred, y up from 0 (negative, as the drawing's), its face to the
 * street at z 0, `depth` thick. `kind`: 'sprite' (17 × 10), 'mini' (11 × 6) or 'micro' (7 × 5); `legs: false` sits it.
 */
export function castFigure(id, { kind = 'sprite', legs = true, depth = 6 } = {}) {
  const cast = CAST[id] ?? CAST.claude, all = cast[kind] ?? cast.sprite, feet = kind === 'sprite' ? 8 : all.length - 1
  const rows = legs ? all : all.slice(0, feet), wide = all[0].length, out = []
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length;) {
      const ch = row[i]
      let n = 1
      while (row[i + n] === ch) n++
      const body = cast.legend[ch]
      if (body) {
        const leg = j >= feet
        out.push({ x: i - wide / 2, y: j - rows.length, w: n, h: 1, z: leg ? -1 : 0, t: leg ? Math.max(1, depth - 2) : depth, c: parseInt(body.slice(1), 16), cast: true })
        if (cast.eyes.includes(ch)) out.push({ x: i - wide / 2, y: j - rows.length, w: n, h: 1, z: .25, t: .25, c: parseInt(cast.eye.slice(1), 16), cast: false })
      }
      i += n
    }
  })
  return out
}
export const STREET = { walk: 16, road: 44, near: 29, back: 150, reach: 700, sill: 12 }
/** How far in front of the building the drawing's underground stands, for a building `depth` deep. */
export const streetCut = depth => depth + STREET.walk + STREET.road + 3

const WALLS = {
  night: { wall: ['#141834', '#181c3c', '#11142e'], cap: '#1e2446', win: '#0e1126', lit: [['#f3cf73', 70], ['#e8b25e', 20], ['#ffe6a8', 10]], shop: '#d8a958', shopHi: '#f0c878', canvas: '#8f8470' },
  day: { wall: ['#8b97b1', '#96a2ba', '#818da8'], cap: '#adb8cd', win: '#55678a', glint: '#a9bddb', shop: '#46577a', shopHi: '#8fa6c8', canvas: '#ece2cd' },
}
const CITY = {
  night: {
    far: ['#33264f', '#2e2249'], farEdge: '#40305f', near: ['#161228', '#19142e', '#130f23'], edge: '#241d3d', cope: '#2e2648',
    lit: [['#f2c46a', 58], ['#ffe08f', 12], ['#e39a4a', 16], ['#7fd6e8', 8], ['#e08fc0', 6]], prop: '#1d1834', propHi: '#2e2648', propDk: '#0f0c1c', beacon: '#ff5a4a', sign: ['#ff7aa8', '#55e0c8', '#ffcf2e'],
  },
  day: {
    far: ['#a9c0d9', '#b0c6dd'], farEdge: '#bfd2e6', near: ['#a3a7b7', '#9ea2b3', '#a8acbb'], edge: '#b5b9c7', cope: '#bec2ce', win: '#8a8fa2',
    lit: null, prop: '#979bac', propHi: '#b3b7c4', propDk: '#7f8396', beacon: '#9a4a40', sign: ['#c58aa0', '#7fa9a0', '#c9a75a'],
  },
}
const GROUND = {
  night: { walk: '#58514a', curb: '#6f675e', road: '#1d1b19', lane: '#8a7f5a', zebra: '#7d776c', soil: '#1b1713', rock: '#110f0d', pebble: '#2a241e', lot: '#231f1c', trunk: '#3a2a1e', leaf: ['#274d2e', '#356339', '#1e3d25'], pole: '#2a2a33', lamp: '#ffe9b8', pool: '#6b6253' },
  day: { walk: '#8d867b', curb: '#a39b90', road: '#3a3733', lane: '#c9bd8f', zebra: '#d8d2c4', soil: '#2a231c', rock: '#1b1713', pebble: '#3a3229', lot: '#6f6a60', trunk: '#6b5032', leaf: ['#4f7f34', '#6f9149', '#3a5f28'], pole: '#4a4a55', lamp: '#d8d2c4', pool: null },
}
const SIGNS = ['#b8513a', '#3f8f86', '#c9a23a', '#7a5aa8']
const ROOFS = ['water', 'antenna', 'ac', 'stair', 'water', 'none', 'ac', 'sign']
const CARS = ['#b8513a', '#3f6f9a', '#c9a23a', '#6f8f5a', '#8a6fa8', '#d8d2c4']
const WIN = [[2, 3, 4, 5], [2, 2, 4, 4], [1, 2, 3, 4], [2, 3, 5, 6], [3, 2, 5, 4]]

const int = c => (typeof c === 'number' ? c : parseInt(c.slice(1), 16))
const mix = (a, b, t) => { const x = int(a), y = int(b), ch = s => Math.round((x >> s & 255) + ((y >> s & 255) - (x >> s & 255)) * t); return (ch(16) << 16) | (ch(8) << 8) | ch(0) }
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) }
const pick = (r, weighted) => { let at = r() * weighted.reduce((n, [, w]) => n + w, 0); for (const [c, w] of weighted) if ((at -= w) < 0) return c; return weighted[0][0] }

export function buildCity({ W, H, footY, depth: D = 26, night = true, edges = null } = {}) {
  const sky = night ? 'night' : 'day', c = WALLS[sky], far = CITY[sky], g = GROUND[sky]
  const cut = streetCut(D), front = cut + D // the block's cut face
  const X0 = -STREET.reach, X1 = W + STREET.reach
  const boxes = [], movers = []
  const add = (x, y, w, h, z, t, color, cast = false) => { if (w > 0 && h > 0 && t > 0) boxes.push({ x, y, w, h, z, t, c: int(color), cast }) }
  /** Paint on a face: a sheet a quarter pixel proud of it. */
  const on = (x, y, w, h, z, color) => add(x, y, w, h, z + .25, .25, color)
  const curbZ = D + STREET.walk, roadZ = cut - 3
  const crew = i => CREW[((i % CREW.length) + CREW.length) % CREW.length]
  const phase = () => (movers.length * .37 + .11) % 1
  /** One of the cast somewhere, bobbing now and then as the pixel office's do. */
  const chill = (id, x, y, z, opts = {}) => movers.push({ kind: 'bob', boxes: castFigure(id, opts), x, y, z, phase: phase(), rate: opts.rate ?? 1.1, every: opts.every ?? 4, amp: 1 })
  /** One walking its beat along a sidewalk, there and back. */
  const pace = (id, from, to, z, speed = 9) => movers.push({ kind: 'pace', boxes: castFigure(id), x: from, y: footY, z, from, to, speed, rest: 2.4, phase: phase() })
  const nearZ = roadZ + 3 // the near sidewalk, from the road's edge to the cut

  // ---------------------------------------------------------------- the street and the block under it
  add(X0, footY, X1 - X0, 9, curbZ, curbZ + STREET.back, g.walk)                     // the lots and the far sidewalk
  add(X0, footY, X1 - X0, 1.4, curbZ + 1, 1.5, g.curb)                               // its curb
  add(X0, footY + 1, X1 - X0, 8, roadZ, STREET.road, g.road)                         // the road, a pixel lower
  for (let x = X0 + 6; x < X1; x += 16) add(x, footY + .85, 9, .2, curbZ + 29.3, 1.4, g.lane)
  for (const zx of [-64, W + 44]) for (let i = 0; i < 6; i++) add(zx + i * 4, footY + .85, 2.4, .2, roadZ - 3, STREET.road - 6, g.zebra)
  for (const [x, z] of [[-150, curbZ + 12], [W / 2 + 40, curbZ + 30], [W + 170, curbZ + 16]]) add(x, footY + .85, 5, .2, z, 5, mix(g.road, '#000000', .35))
  // the near sidewalk and the earth, either side of the drawing's own underground; behind it, what fills the block
  const bottom = H + 260
  const strata = side => {
    const column = edges?.[side]
    if (!column?.length) return [[footY, 8, int(g.walk)], [footY + 8, bottom - footY - 8, int(g.soil)]]
    const runs = []
    // (a row is ground where both edges of the drawing agree on it: anything else at an edge, a reel's frame or a
    // sign, is the drawing's own and does not run on into the earth)
    const other = edges[side === 'left' ? 'right' : 'left'] ?? []
    for (let y = footY; y < H; y++) {
      const seen = column[y - footY], col = seen >= 0 && seen === other[y - footY] ? seen : runs.at(-1)?.[2] ?? int(g.soil)
      if (runs.length && runs.at(-1)[2] === col) runs.at(-1)[1]++; else runs.push([y, 1, col])
    }
    runs.push([H, bottom - H, runs.at(-1)?.[2] ?? int(g.rock)])
    return runs
  }
  // (the earth stands a sill proud of the drawing's face, so the cut reads as a window into the ground, and the train
  // of the commits line leaves into it)
  const proud = front + STREET.sill
  // beside the window the block is the near sidewalk only, from its cut face back to the road's edge: the road runs
  // the whole street behind it, on the earth that fills the block
  for (const [side, x, w] of [['left', X0, -X0], ['right', W, X1 - W]]) for (const [y, h, col] of strata(side)) add(x, y, w, h, proud, proud - roadZ, col)
  add(X0, footY + 9, X1 - X0, bottom - footY - 9, roadZ, roadZ + STREET.back, g.soil)
  add(X0, footY, X1 - X0, 1.4, roadZ + 1.5, 1.5, g.curb)                             // the near sidewalk's curb
  add(0, H, W, bottom - H, proud, D + 4 + STREET.sill, (edges?.left?.at(-1) ?? -1) >= 0 ? edges.left.at(-1) : g.rock)
  const stone = rng(77)
  for (let i = 0; i < 90; i++) {
    const left = i % 2 === 0, x = left ? X0 + stone() * (-X0 - 4) : W + 2 + stone() * (X1 - W - 6), y = footY + 12 + stone() * (H - footY - 40)
    if (edges && (edges[left ? 'left' : 'right']?.[Math.floor(y) - footY] ?? 0) !== (edges[left ? 'left' : 'right']?.[Math.floor(y) + 1 - footY] ?? 0)) continue
    on(x, y, 1 + (i % 3 === 0 ? 1 : 0), 1, proud, i % 2 ? g.pebble : mix(g.pebble, '#000000', .25))
  }

  // ---------------------------------------------------------------- what stands on a roof
  function roofProp(kind, b, top, r) {
    const cx = b.x + (b.w >> 1), zc = b.z - b.depth / 2
    if (kind === 'water') {
      const x = b.x + 4 + Math.floor(r() * Math.max(1, b.w - 20)), z = zc + 5
      for (const [dx, dz] of [[1, 0], [7, 0], [1, -6], [7, -6]]) add(x + dx, top - 5, 1, 5, z + dz, 1, far.propDk)
      add(x, top - 13, 9, 8, z + 1, 9, far.prop, true); add(x, top - 13, 1, 8, z + 1.2, .3, far.propHi)
      on(x, top - 11, 9, 1, z + 1, far.propDk); on(x, top - 8, 9, 1, z + 1, far.propDk)
      add(x + 1, top - 15, 7, 2, z, 7, far.propHi); add(x + 3, top - 16, 3, 1, z - 2, 3, far.prop)
    } else if (kind === 'ac') {
      for (let i = 0; i < (b.w > 60 ? 3 : 2); i++) { const x = b.x + 4 + i * 10; add(x, top - 4, 7, 4, zc + 6, 6, far.prop, true); on(x, top - 4, 7, 1, zc + 6, far.propHi); on(x + 2, top - 2, 3, 1, zc + 6, far.propDk) }
    } else if (kind === 'stair') {
      const x = b.x + b.w - 14
      add(x, top - 8, 9, 8, zc + 4, 10, far.prop, true); on(x, top - 8, 9, 1, zc + 4, far.propHi); on(x + 3, top - 5, 3, 5, zc + 4, far.propDk)
      if (night) on(x + 4, top - 7, 1, 1, zc + 4.2, '#f2c46a')
    } else if (kind === 'antenna') {
      const h = 12 + Math.floor(r() * 8)
      add(cx, top - h, 1, h, zc, 1, far.propHi); add(cx - 2, top - h + 3, 5, 1, zc, 1, far.prop); add(cx - 1, top - h + 6, 3, 1, zc, 1, far.prop); add(cx, top - h - 1, 1, 1, zc, 1, far.beacon)
    } else if (kind === 'sign') {
      const w = Math.min(18, b.w - 8), x = b.x + ((b.w - w) >> 1), col = far.sign[Math.floor(r() * 3)]
      add(x + 2, top - 4, 1, 4, b.z - 4, 1, far.propDk); add(x + w - 3, top - 4, 1, 4, b.z - 4, 1, far.propDk)
      add(x, top - 11, w, 7, b.z - 3, 2, far.propDk, true); on(x + 1, top - 10, w - 2, 5, b.z - 3, mix(far.propDk, col, night ? .3 : .15)); on(x + 2, top - 9, w - 4, 3, b.z - 2.7, night ? col : mix(col, '#ffffff', .2))
    }
  }

  // ---------------------------------------------------------------- the neighbours, wall to wall with the office
  /** A neighbour: its mass, a proud cornice with dentils, windows 5 × 7 on a grid 9 × 13 with a sill each, a shop. */
  function neighbour({ x, w, h, z = D, depth = 44, k, door, r, party = false }) {
    const top = footY - h, wall = c.wall[k % 3], shade = mix(wall, '#000000', .25), frame = mix(wall, '#000000', .5)
    add(x, top, w, h, z, depth, wall, true)
    add(x - 1, top - 2, w + 2, 2, z + 2, depth + 4, c.cap, true); on(x - 1, top - 2, w + 2, 1, z + 2, mix(c.cap, '#ffffff', .18))
    on(x, top, w, 2, z, shade)
    for (let dx = 1; dx < w - 1; dx += 2) add(x + dx, top, 1, 1, z + 1, 1, mix(c.cap, shade, .3))
    if (party) rooftop({ x, w, z, depth }, top, r)
    else roofProp(ROOFS[(k * 3 + (x < 0 ? 1 : 0)) % ROOFS.length], { x, w, z, depth }, top - 2, r)
    const SHOP = 16, cols = Math.floor((w - 4) / 9), rows = Math.floor((h - SHOP - 10) / 13)
    const gx = x + Math.floor((w - (cols * 9 - 4)) / 2), gy = top + 9
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const px = gx + i * 9, py = gy + j * 13, lit = night && r() < .24
      on(px, py, 5, 7, z, lit ? pick(r, c.lit) : c.win)
      if (lit) on(px + 2, py, 1, 7, z + .1, mix(wall, '#000000', .2))
      else if (c.glint) { on(px, py, 1, 1, z + .1, c.glint); on(px + 1, py + 1, 1, 1, z + .1, c.glint) }
      add(px - 1, py + 7, 7, 1, z + 1, 1, mix(wall, '#ffffff', .12))
      // someone at the window, now and then
      if ((lit && r() < .2) || (!night && r() < .06)) {
        const who = CAST[CREW[Math.floor(r() * CREW.length)]]
        on(px + 1, py + 3, 3, 4, z + .1, who.hex?.dark ?? Object.values(who.legend)[0]); on(px + 1, py + 4, 1, 1, z + .2, who.eye); on(px + 3, py + 4, 1, 1, z + .2, who.eye)
      }
      // a balcony on some floors: a slab, a rail, a pot
      if (w > 64 && (j + k) % 3 === 1 && i % 2 === (k & 1)) {
        add(px - 1, py + 8, 7, 1, z + 4, 4, mix(wall, '#ffffff', .1), true)
        add(px - 1, py + 4, 7, .6, z + 4, .6, frame); for (const dx of [-1, 2.2, 5.4]) add(px + dx, py + 4, .6, 4, z + 4, .6, frame)
        if (r() < .5) { add(px, py + 6, 2, 2, z + 3, 2, '#b0623c'); add(px - .5, py + 4.5, 3, 2, z + 3.5, 3, g.leaf[1]) }
      }
    }
    // a fire escape down one side of every fourth: landings and the steps between them
    if (k % 4 === 1 && rows > 2 && cols > 2) {
      const fx = gx + (cols - 1) * 9 - 2, iron = mix(wall, '#000000', .55)
      for (let j = 0; j < rows; j++) {
        const fy = gy + j * 13 + 8
        add(fx, fy, 10, .8, z + 5, 5, iron, true); add(fx, fy - 4, 10, .5, z + 5, .5, iron); add(fx, fy - 4, .5, 4, z + 5, .5, iron); add(fx + 9.5, fy - 4, .5, 4, z + 5, .5, iron)
        if (j < rows - 1) for (let step = 0; step < 6; step++) add(fx + 1 + step * 1.3, fy + 1.4 + step * 2, 2, .6, z + 4, 2.4, iron)
      }
    }
    // the shop: a fascia and its sign, the display window in panes over a sill, the door, an awning over every other one
    const y = footY - SHOP, sign = SIGNS[(k + (x < 0 ? 0 : 2)) % SIGNS.length]
    const doorX = door ?? x + w - 12, left = doorX - x > w / 2, sx = left ? x + 5 : doorX + 11, sw = left ? doorX - 4 - sx : x + w - 5 - sx
    on(x + 1, y, w - 2, 4, z, frame); add(x + 6, y + 1, Math.min(24, w - 14), 2, z + 1, 1, night ? mix(sign, '#ffffff', .3) : sign)
    if (sw > 8) {
      on(sx, y + 5, sw, SHOP - 7, z, c.shop); on(sx, y + 5, sw, 1, z + .1, c.shopHi)
      for (let dx = 9; dx < sw - 2; dx += 9) on(sx + dx, y + 5, 1, SHOP - 7, z + .1, frame)
      add(sx - 1, y + SHOP - 2, sw + 2, 1, z + 1, 1, mix(wall, '#ffffff', .2))
      if (k % 2 === 0) for (let dx = -1; dx < sw + 1; dx++) {
        const stripe = ((dx + 1) % 4 < 2) ? (night ? mix(sign, '#000000', .35) : sign) : c.canvas
        add(sx + dx, y + 4, 1, 2, z + 7, 7, stripe, true)
        if (dx % 2 === 0) add(sx + dx, y + 6, 1, 1, z + 7, 1, stripe)
      }
    }
    on(doorX, y + 4, 7, SHOP - 4, z, frame); on(doorX + 1, y + 6, 5, SHOP - 6, z + .1, mix(c.shop, '#000000', night ? .45 : .2)); on(doorX + 1, y + 5, 5, 1, z + .1, c.shopHi)
    add(doorX - 1, footY - 1, 9, 1, z + 2, 2, mix(g.walk, '#ffffff', .12))
    on(x + 1, footY - 1, w - 2, 1, z, mix(wall, '#000000', .4))
  }
  // from the office outward: the walkers of the drawing come out of the first shop's door on each side
  for (const side of [-1, 1]) {
    const r = rng(side < 0 ? 31 : 47)
    let edge = side < 0 ? 6 : W - 6
    for (let k = 0; side < 0 ? edge > X0 + 30 : edge < X1 - 30; k++) {
      const w = k === 0 ? 96 + Math.floor(r() * 14) : 58 + Math.floor(r() * 46)
      const h = Math.round(k === 0 ? 118 + r() * 20 : k % 2 ? 150 + r() * 70 : 84 + r() * 40)
      const x = side < 0 ? edge - w : edge
      neighbour({ x, w, h, z: D + (k % 3 === 1 ? -5 : k % 3 === 2 ? 2 : 0), depth: 40 + Math.floor(r() * 22), k, r, door: k === 0 ? (side < 0 ? -27 : W + 3) : null, party: k === 0 })
      edge += side * w
    }
  }

  // ---------------------------------------------------------------- the skylines behind
  function tower({ x, w, h, z, tone, lit, t = 26 }) {
    const top = footY - h, wall = far.near[tone % far.near.length], r = rng(Math.floor(x * 7 + h))
    add(x, top, w, h, z, t, wall); on(x, top, 1, h, z, far.edge); on(x, top, w, 1, z, far.cope)
    if (h > 150 && w > 26) { add(x + 4, top - 6, w - 8, 6, z - 2, t - 4, wall); on(x + 4, top - 6, w - 8, 1, z - 2, far.cope); if (r() < .5) { add(x + (w >> 1), top - 18, 1, 12, z - 8, 1, far.propHi); add(x + (w >> 1), top - 19, 1, 1, z - 8, 1, far.beacon) } }
    const [ww, wh, stepX, stepY] = WIN[Math.floor(r() * WIN.length)]
    for (let y = top + 6; y < footY - 40; y += stepY) for (let wx = x + 3; wx < x + w - ww - 1; wx += stepX) {
      if (lit) { if (r() < .13) on(wx, y, ww, wh, z, pick(r, far.lit)) } else if (r() < .2) on(wx, y, ww, wh, z, far.win)
    }
  }
  const back = rng(5)
  for (let x = X0 - 20; x < X1 + 20;) { const w = 44 + Math.floor(back() * 58), h = 150 + Math.floor(back() * 190); tower({ x, w, h, z: -34 - Math.floor(back() * 26), tone: Math.floor(back() * 3), lit: night }); x += w + Math.floor(back() * 10) }
  // the far one lighter (the glow behind it), slimmer, a few of its windows lit
  for (let x = X0 - 60; x < X1 + 60;) {
    const w = 24 + Math.floor(back() * 44), h = 190 + Math.floor(back() * 150), top = footY - h, col = far.far[Math.floor(back() * 2)]
    add(x, top, w, h, -120, 12, col); on(x, top, w, 1, -120, far.farEdge); on(x, top, 1, h, -120, far.farEdge)
    if (back() < .4) add(x + 3, top - 5, w - 6, 5, -122, 8, col)
    if (night) for (let i = 0; i < 5; i++) on(x + 2 + Math.floor(back() * Math.max(1, w - 5)), top + 6 + Math.floor(back() * 110), 1, 2, -120, pick(back, far.lit))
    x += w + 6 + Math.floor(back() * 34)
  }

  // ---------------------------------------------------------------- the commits line's two entrances
  // at the office's corners, open towards it: who walks off the drawing's edge goes down into the metro
  for (const side of [-1, 1]) {
    const x = side < 0 ? -30 : W + 1, far = side < 0 ? x : x + 28, steel = night ? '#2a3038' : '#59616c', glass = night ? '#1c2a3a' : '#9cc3dc'
    add(x, footY - 19, 29, 19, curbZ - 1, 1, steel, true)                              // the wall to the street
    on(x + 2, footY - 16, 25, 9, curbZ - 1, glass); for (const dx of [10, 19]) on(x + dx, footY - 16, 1, 9, curbZ - .8, steel)
    add(far, footY - 19, 1, 19, curbZ - 1, STREET.walk - 2, steel, true)                // its far end
    add(x - 1, footY - 21, 31, 2, curbZ, STREET.walk, mix(steel, '#ffffff', .12), true) // the roof
    on(x - 1, footY - 21, 31, 1, curbZ, mix(steel, '#ffffff', .3))
    add(x, footY - .4, 29, .4, curbZ - 2, STREET.walk - 4, '#0e0d0c')                   // the stairwell, dark
    // the line's roundel over the roof
    const rx = x + 11
    add(rx + 3, footY - 26, 1, 5, curbZ - 6, 1, steel); add(rx, footY - 33, 7, 7, curbZ - 5.5, 1, '#c0392b', true); on(rx + 1, footY - 32, 5, 5, curbZ - 5.5, '#f3ead0'); on(rx - 1, footY - 30.5, 9, 2, curbZ - 5.3, '#16203e')
    if (night) on(x + 3, footY - 18.5, 23, 1, curbZ - .7, '#ffe9b8')
  }

  // ---------------------------------------------------------------- the street's furniture
  const tree = (x, z, r) => {
    const top = footY - 22 - Math.floor(r() * 5)
    add(x, footY - 10, 2, 10, z, 2, g.trunk, true)
    add(x - 5, top + 3, 12, 8, z + 5, 12, g.leaf[0], true); add(x - 3, top, 8, 4, z + 3, 8, g.leaf[1], true); add(x - 7, top + 6, 3, 4, z + 3, 6, g.leaf[2], true); add(x + 6, top + 5, 3, 4, z + 2, 6, g.leaf[2], true)
    on(x - 3, top + 4, 3, 2, z + 5, g.leaf[1]); on(x + 2, top + 7, 3, 2, z + 5, g.leaf[2])
  }
  const lamp = x => {
    const z = curbZ - 2
    add(x, footY - 26, 1, 26, z, 1, g.pole, true); add(x - 1, footY - 2, 3, 2, z + 1, 3, g.pole); add(x - 3, footY - 26, 4, 1, z, 1, g.pole)
    add(x - 4, footY - 26, 3, 3, z + 1, 3, g.lamp); add(x - 5, footY - 27, 5, 1, z + 2, 5, g.pole)
    // its light on the sidewalk, in flat bands
    if (g.pool) { add(x - 12, footY - .15, 20, .15, curbZ - 1, STREET.walk - 2, g.pool); add(x - 7, footY - .25, 10, .1, curbZ - 3, STREET.walk - 6, mix(g.pool, g.lamp, .22)) }
  }
  const props = rng(11)
  for (const x of [-250, -168, -76, W + 70, W + 162, W + 256, W + 340, -330]) tree(x + Math.floor(props() * 8), D + 5 + Math.floor(props() * 4), props)
  for (const x of [-208, -112, -18, W + 22, W + 118, W + 214, W + 310, -304]) lamp(x)
  for (const x of [-140, W + 96]) { add(x, footY - 6, 3, 6, D + 6, 3, '#b8513a', true); add(x - 1, footY - 4, 5, 1, D + 6.5, 4, '#8a3b2a') }
  for (const x of [-190, W + 236]) { add(x, footY - 7, 14, 1, D + 6, 5, g.trunk, true); add(x, footY - 4, 14, 1, D + 7, 6, mix(g.trunk, '#ffffff', .15), true); for (const dx of [1, 12]) add(x + dx, footY - 3, 1, 3, D + 6, 4, g.pole) }

  // ---------------------------------------------------------------- the cast, taking it easy round the block
  /** A roof to hang out on: a string of lights between two poles, a parasol over a table, three of the cast. */
  function rooftop(b, top, r) {
    const zc = b.z - 14, bulbs = ['#f6d860', '#e08fc0', '#7fd6e8', '#b5d67f', '#e07a61']
    for (const px of [b.x + 5, b.x + b.w - 6]) add(px, top - 15, 1, 15, zc + 8, 1, far.propDk, true)
    add(b.x + 5, top - 15, b.w - 11, .4, zc + 8, .4, far.propDk)
    for (let i = 0; i * 6 < b.w - 16; i++) add(b.x + 9 + i * 6, top - 14.4 + (i % 2) * .8, 1.4, 1.6, zc + 8.4, 1.4, night ? bulbs[i % bulbs.length] : mix(bulbs[i % bulbs.length], '#ffffff', .25))
    const tx = b.x + Math.round(b.w * .68)
    add(tx, top - 12, 1, 12, zc, 1, far.propHi); add(tx - 7, top - 13.5, 15, 1.5, zc + 7, 15, SIGNS[r() < .5 ? 0 : 1], true); add(tx - 5, top - 14.5, 11, 1, zc + 5, 11, c.canvas)
    add(tx - 5, top - 5, 11, 1, zc + 5, 9, g.trunk, true); add(tx, top - 4, 1, 4, zc, 1, far.propDk); add(tx - 3, top - 7, 2, 2, zc + 3, 2, '#e9e6ff'); add(tx + 2, top - 6.5, 2, 1.5, zc + 2, 2, '#e07a61')
    chill(crew(Math.floor(r() * 6)), b.x + Math.round(b.w * .24), top, zc + 2, { every: 3 })
    chill(crew(Math.floor(r() * 6)), tx - 16, top, zc - 4)
    // one sat on the parapet, its legs over the street
    chill(crew(Math.floor(r() * 6)), b.x + 14, top - 1, b.z + 4.5, { kind: 'mini', depth: 4, every: 6 })
  }
  // on the benches of the far sidewalk, and walking their beat past the shops
  chill(crew(1), -183, footY - 4, D + 8, { legs: false })
  chill(crew(3), W + 243, footY - 4, D + 8, { legs: false, every: 5 })
  pace(crew(4), -168, -70, D + 12)
  pace(crew(0), W + 62, W + 176, D + 11, 8)
  pace(crew(5), -420, -250, D + 11, 11)
  pace(crew(2), W + 270, W + 430, D + 12, 10)
  // balloons for sale under the tree
  chill(crew(2), -96, footY, D + 10, { every: 5 })
  ;['#e07a61', '#f6d860', '#7fd6e8'].forEach((col, i) => { add(-108 + i * 4, footY - 27 - (i % 2) * 4, 3, 4, D + 9 - i, 3, col, true); add(-106.7 + i * 4, footY - 23 - (i % 2) * 4, .35, 13 + (i % 2) * 4, D + 8 - i, .35, '#d8d2c4') })
  // the coffee cart on the near sidewalk: its striped canopy, who runs it, who waits
  {
    const x = -92, z = nearZ + 18, wood = '#8b6a45', stripe = ['#b8513a', c.canvas]
    add(x, footY - 9, 24, 7, z, 10, wood, true); add(x - 1, footY - 10, 26, 1, z + 1, 12, mix(wood, '#ffffff', .2), true)
    for (const dx of [2, 18]) add(x + dx, footY - 2.5, 4, 2.5, z + .5, 1.5, '#1d1b19')
    for (const dx of [0, 23]) add(x + dx, footY - 24, 1, 15, z - 1, 1, g.pole)
    for (let i = 0; i < 13; i++) add(x - 1 + i * 2, footY - 26, 2, 2, z + 3, 14, stripe[i % 2], true)
    for (let i = 0; i < 13; i += 2) add(x - 1 + i * 2, footY - 24, 2, 1, z + 3, 1, stripe[0])
    add(x + 4, footY - 13, 3, 3, z - 2, 3, '#d8d2c4'); add(x + 9, footY - 12, 2, 2, z - 2, 2, '#e07a61'); add(x + 13, footY - 12, 2, 2, z - 2, 2, '#f6d860')
    if (night) add(x + 11, footY - 23.6, 2, 1, z - 3, 2, '#ffe9b8')
    chill(crew(0), x - 12, footY, z - 3)
    chill(crew(1), x + 37, footY, z - 2, { every: 5 }); chill(crew(4), x + 57, footY, z - 6, { every: 3 })
  }
  // on the edge of the cut, legs dangling over the earth; a third stands watching the basement
  chill(crew(3), W + 44, footY + 2, proud + 1.3, { every: 6 })
  chill(crew(5), W + 68, footY + 2, proud + 1.3, { every: 4 })
  chill(crew(2), W + 108, footY, proud - 9, { every: 5 })
  chill(crew(5), -10, footY + 2, proud + 1.3, { kind: 'mini', depth: 4, every: 5 })

  /** A car's boxes about its own origin (its tail's ground corner; it drives towards +x). */
  const car = (color, lights) => {
    const out = [], put = (x, y, w, h, z, t, col) => out.push({ x, y, w, h, z, t, c: int(col), cast: true })
    const body = int(color), dark = mix(body, '#000000', .3), glass = night ? '#1a2238' : '#9cc3dc'
    put(0, -6, 26, 4, 0, 12, body); put(1, -2, 24, 1, 0, 12, dark)
    put(6, -10, 13, 4, -1, 10, mix(body, '#ffffff', .08)); put(7, -9, 4, 3, -.7, .3, glass); put(12, -9, 6, 3, -.7, .3, glass)
    put(18.7, -9, .3, 3, -2, 8, glass); put(6, -9, .3, 3, -2, 8, glass)
    for (const x of [3, 18]) { put(x, -2, 5, 2, .6, 2, '#141210'); put(x, -2, 5, 2, -10, 2, '#141210') }
    put(25.7, -5, .3, 2, -1, 3, lights ? '#fff3c0' : '#d8d2c4'); put(25.7, -5, .3, 2, -8, 3, lights ? '#fff3c0' : '#d8d2c4')
    put(0, -5, .3, 2, -1, 2, '#c0392b'); put(0, -5, .3, 2, -9, 2, '#c0392b')
    return out
  }
  const drive = rng(3)
  // parked on the far side, driving both ways
  for (const x of [-232, -96, W + 132, W + 300]) for (const b of car(CARS[Math.floor(drive() * CARS.length)], false)) boxes.push({ ...b, x: b.x + x, y: b.y + footY + 1, z: b.z + curbZ + 13 })
  for (let i = 0; i < 4; i++) {
    const dir = i % 2 ? -1 : 1
    movers.push({ kind: 'drive', boxes: car(CARS[(i * 2 + 1) % CARS.length], night), x: 0, y: footY + 1, z: dir > 0 ? roadZ - 2 : curbZ + 27, dir, from: X0 - 40, to: X1 + 40, speed: 26 + Math.floor(drive() * 16), phase: drive() })
  }
  return { boxes, movers, cut, front, x0: X0, x1: X1, bottom }
}
