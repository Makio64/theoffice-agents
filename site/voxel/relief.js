/**
 * The pixel drawing given depth: drawing.js's paints → voxels, one a pixel of the art.
 *
 * Every paint lands on a surface, a sheet of pixels with a front (`z`, in art pixels towards the street; a room's back
 * wall is 0, the building's front `depth`) and a thickness:
 * - a named sprite by the table (PLACE): its place in front of what it stands before (a room's wall, the street
 *   front): the chair behind the character behind the desk, the monitor on it;
 * - a room's wall (a large plain rect painted on the building's front) at the back, so a room is a real recess;
 * - anything unnamed sticks to what it is painted on (a poster stays on its wall, a trim on its slab);
 * - a wash (a shadow, a sheen, a lamp's cone: fill-opacity under 1) tints what is seen there.
 * A paint that lands deeper than what it covers cuts through it, so seen from the front the relief IS the drawing,
 * pixel for pixel (test/voxel-relief.test.mjs), and the top of a slab between two floors is the floor of the room
 * over it, in its carpet's color.
 * What moves (drawing.js parts) keeps pixels of its own, and what fades (a replay's sky, a room going dark) is a veil:
 * a sheet whose opacity follows its animation.
 * Under the street (`cut`) the drawing is the block's cut face: its front stands `cut` nearer than the building's.
 */
import { compileAnim, compileMotion, sampleMotion } from '../../plugin/lib/timelapse-player.mjs'

export const DEPTH = 26
export const SKY_Z = -400
const FIGURE = /^(c|dx|gm|cu|km|gk)(-f-|-lit$|-legs$|-dim$|-walk|[A-Z])|^arm-|^eye\d/
const SEAT = /^(rm-k|rm-chair|rm-seat)/
/** A named sprite's place: [its front, in pixels in front of the surface it stands before, its thickness]. */
export const PLACE = [
  [SEAT, 6, 3],
  [FIGURE, 14, 7],
  [/^ft-hat-/, 15, 6],
  [/^ft-bay/, 1, 1],
  [/^ft-(pine|snowman|hearth)/, 13, 5],
  [/^co-(note|spark|card|marker|heart|nap|trot|mug)/, 25, 2],
  [/^co-pendant/, 7, 4],
  [/^(rm-d|rm-sheen)/, 24, 9],
  [/^rm-kb/, 22, 4],
  [/^(rm-m|s-|fl\d)/, 20, 2],
  [/^lv-(bunt|shelf)/, 2, 2],
  [/^lv-/, 21, 3],
  [/^(mug|steam|coffee)/, 23, 2],
  [/^(zz|bq|bw)/, 17, 1],
  [/^(rm-(pot|leaves)|plant)/, 13, 5],
  [/^(rm-)?cooler/, 10, 6],
  [/^rm-counter/, 16, 10],
  [/^fr-(lamp|box|hydrant|bench|tree)/, 7, 4],
  [/^st-/, 10, 6],
  [/^wk-(con|type|read|shop|cafe|qa$|bos|globe|rackopen|booth|art$|easel)/, 22, 8],
]
const SKY_SPRITE = /^(moon|sun|cloud|cl-|star|sky)/
const RE_BRICK = /^(brick|quoin)/
const RE_RF_PIGEON = /^rf-pigeon/
const RE_RF = /^rf-/
const RE_NEON = /^neon-[01f]/
const RE_TRANSLATE = /translate\(([^)]*)\)/

// Pre-classify each shared op.tags array once instead of running ~28 regexes per op across 48k+ ops.
const tagClassCache = new WeakMap()
function classifyTags(tags) {
  let c = tagClassCache.get(tags)
  if (c) return c
  let sky = false, brick = false, rfPigeon = false, rf = false, neon = false, isSeatOrFig = false
  let place = null
  for (let i = 0; i < tags.length; i++) {
    const t = tags[i]
    if (!sky && SKY_SPRITE.test(t)) sky = true
    if (!brick && RE_BRICK.test(t)) brick = true
    if (!rfPigeon && RE_RF_PIGEON.test(t)) rfPigeon = true
    if (!rf && RE_RF.test(t)) rf = true
    if (!neon && RE_NEON.test(t)) neon = true
    if (!isSeatOrFig && (SEAT.test(t) || FIGURE.test(t))) isSeatOrFig = true
  }
  if (!brick && !rfPigeon && !rf && !neon) {
    for (let pi = 0; pi < PLACE.length; pi++) {
      const entry = PLACE[pi], re = entry[0]
      for (let i = 0; i < tags.length; i++) {
        if (re.test(tags[i])) { place = entry; break }
      }
      if (place) break
    }
  }
  c = { sky, brick, rfPigeon, rf, neon, place, isSeatOrFig, last: tags[tags.length - 1] }
  tagClassCache.set(tags, c)
  return c
}

// Match Uint8ClampedArray rounding (round half to even, clamped to [0, 255]) for bit-exact washes.
function clampU8(v) {
  if (!(v > 0)) return 0
  if (v >= 255) return 255
  const f = Math.floor(v), d = v - f
  return d > .5 || (d === .5 && (f & 1)) ? f + 1 : f
}
const CHUNK = 32
const CHUNK_SHIFT = 5
const CHUNK_MASK = 31

