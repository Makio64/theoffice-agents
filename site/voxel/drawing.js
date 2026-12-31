/**
 * The pixel office's drawing, read as a scene. The plugin's renderer (plugin/lib/svg.mjs) returns an SVG of rects on
 * the art's pixel grid, its sprites named (`rm-desk`, `c-f-typeA`, `rm-mon`…) and placed with <use>, its motion in
 * SMIL. `readDrawing` flattens it to what the voxel office builds from (relief.js):
 * - `ops`: every paint in paint order, a rect `{ x, y, w, h, rgb, a, tags, furn, part }` (`tags`: the sprites it sits
 *   in, outermost first; `furn`: the placed group it belongs to, a desk or a table; `part`: the moving part it belongs
 *   to, 0 for none), and every line of text `{ type: 'text', x, y, size, anchor, spans, a, part, clip }`;
 * - `parts`: what moves: an element with SMIL children, `{ id, parent, anims, base, clip }` (`anims`: timelapse-player
 *   animSpec's; `base`: the animated attributes' own values; `clip`: the window it is seen through, a clip-path's
 *   box in the drawing's pixels: a replay's seat is a strip of its sessions sliding behind one, its clock a column of
 *   lines rolling behind another). A still paint is cut to its window here;
 * - `hits`: what has a tooltip (`<title>`): `{ tip, x0, y0, x1, y1, part }`.
 * Pure: no DOM, so it runs in Node's tests as in the page. It reads what the renderer writes (paths of M h v H V L z,
 * rects, patterns, <use>, translate and scale), not SVG at large.
 */
import { animSpec } from '../../plugin/lib/timelapse-player.mjs'

const SMIL = new Set(['animate', 'animateTransform', 'animateMotion', 'set', 'animateColor'])
const SKIP = new Set(['defs', 'title', 'desc', 'pattern', 'clipPath', 'style', 'linearGradient', 'radialGradient', 'mask', 'filter'])
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e] ?? m))

/** A small XML reader for the renderer's own markup: `{ tag, attrs, kids }`, a text node `{ text }`. */
export function parseXml(text) {
  const root = { tag: '#root', attrs: {}, kids: [] }
  const stack = [root]
  let top = root
  const len = text.length
  let i = 0
  while (i < len) {
    const lt = text.indexOf('<', i)
    if (lt < 0) {
      if (i < len && stack.length > 1) {
        const raw = text.slice(i)
        top.kids.push({ text: raw.indexOf('&') >= 0 ? decode(raw) : raw })
      }
      break
    }
    if (lt > i && stack.length > 1) {
      const raw = text.slice(i, lt)
      top.kids.push({ text: raw.indexOf('&') >= 0 ? decode(raw) : raw })
    }
    const c1 = text.charCodeAt(lt + 1)
    if (c1 === 47) { // </tag>
      const gt = text.indexOf('>', lt + 2)
      if (gt < 0) break
      if (stack.length > 1) { stack.pop(); top = stack[stack.length - 1] }
      i = gt + 1
      continue
    }
    if (c1 === 33) { // <!-- ... -->
      const end = text.indexOf('-->', lt + 4)
      i = end < 0 ? len : end + 3
      continue
    }
    if (c1 === 63) { // <? ... ?>
      const end = text.indexOf('?>', lt + 2)
      i = end < 0 ? len : end + 2
      continue
    }
    let j = lt + 1
    while (j < len) {
      const ch = text.charCodeAt(j)
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 47 || ch === 62) break
      j++
    }
    const tag = text.slice(lt + 1, j)
    const attrs = Object.create(null)
    let selfClose = false
    while (j < len) {
      let ch = text.charCodeAt(j)
      while (j < len && (ch === 32 || ch === 9 || ch === 10 || ch === 13)) { j++; ch = text.charCodeAt(j) }
      if (ch === 62) { j++; break } // >
      if (ch === 47) { selfClose = true; j++; while (j < len && text.charCodeAt(j) !== 62) j++; j++; break } // />
      const nameStart = j
      while (j < len) {
        ch = text.charCodeAt(j)
        if (ch === 61 || ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 62) break
        j++
      }
      const name = text.slice(nameStart, j)
      while (j < len && text.charCodeAt(j) !== 61) j++
      j++ // skip '='
      while (j < len && text.charCodeAt(j) <= 32) j++
      const quote = text.charCodeAt(j++)
      const valEnd = text.indexOf(quote === 39 ? "'" : '"', j)
      if (valEnd < 0) { i = len; break }
      const rawVal = text.slice(j, valEnd)
      attrs[name] = rawVal.indexOf('&') >= 0 ? decode(rawVal) : rawVal
      j = valEnd + 1
    }
    const node = { tag, attrs, kids: [] }
    top.kids.push(node)
    if (!selfClose) { stack.push(node); top = node }
    i = j
  }
  return root.kids.find(k => k.tag === 'svg') ?? root
}

