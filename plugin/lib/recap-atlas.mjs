// The Agent Recap's art department: the office's own sprites (svg-kit's and its scenes'), flattened to pixels and packed
// as one small JSON the browser unpacks (lib/recap-stage.mjs). The recap paints into a pixel buffer rather than an SVG,
// so it can light, reflect and animate every pixel; baking the sprites here keeps its cast, its street and its rooms the
// ones every other drawing shows, with nothing redrawn. Nothing about the user is in it: the same atlas for everyone.
// Runs in Node (lib/dashboard.mjs loads it when a recap is first opened); no node:* imports.
import { AGENT_IDS, CAST } from './cast.mjs'
import { ARM, CLOUD_TINTS, SPRITES, SUN_TONES, brickRect, castPose, defsMarkup, use } from './svg-kit.mjs'
import './svg.mjs'
import { frontage } from './svg-live.mjs'

// ---------------------------------------------------------------- a sprite's markup → pixels

const TAG = /<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g
const ATTR = /([\w:-]+)="([^"]*)"/g

function parse(markup) {
  const root = { tag: 'g', attrs: {}, kids: [] }
  const stack = [root]
  for (const [, shut, tag, attrs, leaf] of markup.matchAll(TAG)) {
    if (shut) { stack.pop(); continue }
    const node = { tag, attrs: Object.fromEntries([...attrs.matchAll(ATTR)].map(([, k, v]) => [k, v])), kids: [] }
    stack.at(-1).kids.push(node)
    if (!leaf) stack.push(node)
  }
  return root
}

// a path's subpaths as lists of points (the kit draws with M, L, H, V and Z, absolute or relative)
function subpaths(d) {
  const out = []
  let x = 0, y = 0, pts = null
  for (const [, op, args] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const n = (args.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number)
    const rel = op === op.toLowerCase()
    const to = (nx, ny) => { x = nx; y = ny; pts.push([x, y]) }
    switch (op.toLowerCase()) {
      case 'm':
        x = (rel ? x : 0) + n[0]; y = (rel ? y : 0) + n[1]
        out.push(pts = [[x, y]])
        for (let i = 2; i < n.length; i += 2) to((rel ? x : 0) + n[i], (rel ? y : 0) + n[i + 1])
        break
      case 'l': for (let i = 0; i < n.length; i += 2) to((rel ? x : 0) + n[i], (rel ? y : 0) + n[i + 1]); break
      case 'h': for (const v of n) to((rel ? x : 0) + v, y); break
      case 'v': for (const v of n) to(x, (rel ? y : 0) + v); break
      case 'z': if (pts) { [x, y] = pts[0]; pts.shut = true; pts = [[x, y]]; pts.stub = true; out.push(pts) } break
      default: throw new Error(`Recap art cannot draw the path command ${op}`)
    }
  }
  return out.filter((p) => !p.stub || p.length > 1)
}

const SIZE = 400
const MID = 130
// the canvas a sprite is painted on, left clean after each (and a second for a pattern met while painting a sprite)
const canvases = [0, 1, 2].map(() => ({ grid: null, mask: null }))
let depth = 0

function rgb(hex) {
  const h = hex.slice(1)
  const s = h.length < 6 ? [...h].map((c) => c + c).join('') : h
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16))
}