// Static surfaces allocate one Uint32Array(W) per occupied row (zero Map hashing, sparse across empty rows).
// Moving-part sheets use a tight Uint32Array(w*h) when area <= 8192 and sparse 32px row chunks otherwise (so
// 32,000px-wide filmstrip parts never allocate megabytes of empty pixels).
function staticGet(s, x, y) { const row = s.rows[y]; return row ? row[x] : 0 }
function staticClear(s, x, y) { const row = s.rows[y]; if (row) row[x] = 0 }
function staticTint(s, x, y, r, g, b, a) {
  const row = s.rows[y]
  if (!row) return
  const cur = row[x]
  if (!cur) return
  const cr = (cur >> 16) & 255, cg = (cur >> 8) & 255, cb = cur & 255
  row[x] = 0x01000000 | (clampU8(cr + (r - cr) * a) << 16) | (clampU8(cg + (g - cg) * a) << 8) | clampU8(cb + (b - cb) * a)
}
function localGet(s, x, y) {
  if (s.px) {
    if (x < s.ox || y < s.oy || x >= s.ox + s.w || y >= s.oy + s.h) return 0
    return s.px[(y - s.oy) * s.w + (x - s.ox)]
  }
  const row = s.rows.get(y)
  if (!row) return 0
  const chunk = row.get(x >> CHUNK_SHIFT)
  return chunk ? chunk[x & CHUNK_MASK] : 0
}
function localTint(s, x, y, r, g, b, a) {
  if (s.px) {
    if (x < s.ox || y < s.oy || x >= s.ox + s.w || y >= s.oy + s.h) return
    const q = (y - s.oy) * s.w + (x - s.ox), cur = s.px[q]
    if (!cur) return
    const cr = (cur >> 16) & 255, cg = (cur >> 8) & 255, cb = cur & 255
    s.px[q] = 0x01000000 | (clampU8(cr + (r - cr) * a) << 16) | (clampU8(cg + (g - cg) * a) << 8) | clampU8(cb + (b - cb) * a)
    return
  }
  const row = s.rows.get(y)
  if (!row) return
  const chunk = row.get(x >> CHUNK_SHIFT)
  if (!chunk) return
  const idx = x & CHUNK_MASK, cur = chunk[idx]
  if (!cur) return
  const cr = (cur >> 16) & 255, cg = (cur >> 8) & 255, cb = cur & 255
  chunk[idx] = 0x01000000 | (clampU8(cr + (r - cr) * a) << 16) | (clampU8(cg + (g - cg) * a) << 8) | clampU8(cb + (b - cb) * a)
}