const rgbCache = new Map()
const rgbOf = str => {
  const cached = rgbCache.get(str)
  if (cached !== undefined) return cached
  let h = String(str).trim()
  let out = null
  if (h[0] === '#') {
    h = h.slice(1)
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
    const n = parseInt(h.slice(0, 6), 16)
    if (h.length >= 6 && Number.isFinite(n)) out = [n >> 16, (n >> 8) & 255, n & 255]
  }
  if (rgbCache.size < 4096) rgbCache.set(str, out)
  return out
}
const textOf = node => node.kids.map(k => (k.text != null ? k.text : textOf(k))).join('')
const EMPTY_TAGS = []
const RE_TRANSLATE_SIMPLE = /^translate\(\s*(-?\d*\.?\d+(?:e-?\d+)?)(?:[\s,]+(-?\d*\.?\d+(?:e-?\d+)?))?\s*\)$/i
const RE_TRANSFORM_ALL = /(translate|scale)\(([^)]*)\)/g
const RE_PATH_TOKS = /[MmHhVvLlZz]|-?\d*\.?\d+(?:e-?\d+)?/g

// Fast zero-allocation scanner for axis-aligned rect subpaths emitted by svg.mjs (M x y h w v ht h -w z / H / V).
// Returns false on any non-rect command so pathOp falls back to outlines().
const _numSt = { i: 0 }
function isWsOrComma(c) { return c === 32 || c === 9 || c === 10 || c === 13 || c === 44 }
function readNum(d, len) {
  let i = _numSt.i
  while (i < len && isWsOrComma(d.charCodeAt(i))) i++
  const start = i
  let neg = false
  if (i < len) {
    const sc = d.charCodeAt(i)
    if (sc === 45) { neg = true; i++ } else if (sc === 43) i++
  }
  let val = 0, digits = false
  while (i < len) {
    const c = d.charCodeAt(i)
    if (c >= 48 && c <= 57) { val = val * 10 + (c - 48); digits = true; i++ } else break
  }
  if (i < len && d.charCodeAt(i) === 46) {
    i++
    let div = 1
    while (i < len) {
      const c = d.charCodeAt(i)
      if (c >= 48 && c <= 57) { val = val * 10 + (c - 48); div *= 10; digits = true; i++ } else break
    }
    val /= div
  }
  if (!digits) return NaN
  if (i < len && (d.charCodeAt(i) === 101 || d.charCodeAt(i) === 69)) {
    let j = i + 1
    if (j < len && (d.charCodeAt(j) === 45 || d.charCodeAt(j) === 43)) j++
    let ed = false
    while (j < len) { const c = d.charCodeAt(j); if (c >= 48 && c <= 57) { ed = true; j++ } else break }
    if (ed) { _numSt.i = j; return parseFloat(d.slice(start, j)) }
  }
  _numSt.i = i
  return neg ? -val : val
}
function scanSimpleRects(d, out) {
  const len = d.length
  _numSt.i = 0
  let count = 0
  let cx = 0, cy = 0
  while (_numSt.i < len) {
    while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
    if (_numSt.i >= len) break
    const c0 = d.charCodeAt(_numSt.i++)
    if (c0 !== 77 && c0 !== 109) return -1
    const mx = readNum(d, len), my = readNum(d, len)
    if (!Number.isFinite(mx) || !Number.isFinite(my)) return -1
    const x0 = c0 === 77 ? mx : cx + mx, y0 = c0 === 77 ? my : cy + my
    while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
    if (_numSt.i >= len) return -1
    const c1 = d.charCodeAt(_numSt.i++)
    let rx = x0, ry = y0, rw = 0, rh = 0
    if (c1 === 104 || c1 === 72) {
      const v1 = readNum(d, len)
      if (!Number.isFinite(v1)) return -1
      const x1 = c1 === 104 ? x0 + v1 : v1
      while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
      if (_numSt.i >= len) return -1
      const c2 = d.charCodeAt(_numSt.i++)
      if (c2 !== 118 && c2 !== 86) return -1
      const v2 = readNum(d, len)
      if (!Number.isFinite(v2)) return -1
      const y1 = c2 === 118 ? y0 + v2 : v2
      while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
      if (_numSt.i >= len) return -1
      const c3 = d.charCodeAt(_numSt.i++)
      if (c3 !== 104 && c3 !== 72) return -1
      const v3 = readNum(d, len)
      if (!Number.isFinite(v3)) return -1
      const x2 = c3 === 104 ? x1 + v3 : v3
      if (Math.abs(x2 - x0) > 1e-9) return -1
      rx = x0 < x1 ? x0 : x1; rw = x0 < x1 ? x1 - x0 : x0 - x1
      ry = y0 < y1 ? y0 : y1; rh = y0 < y1 ? y1 - y0 : y0 - y1
    } else if (c1 === 118 || c1 === 86) {
      const v1 = readNum(d, len)
      if (!Number.isFinite(v1)) return -1
      const y1 = c1 === 118 ? y0 + v1 : v1
      while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
      if (_numSt.i >= len) return -1
      const c2 = d.charCodeAt(_numSt.i++)
      if (c2 !== 104 && c2 !== 72) return -1
      const v2 = readNum(d, len)
      if (!Number.isFinite(v2)) return -1
      const x1 = c2 === 104 ? x0 + v2 : v2
      while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
      if (_numSt.i >= len) return -1
      const c3 = d.charCodeAt(_numSt.i++)
      if (c3 !== 118 && c3 !== 86) return -1
      const v3 = readNum(d, len)
      if (!Number.isFinite(v3)) return -1
      const y2 = c3 === 118 ? y1 + v3 : v3
      if (Math.abs(y2 - y0) > 1e-9) return -1
      rx = x0 < x1 ? x0 : x1; rw = x0 < x1 ? x1 - x0 : x0 - x1
      ry = y0 < y1 ? y0 : y1; rh = y0 < y1 ? y1 - y0 : y0 - y1
    } else return -1
    while (_numSt.i < len && isWsOrComma(d.charCodeAt(_numSt.i))) _numSt.i++
    if (_numSt.i < len) {
      const cz = d.charCodeAt(_numSt.i)
      if (cz === 122 || cz === 90) _numSt.i++
      else return -1
    }
    cx = x0; cy = y0
    const off = count * 4
    out[off] = rx; out[off + 1] = ry; out[off + 2] = rw; out[off + 3] = rh
    count++
  }
  return count
}