/** Markup and the defs it uses → { x, y, w, h, px } (RGBA bytes), cropped to what it paints; null when it paints nothing. */
function flatten(ctx, markup) {
  const canvas = canvases[depth++]
  try { return paintOn(canvas, ctx, markup) } finally { depth-- }
}
function paintOn(canvas, ctx, markup) {
  const grid = canvas.grid ??= new Float32Array(SIZE * SIZE * 4)
  const mask = canvas.mask ??= new Uint8Array(SIZE * SIZE)
  const defs = new Map()
  const collect = (n) => { if (n.attrs.id) defs.set(n.attrs.id, n); n.kids.forEach(collect) }
  collect(parse(defsMarkup(ctx)))
  let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1

  function put(i, r, g, b, a) {
    const o = i * 4
    const under = grid[o + 3] * (1 - a)
    const all = a + under
    if (!all) return
    grid[o] = (r * a + grid[o] * under) / all
    grid[o + 1] = (g * a + grid[o + 1] * under) / all
    grid[o + 2] = (b * a + grid[o + 2] * under) / all
    grid[o + 3] = all
  }
  // paints the pixels marked in `mask` inside the box, once each however many subpaths cover them
  function flood(box, fill, alpha) {
    const tile = typeof fill === 'object' && !Array.isArray(fill) ? fill : null
    for (let y = box[1]; y < box[3]; y++) for (let x = box[0]; x < box[2]; x++) {
      const i = y * SIZE + x
      if (!mask[i]) continue
      mask[i] = 0
      if (tile) {
        const o = (((y - tile.y) % tile.h + tile.h) % tile.h * tile.w + ((x - tile.x) % tile.w + tile.w) % tile.w) * 4
        if (!tile.px[o + 3]) continue
        put(i, tile.px[o], tile.px[o + 1], tile.px[o + 2], tile.px[o + 3] / 255 * alpha)
      } else put(i, fill[0], fill[1], fill[2], alpha)
      if (x < x0) x0 = x
      if (y < y0) y0 = y
      if (x > x1) x1 = x
      if (y > y1) y1 = y
    }
  }
  const box = () => [SIZE, SIZE, 0, 0]
  function mark(b, ax, ay, bx, by) {
    const l = Math.max(0, Math.ceil(Math.min(ax, bx) - 0.5 + MID)), r = Math.min(SIZE, Math.ceil(Math.max(ax, bx) - 0.5 + MID))
    const t = Math.max(0, Math.ceil(Math.min(ay, by) - 0.5 + MID)), f = Math.min(SIZE, Math.ceil(Math.max(ay, by) - 0.5 + MID))
    for (let y = t; y < f; y++) mask.fill(1, y * SIZE + l, y * SIZE + Math.max(l, r))
    if (r > l && f > t) { b[0] = Math.min(b[0], l); b[1] = Math.min(b[1], t); b[2] = Math.max(b[2], r); b[3] = Math.max(b[3], f) }
  }
  // a slanted shape (a cone of light, a roof): the pixels whose middle is inside it
  function scan(b, pts) {
    const ys = pts.map((p) => p[1])
    for (let y = Math.ceil(Math.min(...ys) - 0.5); y + 0.5 < Math.max(...ys); y++) {
      const cuts = []
      pts.forEach(([ax, ay], i) => {
        const [bx, by] = pts[(i + 1) % pts.length]
        if ((ay <= y + 0.5) !== (by <= y + 0.5)) cuts.push(ax + (y + 0.5 - ay) / (by - ay) * (bx - ax))
      })
      cuts.sort((m, n) => m - n)
      for (let i = 0; i + 1 < cuts.length; i += 2) mark(b, cuts[i], y, cuts[i + 1], y + 1)
    }
  }
  const paintOf = (f, st) => {
    if (!f || f === 'none' || f === 'transparent') return null
    if (f === 'currentColor') return rgb(st.color)
    const ref = /^url\(#(.+)\)$/.exec(f)?.[1]
    if (!ref) return rgb(f)
    const p = defs.get(ref)
    return p ? { ...tileOf(ctx, p), x: MID + st.x + Number(p.attrs.x ?? 0), y: MID + st.y + Number(p.attrs.y ?? 0) } : null
  }
  function draw(n, was) {
    const a = n.attrs
    if (/^(animate|clipPath|pattern|defs|title|desc|style|text|filter|mask|linearGradient|radialGradient)/.test(n.tag)) return
    const st = { ...was }
    if (a.color) st.color = a.color === 'currentColor' ? st.color : a.color
    if (a.fill && a.fill !== 'inherit') st.fill = a.fill
    if (a.stroke && a.stroke !== 'inherit') st.stroke = a.stroke
    if (a['stroke-width']) st.sw = Number(a['stroke-width'])
    if (a['stroke-dasharray']) st.dash = a['stroke-dasharray']
    if (a.opacity) st.alpha *= Number(a.opacity)
    if (a['fill-opacity']) st.fa = Number(a['fill-opacity'])
    if (a['stroke-opacity']) st.sa = Number(a['stroke-opacity'])
    if (!st.alpha) return
    for (const [, op, args] of (a.transform ?? '').matchAll(/(\w+)\(([^)]*)\)/g)) {
      const v = args.split(/[\s,]+/).filter(Boolean).map(Number)
      if (op === 'translate') { st.x += st.sx * v[0]; st.y += st.sy * (v[1] ?? 0) }
      else if (op === 'scale') { st.sx *= v[0]; st.sy *= v[1] ?? v[0] }
      else throw new Error(`Recap art cannot draw the transform ${op}`)
    }
    const at = ([x, y]) => [st.x + st.sx * x, st.y + st.sy * y]
    if (n.tag === 'use') {
      st.x += st.sx * Number(a.x ?? 0); st.y += st.sy * Number(a.y ?? 0)
      const target = defs.get((a.href ?? '').slice(1))
      if (target) draw(target, st)
      return
    }
    if (n.tag === 'path' || n.tag === 'rect') {
      const paths = n.tag === 'path' ? subpaths(a.d ?? '') : (() => {
        const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => Number(a[k] ?? 0))
        const r = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
        r.shut = true
        return [r]
      })()
      const fill = paintOf(st.fill, st)
      if (fill) {
        const b = box()
        for (const p of paths) {
          if (p.length < 3) continue
          const pts = p.map(at)
          const xs = [...new Set(pts.map((q) => q[0]))], ys = [...new Set(pts.map((q) => q[1]))]
          if (xs.length === 2 && ys.length === 2) mark(b, xs[0], ys[0], xs[1], ys[1])
          else scan(b, pts)
        }
        flood(b, fill, st.alpha * st.fa)
      }
      const stroke = paintOf(st.stroke, st)
      if (stroke) {
        const b = box()
        const dash = st.dash && st.dash !== 'none' ? st.dash.split(/[\s,]+/).map(Number) : null
        if (dash?.length % 2) dash.push(...dash)
        for (const p of paths) {
          let run = 0
          for (let i = 0; i + 1 < p.length; i++) {
            const [ax, ay] = at(p[i]), [bx, by] = at(p[i + 1])
            const len = Math.abs(bx - ax) + Math.abs(by - ay), dx = Math.sign(bx - ax), dy = Math.sign(by - ay), k = st.sw / 2
            for (let s = 0; s < len;) {
              let on = true, left = len - s
              if (dash) {
                let m = run % dash.reduce((q, v) => q + v, 0), j = 0
                while (m >= dash[j]) m -= dash[j++]
                on = j % 2 === 0
                left = Math.min(left, dash[j] - m)
              }
              if (on) mark(b, ax + dx * s - (dy ? k : 0), ay + dy * s - (dx ? k : 0), ax + dx * (s + left) + (dy ? k : 0), ay + dy * (s + left) + (dx ? k : 0))
              s += left
              run += left
            }
          }
        }
        flood(b, stroke, st.alpha * st.sa)
      }
    }
    n.kids.forEach((k) => draw(k, st))
  }
  draw(parse(markup), { x: 0, y: 0, sx: 1, sy: 1, color: '#000', fill: '#000', stroke: null, sw: 1, dash: null, alpha: 1, fa: 1, sa: 1 })
  if (x1 < 0) return null
  const w = x1 - x0 + 1, h = y1 - y0 + 1
  const px = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const from = ((y + y0) * SIZE + x + x0) * 4, to = (y * w + x) * 4
    for (let k = 0; k < 3; k++) px[to + k] = Math.round(grid[from + k])
    px[to + 3] = Math.round(grid[from + 3] * 255)
  }
  for (let y = y0; y <= y1; y++) grid.fill(0, (y * SIZE + x0) * 4, (y * SIZE + x1 + 1) * 4)
  return { x: x0 - MID, y: y0 - MID, w, h, px }
}