export function buildRelief(drawing, { depth: D = DEPTH, cut = 0 } = {}) {
  const { W, H, ops } = drawing
  const surfaces = [], statics = new Map()
  // the still surfaces, each a bit in `held` (which of them have a pixel at a place), so cutting through is one mask
  const still = [], held = new Uint32Array(W * H)
  let lastSZ = NaN, lastST = NaN, lastSCast = false, lastSSky = false, lastS = null
  const surface = (z, t, { cast = true, sky = false } = {}) => {
    if (lastS && z === lastSZ && t === lastST && cast === lastSCast && sky === lastSSky) return lastS
    const key = `${z}:${t}:${cast}:${sky}`
    let s = statics.get(key)
    if (!s) {
      s = { z, t, cast, sky, part: 0, ox: 0, oy: 0, w: W, h: H, rows: new Array(H), y0: H, y1: 0, index: surfaces.length, bit: still.length, near: 0 }
      statics.set(key, s); surfaces.push(s); still.push(s)
      for (let i = 0; i < still.length; i++) {
        const a = still[i]
        let m = 0
        for (let j = 0; j < still.length; j++) {
          const b = still[j]
          if (b !== a && b.z >= a.z && b.bit < 32) m |= 1 << b.bit
        }
        a.near = m
      }
    }
    lastSZ = z; lastST = t; lastSCast = cast; lastSSky = sky; lastS = s
    return s
  }
  // what moves keeps pixels of its own, dense when small and sparse when wide
  const bounds = new Map()
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i]
    if (o.type || !o.part) continue
    let b = bounds.get(o.part)
    if (!b) { b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, solid: 0 }; bounds.set(o.part, b) }
    if (o.a >= .995) b.solid++
    const ox0 = Math.floor(o.x), oy0 = Math.floor(o.y), ox1 = Math.ceil(o.x + o.w), oy1 = Math.ceil(o.y + o.h)
    if (ox0 < b.x0) b.x0 = ox0
    if (oy0 < b.y0) b.y0 = oy0
    if (ox1 > b.x1) b.x1 = ox1
    if (oy1 > b.y1) b.y1 = oy1
  }
  const sheets = new Map() // a part's own sheets
  const local = (part, z, t, sky = false) => {
    let arr = sheets.get(part)
    if (arr) {
      for (let i = 0; i < arr.length; i++) {
        const c = arr[i]
        if (c.z === z && c.t === t && c.sky === sky) return c
      }
    }
    const b = bounds.get(part)
    const w = Math.max(1, b.x1 - b.x0), h = Math.max(1, b.y1 - b.y0)
    const s = w * h <= 8192
      ? { z, t, cast: !sky, sky, part, ox: b.x0, oy: b.y0, w, h, px: new Uint32Array(w * h), rows: null, y0: 0, y1: h, index: surfaces.length }
      : { z, t, cast: !sky, sky, part, ox: 0, oy: 0, w: 0, h: 0, px: null, rows: new Map(), y0: Infinity, y1: -Infinity, index: surfaces.length }
    surfaces.push(s)
    if (!arr) { arr = []; sheets.set(part, arr) }
    arr.push(s)
    return s
  }
  const top = new Int32Array(W * H).fill(-1) // the surface seen at each pixel
  const seen = (x, y) => (x < 0 || y < 0 || x >= W || y >= H || top[y * W + x] < 0 ? null : surfaces[top[y * W + x]])

  // the building's own lines: its brick gives its roof and its foot
  let roofY = Infinity, footY = -Infinity
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i]
    if (o.type || !o.tags.length) continue
    if (classifyTags(o.tags).brick) {
      if (o.y < roofY) roofY = o.y
      const by = o.y + o.h
      if (by > footY) footY = by
    }
  }
  if (roofY === Infinity) { roofY = 0; footY = H }
  // the sky's bands and stars, and what rides in it (the moon, the sun, a cloud), kept apart: the scene lays the sky
  // out over the whole window
  const SKY = surface(SKY_Z, 1, { cast: false, sky: true }), SKY_THINGS = surface(SKY_Z + 2, 1, { cast: false, sky: true })
  const zones = [0, cut].map(shift => ({ shift, struct: surface(D + shift, D + 3, { cast: false }), wall: surface(shift, 3, { cast: false }) }))
  // a part fades (a veil) when its opacity runs smoothly, or any part it is in does
  const shift = t => { const m = RE_TRANSLATE.exec(t ?? ''), v = m ? m[1].split(/[\s,]+/).map(Number) : []; return [v[0] || 0, v[1] || 0] }
  const parts = drawing.parts.map(p => {
    const sx = p.sx ?? 1, sy = p.sy ?? 1, at = shift(p.base.transform)
    return {
      id: p.id, parent: p.parent, base: p.base, sx, sy, at, clip: p.clip ?? null, boxes: [], veils: [], sheet: null,
      tx0: at[0] * sx, ty0: at[1] * sy,
      baseOpacity: p.base.opacity != null ? Number(p.base.opacity) : 1,
      baseFillOpacity: p.base['fill-opacity'] != null ? Number(p.base['fill-opacity']) : 1,
      baseWidth: Number(p.base.width) || 0,
      baseX: p.base.x != null ? Number(p.base.x) : NaN,
      baseY: p.base.y != null ? Number(p.base.y) : NaN,
      baseShown: !(p.base.display === 'none' || p.base.visibility === 'hidden'),
      anims: p.anims.map(a => compilePartAnim(a)),
    }
  })
  // a part fades when its opacity passes between shown and hidden (a crossfade, a shade at .45), or any part it is in
  // does, or it is nothing but a wash; it is then one sheet of its own (`sheet`), or in the sky a list of paints (`veils`)
  const between = v => { const n = Number(v); return n > .02 && n < .98 }
  const fades = parts.map(p => p.anims.some(a => (a.attr === 'opacity' || a.attr === 'fill-opacity') && (!a.c.discrete || a.c.vals.some(between))) || between(p.base.opacity ?? 1))
  parts.forEach((p, i) => { if (p.parent > 0 && fades[p.parent]) fades[i] = true; else if (i && bounds.has(i) && !bounds.get(i).solid) fades[i] = true })

  const texts = [], walls = [], unknown = new Map()
  let sheetCount = 0
  const furnSeen = new Set()
  let skyPhase = true

  function put(l, x, y, packed) {
    const p = y * W + x
    let row = l.rows[y]
    if (!row) {
      row = new Uint32Array(W)
      l.rows[y] = row
      if (y < l.y0) l.y0 = y
      if (y >= l.y1) l.y1 = y + 1
    }
    row[x] = packed
    // what is painted later is seen: anything standing nearer at this pixel gives way
    let nearer = held[p] & l.near
    while (nearer) { const bit = 31 - Math.clz32(nearer); staticClear(still[bit], x, y); nearer &= ~(1 << bit); held[p] &= ~(1 << bit) }
    if (l.bit < 32) held[p] |= 1 << l.bit
    for (let i = 32; i < still.length; i++) { const n = still[i]; if (n !== l && n.z >= l.z) staticClear(n, x, y) }
    top[p] = l.index
  }
  for (const op of ops) {
    const zone = zones[op.y + (op.type ? 0 : op.h / 2) >= footY ? 1 : 0]
    if (op.type === 'text') {
      const window = op.part ? op.clip : null
      const under = window ? seen(Math.round((window.x0 + window.x1) / 2), Math.round((window.y0 + window.y1) / 2)) : seen(Math.round(op.x + (op.anchor === 'middle' ? 0 : op.anchor === 'end' ? -2 : 2)), Math.round(op.y - op.size * .4))
      texts.push({ ...op, z: (under && !under.sky ? under.z : D + zone.shift) + .15 })
      continue
    }
    const named = op.tags.length > 0
    const tc = named ? classifyTags(op.tags) : null
    if (named && !tc.sky) skyPhase = false
    const own = op.part > 0
    const x0 = own ? Math.round(op.x) : Math.max(0, Math.round(op.x)), x1 = own ? Math.round(op.x + op.w) : Math.min(W, Math.round(op.x + op.w))
    const y0 = own ? Math.round(op.y) : Math.max(0, Math.round(op.y)), y1 = own ? Math.round(op.y + op.h) : Math.min(H, Math.round(op.y + op.h))
    if (x1 <= x0 || y1 <= y0 || op.a <= .004) continue
    const [r, g, b] = op.rgb, b2 = b
    const sky = skyPhase || (tc ? tc.sky : false)
    // a sheet that fades with its animation, in front of all it covers
    if (op.part && fades[op.part]) {
      if (sky) { parts[op.part].veils.push({ part: op.part, x: x0, y: y0, w: x1 - x0, h: y1 - y0, rgb: op.rgb, a: op.a, sky: true }); continue }
      // one sheet a fading part, painted as the drawing paints it, in front of all it covers
      const part = parts[op.part], b = bounds.get(op.part)
      const sheet = part.sheet ??= { part: op.part, x: b.x0, y: b.y0, w: Math.max(1, b.x1 - b.x0), h: Math.max(1, b.y1 - b.y0), px: new Uint8ClampedArray(Math.max(1, b.x1 - b.x0) * Math.max(1, b.y1 - b.y0) * 4), z: -Infinity, order: sheetCount++ }
      const step = (x1 - x0) * (y1 - y0) > 2000 ? 4 : 1
      for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { const s = seen(x, y); if (s && !s.sky && s.z > sheet.z) sheet.z = s.z }
      for (let y = Math.max(y0, sheet.y); y < Math.min(y1, sheet.y + sheet.h); y++) for (let x = Math.max(x0, sheet.x); x < Math.min(x1, sheet.x + sheet.w); x++) {
        const q = ((y - sheet.y) * sheet.w + (x - sheet.x)) * 4, da = sheet.px[q + 3] / 255, oa = op.a + da * (1 - op.a)
        sheet.px[q] = (r * op.a + sheet.px[q] * da * (1 - op.a)) / oa; sheet.px[q + 1] = (g * op.a + sheet.px[q + 1] * da * (1 - op.a)) / oa; sheet.px[q + 2] = (b2 * op.a + sheet.px[q + 2] * da * (1 - op.a)) / oa
        sheet.px[q + 3] = oa * 255
      }
      continue
    }
    if (op.a < .995 && op.part) {
      // a wash in a moving part (a character's shading) tints the part's own pixels; its shadow on the ground is left to
      // the light
      const partSheets = sheets.get(op.part)
      if (partSheets) for (let si = 0; si < partSheets.length; si++) {
        const l = partSheets[si]
        if (l.px) {
          const ly0 = Math.max(y0, l.oy), ly1 = Math.min(y1, l.oy + l.h), lx0 = Math.max(x0, l.ox), lx1 = Math.min(x1, l.ox + l.w)
          for (let y = ly0; y < ly1; y++) {
            const base = (y - l.oy) * l.w - l.ox
            for (let x = lx0; x < lx1; x++) {
              const q = base + x, cur = l.px[q]
              if (!cur) continue
              const cr = (cur >> 16) & 255, cg = (cur >> 8) & 255, cb = cur & 255
              l.px[q] = 0x01000000 | (clampU8(cr + (r - cr) * op.a) << 16) | (clampU8(cg + (g - cg) * op.a) << 8) | clampU8(cb + (b - cb) * op.a)
            }
          }
          continue
        }
        for (let y = y0; y < y1; y++) {
          const row = l.rows.get(y)
          if (!row) continue
          for (let x = x0; x < x1;) {
            const cx = x >> CHUNK_SHIFT, end = Math.min(x1, (cx + 1) << CHUNK_SHIFT)
            const chunk = row.get(cx)
            if (chunk) for (let xx = x; xx < end; xx++) {
              const idx = xx & CHUNK_MASK, cur = chunk[idx]
              if (!cur) continue
              const cr = (cur >> 16) & 255, cg = (cur >> 8) & 255, cb = cur & 255
              chunk[idx] = 0x01000000 | (clampU8(cr + (r - cr) * op.a) << 16) | (clampU8(cg + (g - cg) * op.a) << 8) | clampU8(cb + (b - cb) * op.a)
            }
            x = end
          }
        }
      }
      continue
    }
    if (op.a < .995) {
      // a wash tints what is seen there
      for (let y = y0; y < y1; y++) {
        const rowOff = y * W
        for (let x = x0; x < x1; x++) {
          const ti = top[rowOff + x]
          if (ti < 0) continue
          const s = surfaces[ti]
          if (s.part) localTint(s, x, y, r, g, b, op.a); else staticTint(s, x, y, r, g, b, op.a)
        }
      }
      continue
    }
    // where does it stand? Before what is under its middle; behind a window (a replay's seat, a strip of its sessions
    // sliding past), before what is under the window's
    const pane = own ? parts[op.part].clip : null
    const mid = pane ? seen(Math.round((pane.x0 + pane.x1) / 2), Math.round((pane.y0 + pane.y1) / 2)) : seen(Math.min(x1 - 1, Math.round((x0 + x1) / 2)), Math.min(y1 - 1, Math.round((y0 + y1) / 2)))
    let fixed = null, zt = null
    if (sky) fixed = tc?.sky ? SKY_THINGS : SKY
    else if (tc?.brick) fixed = zone.struct
    else if (tc?.rfPigeon) zt = [D + 2, 3]
    else if (tc?.rf) zt = [13, 5]
    else if (tc?.neon) zt = [18, 2]
    // (a room's wall: a large plain paint on the building's front, or on the bare ground of the block's cut)
    else if (!named && !op.part && op.w >= 40 && op.h >= 40 && (mid === zone.struct || (!mid && zone.shift > 0))) { fixed = zone.wall; walls.push(op) }
    // a room's nameplate and its headcount strip hang at its front, right under the ceiling
    else if (!named && !op.furn && !op.part && op.h >= 5 && op.h <= 12 && walls.some(w => op.x >= w.x && op.x + op.w <= w.x + w.w && op.y >= w.y && op.y + op.h <= w.y + 14)) zt = [D - 3 + zone.shift, 1]
    else {
      const place = tc?.place ?? null
      if (place && op.furn && tc.isSeatOrFig) furnSeen.add(op.furn)
      // a thing stands before the surface under its middle: a room's wall, or the street front
      const baseZ = !mid || mid.sky ? D + zone.shift : mid.z - zone.shift >= D ? D + zone.shift : zone.shift
      if (place) zt = [baseZ + place[1], place[2]]
      // unnamed, in a placed group, after its characters: the table or the bench in front of them
      else if (!named && op.furn && furnSeen.has(op.furn)) zt = [baseZ + 24, 9]
      else if (named) unknown.set(tc.last, (unknown.get(tc.last) ?? 0) + 1)
    }
    const packed = 0x01000000 | (r << 16) | (g << 8) | b
    if (op.part) {
      // a moving part's own pixels, a hair in front of what stands at the same depth
      const z = fixed ? fixed.z : zt ? zt[0] : mid && !mid.sky ? mid.z : y1 <= roofY - 8 ? 15 : D + zone.shift
      const l = local(op.part, z + .06, zt ? zt[1] : 1, sky)
      const lz = l.z, lIdx = l.index
      if (l.px) {
        const lox = l.ox, loy = l.oy, lw = l.w, px = l.px
        const ly0 = Math.max(y0, loy), ly1 = Math.min(y1, loy + l.h), lx0 = Math.max(x0, lox), lx1 = Math.min(x1, lox + lw)
        for (let y = ly0; y < ly1; y++) {
          const dstBase = (y - loy) * lw - lox, rowOff = y * W, inY = y >= 0 && y < H && (!pane || (y >= pane.y0 && y < pane.y1))
          for (let x = lx0; x < lx1; x++) {
            px[dstBase + x] = packed
            if (!inY || x < 0 || x >= W || (pane && (x < pane.x0 || x >= pane.x1))) continue
            const p = rowOff + x, ti = top[p]
            if (ti < 0 || surfaces[ti].z <= lz) top[p] = lIdx
          }
        }
        continue
      }
      for (let y = y0; y < y1; y++) {
        let row = l.rows.get(y)
        if (!row) { row = new Map(); l.rows.set(y, row); if (y < l.y0) l.y0 = y; if (y >= l.y1) l.y1 = y + 1 }
        const rowOff = y * W, inY = y >= 0 && y < H && (!pane || (y >= pane.y0 && y < pane.y1))
        for (let x = x0; x < x1;) {
          const cx = x >> CHUNK_SHIFT, end = Math.min(x1, (cx + 1) << CHUNK_SHIFT)
          let chunk = row.get(cx)
          if (!chunk) { chunk = new Uint32Array(CHUNK); row.set(cx, chunk) }
          for (let xx = x; xx < end; xx++) {
            chunk[xx & CHUNK_MASK] = packed
            if (!inY || xx < 0 || xx >= W || (pane && (xx < pane.x0 || xx >= pane.x1))) continue
            const p = rowOff + xx, ti = top[p]
            if (ti < 0 || surfaces[ti].z <= lz) top[p] = lIdx
          }
          x = end
        }
      }
      continue
    }
    if (zt) fixed = surface(zt[0], zt[1])
    if (fixed) {
      const l = fixed, lNear = l.near, lBit = l.bit < 32 ? (1 << l.bit) : 0, lIdx = l.index, lZ = l.z, multi = still.length > 32
      if (y0 < l.y0) l.y0 = y0
      if (y1 > l.y1) l.y1 = y1
      for (let y = y0; y < y1; y++) {
        let row = l.rows[y]
        if (!row) { row = new Uint32Array(W); l.rows[y] = row }
        const rowOff = y * W
        row.fill(packed, x0, x1)
        if (!multi && lNear === 0) {
          if (lBit) { for (let x = rowOff + x0, end = rowOff + x1; x < end; x++) held[x] |= lBit }
          top.fill(lIdx, rowOff + x0, rowOff + x1)
        } else if (!multi) {
          for (let x = x0; x < x1; x++) {
            const p = rowOff + x
            let nearer = held[p] & lNear
            if (nearer) {
              do { const bit = 31 - Math.clz32(nearer); staticClear(still[bit], x, y); nearer &= ~(1 << bit); held[p] &= ~(1 << bit) } while (nearer)
            }
            if (lBit) held[p] |= lBit
          }
          top.fill(lIdx, rowOff + x0, rowOff + x1)
        } else {
          for (let x = x0; x < x1; x++) {
            const p = rowOff + x
            let nearer = held[p] & lNear
            if (nearer) {
              do { const bit = 31 - Math.clz32(nearer); staticClear(still[bit], x, y); nearer &= ~(1 << bit); held[p] &= ~(1 << bit) } while (nearer)
            }
            if (lBit) held[p] |= lBit
            for (let i = 32; i < still.length; i++) { const n = still[i]; if (n !== l && n.z >= lZ) staticClear(n, x, y) }
          }
          top.fill(lIdx, rowOff + x0, rowOff + x1)
        }
      }
      continue
    }
    for (let y = y0; y < y1; y++) {
      const rowOff = y * W
      for (let x = x0; x < x1; x++) {
        // paint sticks to what it lands on; on the open sky it is the roof's furniture or the building itself
        const ti = top[rowOff + x], under = ti < 0 ? null : surfaces[ti]
        const l = under && !under.sky && !under.part ? under : under?.part ? (under.sky ? surface(Math.floor(under.z), 1, { cast: false, sky: true }) : surface(Math.floor(under.z), 1)) : y1 <= roofY - 8 ? surface(15, 3) : zone.struct
        put(l, x, y, packed)
      }
    }
  }

  const boxes = []
  for (let si = 0; si < surfaces.length; si++) {
    const s = surfaces[si]
    const made = s.part ? (s.px ? boxesOfDense(s) : boxesOfSparse(s)) : boxesOfStatic(s)
    if (s.part) {
      const target = parts[s.part].boxes, sz = s.z, st = s.t
      for (let i = 0; i < made.length; i++) { const b = made[i]; b.z = sz; b.t = st; target.push(b) }
    } else {
      const sz = s.z, st = s.t, sc = s.cast, ss = s.sky
      for (let i = 0; i < made.length; i++) { const b = made[i]; b.z = sz; b.t = st; b.cast = sc; b.sky = ss; boxes.push(b) }
    }
  }
  for (const part of parts) if (part.sheet) part.sheet.z = (part.sheet.z > -Infinity ? part.sheet.z : D) + .3 + part.sheet.order * .004
  // where a pointer's ray meets a tooltip: on the plane of the characters, in its zone
  const hits = drawing.hits.map(h => ({ ...h, z: (h.y0 + h.y1) / 2 >= footY ? cut + 14 : 14 }))
  // the colors down the drawing's two edges under the street: the block beside it carries its strata on (city.js)
  const column = x => {
    const out = []
    for (let y = Math.ceil(footY); y < H; y++) { const s = seen(x, y), c = s && !s.sky ? (s.part ? localGet(s, x, y) : staticGet(s, x, y)) : 0; out.push(c ? (c & 0xffffff) : -1) }
    return out
  }
  return { W, H, depth: D, cut, roofY, footY, boxes, parts, texts, hits, lapse: drawing.lapse, unknown, edges: { left: column(0), right: column(W - 1) } }
}