export function readDrawing(svgText, { prefix = '', schedule, elapsed = 0 } = {}) {
  const cues = new Set(), helpers = []
  const root = parseXml(svgText)
  const strip = id => (prefix && id.startsWith(prefix) ? id.slice(prefix.length) : id)
  const byId = new Map()
  ;(function index(node) { if (node.attrs?.id) byId.set(node.attrs.id, node); for (const k of node.kids ?? []) if (k.tag) index(k) })(root)
  const ref = href => byId.get(String(href ?? '').replace(/^#/, ''))
  const [, , W, H] = String(root.attrs.viewBox ?? '0 0 0 0').split(/[\s,]+/).map(Number)
  let sink = []
  const parts = [{ id: 0, parent: -1, anims: [], base: {} }], hits = []
  let furnSeq = 0
  const base = { tx: 0, ty: 0, sx: 1, sy: 1, fill: '#000', fillOpacity: 1, stroke: 'none', strokeWidth: 1, strokeOpacity: 1, dash: null, strokeFirst: false, color: '#000', opacity: 1, fontSize: 10, anchor: 'start', weight: '400', tags: EMPTY_TAGS, furn: 0, inUse: false, part: 0, clip: null }
  const num = (node, name, d = 0) => { const v = node.attrs[name]; return v == null ? d : parseFloat(v) }
  const rectBuf = []

  /** The state under `node`: its presentation attributes over its parent's. `animated`: attributes SMIL drives. */
  function inherit(node, s, animated) {
    const a = node.attrs
    let n = s
    if (a.fill != null) { if (n === s) n = { ...s }; n.fill = a.fill }
    if (a['fill-opacity'] != null && !animated?.has('fill-opacity')) { if (n === s) n = { ...s }; n.fillOpacity = parseFloat(a['fill-opacity']) }
    if (animated?.has('fill-opacity')) { if (n === s) n = { ...s }; n.fillOpacity = 1 }
    if (a.stroke != null) { if (n === s) n = { ...s }; n.stroke = a.stroke }
    if (a['stroke-width'] != null) { if (n === s) n = { ...s }; n.strokeWidth = parseFloat(a['stroke-width']) }
    if (a['stroke-opacity'] != null) { if (n === s) n = { ...s }; n.strokeOpacity = parseFloat(a['stroke-opacity']) }
    if (a['stroke-dasharray'] != null) { if (n === s) n = { ...s }; n.dash = a['stroke-dasharray'].split(/[\s,]+/).map(Number) }
    if (a['paint-order'] === 'stroke') { if (n === s) n = { ...s }; n.strokeFirst = true }
    if (a.color != null) { if (n === s) n = { ...s }; n.color = a.color }
    // an opacity SMIL drives is the part's to say (a frame that starts hidden is still drawn)
    if (a.opacity != null && !animated?.has('opacity')) { if (n === s) n = { ...s }; n.opacity = s.opacity * parseFloat(a.opacity) }
    if (a['font-size'] != null) { if (n === s) n = { ...s }; n.fontSize = parseFloat(a['font-size']) }
    if (a['text-anchor'] != null) { if (n === s) n = { ...s }; n.anchor = a['text-anchor'] }
    if (a['font-weight'] != null) { if (n === s) n = { ...s }; n.weight = a['font-weight'] }
    if (a.id) {
      const id = strip(a.id)
      if (id && s.tags.at(-1) !== id) { if (n === s) n = { ...s }; n.tags = s.tags.length ? [...s.tags, id] : [id] }
    }
    // (a transform SMIL drives is the part's to say: the animation replaces the element's own)
    if (a.transform && !animated?.has('transform')) {
      const tr = a.transform
      const sim = RE_TRANSLATE_SIMPLE.exec(tr)
      if (n === s) n = { ...s }
      if (sim) {
        n.tx += n.sx * parseFloat(sim[1])
        if (sim[2] != null) n.ty += n.sy * parseFloat(sim[2])
      } else {
        RE_TRANSFORM_ALL.lastIndex = 0
        for (let m; (m = RE_TRANSFORM_ALL.exec(tr));) {
          const v = m[2].split(/[\s,]+/).map(Number)
          if (m[1] === 'translate') { n.tx += n.sx * v[0]; n.ty += n.sy * (v[1] ?? 0) } else { n.sx *= v[0]; n.sy *= v[1] ?? v[0] }
        }
      }
    }
    // a window (clip-path): its outline's box, in this element's own space
    if (a['clip-path'] != null) {
      const window = /^url\(#(.+)\)$/.exec(a['clip-path'])
      if (window) {
        const pts = (byId.get(window[1])?.kids ?? []).flatMap(k => (k.tag === 'path' ? outlines(k.attrs.d).flatMap(sp => sp.pts) : k.tag === 'rect' ? [[num(k, 'x'), num(k, 'y')], [num(k, 'x') + num(k, 'width'), num(k, 'y') + num(k, 'height')]] : []))
        if (pts.length) {
          if (n === s) n = { ...s }
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
          for (let i = 0; i < pts.length; i++) {
            const px = n.tx + n.sx * pts[i][0], py = n.ty + n.sy * pts[i][1]
            if (px < x0) x0 = px; if (px > x1) x1 = px
            if (py < y0) y0 = py; if (py > y1) y1 = py
          }
          const box = { x0, y0, x1, y1 }
          n.clip = s.clip ? { x0: Math.max(box.x0, s.clip.x0), y0: Math.max(box.y0, s.clip.y0), x1: Math.min(box.x1, s.clip.x1), y1: Math.min(box.y1, s.clip.y1) } : box
        }
      }
    }
    return n
  }
  function emit(s, x, y, w, h, rgb, a) {
    let X = s.tx + s.sx * x, Y = s.ty + s.sy * y, Wd = s.sx * w, Ht = s.sy * h
    if (Wd < 0) { X += Wd; Wd = -Wd }
    if (Ht < 0) { Y += Ht; Ht = -Ht }
    // a still paint is cut to its window; a moving part's is cut where it is at each moment (the part's `clip`)
    if (s.clip && !s.part) {
      const x1 = Math.min(X + Wd, s.clip.x1), y1 = Math.min(Y + Ht, s.clip.y1)
      X = Math.max(X, s.clip.x0); Y = Math.max(Y, s.clip.y0); Wd = x1 - X; Ht = y1 - Y
      if (!(Wd > 0 && Ht > 0)) return
    }
    sink.push({ x: X, y: Y, w: Wd, h: Ht, rgb, a: a * s.opacity, tags: s.tags, furn: s.furn, part: s.part })
  }
  function fillRect(s, x, y, w, h, paint, alpha) {
    if (!paint || paint === 'none' || paint === 'transparent' || !(w > 0 && h > 0) || !(alpha > 0)) return
    if (paint === 'currentColor') paint = s.color
    const m = /^url\(#(.+)\)$/.exec(paint)
    if (m) return patternRect(s, byId.get(m[1]), x, y, w, h, alpha)
    const rgb = rgbOf(paint)
    if (rgb) emit(s, x, y, w, h, rgb, alpha)
  }
  const tiles = new Map()
  function patternRect(s, pat, x, y, w, h, alpha) {
    if (!pat) return
    const attr = name => { for (let p = pat, n = 0; p && n < 8; p = ref(p.attrs.href), n++) if (p.attrs[name] != null) return p.attrs[name]; return null }
    const pid = pat.attrs.id
    if (!tiles.has(pid)) {
      let content = pat
      for (let n = 0; content && !content.kids.some(k => k.tag) && content.attrs.href && n < 8; n++) content = ref(content.attrs.href)
      const keep = sink; sink = []
      for (const c of content?.kids ?? []) if (c.tag) walk(c, { ...base })
      tiles.set(pid, sink); sink = keep
    }
    const pw = parseFloat(attr('width')), ph = parseFloat(attr('height')), px0 = parseFloat(attr('x') ?? 0), py0 = parseFloat(attr('y') ?? 0)
    if (!(pw > 0 && ph > 0)) return
    const mt = /matrix\(([^)]*)\)/.exec(attr('patternTransform') ?? '')?.[1].split(/[\s,]+/).map(Number) ?? [1, 0, 0, 1, 0, 0]
    const flip = mt[0] < 0, e = mt[4], f = mt[5]
    const rx0 = flip ? e - (x + w) : x - e, rx1 = rx0 + w, ry0 = y - f, ry1 = ry0 + h
    const tagged = { ...s, tags: [...s.tags, strip(pid)] }
    for (let ky = Math.floor((ry0 - py0) / ph); py0 + ky * ph < ry1; ky++) for (let kx = Math.floor((rx0 - px0) / pw); px0 + kx * pw < rx1; kx++) {
      const ox = px0 + kx * pw, oy = py0 + ky * ph
      for (const c of tiles.get(pid)) {
        const cx0 = Math.max(ox + Math.max(0, c.x), rx0), cx1 = Math.min(ox + Math.min(pw, c.x + c.w), rx1)
        const cy0 = Math.max(oy + Math.max(0, c.y), ry0), cy1 = Math.min(oy + Math.min(ph, c.y + c.h), ry1)
        if (cx1 > cx0 && cy1 > cy0) emit(tagged, flip ? e - cx1 : cx0 + e, cy0 + f, cx1 - cx0, cy1 - cy0, c.rgb, c.a * alpha)
      }
    }
  }
  function strokeLine(s, x0, y0, x1, y1, state) {
    const sw = s.strokeWidth, rgb = rgbOf(s.stroke === 'currentColor' ? s.color : s.stroke)
    if (!rgb) return
    const horizontal = Math.abs(y1 - y0) < 1e-6, vertical = Math.abs(x1 - x0) < 1e-6
    if (!horizontal && !vertical) return
    const len = horizontal ? Math.abs(x1 - x0) : Math.abs(y1 - y0), dir = (horizontal ? x1 - x0 : y1 - y0) < 0 ? -1 : 1
    const piece = (a, b) => {
      if (b - a <= 0) return
      if (horizontal) emit(s, dir > 0 ? x0 + a : x0 - b, y0 - sw / 2, b - a, sw, rgb, s.strokeOpacity)
      else emit(s, x0 - sw / 2, dir > 0 ? y0 + a : y0 - b, sw, b - a, rgb, s.strokeOpacity)
    }
    if (!s.dash || !s.dash.some(d => d > 0)) return piece(0, len)
    const pattern = s.dash.length % 2 ? [...s.dash, ...s.dash] : s.dash, cycle = pattern.reduce((a, b) => a + b, 0)
    for (let at = 0; at < len - 1e-6;) {
      let k = 0, phase = state.pos % cycle
      while (phase >= pattern[k]) { phase -= pattern[k]; k = (k + 1) % pattern.length }
      const step = Math.min(pattern[k] - phase, len - at)
      if (k % 2 === 0) piece(at, at + step)
      at += step; state.pos += step
    }
  }
  /** A path's outlines as points: the renderer writes M m h H v V L l z. */
  function outlines(d) {
    const toks = String(d ?? '').match(RE_PATH_TOKS) || []
    let i = 0, cmd = '', cx = 0, cy = 0, x0 = 0, y0 = 0, sub = null
    const subs = [], next = () => parseFloat(toks[i++])
    while (i < toks.length) {
      if (/[A-Za-z]/.test(toks[i])) cmd = toks[i++]
      if (cmd === 'z' || cmd === 'Z') { if (sub) sub.closed = true; cx = x0; cy = y0; sub = null; if (i < toks.length && !/[A-Za-z]/.test(toks[i])) i++; continue }
      if (i >= toks.length) break
      if (cmd === 'M' || cmd === 'm') {
        if (cmd === 'M') { cx = next(); cy = next() } else { cx += next(); cy += next() }
        x0 = cx; y0 = cy; sub = { pts: [[cx, cy]], closed: false }; subs.push(sub); cmd = cmd === 'M' ? 'L' : 'l'; continue
      }
      if (!sub) { sub = { pts: [[cx, cy]], closed: false }; subs.push(sub) }
      if (cmd === 'h') cx += next(); else if (cmd === 'H') cx = next(); else if (cmd === 'v') cy += next(); else if (cmd === 'V') cy = next()
      else if (cmd === 'L') { cx = next(); cy = next() } else if (cmd === 'l') { cx += next(); cy += next() } else { i++; continue }
      sub.pts.push([cx, cy])
    }
    return subs
  }
  function pathOp(node, s) {
    const hasStroke = s.stroke && s.stroke !== 'none'
    const hasFill = s.fill && s.fill !== 'none'
    if (!hasStroke) {
      if (!hasFill) return
      const d = node.attrs.d
      if (d) {
        const nRects = scanSimpleRects(d, rectBuf)
        if (nRects >= 0) {
          for (let i = 0; i < nRects; i++) fillRect(s, rectBuf[i * 4], rectBuf[i * 4 + 1], rectBuf[i * 4 + 2], rectBuf[i * 4 + 3], s.fill, s.fillOpacity)
          return
        }
      }
    }
    const subs = outlines(node.attrs.d)
    const doStroke = () => {
      if (!hasStroke) return
      for (const sp of subs) {
        const state = { pos: 0 }, pts = sp.closed ? [...sp.pts, sp.pts[0]] : sp.pts
        for (let k = 1; k < pts.length; k++) strokeLine(s, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1], state)
      }
    }
    const doFill = () => {
      if (!hasFill) return
      for (const sp of subs) {
        const p = sp.pts
        if (p.length < 3) continue
        if (p.length <= 5) {
          let x0 = p[0][0], x1 = x0, y0 = p[0][1], y1 = y0, ok = true
          for (let k = 1; k < p.length; k++) {
            const qx = p[k][0], qy = p[k][1]
            if (qx !== x0 && qx !== x1) { if (x0 === x1) x1 = qx; else { ok = false; break } }
            if (qy !== y0 && qy !== y1) { if (y0 === y1) y1 = qy; else { ok = false; break } }
          }
          if (ok && x0 !== x1 && y0 !== y1) {
            fillRect(s, Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0), s.fill, s.fillOpacity)
            continue
          }
        }
        // any other outline (a lamp's cone): a row of pixels at a time
        let minX = Infinity, minY = Infinity, maxY = -Infinity
        for (let k = 0; k < p.length; k++) { if (p[k][1] < minY) minY = p[k][1]; if (p[k][1] > maxY) maxY = p[k][1]; if (p[k][0] < minX) minX = p[k][0] }
        for (let y = Math.floor(minY); y < Math.ceil(maxY); y++) {
          const yc = y + .5, cuts = []
          for (let k = 0; k < p.length; k++) { const a = p[k], b = p[(k + 1) % p.length]; if ((a[1] <= yc) !== (b[1] <= yc)) cuts.push(a[0] + (yc - a[1]) / (b[1] - a[1]) * (b[0] - a[0])) }
          cuts.sort((a, b) => a - b)
          for (let k = 0; k + 1 < cuts.length; k += 2) { const a = Math.round(cuts[k]), b = Math.round(cuts[k + 1]); if (b > a) fillRect(s, a, y, b - a, 1, s.fill, s.fillOpacity) }
        }
      }
    }
    if (s.strokeFirst) { doStroke(); doFill() } else { doFill(); doStroke() }
  }
  /** A <text>: a line for itself and one for every tspan placed with x or y, each its spans (a span's `a`: an unseen one still takes its room). */
  function textOp(node, s) {
    const lines = []
    let line = null
    const start = (x, y) => { line = { x, y, spans: [] }; lines.push(line) }
    start(num(node, 'x'), num(node, 'y'))
    const add = (k, st) => {
      if (k.text != null) { if (k.text) line.spans.push({ text: k.text, fill: st.fill === 'currentColor' ? st.color : st.fill, weight: st.weight, a: st.fillOpacity }); return }
      if (k.tag !== 'tspan') return
      const t = inherit(k, st)
      if (k.attrs.x != null || k.attrs.y != null) start(k.attrs.x != null ? parseFloat(k.attrs.x) : line.x, k.attrs.y != null ? parseFloat(k.attrs.y) : line.y)
      for (const c of k.kids) add(c, t)
    }
    for (const k of node.kids) add(k, s)
    for (const l of lines) {
      if (!l.spans.some(sp => sp.a > 0 && sp.text.trim())) continue
      sink.push({ type: 'text', x: s.tx + s.sx * l.x, y: s.ty + s.sy * l.y, size: s.fontSize * Math.abs(s.sy), anchor: s.anchor, spans: l.spans, a: s.opacity, tags: s.tags, furn: s.furn, part: s.part, clip: s.clip })
    }
  }
  function boundsSince(from, part) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = from; i < sink.length; i++) { const o = sink[i]; if (o.type) continue; x0 = Math.min(x0, o.x); y0 = Math.min(y0, o.y); x1 = Math.max(x1, o.x + o.w); y1 = Math.max(y1, o.y + o.h) }
    return x1 > x0 ? { x0, y0, x1, y1, part } : null
  }
  function walk(node, s) {
    const tag = node.tag
    if (!tag || SKIP.has(tag) || SMIL.has(tag)) return
    // what SMIL drives on this element makes it a moving part of its own
    if (schedule && node.attrs['data-helpers']) helpers.push(...node.attrs['data-helpers'].split(' '))
    const kids = node.kids
    let smil = null, title = null
    if (kids.length) {
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i]
        if (!k.tag) continue
        if (title === null && k.tag === 'title') title = k
        if (SMIL.has(k.tag)) {
          const a = animSpec(k.tag, name => k.attrs[name] ?? null)
          if (!a) continue
          if (schedule && k.attrs['data-cue']) {
            a.cue = k.attrs['data-cue']
            a.spec.begin = Number(k.attrs['data-lag'])
            cues.add(a.cue)
          }
          a.order = smil ? smil.length : 0
          if (smil) smil.push(a); else smil = [a]
        }
      }
    }
    const animated = smil ? new Set(smil.map(a => a.attr)) : null
    s = inherit(node, s, animated)
    if (animated) {
      const b = {}
      for (const name of animated) if (node.attrs[name] != null) b[name] = node.attrs[name]
      if (tag === 'rect') Object.assign(b, { rx: s.tx + s.sx * num(node, 'x'), ry: s.ty + s.sy * num(node, 'y'), rw: s.sx * num(node, 'width'), rh: s.sy * num(node, 'height') })
      parts.push({ id: parts.length, parent: s.part, anims: smil, base: b, sx: s.sx, sy: s.sy, clip: s.clip })
      s = { ...s, part: parts.length - 1 }
    }
    const from = title ? sink.length : 0
    if (tag === 'svg' || tag === 'g' || tag === 'symbol' || tag === 'a') {
      // a placed group of the drawing itself (a desk, the meeting table): its unnamed paints belong together
      if (tag === 'g' && !s.inUse && node.attrs.transform) s = { ...s, furn: ++furnSeq }
      for (let i = 0; i < kids.length; i++) walk(kids[i], s)
    } else if (tag === 'use') {
      const target = ref(node.attrs.href ?? node.attrs['xlink:href'])
      if (target) walk(target, { ...s, tx: s.tx + s.sx * num(node, 'x'), ty: s.ty + s.sy * num(node, 'y'), inUse: true })
    } else if (tag === 'path') pathOp(node, s)
    else if (tag === 'rect') fillRect(s, num(node, 'x'), num(node, 'y'), num(node, 'width'), num(node, 'height'), s.fill, s.fillOpacity)
    else if (tag === 'text') textOp(node, s)
    if (title && tag !== 'svg') {
      const tip = textOf(title).trim()
      let box = boundsSince(from, s.part)
      // a hover target is drawn with no paint at all: its outline is its place
      if (!box && tag === 'path') {
        const pts = outlines(node.attrs.d).flatMap(sp => sp.pts)
        if (pts.length) box = { x0: s.tx + Math.min(...pts.map(p => p[0])), y0: s.ty + Math.min(...pts.map(p => p[1])), x1: s.tx + Math.max(...pts.map(p => p[0])), y1: s.ty + Math.max(...pts.map(p => p[1])), part: s.part }
      }
      if (tip && box) hits.push({ tip, ...box })
    }
  }
  walk(root, base)
  // Rebuilding the geometry for a new snapshot must leave the city clock
  // running. Offset only the one-shot animations by their original start.
  if (cues.size) {
    const starts = schedule(cues, helpers, elapsed)
    for (const part of parts) for (const a of part.anims) {
      if (!a.cue) continue
      const start = starts.get(a.cue)
      a.spec.begin = Number.isFinite(start) ? start + a.spec.begin : 'indefinite'
    }
  }
  const data = name => { const v = Number(root.attrs[name]); return Number.isFinite(v) ? v : 0 }
  return {
    W, H, ops: sink, parts, hits,
    alt: root.attrs['aria-label'] ?? '',
    // a replay says how it runs on its root (renderTimelapse)
    lapse: root.attrs['data-timelapse'] ? { kind: root.attrs['data-timelapse'], loop: data('data-loop'), slots: data('data-slots'), slotSeconds: data('data-slot-seconds'), hold: data('data-hold') } : null,
  }
}
