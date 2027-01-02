// PURE: the Agent Recap's stage, a buffer of 240 × 300 pixels it paints a frame at a time: rects, the office's sprites
// (lib/recap-atlas.mjs), lettering (lib/recap-type.mjs), light, sky, reflections, and the cast posed joint by joint.
// Everything lands on whole pixels of one size. A buffer rather than a 2D canvas: light can add up as light does, a wet
// street can mirror what is above it, and any frame can be painted, and checked, without a browser. The page only copies
// it to a canvas (lib/recap-page.mjs). Nothing here keeps time: a scene paints what it looks like at second `t`.
import { enlarge, fitTo, glyph, letters, FACES, maskOf, widthOf } from './recap-type.mjs'

export const W = 240
export const H = 300

// ---------------------------------------------------------------- numbers

export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v)
/** How far `t` is from `a` to `b`, 0 before and 1 after. */
export const span = (t, a, b) => clamp((t - a) / (b - a))
export const lerp = (a, b, k) => a + (b - a) * k
export const ease = {
  in: (k) => k * k * k,
  out: (k) => 1 - (1 - k) ** 3,
  both: (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2),
  // past the end and back
  back: (k) => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2,
  bounce: (k) => {
    if (k < 1 / 2.75) return 7.5625 * k * k
    if (k < 2 / 2.75) return 7.5625 * (k -= 1.5 / 2.75) * k + 0.75
    if (k < 2.5 / 2.75) return 7.5625 * (k -= 2.25 / 2.75) * k + 0.9375
    return 7.5625 * (k -= 2.625 / 2.75) * k + 0.984375
  },
}
/** A number in [0, 1) that is always the same for the same seeds. */
export function rnd(a, b = 0) {
  let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

// ---------------------------------------------------------------- colors, held as the buffer holds them: 0xAABBGGRR

const inks = new Map()
/** '#rgb' or '#rrggbb' (or a color already read) as a pixel. */
export function ink(c) {
  if (typeof c === 'number') return c
  let v = inks.get(c)
  if (v === undefined) {
    const h = c.length === 4 ? c.replace(/[^#]/g, (d) => d + d) : c
    const n = parseInt(h.slice(1, 7), 16)
    v = (0xff000000 | (n & 0xff) << 16 | (n & 0xff00) | n >>> 16) >>> 0
    inks.set(c, v)
  }
  return v
}
/** From one color to another. */
export function mix(a, b, k) {
  a = ink(a); b = ink(b)
  const f = Math.round(clamp(k) * 256)
  return over(a, b, f)
}
// b over a, `f` of 256 (in whole numbers of 32 bits, which is what a slow core is quickest at)
function over(a, b, f) {
  const i = 256 - f
  return (0xff000000 | (Math.imul(b & 0xff00ff, f) + Math.imul(a & 0xff00ff, i)) >>> 8 & 0xff00ff | (Math.imul(b & 0xff00, f) + Math.imul(a & 0xff00, i)) >>> 8 & 0xff00) >>> 0
}
// light on a pixel: what is left to full brightness, lit by `f` of 256 of the color, so lights add up without burning out
function lit(a, b, f) {
  const r = a & 255, g = a >>> 8 & 255, u = a >>> 16 & 255
  return (0xff000000 | (u + ((255 - u) * (b >>> 16 & 255) * f >> 16)) << 16 | (g + ((255 - g) * (b >>> 8 & 255) * f >> 16)) << 8 | r + ((255 - r) * (b & 255) * f >> 16)) >>> 0
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16)
const PLAIN = {}
const cuts = [] // shape()'s own, row after row

// ---------------------------------------------------------------- the buffer

/**
 * A sheet of pixels to paint on, transparent until painted: the stage itself, or a sprite in the making (it has a
 * sprite's x, y, w, h and px). `ox`, `oy` move everything painted next (at()), `clip` holds it inside a box.
 */
export class Sheet {
  constructor(w = W, h = H) {
    this.w = w
    this.h = h
    this.x = 0
    this.y = 0
    this.px = new Uint32Array(w * h)
    this.ox = 0
    this.oy = 0
    this.box = [0, 0, w, h]
  }

  /** Paints with everything moved by (x, y). */
  at(x, y, paint) {
    const { ox, oy } = this
    this.ox += Math.round(x)
    this.oy += Math.round(y)
    paint(this)
    this.ox = ox
    this.oy = oy
  }

  /** Paints only inside a box. */
  inside(x, y, w, h, paint) {
    const was = this.box
    const l = Math.round(x) + this.ox, t = Math.round(y) + this.oy
    this.box = [Math.max(was[0], l), Math.max(was[1], t), Math.min(was[2], l + Math.round(w)), Math.min(was[3], t + Math.round(h))]
    if (this.box[2] > this.box[0] && this.box[3] > this.box[1]) paint(this)
    this.box = was
  }

  fill(c) { this.px.fill(ink(c)) }

  // one pixel already placed on the sheet: `mode` 1 adds light
  put(i, c, f, mode) {
    const d = this.px[i]
    if (d >>> 24 === 255) this.px[i] = mode ? lit(d, c, f) : f >= 256 ? c : over(d, c, f)
    else if (f >= 256 || d === 0) this.px[i] = ((c & 0xffffff) | Math.min(255, f) << 24) >>> 0
    else {
      const a = f / 256, b = (d >>> 24) / 255, all = a + b * (1 - a)
      this.px[i] = ((over(d, c, Math.round(a / all * 256)) & 0xffffff) | Math.round(all * 255) << 24) >>> 0
    }
  }

  rect(x, y, w, h, c, a = 1, mode = 0) {
    // (called ten thousand times a picture, most of them for a letter's row)
    const { box, px, w: row } = this
    x = Math.round(x) + this.ox; y = Math.round(y) + this.oy
    const x0 = x > box[0] ? x : box[0], y0 = y > box[1] ? y : box[1], x1 = Math.min(box[2], x + Math.round(w)), y1 = Math.min(box[3], y + Math.round(h))
    if (!(x1 > x0 && y1 > y0 && a > 0)) return
    if (typeof c !== 'number') c = ink(c)
    const f = Math.round(a * 256), wide = x1 - x0
    if (f >= 256 && !mode) {
      for (let j = y0; j < y1; j++) { const from = j * row + x0; if (wide > 12) px.fill(c, from, from + wide); else for (let i = from; i < from + wide; i++) px[i] = c }
      return
    }
    // put(), written out for what is painted already: half of a scene's time goes here
    const cr = (c & 255) * f, cg = (c >>> 8 & 255) * f, cb = (c >>> 16 & 255) * f, rb = Math.imul(c & 0xff00ff, f), gg = Math.imul(c & 0xff00, f), left = 256 - f
    for (let j = y0; j < y1; j++) for (let i = j * row + x0, e = i + wide; i < e; i++) {
      const d = px[i] | 0
      if (d >>> 24 !== 255) this.put(i, c, f, mode)
      else if (mode) {
        const r = d & 255, g = d >>> 8 & 255, u = d >>> 16 & 255
        px[i] = 0xff000000 | u + ((255 - u) * cb >> 16) << 16 | g + ((255 - g) * cg >> 16) << 8 | r + ((255 - r) * cr >> 16)
      } else px[i] = 0xff000000 | (Math.imul(d & 0xff00ff, left) + rb | 0) >>> 8 & 0xff00ff | (Math.imul(d & 0xff00, left) + gg | 0) >>> 8 & 0xff00
    }
  }

  dot(x, y, c, a = 1, mode = 0) { this.rect(x, y, 1, 1, c, a, mode) }

  /** Light on a box. */
  shine(x, y, w, h, c, a) { this.rect(x, y, w, h, c, a, 1) }

  line(x0, y0, x1, y1, c, a = 1, mode = 0) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1)
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0)
    for (let e = dx + dy; ;) {
      this.rect(x0, y0, 1, 1, c, a, mode)
      if (x0 === x1 && y0 === y1) return
      const e2 = 2 * e
      if (e2 >= dy) { e += dy; x0 += sx }
      if (e2 <= dx) { e += dx; y0 += sy }
    }
  }

  /** A disc, in whole rows; `squash` flattens it. */
  disc(cx, cy, r, c, a = 1, mode = 0, squash = 1) {
    for (let y = Math.floor(cy - r * squash); y <= cy + r * squash; y++) {
      const dy = (y + 0.5 - cy) / squash
      if (Math.abs(dy) > r) continue
      const half = Math.sqrt(r * r - dy * dy)
      const l = Math.ceil(cx - half - 0.5), e = Math.floor(cx + half - 0.5)
      if (e >= l) this.rect(l, y, e - l + 1, 1, c, a, mode)
    }
  }

  /** The light around a lamp: flat steps of light, the widest first. */
  glow(cx, cy, r, c, a = 0.3, squash = 1, steps = 3) {
    for (let i = steps; i > 0; i--) this.disc(cx, cy, r * i / steps, c, a / steps * (1 + (steps - i) * 0.35), 1, squash)
  }

  /** Any flat shape, by the pixels whose middle is inside it. */
  shape(pts, c, a = 1, mode = 0) {
    let y0 = Infinity, y1 = -Infinity
    for (const p of pts) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]) }
    y0 = Math.max(y0, this.box[1] - this.oy); y1 = Math.min(y1, this.box[3] - this.oy)
    for (let y = Math.ceil(y0 - 0.5); y + 0.5 < y1; y++) {
      // where the row cuts its sides, from left to right
      let n = 0
      for (let i = 0, p = pts[pts.length - 1]; i < pts.length; i++) {
        const q = pts[i], ay = p[1], by = q[1]
        if ((ay <= y + 0.5) !== (by <= y + 0.5)) { const cut = p[0] + (y + 0.5 - ay) / (by - ay) * (q[0] - p[0]); let k = n++; while (k > 0 && cuts[k - 1] > cut) { cuts[k] = cuts[k - 1]; k-- } cuts[k] = cut }
        p = q
      }
      for (let i = 0; i + 1 < n; i += 2) {
        const l = Math.ceil(cuts[i] - 0.5), e = Math.ceil(cuts[i + 1] - 0.5)
        if (e > l) this.rect(l, y, e - l, 1, c, a, mode)
      }
    }
  }

  /** A spotlight's beam from (x, y) at `angle` (0 straight down, in radians): a bright core in a wider one, thinning out in even steps. */
  beam(x, y, angle, length, c, a = 0.2, spread = 0.16, from = 2) {
    const s = Math.sin(angle), k = Math.cos(angle), steps = 8
    for (const [wide, much] of [[1, 0.62], [0.45, 0.5]]) {
      const half = (d) => (from * (0.4 + 0.6 * wide)) + d * spread * wide * 0.92
      for (let i = 0; i < steps; i++) {
        const d0 = length * i / steps, d1 = length * (i + 1) / steps, h0 = half(d0), h1 = half(d1)
        this.shape([[x + s * d0 - k * h0, y + k * d0 + s * h0], [x + s * d0 + k * h0, y + k * d0 - s * h0], [x + s * d1 + k * h1, y + k * d1 - s * h1], [x + s * d1 - k * h1, y + k * d1 + s * h1]], c, a * much * (1 - (i + 0.35) / steps), 1)
      }
    }
  }

  /**
   * A sprite at (x, y). `flip`: mirrored in a box that wide; `a`: how solid; `tint`, `by`: toward a color; `mode` 1:
   * as light; `solid`: all of one color.
   */
  put2(s, x, y, o = PLAIN) {
    if (!s) return
    const { flip = 0, a = 1, tint = null, by = 0.5, mode = 0, solid = null } = o
    x = Math.round(x) + this.ox + (flip ? flip - s.x - s.w : s.x); y = Math.round(y) + this.oy + s.y
    const [l, t, r, b] = this.box
    const x0 = Math.max(l, x), y0 = Math.max(t, y), x1 = Math.min(r, x + s.w), y1 = Math.min(b, y + s.h)
    if (x1 <= x0 || y1 <= y0 || a <= 0) return
    const f = Math.round(a * 256), wash = tint === null ? 0 : ink(tint), wf = Math.round(by * 256), one = solid === null ? 0 : ink(solid)
    const { px } = this, from = s.px, step = flip ? -1 : 1, isSolid = f >= 256 && !mode, isOwn = solid === null && tint === null
    for (let j = y0; j < y1; j++) {
      let at = (j - y) * s.w + (flip ? s.w - 1 - (x0 - x) : x0 - x)
      for (let to = j * this.w + x0, e = to + x1 - x0; to < e; to++, at += step) {
        let c = from[at] | 0
        if (!c) continue
        const op = c >>> 24
        if (isOwn && isSolid && op === 255) { px[to] = c; continue }
        if (!op) continue
        if (solid !== null) c = one
        else if (tint !== null) c = over(c, wash, wf)
        if (op === 255 && isSolid) px[to] = c | 0xff000000
        else this.put(to, (c | 0xff000000) >>> 0, op === 255 ? f : Math.round((op + (op >> 7)) * f / 256), mode)
      }
    }
  }

  /** A slant of light over a sprite at (x, y), `at` pixels along it: its pale pixels catch it, its dark ones do not. */
  glint(s, x, y, at, wide = 5) {
    x = Math.round(x) + this.ox + s.x; y = Math.round(y) + this.oy + s.y
    const [l, t, r, b] = this.box
    for (let j = 0; j < s.h; j++) {
      const from = Math.round(at - j * 0.6)
      if (y + j < t || y + j >= b) continue
      for (let i = Math.max(0, from, l - x); i < Math.min(s.w, from + wide, r - x); i++) {
        const c = s.px[j * s.w + i]
        if (c >>> 24 === 255 && (c & 255) + (c >> 8 & 255) > 330) this.px[(y + j) * this.w + x + i] = over(c, 0xffffffff, 190)
      }
    }
  }

  /** A sprite over and over across a box, its corner at the box's (or `dx`, `dy` further in). */
  tile(s, x, y, w, h, o = PLAIN, dx = 0, dy = 0) {
    if (!s) return
    this.inside(x, y, w, h, () => {
      const sx = ((dx % s.w) + s.w) % s.w, sy = ((dy % s.h) + s.h) % s.h
      for (let j = -sy; j < h; j += s.h) for (let i = -sx; i < w; i += s.w) this.put2(s, x + i, y + j, o)
    })
  }

  /** Cloth or paper in the air: a sprite whose every row `j` is moved by `bend(j)` pixels and lit, or shaded, by `light(j)`. */
  sway(s, x, y, bend, light = null) {
    for (let j = 0; j < s.h; j++) {
      const dx = Math.round(x) + this.ox + Math.round(bend(j)), to = Math.round(y) + this.oy + j
      if (to < this.box[1] || to >= this.box[3]) continue
      const k = light ? light(j) : 0, f = Math.round(Math.abs(k) * 256), shade = k > 0 ? 0xffffffff : 0xff301018
      for (let i = Math.max(0, this.box[0] - dx), e = Math.min(s.w, this.box[2] - dx); i < e; i++) {
        const c = s.px[j * s.w + i]
        if (c >>> 24) this.px[to * this.w + dx + i] = f ? over(c, shade, f) : c
      }
    }
  }

  /** Rows of characters as pixels, each character's color in `legend` ('.' and ' ' are empty). */
  rows(rows, legend, x, y, o = PLAIN) { this.put2(pixels(rows, legend), x, y, o) }

  /**
   * The sky: a gradient down a box in bands, their seams dithered as a painter of few colors blends them. `stops` are
   * [how far down (0..1), color].
   */
  sky(stops, y0 = 0, y1 = this.h, bands = 18, x = 0, w = this.w) {
    const ramp = Array.from({ length: bands + 1 }, (_, i) => rampAt(stops, i / bands))
    const [l, t, r, b] = this.box
    const left = Math.max(l, x + this.ox), right = Math.min(r, x + w + this.ox)
    for (let y = Math.max(t, Math.round(y0) + this.oy), end = Math.min(b, Math.round(y1) + this.oy); y < end; y++) {
      const v = (y - this.oy - y0) / (y1 - y0) * bands
      const n = Math.floor(v), k = (v - n - 0.5) * 2.6 + 0.5
      const from = ramp[n], to = ramp[Math.min(bands, n + 1)]
      if (k <= 0 || k >= 1) { this.px.fill(k <= 0 ? from : to, y * this.w + left, y * this.w + right); continue }
      for (let i = left; i < right; i++) this.px[y * this.w + i] = k > BAYER[(y & 3) * 4 + (i & 3)] ? to : from
    }
  }

  /** What stands above row `y`, mirrored in the `h` rows under it, broken by ripples and sunk in `c`. */
  mirror(y, h, t, c, { a = 0.5, wave = 2, squash = 1 } = {}) {
    y += this.oy
    const [l, top, r, bottom] = this.box
    const deep = ink(c)
    for (let j = 0; j < h; j++) {
      const from = y - 1 - Math.round(j * squash), to = y + j
      if (from < 0 || to >= bottom || to < top) continue
      const shift = Math.round((Math.sin(j * 0.52 + t * 2.2) * 0.7 + Math.sin(j * 0.21 - t * 1.4) * 0.6) * wave * (0.25 + j / h))
      const f = Math.round(256 * clamp(1 - a * (1 - 0.45 * j / h)))
      for (let i = l; i < r; i++) {
        const q = i + shift
        this.px[to * this.w + i] = over(this.px[from * this.w + (q < 0 ? 0 : q >= this.w ? this.w - 1 : q)], deep, f)
      }
    }
  }

  // ---- lettering

  /**
   * Words at (x, y), the top of their capitals. `face` tiny, text or bold; `align` left, center or right of x; `max`:
   * cut short with an ellipsis past that width; `shadow`: a color a pixel under; `edge`: a color all around. Returns
   * the width.
   */
  say(s, x, y, { face = 'text', c = '#fff4dc', align = 'left', max = 0, gap = 0, shadow = null, edge = null, a = 1 } = {}) {
    const words = max ? fitTo(face, s, max, gap) : String(s)
    const w = widthOf(face, words, gap)
    x = Math.round(align === 'right' ? x - w : align === 'center' ? x - w / 2 : x)
    y = Math.round(y)
    const f = FACES[face]
    const said = letters(words)
    const lay = (dx, dy, painted) => {
      const color = ink(painted)
      let at = x + dx
      for (const ch of said) {
        if (ch === ' ') { at += f.space + f.gap + gap; continue }
        const g = glyph(face, ch)
        const rows = (list, left, top) => list.forEach((row, j) => {
          for (let i = 0; i < row.length;) {
            let n = 1
            while (row[i + n] === row[i] + n) n++
            this.rect(left + row[i], top + j, n, 1, color, a)
            i += n
          }
        })
        rows(g.rows, at, y + dy)
        if (g.over) rows(g.over.rows, at + ((g.w - g.over.w) >> 1), y + dy - 1 - g.over.rows.length)
        at += g.w + f.gap + gap
      }
    }
    if (edge) for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) lay(dx, dy, edge)
    if (shadow) lay(0, 1, shadow)
    lay(0, 0, c)
    return w
  }
}