/** A static surface's pixels as boxes: flat row arrays, sorted two-pointer merge (no Map, no key overflow). */
function boxesOfStatic(s) {
  const out = []
  if (s.y1 <= s.y0) return out
  const rows = s.rows, W = s.w
  let open = [], prevY = -2
  for (let y = s.y0; y < s.y1; y++) {
    const row = rows[y]
    if (!row) { open = []; continue }
    if (y !== prevY + 1) open = []
    prevY = y
    const next = []
    let oi = 0
    for (let x = 0; x < W;) {
      const px = row[x]
      if (!px) { x++; continue }
      let n = 1
      while (x + n < W && row[x + n] === px) n++
      while (oi < open.length && open[oi].x < x) oi++
      const prev = oi < open.length ? open[oi] : null
      if (prev && prev.x === x && prev.w === n && prev.c === (px & 0xffffff)) { prev.h++; next.push(prev); oi++ }
      else { const made = { x, y, w: n, h: 1, c: px & 0xffffff }; out.push(made); next.push(made) }
      x += n
    }
    open = next
  }
  return out
}

/** A dense moving-part sheet's pixels as boxes: same sorted two-pointer merge. */
function boxesOfDense(s) {
  const out = [], px = s.px, w = s.w, h = s.h, ox = s.ox, oy = s.oy
  let open = []
  for (let y = 0; y < h; y++) {
    const base = y * w, next = []
    let oi = 0
    for (let x = 0; x < w;) {
      const v = px[base + x]
      if (!v) { x++; continue }
      let n = 1
      while (x + n < w && px[base + x + n] === v) n++
      const wx = x + ox, c = v & 0xffffff
      while (oi < open.length && open[oi].x < wx) oi++
      const prev = oi < open.length ? open[oi] : null
      if (prev && prev.x === wx && prev.w === n && prev.c === c) { prev.h++; next.push(prev); oi++ }
      else { const made = { x: wx, y: y + oy, w: n, h: 1, c }; out.push(made); next.push(made) }
      x += n
    }
    open = next
  }
  return out
}