// a pattern's tile, whole (its empty pixels too), as flood() repeats it
function tileOf(ctx, node) {
  const w = Number(node.attrs.width), h = Number(node.attrs.height)
  const key = `tile:${node.attrs.id}`
  ctx.tiles ??= new Map()
  if (!ctx.tiles.has(key)) {
    const s = flatten(ctx, unparse(node.kids))
    const px = new Uint8Array(w * h * 4)
    if (s) for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
      const tx = x + s.x, ty = y + s.y
      if (tx >= 0 && ty >= 0 && tx < w && ty < h) for (let k = 0; k < 4; k++) px[(ty * w + tx) * 4 + k] = s.px[(y * s.w + x) * 4 + k]
    }
    ctx.tiles.set(key, { w, h, px })
  }
  return ctx.tiles.get(key)
}
const unparse = (nodes) => nodes.map((n) => `<${n.tag}${Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>${unparse(n.kids)}</${n.tag}>`).join('')

// ---------------------------------------------------------------- what the recap draws with

const context = (W = 240) => ({
  id: 'r-', animate: false, night: true, fine: 1, sky: 1, roof: 0, defs: new Map(), W, px: 2 * W, color: () => '#79c7b2', caps: { art: 0 },
  desks: [{}], f: {}, now: 0, view: 'week', clock: { hm: '', live: false },
})