// a color along a gradient's stops
export function rampAt(stops, k) {
  let i = 1
  while (i < stops.length - 1 && k > stops[i][0]) i++
  const [a, from] = stops[i - 1], [b, to] = stops[i]
  return mix(from, to, b > a ? (k - a) / (b - a) : 1)
}

// ---------------------------------------------------------------- sprites

const made = new Map()
/** Rows of characters → a sprite, made once. */
export function pixels(rows, legend, x = 0, y = 0) {
  let own = made.get(rows)
  if (!own) made.set(rows, own = new Map())
  let s = own.get(legend)
  if (!s) {
    const w = Math.max(...rows.map((r) => r.length))
    s = { x, y, w, h: rows.length, px: new Uint32Array(w * rows.length) }
    rows.forEach((r, j) => { for (let i = 0; i < r.length; i++) if (legend[r[i]]) s.px[j * w + i] = ink(legend[r[i]]) })
    own.set(legend, s)
  }
  return s
}

/** The atlas's sprites unpacked: name → { x, y, w, h, px }. */
export function unpack(atlas) {
  const palette = atlas.palette.map((c) => {
    const n = parseInt(c, 16)
    return ((n & 0xff) << 24 | (n & 0xff00) << 8 | n >>> 8 & 0xff00 | n >>> 24) >>> 0
  })
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!$%()*+,-./:;=?@[]^_{|}~']
  const index = Object.fromEntries(letters.map((c, i) => [c, i]))
  const sprites = {}
  for (const [name, [x, y, w, h, own, runs]] of Object.entries(atlas.sprites)) {
    const px = new Uint32Array(w * h)
    let at = 0
    for (const [, c, n] of runs.matchAll(/(\D)(\d*)/g)) {
      const end = at + (n ? Number(n) : 1)
      px.fill(palette[own[index[c]]] ?? 0, at, end)
      at = end
    }
    sprites[name] = { x, y, w, h, px }
  }
  return sprites
}