/** A sparse moving-part surface's pixels as boxes: same sorted two-pointer merge across occupied chunks. */
function boxesOfSparse(s) {
  const out = []
  if (!s.rows.size) return out
  const ys = [...s.rows.keys()].sort((a, b) => a - b)
  let open = [], prevY = -2
  for (let yi = 0; yi < ys.length; yi++) {
    const y = ys[yi], row = s.rows.get(y)
    if (y !== prevY + 1) open = []
    prevY = y
    const next = []
    let oi = 0
    const cxs = row.size === 1 ? row.keys() : [...row.keys()].sort((a, b) => a - b)
    let runX = 0, runW = 0, runC = 0
    const flush = () => {
      if (!runW) return
      while (oi < open.length && open[oi].x < runX) oi++
      const prev = oi < open.length ? open[oi] : null
      if (prev && prev.x === runX && prev.w === runW && prev.c === runC) {
        prev.h++
        next.push(prev)
        oi++
      } else {
        const made = { x: runX, y, w: runW, h: 1, c: runC }
        out.push(made)
        next.push(made)
      }
      runW = 0
    }
    for (const cx of cxs) {
      const chunk = row.get(cx), base = cx << CHUNK_SHIFT
      for (let i = 0; i < CHUNK; i++) {
        const px = chunk[i]
        if (!px) { if (runW) flush(); continue }
        const c = px & 0xffffff, x = base + i
        if (runW && x === runX + runW && c === runC) runW++
        else { if (runW) flush(); runX = x; runW = 1; runC = c }
      }
    }
    if (runW) flush()
    open = next
  }
  return out
}