// the office's sprites the recap uses as they are, lit by night
const NIGHT_SPRITES = [
  // the street and the roof
  'crate', 'cat', 'co-nap', 'co-trot', 'co-heart', 'vac', 'robot', 'rf-antenna', 'rf-garden', 'rf-tower', 'rf-hut',
  // desks, and what is on them
  'rm-desk', 'rm-chair', 'rm-kb', 'rm-mcoding', 'rm-mreading', 'rm-mterminal', 'rm-mtesting', 'rm-mweb', 'rm-mdesign',
  'lv-cactus', 'lv-duck', 'lv-succ', 'lv-dino', 'lv-books', 'lv-globe', 'lv-lampN',
  // rooms
  'rm-art', 'rm-cal', 'plant', 'wk-ladder',
  // the seasons
  'mo-maple', 'mo-bloom', 'mo-leafy', 'mo-turning', 'mo-pine', 'mo-fir', 'mo-kite', 'mo-sunflower', 'mo-jack', 'mo-shade', 'mo-tulipbed', 'mo-crown',
  // the sky, and the roof sign's two words as the lines its tubes follow
  'moon', 'neon-0', 'neon-1',
]
// what takes the light of the hour it is seen at: name → [sprite, the colors of its `<use>`]
const TINTED = Object.fromEntries([
  ...Object.entries(CLOUD_TINTS).flatMap(([hour, [body, rim, under]]) => ['puff', 'streak', 'puffS'].map((shape) =>
    [`${shape}-${hour}`, [`cl-${shape}`, ` color="${body}" stroke="${rim}" fill="${under}"`]])),
  ...Object.entries(SUN_TONES).map(([height, [disc, rim]]) => [`sun-${height}`, ['sun', ` color="${disc}" stroke="${rim}"`]]),
])
// the walls' papers, one tile each
const WALLPAPERS = ['rm-damask', 'rm-regency', 'rm-dots', 'rm-lattice', 'rm-tiles', 'rm-weave', 'wk-shelves']

// (each in a context of its own, so it parses the defs it uses and no others)
function bake(id, attrs = '') {
  if (!Object.hasOwn(SPRITES, id)) throw new Error(`Recap art has no sprite ${id}`)
  const ctx = context()
  return flatten(ctx, use(ctx, id, 0, 0, attrs))
}