// ---------------------------------------------------------------- big letters: arcade, neon, bulbs

const signs = new Map()
const keep = (key, make) => { let s = signs.get(key); if (!s) { if (signs.size > 240) signs.clear(); signs.set(key, s = make()) } return s }

// how far each pixel is from the mask, up to `far` (diagonals count as corners do on a pixel grid)
function reach({ w, h, on }, pad, far) {
  const W2 = w + 2 * pad, H2 = h + 2 * pad
  const d = new Float32Array(W2 * H2).fill(99)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on[y * w + x]) d[(y + pad) * W2 + x + pad] = 0
  const near = (i, j, v) => { if (d[j] + v < d[i]) d[i] = d[j] + v }
  for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
    const i = y * W2 + x
    if (x) near(i, i - 1, 1)
    if (y) { near(i, i - W2, 1); if (x) near(i, i - W2 - 1, 1.4); if (x < W2 - 1) near(i, i - W2 + 1, 1.4) }
  }
  for (let y = H2 - 1; y >= 0; y--) for (let x = W2 - 1; x >= 0; x--) {
    const i = y * W2 + x
    if (x < W2 - 1) near(i, i + 1, 1)
    if (y < H2 - 1) { near(i, i + W2, 1); if (x < W2 - 1) near(i, i + W2 + 1, 1.4); if (x) near(i, i + W2 - 1, 1.4) }
  }
  for (let i = 0; i < d.length; i++) if (d[i] > far) d[i] = 99
  return { w: W2, h: H2, d }
}