const ANIM_OTHER = 0, ANIM_TRANSLATE = 1, ANIM_MOTION = 2, ANIM_OPACITY = 3, ANIM_FILL_OPACITY = 4, ANIM_WIDTH = 5, ANIM_X = 6, ANIM_Y = 7, ANIM_FILL = 8, ANIM_SHOWN = 9
const _mp = [0, 0]

function compilePartAnim(a) {
  const c = compileAnim(a.spec)
  const vals = c.vals, n = vals.length
  const kt = Float64Array.from(c.kt)
  const begins = Float64Array.from(c.begins)
  const motion = a.path ? compileMotion(a.path) : null
  let kind = ANIM_OTHER, numVals = null, tx = null, ty = null, boolVals = null
  if (a.attr === 'transform' && a.type === 'translate') {
    if (motion) {
      kind = ANIM_MOTION
      numVals = new Float64Array(n)
      for (let i = 0; i < n; i++) numVals[i] = Number(vals[i])
    } else {
      kind = ANIM_TRANSLATE
      tx = new Float32Array(n)
      ty = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const parts = String(vals[i]).trim().split(/[\s,]+/)
        tx[i] = Number(parts[0]) || 0
        ty[i] = Number(parts[1]) || 0
      }
    }
  } else if (a.attr === 'opacity') {
    kind = ANIM_OPACITY
    numVals = new Float64Array(n)
    for (let i = 0; i < n; i++) numVals[i] = Number(vals[i])
  } else if (a.attr === 'fill-opacity') {
    kind = ANIM_FILL_OPACITY
    numVals = new Float64Array(n)
    for (let i = 0; i < n; i++) numVals[i] = Number(vals[i])
  } else if (a.attr === 'width') {
    kind = ANIM_WIDTH
    numVals = new Float64Array(n)
    for (let i = 0; i < n; i++) numVals[i] = Number(vals[i])
  } else if (a.attr === 'x') {
    kind = ANIM_X
    numVals = new Float64Array(n)
    for (let i = 0; i < n; i++) numVals[i] = Number(vals[i])
  } else if (a.attr === 'y') {
    kind = ANIM_Y
    numVals = new Float64Array(n)
    for (let i = 0; i < n; i++) numVals[i] = Number(vals[i])
  } else if (a.attr === 'fill') {
    kind = ANIM_FILL
  } else if (a.attr === 'display' || a.attr === 'visibility') {
    kind = ANIM_SHOWN
    boolVals = new Uint8Array(n)
    for (let i = 0; i < n; i++) boolVals[i] = !(vals[i] === 'none' || vals[i] === 'hidden') ? 1 : 0
  }
  return {
    attr: a.attr, type: a.type, additive: a.additive, path: a.path ?? null, c,
    kind, kt, begins, singleBegin: begins.length === 1 ? begins[0] : NaN,
    dur: c.dur, active: c.active, freeze: c.freeze, discrete: c.discrete, n,
    motion, numVals, tx, ty, boolVals, lastKeyIdx: 0,
  }
}