// a character in parts, so the recap can pose it freely: its body, its legs, where its eyes sit
function castParts(id) {
  const ch = CAST[id]
  const opaque = (s) => { for (let i = 3; i < s.px.length; i += 4) if (s.px[i] < 250) s.px[i] = 0; return s }
  const c = context()
  const legs = flatten(c, use(c, `${ch.tag}-legs`))
  // its eyes are what an open look paints over the plain body
  const open = flatten(c, castPose(c, id, 'rest', 'front', 0, 0))
  const [r, g, b] = rgb(ch.eye)
  const eyes = []
  for (let y = 0; y < 12; y++) for (let x = 3; x < 22; x++) {
    const o = ((y - open.y) * open.w + x - open.x) * 4
    if (y < open.y || open.px[o] !== r || open.px[o + 1] !== g || open.px[o + 2] !== b) continue
    const near = eyes.find((e) => x >= e[0] - 1 && x <= e[0] + e[2] && y >= e[1] - 1 && y <= e[1] + e[3])
    if (!near) eyes.push([x, y, 1, 1])
    else { near[2] = Math.max(near[2], x - near[0] + 1); near[3] = Math.max(near[3], y - near[1] + 1) }
  }
  return {
    sprites: { [`${id}-body`]: opaque(flatten(c, use(c, `${ch.tag}-lit`))), [`${id}-legs`]: legs, [`${id}-mini`]: flatten(c, use(c, `${ch.tag}I0`)), [`${id}-micro`]: flatten(c, use(c, `${ch.tag}M`)) },
    info: { name: ch.name, who: ch.who, arm: [].concat(ch.arm), eye: ch.eye, reach: ch.reach ?? 2, eyes, color: ch.hex.dark },
  }
}

// ---------------------------------------------------------------- packing

const INK = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!$%()*+,-./:;=?@[]^_{|}~']

// a sprite as [x, y, w, h, its colors (indexes in the palette), its pixels run by run]: a letter a color, then how many
function pack(s, palette) {
  const own = new Map()
  let rows = '', last = null, run = 0
  const flush = () => { if (last !== null) rows += last + (run > 1 ? run : '') }
  for (let i = 0; i < s.px.length; i += 4) {
    const key = s.px[i + 3] ? [...s.px.subarray(i, i + 4)].map((v) => v.toString(16).padStart(2, '0')).join('') : ''
    if (!own.has(key)) own.set(key, own.size)
    const ch = INK[own.get(key)]
    if (ch === last) { run++; continue }
    flush()
    last = ch
    run = 1
  }
  flush()
  if (own.size > INK.length) throw new Error(`Recap art has ${own.size} colors in one sprite`)
  const colors = [...own.keys()].map((key) => {
    if (!palette.has(key)) palette.set(key, palette.size)
    return palette.get(key)
  })
  return [s.x, s.y, s.w, s.h, colors, rows]
}

let atlas = null
/** Everything the recap paints with: `{ palette, sprites, cast, arms }`, the same for everyone, baked once. */
export function recapAtlas() {
  if (atlas) return atlas
  const palette = new Map()
  const sprites = {}
  const add = (name, s) => { if (s) sprites[name] = pack(s, palette) }
  for (const name of NIGHT_SPRITES) add(name, bake(name))
  for (const [name, [id, attrs]] of Object.entries(TINTED)) add(name, bake(id, attrs))
  for (const name of WALLPAPERS) {
    const night = context()
    use(night, name)
    const node = parse(defsMarkup(night)).kids.flatMap((n) => [n, ...n.kids]).find((n) => n.tag === 'pattern' && n.attrs.id === `r-${name}`)
      ?? parse(night.defs.get(name)).kids.find((n) => n.tag === 'pattern')
    if (!node) throw new Error(`Recap art has no wallpaper ${name}`)
    add(name, { x: 0, y: 0, ...tileOf(night, node) })
  }
  const brick = context()
  add('brick', flatten(brick, brickRect(brick, 0, 0, 16, 12)))
  // the office's own street front, whole: its doors, its canopy, its lamps, pots and windows, lit and shut
  for (const [name, lit] of [['front', true], ['front-shut', false]]) {
    const c = context()
    if (!lit) c.desks = []
    const { facade, street, glow } = frontage(c, 0, 50, 30, 210)
    add(name, flatten(c, facade))
    add(`${name}-street`, flatten(c, street + glow))
  }
  const cast = {}
  for (const id of AGENT_IDS) {
    const parts = castParts(id)
    cast[id] = parts.info
    for (const [name, s] of Object.entries(parts.sprites)) add(name, s)
  }
  atlas = { palette: [...palette.keys()], sprites, cast, arms: ARM }
  return atlas
}