/**
 * Letters as an arcade cabinet paints them: `fill` their colors from the top of the letters down, a light along the top of
 * every stroke, `side` the thickness they have, `depth` rows of it, and a dark `edge` around the whole. `fill` of one color
 * is flat paint. A sprite whose origin is the top left of its capitals.
 */
export function arcade(s, { face = 'bold', size = 2, fill = ['#fffbe0', '#ffe27a', '#ffbf3f'], edge = '#140c26', side = null, depth = size, gap = 0 } = {}) {
  return keep(['arcade', s, face, size, fill, edge, side, depth, gap].join('|'), () => {
    const m = enlarge(maskOf(face, s, gap), size), pad = 2, { w, h } = m
    const sheet = new Sheet(w + 2 * pad, h + 2 * pad + depth)
    const cap = FACES[face].cap * size
    const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m.on[y * w + x]
    const solid = (x, y) => { for (let k = 0; k <= depth; k++) if (on(x, y - k)) return true; return false }
    const thick = side ?? mix(fill.at(-1), '#2a0d2e', 0.58)
    for (let y = -1; y <= h + depth; y++) for (let x = -1; x <= w; x++) {
      if (solid(x, y)) sheet.dot(x + pad, y + pad, thick)
      else if (edge && [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]].some(([a, b]) => solid(x + a, y + b))) sheet.dot(x + pad, y + pad, edge)
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue
      let c = ink(fill[Math.floor(clamp((y - m.top) / cap, 0, 0.999) * fill.length)])
      if (fill.length > 1 && !on(x, y - 1)) c = mix(c, '#ffffff', 0.6)
      sheet.dot(x + pad, y + pad, c)
    }
    sheet.x = -pad
    sheet.y = -pad - m.top
    sheet.wide = w
    return sheet
  })
}