/**
 * Where every moving part is at time `t` (seconds): `{ dx, dy, alpha, wide, fill }` each, its own motion over that of
 * the part it is in (`dx`, `dy` in art pixels, y down, whole pixels as the art moves; `alpha` 0…1; `wide`: its
 * width's share of its own, for a bar that grows; `fill` a color it turns to, or null). `out` is reused when given.
 */
export function sampleParts(parts, t, out = []) {
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], up = p.parent >= 0 ? out[p.parent] : null
    let dx = p.tx0 ?? p.at[0] * p.sx, dy = p.ty0 ?? p.at[1] * p.sy, wide = 1, fill = null
    let opacity = p.baseOpacity ?? (p.base.opacity != null ? Number(p.base.opacity) : 1)
    let fillOpacity = p.baseFillOpacity ?? (p.base['fill-opacity'] != null ? Number(p.base['fill-opacity']) : 1)
    let shown = p.baseShown ?? !(p.base.display === 'none' || p.base.visibility === 'hidden')
    const anims = p.anims
    for (let ai = 0; ai < anims.length; ai++) {
      const a = anims[ai], n = a.n
      if (!n) continue
      let begin = a.singleBegin
      if (begin === begin) { if (begin > t) continue }
      else {
        begin = -Infinity
        const begins = a.begins
        for (let bi = 0; bi < begins.length; bi++) { const b = begins[bi]; if (b <= t && b > begin) begin = b }
        if (begin === -Infinity) continue
      }
      let lo = 0, u = 0, lerp = false
      if (a.dur !== Infinity && n > 1) {
        const local = t - begin
        let prop
        if (local >= a.active) {
          if (!a.freeze) continue
          const reps = a.active / a.dur
          const frac = reps - Math.floor(reps)
          prop = frac < 1e-9 ? 1 : frac
        } else prop = (local % a.dur) / a.dur
        const kt = a.kt
        let k = a.lastKeyIdx
        if (k >= 0 && k < n && kt[k] <= prop && (k === n - 1 || prop < kt[k + 1])) lo = k
        else if (k + 1 < n && kt[k + 1] <= prop && (k + 2 === n || prop < kt[k + 2])) { lo = k + 1; a.lastKeyIdx = lo }
        else {
          let l = 0, h = n - 1
          while (l < h) {
            const mid = (l + h + 1) >> 1
            if (kt[mid] <= prop) l = mid; else h = mid - 1
          }
          lo = l
          a.lastKeyIdx = lo
        }
        if (!a.discrete && lo < n - 1) {
          const span = kt[lo + 1] - kt[lo]
          u = span > 0 ? (prop - kt[lo]) / span : 1
          lerp = true
        }
      } else if (a.dur !== Infinity) {
        if (t - begin >= a.active && !a.freeze) continue
      }
      const kind = a.kind
      if (kind === ANIM_TRANSLATE) {
        let vx = a.tx[lo], vy = a.ty[lo]
        if (lerp) {
          vx = Math.round((vx + (a.tx[lo + 1] - vx) * u) * 1e4) / 1e4
          vy = Math.round((vy + (a.ty[lo + 1] - vy) * u) * 1e4) / 1e4
        }
        if (a.additive) { dx += vx * p.sx; dy += vy * p.sy } else { dx = vx * p.sx; dy = vy * p.sy }
      } else if (kind === ANIM_MOTION) {
        let kp = a.numVals[lo]
        if (lerp) kp = Math.round((kp + (a.numVals[lo + 1] - kp) * u) * 1e4) / 1e4
        sampleMotion(a.motion, kp, _mp)
        if (a.additive) { dx += _mp[0] * p.sx; dy += _mp[1] * p.sy } else { dx = _mp[0] * p.sx; dy = _mp[1] * p.sy }
      } else if (kind === ANIM_OPACITY) {
        let v = a.numVals[lo]
        if (lerp) v = Math.round((v + (a.numVals[lo + 1] - v) * u) * 1e4) / 1e4
        opacity = v
      } else if (kind === ANIM_FILL_OPACITY) {
        let v = a.numVals[lo]
        if (lerp) v = Math.round((v + (a.numVals[lo + 1] - v) * u) * 1e4) / 1e4
        fillOpacity = v
      } else if (kind === ANIM_WIDTH && p.baseWidth > 0) {
        let v = a.numVals[lo]
        if (lerp) v = Math.round((v + (a.numVals[lo + 1] - v) * u) * 1e4) / 1e4
        wide = v / p.baseWidth
      } else if (kind === ANIM_X && p.baseX === p.baseX) {
        let v = a.numVals[lo]
        if (lerp) v = Math.round((v + (a.numVals[lo + 1] - v) * u) * 1e4) / 1e4
        dx += (v - p.baseX) * p.sx
      } else if (kind === ANIM_Y && p.baseY === p.baseY) {
        let v = a.numVals[lo]
        if (lerp) v = Math.round((v + (a.numVals[lo + 1] - v) * u) * 1e4) / 1e4
        dy += (v - p.baseY) * p.sy
      } else if (kind === ANIM_FILL) {
        fill = String(a.c.vals[lo])
      } else if (kind === ANIM_SHOWN) {
        shown = a.boolVals[lo] === 1
      }
    }
    if (!shown) opacity = 0
    const alpha = (Number.isFinite(opacity) ? opacity : 1) * (Number.isFinite(fillOpacity) ? fillOpacity : 1)
    const state = out[i] ?? (out[i] = {})
    state.dx = Math.round(dx) + (up ? up.dx : 0); state.dy = Math.round(dy) + (up ? up.dy : 0)
    state.alpha = Math.max(0, Math.min(1, alpha)) * (up ? up.alpha : 1)
    state.wide = wide; state.fill = fill ?? (up ? up.fill : null)
  }
  return out
}