/**
 * Letters in neon tubes: lit, a pale core in a colored glass with its light around it; off (`on` false), the dead glass.
 * Two sprites, the tube and its light (painted as light, so it lands on whatever is behind). A flickering sign alternates.
 */
export function neon(s, { face = 'tube', glass = '#ff5fa8', on = true, gap = 0 } = {}) {
  return keep(['neon', s, face, glass, on, gap].join('|'), () => {
    const m = maskOf(face, s, gap), pad = 6, r = reach(m, pad, 6)
    const tube = new Sheet(r.w, r.h), light = new Sheet(r.w, r.h)
    const core = mix(glass, '#ffffff', 0.86), rim = ink(glass), dead = mix(glass, '#1b1526', 0.62), shell = mix(glass, '#17121f', 0.86)
    for (let i = 0; i < r.d.length; i++) {
      const d = r.d[i]
      if (d < 0.5) tube.px[i] = on ? core : dead
      else if (d < 1.2) tube.px[i] = on ? rim : shell
      // the glow keeps low: what makes a letter readable is the dark left inside it
      else if (on && d < 6) light.px[i] = ((rim & 0xffffff) | Math.round(255 * (d < 2.3 ? 0.2 : d < 3.6 ? 0.13 : 0.06)) << 24) >>> 0
    }
    for (const x of [tube, light]) { x.x = -pad; x.y = -pad - m.top; x.wide = m.w }
    return { tube, light, wide: m.w, tall: FACES[face].cap }
  })
}
