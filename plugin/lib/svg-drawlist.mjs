// PURE zero-DOM, zero-node:* SVG -> flat 2D draw-op stream compiler.
// Designed for macOS JavaScriptCore + CoreGraphics/CoreText (zero WebKit, zero Node),
// browsers, and headless tests. Supports renderSvg, onBeat, renderTimelapse,
// renderMenu, and renderPeriod SVGs with exact clip/pattern/transform/SMIL parity.
import { momentSchedule } from './live-moments.mjs'

const ESC_RX = /&(?:amp|lt|gt|quot|apos|#x[0-9a-fA-F]+|#\d+);/g
const TF_RX = /(translate|scale|matrix)\(([^)]*)\)/g
const NUM_RX = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
const BEGIN_REF_RX = /^([A-Za-z_][\w-]*)\.(begin|end)(?:([+-])([\d.]+)(ms|s)?)?$/
const DASH_SEP_RX = /[\s,]+/
const STYLE_BG_RX = /background\s*:\s*([^;]+)/i

function decodeXml(s) {
  if (!s || s.indexOf('&') < 0) return s
  return s.replace(ESC_RX, (m) => {
    if (m === '&amp;') return '&'
    if (m === '&lt;') return '<'
    if (m === '&gt;') return '>'
    if (m === '&quot;') return '"'
    if (m === '&apos;') return "'"
    if (m.charCodeAt(2) === 120 || m.charCodeAt(2) === 88) {
      return String.fromCodePoint(parseInt(m.slice(3, -1), 16))
    }
    return String.fromCodePoint(parseInt(m.slice(2, -1), 10))
  })
}

function isWs(c) {
  return c === 32 || c === 9 || c === 10 || c === 13
}

function isNameChar(c) {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
    c === 45 || c === 95 || c === 58 || c === 46
}

/**
 * Fast char-code XML tokenizer returning a lightweight AST root node:
 * `{ tag, low, attrs, children, textNodes }`. Zero DOMParser, zero Node APIs.
 */
export function parseSvgXml(src) {
  const s = String(src || '')
  const len = s.length
  let i = 0
  const root = { tag: '#doc', low: '#doc', attrs: Object.create(null), children: [], parts: null }
  const stack = [root]

  while (i < len) {
    const lt = s.indexOf('<', i)
    if (lt < 0) break
    if (lt > i) {
      const parent = stack[stack.length - 1]
      if (parent.low === 'text' || parent.low === 'tspan' || parent.low === 'title') {
        const txt = decodeXml(s.slice(i, lt))
        if (txt) {
          if (!parent.parts) parent.parts = []
          parent.parts.push({ type: 'text', value: txt })
        }
      }
    }
    i = lt + 1
    if (i >= len) break
    const c1 = s.charCodeAt(i)
    // Comment <!-- ... -->
    if (c1 === 33 && s.charCodeAt(i + 1) === 45 && s.charCodeAt(i + 2) === 45) {
      const end = s.indexOf('-->', i + 3)
      i = end < 0 ? len : end + 3
      continue
    }
    // CDATA <![CDATA[ ... ]]>
    if (c1 === 33 && s.startsWith('![CDATA[', i)) {
      const end = s.indexOf(']]>', i + 8)
      const val = end < 0 ? s.slice(i + 8) : s.slice(i + 8, end)
      const parent = stack[stack.length - 1]
      if (val && (parent.low === 'text' || parent.low === 'tspan' || parent.low === 'title')) {
        if (!parent.parts) parent.parts = []
        parent.parts.push({ type: 'text', value: val })
      }
      i = end < 0 ? len : end + 3
      continue
    }
    // Processing instruction <? ... ?> or <!DOCTYPE ...>
    if (c1 === 63) {
      const end = s.indexOf('?>', i + 1)
      i = end < 0 ? len : end + 2
      continue
    }
    if (c1 === 33) {
      const end = s.indexOf('>', i + 1)
      i = end < 0 ? len : end + 1
      continue
    }
    // Closing tag </name>
    if (c1 === 47) {
      const end = s.indexOf('>', i + 1)
      if (end < 0) break
      const closeLow = s.slice(i + 1, end).trim().toLowerCase()
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].low === closeLow) {
          stack.length = k
          break
        }
      }
      i = end + 1
      continue
    }
    // Opening tag
    let ns = i
    while (i < len && isNameChar(s.charCodeAt(i))) i++
    if (i === ns) { i++; continue }
    const tag = s.slice(ns, i)
    const low = tag.toLowerCase()
    const attrs = Object.create(null)
    let selfClose = false

    while (i < len) {
      while (i < len && isWs(s.charCodeAt(i))) i++
      if (i >= len) break
      const ch = s.charCodeAt(i)
      if (ch === 62) { i++; break } // '>'
      if (ch === 47) { // '/>'
        selfClose = true
        const gt = s.indexOf('>', i + 1)
        i = gt < 0 ? len : gt + 1
        break
      }
      const as = i
      while (i < len && isNameChar(s.charCodeAt(i))) i++
      if (i === as) { i++; continue }
      const name = s.slice(as, i)
      while (i < len && isWs(s.charCodeAt(i))) i++
      if (s.charCodeAt(i) !== 61) { // boolean attr
        attrs[name] = ''
        continue
      }
      i++
      while (i < len && isWs(s.charCodeAt(i))) i++
      const q = s.charCodeAt(i)
      let val
      if (q === 34 || q === 39) {
        i++
        const vs = i
        const ve = s.indexOf(q === 34 ? '"' : "'", i)
        if (ve < 0) { val = s.slice(vs); i = len }
        else { val = s.slice(vs, ve); i = ve + 1 }
      } else {
        const vs = i
        while (i < len && !isWs(s.charCodeAt(i)) && s.charCodeAt(i) !== 62 && s.charCodeAt(i) !== 47) i++
        val = s.slice(vs, i)
      }
      attrs[name] = decodeXml(val)
    }

    const node = { tag, low, attrs, children: [], parts: null }
    const parent = stack[stack.length - 1]
    parent.children.push(node)
    if (parent.low === 'text' || parent.low === 'tspan') {
      if (!parent.parts) parent.parts = []
      parent.parts.push({ type: 'el', node })
    }
    if (!selfClose) stack.push(node)
  }

  for (let k = 0; k < root.children.length; k++) {
    if (root.children[k].low === 'svg') return root.children[k]
  }
  return null
}

function parseSecs(v) {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const s = String(v).trim()
  if (s === 'indefinite') return Infinity
  const n = parseFloat(s)
  if (!Number.isFinite(n)) return 0
  if (s.endsWith('ms')) return n / 1000
  if (s.endsWith('min')) return n * 60
  if (s.endsWith('h')) return n * 3600
  return n
}

function parseNums(s) {
  const out = []
  if (!s) return out
  NUM_RX.lastIndex = 0
  let m
  while ((m = NUM_RX.exec(s)) !== null) out.push(Number(m[0]))
  return out
}

function parseTransform(str) {
  if (!str) return null
  const ops = []
  TF_RX.lastIndex = 0
  let m
  while ((m = TF_RX.exec(str)) !== null) {
    const n = parseNums(m[2])
    if (m[1] === 'translate') ops.push([1, 0, 0, 1, n[0] || 0, n[1] || 0])
    else if (m[1] === 'scale') {
      const sx = n[0] != null ? n[0] : 1
      const sy = n[1] != null ? n[1] : sx
      ops.push([sx, 0, 0, sy, 0, 0])
    } else if (m[1] === 'matrix' && n.length >= 6) {
      ops.push([n[0], n[1], n[2], n[3], n[4], n[5]])
    }
  }
  return ops.length ? ops : null
}

function mulMat(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

const IDENTITY = [1, 0, 0, 1, 0, 0]

function isIdentity(m) {
  return !m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0)
}

function isPureTranslate(m) {
  return !m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1)
}

function transformBox(box, m) {
  if (!box) return null
  if (isIdentity(m)) return box
  const x0 = m[0] * box[0] + m[2] * box[1] + m[4]
  const y0 = m[1] * box[0] + m[3] * box[1] + m[5]
  const x1 = m[0] * box[2] + m[2] * box[1] + m[4]
  const y1 = m[1] * box[2] + m[3] * box[1] + m[5]
  const x2 = m[0] * box[0] + m[2] * box[3] + m[4]
  const y2 = m[1] * box[0] + m[3] * box[3] + m[5]
  const x3 = m[0] * box[2] + m[2] * box[3] + m[4]
  const y3 = m[1] * box[2] + m[3] * box[3] + m[5]
  return [
    Math.min(x0, x1, x2, x3),
    Math.min(y0, y1, y2, y3),
    Math.max(x0, x1, x2, x3),
    Math.max(y0, y1, y2, y3),
  ]
}

function unionBox(a, b) {
  if (!a) return b
  if (!b) return a
  return [
    a[0] < b[0] ? a[0] : b[0],
    a[1] < b[1] ? a[1] : b[1],
    a[2] > b[2] ? a[2] : b[2],
    a[3] > b[3] ? a[3] : b[3],
  ]
}

function intersectBox(a, b) {
  if (!a) return b
  if (!b) return a
  const x0 = a[0] > b[0] ? a[0] : b[0]
  const y0 = a[1] > b[1] ? a[1] : b[1]
  const x1 = a[2] < b[2] ? a[2] : b[2]
  const y1 = a[3] < b[3] ? a[3] : b[3]
  if (x1 <= x0 || y1 <= y0) return [x0, y0, x0, y0]
  return [x0, y0, x1, y1]
}

/**
 * Pure char-code SVG path command tokenizer (`M/m/L/l/H/h/V/v/Q/q/C/c/Z/z`).
 * Returns array of absolute commands: `['M', x, y]`, `['L', x, y]`, `['Q', cx, cy, x, y]`,
 * `['C', x1, y1, x2, y2, x, y]`, `['Z']`.
 */
export function parsePathD(d) {
  const out = []
  if (!d) return out
  const len = d.length
  let i = 0
  let cmd = ''
  let cx = 0, cy = 0, sx = 0, sy = 0

  function skipSep() {
    while (i < len) {
      const c = d.charCodeAt(i)
      if (c === 32 || c === 44 || c === 9 || c === 10 || c === 13) i++
      else break
    }
  }
  function hasNum() {
    skipSep()
    if (i >= len) return false
    const c = d.charCodeAt(i)
    return (c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46
  }
  function readNum() {
    skipSep()
    const start = i
    if (i < len && (d.charCodeAt(i) === 45 || d.charCodeAt(i) === 43)) i++
    while (i < len) {
      const c = d.charCodeAt(i)
      if (c >= 48 && c <= 57) i++
      else break
    }
    if (i < len && d.charCodeAt(i) === 46) {
      i++
      while (i < len) {
        const c = d.charCodeAt(i)
        if (c >= 48 && c <= 57) i++
        else break
      }
    }
    if (i < len && (d.charCodeAt(i) === 101 || d.charCodeAt(i) === 69)) {
      i++
      if (i < len && (d.charCodeAt(i) === 45 || d.charCodeAt(i) === 43)) i++
      while (i < len) {
        const c = d.charCodeAt(i)
        if (c >= 48 && c <= 57) i++
        else break
      }
    }
    return i === start ? 0 : Number(d.slice(start, i))
  }

  while (i < len) {
    skipSep()
    if (i >= len) break
    const c = d.charCodeAt(i)
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      cmd = d[i++]
      if (cmd === 'Z' || cmd === 'z') {
        out.push(['Z'])
        cx = sx; cy = sy
        continue
      }
    }
    if (!hasNum()) { i++; continue }
    if (cmd === 'M') {
      cx = readNum(); cy = readNum(); sx = cx; sy = cy
      out.push(['M', cx, cy]); cmd = 'L'
    } else if (cmd === 'm') {
      cx += readNum(); cy += readNum(); sx = cx; sy = cy
      out.push(['M', cx, cy]); cmd = 'l'
    } else if (cmd === 'L') {
      cx = readNum(); cy = readNum()
      out.push(['L', cx, cy])
    } else if (cmd === 'l') {
      cx += readNum(); cy += readNum()
      out.push(['L', cx, cy])
    } else if (cmd === 'H') {
      cx = readNum()
      out.push(['L', cx, cy])
    } else if (cmd === 'h') {
      cx += readNum()
      out.push(['L', cx, cy])
    } else if (cmd === 'V') {
      cy = readNum()
      out.push(['L', cx, cy])
    } else if (cmd === 'v') {
      cy += readNum()
      out.push(['L', cx, cy])
    } else if (cmd === 'Q' || cmd === 'q') {
      const ox = cmd === 'q' ? cx : 0, oy = cmd === 'q' ? cy : 0
      const qx = ox + readNum(), qy = oy + readNum()
      cx = ox + readNum(); cy = oy + readNum()
      out.push(['Q', qx, qy, cx, cy])
    } else if (cmd === 'C' || cmd === 'c') {
      const ox = cmd === 'c' ? cx : 0, oy = cmd === 'c' ? cy : 0
      const x1 = ox + readNum(), y1 = oy + readNum()
      const x2 = ox + readNum(), y2 = oy + readNum()
      cx = ox + readNum(); cy = oy + readNum()
      out.push(['C', x1, y1, x2, y2, cx, cy])
    } else {
      readNum()
    }
  }
  return out
}

function pathBounds(d) {
  if (!d) return null
  const cmds = parsePathD(d)
  if (!cmds.length) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  function add(x, y) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i]
    if (c[0] === 'M' || c[0] === 'L') add(c[1], c[2])
    else if (c[0] === 'Q') { add(c[1], c[2]); add(c[3], c[4]) }
    else if (c[0] === 'C') { add(c[1], c[2]); add(c[3], c[4]); add(c[5], c[6]) }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null
}

function compilePolyline(d) {
  const cmds = parsePathD(d)
  const pts = []
  let sx = 0, sy = 0
  for (let i = 0; i < cmds.length; i++) {
    const c = cmds[i]
    if (c[0] === 'M') { sx = c[1]; sy = c[2]; pts.push([sx, sy]) }
    else if (c[0] === 'L') pts.push([c[1], c[2]])
    else if (c[0] === 'Z') pts.push([sx, sy])
    else if (c[0] === 'Q') {
      const prev = pts[pts.length - 1] || [0, 0]
      for (let j = 1; j <= 12; j++) {
        const t = j / 12, u = 1 - t
        pts.push([u * u * prev[0] + 2 * u * t * c[1] + t * t * c[3], u * u * prev[1] + 2 * u * t * c[2] + t * t * c[4]])
      }
    } else if (c[0] === 'C') {
      const prev = pts[pts.length - 1] || [0, 0]
      for (let j = 1; j <= 12; j++) {
        const t = j / 12, u = 1 - t
        pts.push([
          u * u * u * prev[0] + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5],
          u * u * u * prev[1] + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6],
        ])
      }
    }
  }
  if (!pts.length) return [[0, 0]]
  return pts
}

function sampleMotionByLen(pts, u) {
  if (!pts || !pts.length) return [0, 0]
  if (pts.length === 1) return pts[0]
  const f = u < 0 ? 0 : u > 1 ? 1 : u
  let total = 0
  const lens = []
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    lens.push(l)
    total += l
  }
  if (total <= 0) return pts[0]
  const target = f * total
  let acc = 0
  for (let i = 0; i < lens.length; i++) {
    const l = lens[i]
    if (acc + l >= target || i === lens.length - 1) {
      const k = l > 0 ? Math.max(0, Math.min(1, (target - acc) / l)) : 1
      return [
        pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k,
        pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k,
      ]
    }
    acc += l
  }
  return pts[pts.length - 1]
}

function interpPath(anim, u) {
  let f = u < 0 ? 0 : u > 1 ? 1 : u
  if (anim.steps) return anim.pts[Math.min(anim.pts.length - 1, Math.floor(f * anim.pts.length + 1e-6))]
  if (anim.keyPoints && anim.keyTimes && anim.keyTimes.length === anim.keyPoints.length) {
    const kt = anim.keyTimes, kp = anim.keyPoints
    let j = 0
    while (j < kt.length - 2 && f >= kt[j + 1]) j++
    const span = kt[j + 1] - kt[j]
    const k = span > 0 ? Math.max(0, Math.min(1, (f - kt[j]) / span)) : 1
    f = anim.discrete ? kp[j] : kp[j] + (kp[j + 1] - kp[j]) * k
  }
  return sampleMotionByLen(anim.pts, f)
}

function parseColor(val, currentColor) {
  if (!val || val === 'none') return null
  if (val === 'currentColor') return currentColor
  return val
}

function lerpHex(a, b, u) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i
  const ma = hex.exec(a), mb = hex.exec(b)
  if (!ma || !mb) return a
  const exp = (h) => h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h
  const ha = exp(ma[1]), hb = exp(mb[1])
  let out = '#'
  for (let i = 0; i < 6; i += 2) {
    const va = parseInt(ha.slice(i, i + 2), 16)
    const vb = parseInt(hb.slice(i, i + 2), 16)
    const v = Math.round(va + (vb - va) * u)
    out += (v < 16 ? '0' : '') + v.toString(16)
  }
  return out
}

function lerpVal(a, b, u) {
  const sa = String(a).trim(), sb = String(b).trim()
  if (sa.charCodeAt(0) === 35 && sb.charCodeAt(0) === 35) return lerpHex(sa, sb, u)
  const na = Number(sa), nb = Number(sb)
  if (Number.isFinite(na) && Number.isFinite(nb)) return String(na + (nb - na) * u)
  const la = sa.split(DASH_SEP_RX).map(Number), lb = sb.split(DASH_SEP_RX).map(Number)
  if (la.length === lb.length && la.every(Number.isFinite) && lb.every(Number.isFinite)) {
    return la.map((v, i) => v + (lb[i] - v) * u).join(' ')
  }
  return sa
}

function textOf(el) {
  if (!el.parts) return ''
  let s = ''
  for (let i = 0; i < el.parts.length; i++) {
    const p = el.parts[i]
    if (p.type === 'text') s += p.value
    else if (p.node) s += textOf(p.node)
  }
  return s
}

function applyState(parent, props) {
  if (props.fill === undefined && props.stroke === undefined && props['stroke-width'] === undefined &&
    props['stroke-dasharray'] === undefined && props.opacity === undefined && props['fill-opacity'] === undefined &&
    props['stroke-opacity'] === undefined && props.color === undefined && props['font-size'] === undefined &&
    props['font-weight'] === undefined && props['letter-spacing'] === undefined && props['text-anchor'] === undefined &&
    props['font-family'] === undefined) return parent
  return {
    fill: props.fill !== undefined ? props.fill : parent.fill,
    stroke: props.stroke !== undefined ? props.stroke : parent.stroke,
    strokeW: props['stroke-width'] !== undefined ? Number(props['stroke-width']) : parent.strokeW,
    strokeDash: props['stroke-dasharray'] !== undefined ? props['stroke-dasharray'] : parent.strokeDash,
    opacity: parent.opacity * (props.opacity !== undefined ? Number(props.opacity) : 1),
    fillOp: props['fill-opacity'] !== undefined ? Number(props['fill-opacity']) : parent.fillOp,
    strokeOp: props['stroke-opacity'] !== undefined ? Number(props['stroke-opacity']) : parent.strokeOp,
    color: props.color !== undefined ? props.color : parent.color,
    fontSize: props['font-size'] !== undefined ? Number(props['font-size']) : parent.fontSize,
    fontWeight: props['font-weight'] !== undefined ? props['font-weight'] : parent.fontWeight,
    letterSpacing: props['letter-spacing'] !== undefined ? props['letter-spacing'] : parent.letterSpacing,
    textAnchor: props['text-anchor'] !== undefined ? props['text-anchor'] : parent.textAnchor,
    fontFamily: props['font-family'] !== undefined ? props['font-family'] : parent.fontFamily,
  }
}

function parseDash(dash) {
  if (!dash || dash === 'none') return null
  const arr = dash.trim().split(DASH_SEP_RX).map(Number).filter((n) => Number.isFinite(n) && n >= 0)
  if (!arr.length) return null
  return arr.length === 1 ? [arr[0], arr[0]] : arr
}

function pushEvent(q, t, kind, anim) {
  const ev = [t, kind, anim]
  let lo = 0, hi = q.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (q[mid][0] <= t) lo = mid + 1
    else hi = mid
  }
  q.splice(lo, 0, ev)
}

function mergeRects(rects, maxW, maxH) {
  if (!rects || !rects.length) return null
  const out = []
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    if (!r) return null
    const x0 = Math.max(0, Math.floor(r[0] - 3))
    const y0 = Math.max(0, Math.floor(r[1] - 3))
    const x1 = Math.min(maxW, Math.ceil(r[2] + 3))
    const y1 = Math.min(maxH, Math.ceil(r[3] + 3))
    if (x1 <= x0 || y1 <= y0) continue
    let merged = false
    for (let j = 0; j < out.length; j++) {
      const o = out[j]
      if (x0 <= o[2] + 4 && x1 >= o[0] - 4 && y0 <= o[3] + 4 && y1 >= o[1] - 4) {
        if (x0 < o[0]) o[0] = x0
        if (y0 < o[1]) o[1] = y0
        if (x1 > o[2]) o[2] = x1
        if (y1 > o[3]) o[3] = y1
        merged = true
        break
      }
    }
    if (!merged) out.push([x0, y0, x1, y1])
  }
  if (!out.length) return []
  if (out.length > 64) {
    let ux0 = out[0][0], uy0 = out[0][1], ux1 = out[0][2], uy1 = out[0][3]
    for (let i = 1; i < out.length; i++) {
      if (out[i][0] < ux0) ux0 = out[i][0]
      if (out[i][1] < uy0) uy0 = out[i][1]
      if (out[i][2] > ux1) ux1 = out[i][2]
      if (out[i][3] > uy1) uy1 = out[i][3]
    }
    return [[ux0, uy0, ux1, uy1]]
  }
  let area = 0
  for (let i = 0; i < out.length; i++) area += (out[i][2] - out[i][0]) * (out[i][3] - out[i][1])
  return area > maxW * maxH * 0.55 ? null : out
}

export const DRAW_OP = Object.freeze({
  RECT: 1,
  PATH_BEGIN: 2,
  PATH_MOVE: 3,
  PATH_LINE: 4,
  PATH_QUAD: 5,
  PATH_CUBIC: 6,
  PATH_CLOSE: 7,
  PATH_END: 8,
  LINE: 9,
  CIRCLE: 10,
  TEXT: 11,
  PUSH_CLIP: 12,
  POP_CLIP: 13,
  PUSH_ALPHA: 14,
  POP_ALPHA: 15,
  PUSH_MAT: 16,
  POP_MAT: 17,
  TEXT_PARTS: 18,
})

function anchorCodeOf(anchor) {
  return anchor === 'middle' ? 1 : anchor === 'end' ? 2 : 0
}

/**
 * Encodes a flat DrawOp array into a reusable Float32Array command buffer + interned strings[].
 * Zero per-op JS object bridging across JavaScriptCore <-> CoreGraphics (`JSObjectGetTypedArrayBytesPtr`).
 * Pass `state` ({ buf, len, strings, strMap, pathCache }) to reuse backing storage with zero GC churn.
 */
export function encodeDrawOps(ops, state) {
  const st = state || { buf: new Float32Array(4096), len: 0, strings: [], strMap: new Map(), pathCache: new Map() }
  st.len = 0
  st.strings.length = 0
  st.strMap.clear()
  const pathCache = st.pathCache || (st.pathCache = new Map())

  function ensure(extra) {
    const need = st.len + extra
    if (need <= st.buf.length) return
    let cap = st.buf.length || 4096
    while (cap < need) cap *= 2
    const next = new Float32Array(cap)
    next.set(st.buf.subarray(0, st.len))
    st.buf = next
  }
  function push(v) {
    st.buf[st.len++] = v
  }
  function intern(s) {
    if (s == null || s === '') return -1
    const str = String(s)
    let id = st.strMap.get(str)
    if (id === undefined) {
      id = st.strings.length
      st.strings.push(str)
      st.strMap.set(str, id)
    }
    return id
  }
  function getCmds(d) {
    let cmds = pathCache.get(d)
    if (!cmds) {
      cmds = parsePathD(d)
      if (pathCache.size < 8192) pathCache.set(d, cmds)
    }
    return cmds
  }
  function emitPathCmds(d) {
    const cmds = getCmds(d)
    ensure(cmds.length * 7 + 2)
    for (let j = 0; j < cmds.length; j++) {
      const c = cmds[j]
      const k = c[0]
      if (k === 'M') { push(DRAW_OP.PATH_MOVE); push(c[1]); push(c[2]) }
      else if (k === 'L') { push(DRAW_OP.PATH_LINE); push(c[1]); push(c[2]) }
      else if (k === 'Q') { push(DRAW_OP.PATH_QUAD); push(c[1]); push(c[2]); push(c[3]); push(c[4]) }
      else if (k === 'C') { push(DRAW_OP.PATH_CUBIC); push(c[1]); push(c[2]); push(c[3]); push(c[4]); push(c[5]); push(c[6]) }
      else if (k === 'Z') { push(DRAW_OP.PATH_CLOSE) }
    }
    push(DRAW_OP.PATH_END)
  }

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    const t = op.t
    const hasMat = op.m != null
    if (hasMat) {
      const m = op.m
      ensure(7)
      push(DRAW_OP.PUSH_MAT); push(m[0]); push(m[1]); push(m[2]); push(m[3]); push(m[4]); push(m[5])
    }
    if (t === 'rect') {
      ensure(12)
      push(DRAW_OP.RECT)
      push(op.x); push(op.y); push(op.w); push(op.h); push(op.rx || 0)
      push(intern(op.fill)); push(op.fa !== undefined ? op.fa : 1)
      push(intern(op.stroke)); push(op.sw !== undefined ? op.sw : 1); push(op.sa !== undefined ? op.sa : 1)
      push(op.a !== undefined ? op.a : 1)
    } else if (t === 'path') {
      const dash = op.dash
      const dc = dash ? dash.length : 0
      ensure(8 + dc)
      push(DRAW_OP.PATH_BEGIN)
      push(intern(op.fill)); push(op.fa !== undefined ? op.fa : 1)
      push(intern(op.stroke)); push(op.sw !== undefined ? op.sw : 1); push(op.sa !== undefined ? op.sa : 1)
      push(op.a !== undefined ? op.a : 1)
      push(dc)
      for (let d = 0; d < dc; d++) push(dash[d])
      emitPathCmds(op.d)
    } else if (t === 'line') {
      ensure(9)
      push(DRAW_OP.LINE)
      push(op.x1); push(op.y1); push(op.x2); push(op.y2)
      push(intern(op.stroke)); push(op.sw !== undefined ? op.sw : 1); push(op.sa !== undefined ? op.sa : 1)
      push(op.a !== undefined ? op.a : 1)
    } else if (t === 'circle') {
      ensure(10)
      push(DRAW_OP.CIRCLE)
      push(op.cx); push(op.cy); push(op.r)
      push(intern(op.fill)); push(op.fa !== undefined ? op.fa : 1)
      push(intern(op.stroke)); push(op.sw !== undefined ? op.sw : 1); push(op.sa !== undefined ? op.sa : 1)
      push(op.a !== undefined ? op.a : 1)
    } else if (t === 'text') {
      if (op.parts) {
        const parts = op.parts
        ensure(10 + parts.length * 5)
        push(DRAW_OP.TEXT_PARTS)
        push(op.x); push(op.y); push(parts.length); push(anchorCodeOf(op.anchor))
        push(op.size); push(intern(op.font)); push(intern(op.weight))
        push(typeof op.ls === 'number' ? op.ls : 0)
        push(op.a !== undefined ? op.a : 1)
        for (let pi = 0; pi < parts.length; pi++) {
          const p = parts[pi]
          push(intern(p.text)); push(intern(p.fill)); push(p.fa !== undefined ? p.fa : 1)
          push(p.size !== undefined ? p.size : op.size); push(intern(p.weight !== undefined ? p.weight : op.weight))
        }
      } else {
        ensure(13)
        push(DRAW_OP.TEXT)
        push(op.x); push(op.y); push(intern(op.text))
        push(intern(op.fill)); push(op.fa !== undefined ? op.fa : 1)
        push(op.size); push(intern(op.weight)); push(anchorCodeOf(op.anchor))
        push(typeof op.ls === 'number' ? op.ls : 0)
        push(intern(op.font)); push(op.textLen || 0); push(op.a !== undefined ? op.a : 1)
      }
    } else if (t === 'pushClip') {
      if (op.d && (!op.rects || !op.rects.length)) {
        ensure(2)
        push(DRAW_OP.PUSH_CLIP); push(-1)
        emitPathCmds(op.d)
      } else {
        const rects = op.rects || []
        ensure(2 + rects.length * 5)
        push(DRAW_OP.PUSH_CLIP); push(rects.length)
        for (let ri = 0; ri < rects.length; ri++) {
          const r = rects[ri]
          push(r[0]); push(r[1]); push(r[2]); push(r[3]); push(r[4] || 0)
        }
      }
    } else if (t === 'popClip') {
      ensure(1); push(DRAW_OP.POP_CLIP)
    } else if (t === 'pushAlpha') {
      ensure(2); push(DRAW_OP.PUSH_ALPHA); push(op.a)
    } else if (t === 'popAlpha') {
      ensure(1); push(DRAW_OP.POP_ALPHA)
    }
    if (hasMat) {
      ensure(1); push(DRAW_OP.POP_MAT)
    }
  }

  return {
    buf: st.buf.subarray(0, st.len),
    length: st.len,
    strings: st.strings,
    opCount: ops.length,
  }
}

/**
 * Compiles any Office SVG (`renderSvg`, `onBeat`, `renderTimelapse`, `renderMenu`, `renderPeriod`)
 * into a reusable flat draw-op stream evaluator with hit rects, tooltips, patterns, clips, and dirty rects.
 */
export function compileDrawList(svgText, options = {}) {
  const root = parseSvgXml(svgText)
  if (!root) throw new Error('Invalid SVG markup')
  const schedule = typeof options.scheduleMoments === 'function' ? options.scheduleMoments : momentSchedule()

  const vb = parseNums(root.attrs.viewBox)
  const vx = vb.length >= 4 ? (vb[0] || 0) : 0
  const vy = vb.length >= 4 ? (vb[1] || 0) : 0
  const w = vb.length >= 4 && vb[2] > 0 ? vb[2] : (Number(root.attrs.width) || 480)
  const h = vb.length >= 4 && vb[3] > 0 ? vb[3] : (Number(root.attrs.height) || 320)
  const rootMat = (vx || vy) ? [1, 0, 0, 1, -vx, -vy] : IDENTITY
  const bgMatch = STYLE_BG_RX.exec(root.attrs.style || '')
  const bg = bgMatch ? bgMatch[1].trim() : null
  const fontFamily = root.attrs['font-family'] || 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'
  const loopDur = Number(root.attrs['data-loop']) || 0
  const baseState = {
    fill: '#000', stroke: 'none', strokeW: 1, strokeDash: 'none',
    opacity: 1, fillOp: 1, strokeOp: 1, color: '#000',
    fontSize: 5, fontWeight: '', letterSpacing: '', textAnchor: 'start', fontFamily,
  }

  const defs = new Map()
  const clips = new Map()
  const patternRaw = new Map()
  const patterns = Object.create(null)
  const anims = []
  const cues = new Map()
  const helpers = []

  function indexGlobals(el) {
    if (el.low === 'clippath' && el.attrs.id) {
      const shapes = []
      for (let i = 0; i < el.children.length; i++) {
        const c = el.children[i]
        if (c.low === 'rect') {
          shapes.push({
            t: 'rect',
            x: Number(c.attrs.x) || 0,
            y: Number(c.attrs.y) || 0,
            w: Number(c.attrs.width) || 0,
            h: Number(c.attrs.height) || 0,
            rx: Number(c.attrs.rx) || 0,
          })
        } else if (c.low === 'path' && c.attrs.d) {
          shapes.push({ t: 'path', d: c.attrs.d })
        }
      }
      clips.set(el.attrs.id, shapes)
      return
    }
    if (el.low === 'pattern' && el.attrs.id) {
      patternRaw.set(el.attrs.id, el)
      return
    }
    for (let i = 0; i < el.children.length; i++) indexGlobals(el.children[i])
  }
  indexGlobals(root)

  function registerAnim(el, target) {
    const a = el.attrs
    const dur = parseSecs(a.dur || '0s')
    const repeat = a.repeatCount === 'indefinite'
    const cue = a['data-cue'] || null
    const lag = Number(a['data-lag']) || 0
    const beginRaw = a.begin || '0s'
    const item = {
      id: a.id || null,
      kind: el.low === 'set' ? 'set'
        : el.low === 'animatemotion' ? (a.path || a.values ? 'path' : 'hop')
          : el.low === 'animatetransform' ? 'animTf'
            : 'anim',
      target,
      attr: a.attributeName || '',
      tfType: a.type || 'translate',
      to: a.to || '',
      from: a.from,
      values: a.values ? a.values.split(';').map((s) => s.trim()) : null,
      keyTimes: a.keyTimes ? a.keyTimes.split(';').map(Number) : null,
      keyPoints: a.keyPoints ? a.keyPoints.split(';').map(Number) : null,
      discrete: a.calcMode === 'discrete' || el.low === 'set',
      dur,
      beginRaw,
      repeat,
      cue,
      lag,
      onBegin: [],
      onEnd: [],
      activeUntil: -1,
      startTime: -1,
      hx: 0,
      hy: 0,
      pts: null,
      steps: false,
      _dbox: null,
    }
    if (item.kind === 'hop') {
      const nums = parseNums(item.to)
      item.hx = nums[0] || 0
      item.hy = nums[1] || 0
    } else if (item.kind === 'path') {
      // places one after the other (the live floors' gestures), or a way along a path
      item.steps = !a.path
      item.pts = a.path ? compilePolyline(a.path) : item.values.map((v) => {
        const at = parseNums(v)
        return [at[0] || 0, at[1] || 0]
      })
      if (cue) {
        let list = cues.get(cue)
        if (!list) { list = []; cues.set(cue, list) }
        list.push(item)
      }
    } else if (cue) {
      let list = cues.get(cue)
      if (!list) { list = []; cues.set(cue, list) }
      list.push(item)
    }
    if (item.kind === 'set' && item.attr === 'd' && item.to) {
      item._dbox = pathBounds(item.to)
    }
    anims.push(item)
  }

  function compileNode(el, defOwner) {
    const tag = el.low
    if (tag === 'defs' || tag === 'title' || tag === 'clippath' || tag === 'pattern') return null
    const props = Object.create(null)
    for (const k of Object.keys(el.attrs)) {
      if (k === 'id' || k === 'href' || k === 'xlink:href' || k === 'd' || k === 'transform' || k === 'style' || k === 'data-conversation') continue
      props[k] = el.attrs[k]
    }
    if (el.attrs.href !== undefined) props._href = el.attrs.href
    else if (el.attrs['xlink:href'] !== undefined) props._href = el.attrs['xlink:href']
    const node = {
      tag,
      props,
      tf: parseTransform(el.attrs.transform),
      children: null,
      text: null,
      textParts: null,
      d: tag === 'path' ? (el.attrs.d || '') : null,
      title: null,
      conv: el.attrs['data-conversation'] || null,
      id: el.attrs.id || null,
      dx: 0,
      dy: 0,
      animTf: null,
      _defOwner: defOwner || null,
      _base: null,
      _wbox: null,
      _wmat: null,
      _clipBox: null,
      _animBox: null,
      _hasRealD: false,
    }
    if (el.attrs['data-helpers']) {
      for (const hName of el.attrs['data-helpers'].split(' ')) if (hName) helpers.push(hName)
    }
    if (tag === 'text' || tag === 'tspan') {
      const parts = []
      let hasEl = false
      const src = el.parts || []
      for (let i = 0; i < src.length; i++) {
        const p = src[i]
        if (p.type === 'text') parts.push({ text: p.value })
        else if (p.node) {
          const ct = p.node.low
          if (ct === 'title') node.title = textOf(p.node)
          else if (ct === 'tspan') {
            hasEl = true
            const tn = compileNode(p.node, defOwner)
            if (tn) parts.push(tn)
          } else if (ct === 'set' || ct === 'animatemotion' || ct === 'animate' || ct === 'animatetransform') {
            registerAnim(p.node, node)
          }
        }
      }
      if (hasEl) node.textParts = parts
      else {
        let joined = ''
        for (let i = 0; i < parts.length; i++) joined += parts[i].text
        node.text = joined
      }
      return node
    }
    const kids = []
    for (let i = 0; i < el.children.length; i++) {
      const ch = el.children[i]
      const ct = ch.low
      if (ct === 'title') { node.title = textOf(ch); continue }
      if (ct === 'set' || ct === 'animatemotion' || ct === 'animate' || ct === 'animatetransform') {
        registerAnim(ch, node)
        continue
      }
      const cn = compileNode(ch, defOwner)
      if (cn) kids.push(cn)
    }
    if (kids.length) node.children = kids
    return node
  }

  // Compile all <defs> direct children
  function collectDefs(el) {
    if (el.low === 'defs') {
      for (let i = 0; i < el.children.length; i++) {
        const del = el.children[i]
        if (del.attrs.id && del.low !== 'clippath' && del.low !== 'pattern') {
          const cn = compileNode(del, del.attrs.id)
          if (cn) defs.set(del.attrs.id, cn)
        }
      }
      return
    }
    for (let i = 0; i < el.children.length; i++) collectDefs(el.children[i])
  }
  collectDefs(root)

  const rootChildren = []
  for (let i = 0; i < root.children.length; i++) {
    const cn = compileNode(root.children[i], null)
    if (cn) rootChildren.push(cn)
  }

  // Emit flat ops helper (shared for frame() and pattern tiles)
  function emitProps(op, state, hasFill, hasStroke) {
    if (hasFill) {
      const fill = parseColor(state.fill, state.color)
      if (fill && state.fillOp > 0) {
        op.fill = fill
        if (state.fillOp < 1) op.fa = state.fillOp
      }
    }
    if (hasStroke) {
      const stroke = parseColor(state.stroke, state.color)
      if (stroke && state.strokeOp > 0 && state.strokeW > 0) {
        op.stroke = stroke
        if (state.strokeW !== 1) op.sw = state.strokeW
        if (state.strokeOp < 1) op.sa = state.strokeOp
        const dash = parseDash(state.strokeDash)
        if (dash) op.dash = dash
      }
    }
  }

  function emitTree(nodes, parentState, mat, out, forceShow, clipBoxes, defDepth) {
    if (defDepth > 12) return
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      const props = n.props
      if (!forceShow && props.display === 'none') continue
      if (clipBoxes && !forceShow && n._wbox && !boxesHit(n._wbox, clipBoxes)) continue
      const state = applyState(parentState, props)
      if (state.opacity <= 0) continue

      let m = mat
      if (n.tf) for (let k = 0; k < n.tf.length; k++) m = mulMat(m, n.tf[k])
      if (n.dx || n.dy) m = mulMat(m, [1, 0, 0, 1, n.dx, n.dy])
      if (n.animTf) m = mulMat(m, n.animTf)
      if (n.tag === 'use') {
        const ux = Number(props.x) || 0, uy = Number(props.y) || 0
        if (ux || uy) m = mulMat(m, [1, 0, 0, 1, ux, uy])
      }

      const clipAttr = props['clip-path']
      let pushedClip = false
      if (clipAttr && clipAttr.startsWith('url(#')) {
        const shapes = clips.get(clipAttr.slice(5, -1))
        if (shapes && shapes.length) {
          const rects = []
          let clipD = null
          for (let ci = 0; ci < shapes.length; ci++) {
            const s = shapes[ci]
            if (s.t === 'rect') {
              if (isPureTranslate(m)) {
                rects.push([s.x + m[4], s.y + m[5], s.w, s.h, s.rx])
              } else {
                const tb = transformBox([s.x, s.y, s.x + s.w, s.y + s.h], m)
                rects.push([tb[0], tb[1], tb[2] - tb[0], tb[3] - tb[1], s.rx * Math.abs(m[0])])
              }
            } else {
              clipD = s.d
            }
          }
          const cOp = { t: 'pushClip' }
          if (rects.length) cOp.rects = rects
          if (clipD) { cOp.d = clipD; if (!isIdentity(m)) cOp.m = m }
          out.push(cOp)
          pushedClip = true
        }
      }

      const pushedAlpha = n.tag === 'g' && props.opacity !== undefined && Number(props.opacity) < 1
      const childState = pushedAlpha ? { ...state, opacity: 1 } : state
      if (pushedAlpha) out.push({ t: 'pushAlpha', a: Number(props.opacity) })

      if (n.tag === 'use') {
        const uid = (props._href || '').replace(/^#/, '')
        const def = defs.get(uid)
        if (def) emitTree([def], childState, m, out, false, null, defDepth + 1)
      } else if (n.tag === 'path' && n.d) {
        const op = { t: 'path', d: n.d }
        emitProps(op, childState, true, true)
        if (op.fill || op.stroke) {
          if (childState.opacity < 1) op.a = childState.opacity
          if (!isIdentity(m)) op.m = m
          out.push(op)
        }
      } else if (n.tag === 'rect') {
        const x = Number(props.x) || 0, y = Number(props.y) || 0
        const rw = Number(props.width) || 0, rh = Number(props.height) || 0
        const rx = Number(props.rx) || 0
        if (rw > 0 && rh > 0) {
          const op = { t: 'rect', x, y, w: rw, h: rh }
          if (rx > 0) op.rx = rx
          emitProps(op, childState, true, true)
          if (op.fill || op.stroke) {
            if (isPureTranslate(m)) {
              op.x += m[4]; op.y += m[5]
            } else {
              op.m = m
            }
            if (childState.opacity < 1) op.a = childState.opacity
            out.push(op)
          }
        }
      } else if (n.tag === 'line') {
        const op = {
          t: 'line',
          x1: Number(props.x1) || 0, y1: Number(props.y1) || 0,
          x2: Number(props.x2) || 0, y2: Number(props.y2) || 0,
        }
        emitProps(op, childState, false, true)
        if (op.stroke) {
          if (isPureTranslate(m)) {
            op.x1 += m[4]; op.y1 += m[5]; op.x2 += m[4]; op.y2 += m[5]
          } else op.m = m
          if (childState.opacity < 1) op.a = childState.opacity
          out.push(op)
        }
      } else if (n.tag === 'circle') {
        const r = Number(props.r) || 0
        if (r > 0) {
          const op = { t: 'circle', cx: Number(props.cx) || 0, cy: Number(props.cy) || 0, r }
          emitProps(op, childState, true, true)
          if (op.fill || op.stroke) {
            if (isPureTranslate(m)) { op.cx += m[4]; op.cy += m[5] }
            else op.m = m
            if (childState.opacity < 1) op.a = childState.opacity
            out.push(op)
          }
        }
      } else if (n.tag === 'text') {
        const tx = Number(props.x) || 0, ty = Number(props.y) || 0
        const op = {
          t: 'text',
          x: tx, y: ty,
          size: childState.fontSize,
          anchor: childState.textAnchor,
          font: childState.fontFamily,
        }
        if (childState.fontWeight) op.weight = childState.fontWeight
        if (childState.letterSpacing) op.ls = Number(childState.letterSpacing) || childState.letterSpacing
        if (props.textLength) op.textLen = Number(props.textLength)
        if (n.textParts) {
          const parts = []
          for (let pi = 0; pi < n.textParts.length; pi++) {
            const p = n.textParts[pi]
            if (p.text !== undefined && !p.props) {
              parts.push({ text: p.text, fill: parseColor(childState.fill, childState.color) })
            } else {
              if (p.props && p.props.display === 'none') continue
              const ps = applyState(childState, p.props)
              parts.push({
                text: p.text || '',
                fill: parseColor(ps.fill, ps.color),
                ...(ps.fontSize !== childState.fontSize ? { size: ps.fontSize } : {}),
                ...(ps.fontWeight !== childState.fontWeight ? { weight: ps.fontWeight } : {}),
                ...(ps.fillOp < 1 ? { fa: ps.fillOp } : {}),
              })
            }
          }
          op.parts = parts
        } else {
          op.text = n.text || ''
          const fill = parseColor(childState.fill, childState.color)
          if (fill) op.fill = fill
          if (childState.fillOp < 1) op.fa = childState.fillOp
        }
        if (childState.opacity < 1) op.a = childState.opacity
        if (isPureTranslate(m)) { op.x += m[4]; op.y += m[5] }
        else op.m = m
        if (op.text || (op.parts && op.parts.length)) out.push(op)
      } else if (n.children) {
        emitTree(n.children, childState, m, out, false, clipBoxes, defDepth)
      }

      if (pushedAlpha) out.push({ t: 'popAlpha' })
      if (pushedClip) out.push({ t: 'popClip' })
    }
  }

  // Resolve <pattern> definitions into reusable local op streams
  function resolvePattern(id) {
    if (patterns[id]) return patterns[id]
    const el = patternRaw.get(id)
    if (!el) return null
    const href = (el.attrs.href || el.attrs['xlink:href'] || '').replace(/^#/, '')
    const base = href ? resolvePattern(href) : null
    const px = el.attrs.x !== undefined ? Number(el.attrs.x) || 0 : base ? base.x : 0
    const py = el.attrs.y !== undefined ? Number(el.attrs.y) || 0 : base ? base.y : 0
    const pw = el.attrs.width !== undefined ? Number(el.attrs.width) || 1 : base ? base.w : 1
    const ph = el.attrs.height !== undefined ? Number(el.attrs.height) || 1 : base ? base.h : 1
    const rawTf = parseTransform(el.attrs.patternTransform)
    let tf = base ? base.tf : null
    if (rawTf) {
      tf = IDENTITY
      for (let i = 0; i < rawTf.length; i++) tf = mulMat(tf, rawTf[i])
    }
    let ops = base ? base.ops : []
    if (el.children.length) {
      const compiledKids = []
      for (let i = 0; i < el.children.length; i++) {
        const cn = compileNode(el.children[i], null)
        if (cn) compiledKids.push(cn)
      }
      ops = []
      emitTree(compiledKids, baseState, IDENTITY, ops, false, null, 0)
    }
    const pat = { x: px, y: py, w: pw, h: ph, tf, ops }
    patterns[id] = pat
    return pat
  }
  for (const id of patternRaw.keys()) resolvePattern(id)

  // Bounds calculation (with clip-path clamping & set:d world-matrix transform!)
  const clipBoxCache = new Map()
  function clipLocalBox(clipAttr) {
    if (!clipAttr || !clipAttr.startsWith('url(#')) return null
    const cid = clipAttr.slice(5, -1)
    if (clipBoxCache.has(cid)) return clipBoxCache.get(cid)
    const shapes = clips.get(cid)
    let box = null
    if (shapes) {
      for (let i = 0; i < shapes.length; i++) {
        const s = shapes[i]
        if (s.t === 'rect') box = unionBox(box, [s.x, s.y, s.x + s.w, s.y + s.h])
        else if (s.d) box = unionBox(box, pathBounds(s.d))
      }
    }
    clipBoxCache.set(cid, box)
    return box
  }

  const defBounds = new Map()
  const defHasUnknown = new Set()
  function localBoxOf(node, seenDefs) {
    const cb0 = clipLocalBox(node.props['clip-path'])
    let box = null
    if (node.tag === 'path') {
      box = pathBounds(node.d)
      if (box && node.props.stroke && node.props.stroke !== 'none') {
        const sw = Number(node.props['stroke-width']) || 1
        box = [box[0] - sw, box[1] - sw, box[2] + sw, box[3] + sw]
      }
    } else if (node.tag === 'rect') {
      const rx = Number(node.props.x) || 0, ry = Number(node.props.y) || 0
      box = [rx, ry, rx + (Number(node.props.width) || 0), ry + (Number(node.props.height) || 0)]
    } else if (node.tag === 'text') {
      const tx = Number(node.props.x) || 0, ty = Number(node.props.y) || 0
      const fs = Number(node.props['font-size']) || 8
      const tlen = node.text ? node.text.length : 16
      const tw = Math.max(8, tlen * fs * 0.72)
      const ta = node.props['text-anchor']
      const tx0 = ta === 'middle' ? tx - tw / 2 : ta === 'end' ? tx - tw : tx
      box = [tx0, ty - fs - 2, tx0 + tw, ty + 4]
    } else if (node.tag === 'use') {
      const uid = (node.props._href || '').replace(/^#/, '')
      if (!seenDefs.has(uid)) {
        const db = getDefBox(uid, seenDefs)
        if (db) {
          const ux = Number(node.props.x) || 0, uy = Number(node.props.y) || 0
          box = [db[0] + ux, db[1] + uy, db[2] + ux, db[3] + uy]
        }
      }
    } else if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        const cb = localBoxOf(node.children[i], seenDefs)
        if (!cb) return null
        box = unionBox(box, cb)
      }
    }
    if (cb0) box = box ? intersectBox(box, cb0) : cb0
    if (!box) return null
    if (node.tf) {
      let m = IDENTITY
      for (let k = 0; k < node.tf.length; k++) m = mulMat(m, node.tf[k])
      box = transformBox(box, m)
    }
    return box
  }
  function getDefBox(id, seenDefs) {
    if (defBounds.has(id)) return defBounds.get(id)
    if (defHasUnknown.has(id)) return null
    const def = defs.get(id)
    if (!def) { defHasUnknown.add(id); return null }
    seenDefs.add(id)
    const b = localBoxOf(def, seenDefs)
    seenDefs.delete(id)
    if (b) defBounds.set(id, b)
    else defHasUnknown.add(id)
    return b
  }

  const animTargets = new Set()
  const byId = new Map()
  for (let i = 0; i < anims.length; i++) {
    animTargets.add(anims[i].target)
    if (anims[i].id) byId.set(anims[i].id, anims[i])
  }

  const defInstances = new Map()
  let canCull = true
  function assignWorldBoxes(nodes, mat, clipBox) {
    let groupBox = null
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      let m = mat
      if (n.tf) for (let k = 0; k < n.tf.length; k++) m = mulMat(m, n.tf[k])
      const localClip = clipLocalBox(n.props['clip-path'])
      const nClip = localClip ? intersectBox(clipBox, transformBox(localClip, m)) : clipBox
      n._clipBox = nClip
      n._wmat = m
      let nbox = null
      if (n.tag === 'path') {
        let pb = pathBounds(n.d)
        if (pb) {
          if (n.props.stroke && n.props.stroke !== 'none') {
            const sw = Number(n.props['stroke-width']) || 1
            pb = [pb[0] - sw, pb[1] - sw, pb[2] + sw, pb[3] + sw]
          }
          nbox = transformBox(pb, m)
        }
      } else if (n.tag === 'rect') {
        const rx = Number(n.props.x) || 0, ry = Number(n.props.y) || 0
        nbox = transformBox([rx, ry, rx + (Number(n.props.width) || 0), ry + (Number(n.props.height) || 0)], m)
      } else if (n.tag === 'text') {
        const tx = Number(n.props.x) || 0, ty = Number(n.props.y) || 0
        const fs = Number(n.props['font-size']) || 8
        const tw = Math.max(8, (n.text ? n.text.length : 16) * fs * 0.72)
        const ta = n.props['text-anchor']
        const tx0 = ta === 'middle' ? tx - tw / 2 : ta === 'end' ? tx - tw : tx
        nbox = transformBox([tx0, ty - fs - 2, tx0 + tw, ty + 4], m)
      } else if (n.tag === 'use') {
        const uid = (n.props._href || '').replace(/^#/, '')
        const ux = Number(n.props.x) || 0, uy = Number(n.props.y) || 0
        const um = (ux || uy) ? mulMat(m, [1, 0, 0, 1, ux, uy]) : m
        const db = getDefBox(uid, new Set())
        if (db) nbox = transformBox(db, um)
        if (nClip) nbox = nbox ? intersectBox(nbox, nClip) : nClip
        let inst = defInstances.get(uid)
        if (!inst) { inst = []; defInstances.set(uid, inst) }
        inst.push(nbox)
      } else if (n.children) {
        nbox = assignWorldBoxes(n.children, m, nClip)
      }
      if (nbox && nClip) nbox = intersectBox(nbox, nClip)
      if (nbox && animTargets.has(n)) { n._animBox = nbox; n._wbox = null }
      else n._wbox = nbox
      if (nbox) groupBox = unionBox(groupBox, nbox)
    }
    return groupBox
  }
  assignWorldBoxes(rootChildren, rootMat, [0, 0, w, h])

  for (let i = 0; i < anims.length; i++) {
    const am = anims[i], tgt = am.target
    const baseB = tgt._animBox || tgt._wbox
    if (!baseB) { if (!tgt._defOwner) canCull = false; continue }
    if (am.kind === 'hop') {
      tgt._animBox = unionBox(baseB, [baseB[0] + am.hx, baseB[1] + am.hy, baseB[2] + am.hx, baseB[3] + am.hy])
    } else if (am.kind === 'path' && am.pts) {
      let extra = baseB
      for (let q = 0; q < am.pts.length; q++) {
        const pt = am.pts[q]
        extra = unionBox(extra, [baseB[0] + pt[0], baseB[1] + pt[1], baseB[2] + pt[0], baseB[3] + pt[1]])
      }
      tgt._animBox = extra
    } else if (am.kind === 'set' && am.attr === 'd' && am._dbox) {
      if (am.to !== 'M0 0' && am.to !== 'M0,0') {
        const wdb = tgt._wmat ? transformBox(am._dbox, tgt._wmat) : am._dbox
        if (tgt.d === 'M0 0' || tgt.d === 'M0,0') tgt._animBox = tgt._hasRealD ? unionBox(baseB, wdb) : wdb
        else tgt._animBox = unionBox(baseB, wdb)
        tgt._hasRealD = true
      }
    } else if (am.kind === 'set' && (am.attr === 'x' || am.attr === 'y')) {
      const val = Number(am.to), cur = Number(tgt.props[am.attr]) || 0
      if (Number.isFinite(val) && Math.abs(val - cur) <= 500) {
        const delta = val - cur
        tgt._animBox = am.attr === 'x'
          ? unionBox(baseB, [baseB[0] + delta, baseB[1], baseB[2] + delta, baseB[3]])
          : unionBox(baseB, [baseB[0], baseB[1] + delta, baseB[2], baseB[3] + delta])
      }
    }
    if (tgt._animBox && tgt._clipBox) tgt._animBox = intersectBox(tgt._animBox, tgt._clipBox)
  }
  for (let i = 0; i < anims.length; i++) {
    const aobj = anims[i], owner = aobj.target._defOwner
    if (!owner) aobj._wboxes = aobj.target._animBox ? [aobj.target._animBox] : null
    else {
      const insts = defInstances.get(owner)
      if (!insts || !insts.length) aobj._wboxes = []
      else {
        const wbs = []
        let ok = true
        for (let j = 0; j < insts.length; j++) {
          if (!insts[j]) { ok = false; break }
          wbs.push(insts[j])
        }
        aobj._wboxes = ok ? wbs : null
      }
    }
  }

  // Save base values for animated attributes so rewind/end restores exact state
  for (let i = 0; i < anims.length; i++) {
    const sa = anims[i], st = sa.target
    if (sa.kind === 'set' || sa.kind === 'anim') {
      if (!st._base) st._base = Object.create(null)
      if (!(sa.attr in st._base)) st._base[sa.attr] = sa.attr === 'd' ? st.d : st.props[sa.attr]
    }
  }

  // Build initial SMIL event queue and continuous loops
  const baseQueue = []
  const continuous = []
  const continuousVal = []
  for (let i = 0; i < anims.length; i++) {
    const qa = anims[i]
    if (qa.kind === 'anim' || qa.kind === 'animTf') { continuousVal.push(qa); continue }
    if (qa.kind === 'path' && qa.repeat && !qa.cue) { continuous.push(qa); continue }
    if (qa.cue) continue
    const bparts = qa.beginRaw.split(';')
    for (let bi = 0; bi < bparts.length; bi++) {
      const part = bparts[bi].trim()
      if (!part || part === 'indefinite') continue
      const m = BEGIN_REF_RX.exec(part)
      if (m) {
        const ref = byId.get(m[1])
        if (!ref) continue
        const sign = m[3] === '-' ? -1 : 1
        const off = m[4] ? sign * (m[5] === 'ms' ? Number(m[4]) / 1000 : Number(m[4])) : 0
        if (m[2] === 'begin') ref.onBegin.push([qa, off])
        else ref.onEnd.push([qa, off])
      } else {
        const at = parseSecs(part)
        if (at >= 0) baseQueue.push([at, 1, qa])
      }
    }
  }
  baseQueue.sort((a, b) => a[0] - b[0])

  // Optional coworking cues (pass nowSec in options if desired; deterministic 0 when omitted)
  const cueStarts = new Map()
  const activeCues = []
  if (cues.size && options.nowSec !== undefined) {
    const keys = new Set(cues.keys())
    const starts = schedule(keys, helpers, options.nowSec)
    for (const [key, list] of cues) {
      if (!starts.has(key)) continue
      const delay = starts.get(key) - options.nowSec
      cueStarts.set(key, starts.get(key))
      for (let i = 0; i < list.length; i++) {
        const a = list[i]
        const begin = delay + a.lag
        if (begin + a.dur <= 0) continue
        pushEvent(baseQueue, Math.max(0, begin), 1, a)
        if (a.kind === 'path' && a.pts && a.pts.length > 1) activeCues.push(a)
      }
    }
  }

  // Collect clickable [data-conversation] hit rects, hover cards, and <title> tooltips
  const desks = []
  const tips = []
  const cards = new Map()
  function walkHits(nodes, mat, parentDisplay) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]
      const disp = n.props.display !== undefined ? n.props.display : parentDisplay
      let m = mat
      if (n.tf) for (let k = 0; k < n.tf.length; k++) m = mulMat(m, n.tf[k])
      if (n.tag === 'use') {
        const ux = Number(n.props.x) || 0, uy = Number(n.props.y) || 0
        if (ux || uy) m = mulMat(m, [1, 0, 0, 1, ux, uy])
        if (n.conv && n.d) {
          const ub = pathBounds(n.d)
          if (ub) {
            const tb = transformBox(ub, m)
            desks.push({ key: n.conv, x: tb[0], y: tb[1], w: tb[2] - tb[0], h: tb[3] - tb[1], title: n.title || '' })
          }
        }
        continue
      }
      if (n.conv) {
        let box = null
        if (n.tag === 'rect') {
          const x = Number(n.props.x) || 0, y = Number(n.props.y) || 0
          box = [x, y, x + (Number(n.props.width) || 0), y + (Number(n.props.height) || 0)]
        } else if (n.tag === 'path' && n.d) box = pathBounds(n.d)
        if (box) {
          const tb = transformBox(box, m)
          const item = { key: n.conv, x: tb[0], y: tb[1], w: tb[2] - tb[0], h: tb[3] - tb[1], title: n.title || '' }
          desks.push(item)
          if (i + 1 < nodes.length && nodes[i + 1].props.display === 'none') {
            cards.set(n.conv, { node: nodes[i + 1], mat, desk: item })
          }
        }
      }
      if (n.title && disp !== 'none') {
        let tbox = null
        if (n.tag === 'path' && n.d) tbox = pathBounds(n.d)
        else if (n.tag === 'rect') {
          const x = Number(n.props.x) || 0, y = Number(n.props.y) || 0
          tbox = [x, y, x + (Number(n.props.width) || 0), y + (Number(n.props.height) || 0)]
        } else if (n.children) {
          for (let j = 0; j < n.children.length; j++) {
            const c = n.children[j]
            if (c.tag === 'path' && c.d && (c.props['fill-opacity'] === '0' || c.props.opacity === '0')) {
              tbox = pathBounds(c.d)
              break
            }
          }
        }
        if (tbox) {
          const tb = transformBox(tbox, m)
          tips.push({ x: tb[0], y: tb[1], w: tb[2] - tb[0], h: tb[3] - tb[1], text: n.title })
        }
      }
      if (n.children && disp !== 'none') walkHits(n.children, m, disp)
    }
  }
  walkHits(rootChildren, rootMat, 'inline')

  function boxesHit(a, list) {
    if (!a) return true
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3]) return true
    }
    return false
  }

  // Runtime SMIL state
  let q = baseQueue.slice()
  let activeSets = new Map()
  let simT = -1

  function resetSim() {
    for (let i = 0; i < anims.length; i++) {
      const a = anims[i]
      a.startTime = -1
      a.activeUntil = -1
      a.target.dx = 0
      a.target.dy = 0
      a.target.animTf = null
      if (a.target._base) {
        for (const k of Object.keys(a.target._base)) {
          if (k === 'd') a.target.d = a.target._base[k]
          else if (a.target._base[k] === undefined) delete a.target.props[k]
          else a.target.props[k] = a.target._base[k]
        }
      }
    }
    q = baseQueue.slice()
    activeSets = new Map()
    simT = -1
  }

  function applySetEnd(a) {
    const map = activeSets.get(a.target)
    if (!map || map.get(a.attr) !== a) return
    map.delete(a.attr)
    const base = a.target._base ? a.target._base[a.attr] : undefined
    if (a.attr === 'd') a.target.d = base || ''
    else if (base === undefined) delete a.target.props[a.attr]
    else a.target.props[a.attr] = base
  }

  function markDirty(dl, anim) {
    if (dl.full) return
    if (!anim._wboxes) { dl.full = true; return }
    for (let i = 0; i < anim._wboxes.length; i++) dl.rects.push(anim._wboxes[i])
  }

  function evalContinuous(t, dl) {
    for (let i = 0; i < continuous.length; i++) {
      const ca = continuous[i]
      const u = ca.dur > 0 ? (t % ca.dur) / ca.dur : 0
      const pt = interpPath(ca, u)
      const rx = Math.round(pt[0]), ry = Math.round(pt[1])
      if (rx !== ca.target.dx || ry !== ca.target.dy) {
        markDirty(dl, ca)
        ca.target.dx = rx; ca.target.dy = ry
        dl.dirty = true
      }
    }
    for (let i = 0; i < activeCues.length; i++) {
      const ac = activeCues[i]
      if (ac.startTime >= 0 && t >= ac.startTime && t <= ac.activeUntil && ac.dur > 0) {
        const pt = interpPath(ac, (t - ac.startTime) / ac.dur)
        const rx = Math.round(pt[0]), ry = Math.round(pt[1])
        if (rx !== ac.target.dx || ry !== ac.target.dy) {
          markDirty(dl, ac)
          ac.target.dx = rx; ac.target.dy = ry
          dl.dirty = true
        }
      }
    }
    for (let i = 0; i < continuousVal.length; i++) {
      const av = continuousVal[i]
      if (!av.values || !av.values.length || !(av.dur > 0)) continue
      const begin = parseSecs(av.beginRaw.split(';')[0] || '0s')
      const local = t - (Number.isFinite(begin) ? begin : 0)
      if (local < 0) continue
      const p = av.repeat ? ((local % av.dur) + av.dur) % av.dur / av.dur : Math.min(1, local / av.dur)
      const n = av.values.length
      const kt = av.keyTimes && av.keyTimes.length === n ? av.keyTimes : null
      let idx = 0
      if (kt) {
        while (idx < n - 1 && p >= kt[idx + 1]) idx++
      } else {
        idx = Math.min(n - 1, Math.floor(p * (av.discrete ? n : n - 1)))
      }
      let val = av.values[idx]
      if (!av.discrete && idx < n - 1) {
        const k0 = kt ? kt[idx] : idx / (n - 1)
        const k1 = kt ? kt[idx + 1] : (idx + 1) / (n - 1)
        val = lerpVal(val, av.values[idx + 1], k1 > k0 ? (p - k0) / (k1 - k0) : 0)
      }
      if (av.kind === 'animTf') {
        const nums = parseNums(val)
        const mat = av.tfType === 'scale'
          ? [nums[0] ?? 1, 0, 0, nums[1] ?? nums[0] ?? 1, 0, 0]
          : [1, 0, 0, 1, nums[0] || 0, nums[1] || 0]
        const prev = av.target.animTf
        if (!prev || prev[0] !== mat[0] || prev[3] !== mat[3] || prev[4] !== mat[4] || prev[5] !== mat[5]) {
          av.target.animTf = mat
          dl.full = true
          dl.dirty = true
        }
      } else if (av.attr === 'd') {
        if (av.target.d !== val) { av.target.d = val; markDirty(dl, av); dl.dirty = true }
      } else if (av.target.props[av.attr] !== val) {
        av.target.props[av.attr] = val
        markDirty(dl, av)
        dl.dirty = true
      }
    }
  }

  function advanceTo(t) {
    const targetT = Math.max(0, Number(t) || 0)
    const first = simT < 0
    if (!first && targetT < simT - 1e-9) resetSim()
    const dl = { full: first || !canCull, dirty: first, rects: [] }
    let steps = 0
    while (q.length && q[0][0] <= targetT && steps < 4000) {
      steps++
      const [evT, kind, a] = q.shift()
      if (kind === 1) {
        a.startTime = evT
        dl.dirty = true
        markDirty(dl, a)
        if (a.kind === 'set') {
          let map = activeSets.get(a.target)
          if (!map) { map = new Map(); activeSets.set(a.target, map) }
          map.set(a.attr, a)
          if (a.attr === 'd') a.target.d = a.to
          else a.target.props[a.attr] = a.to
        } else if (a.kind === 'hop') {
          a.target.dx = a.hx; a.target.dy = a.hy
        }
        for (let bi = 0; bi < a.onBegin.length; bi++) pushEvent(q, evT + a.onBegin[bi][1], 1, a.onBegin[bi][0])
        a.activeUntil = evT + a.dur
        if (a.kind !== 'hop' || a.onEnd.length) pushEvent(q, a.activeUntil, 2, a)
      } else {
        if (Math.abs(a.activeUntil - evT) > 1e-6) continue
        if (a.kind === 'set') { dl.dirty = true; markDirty(dl, a); applySetEnd(a) }
        else if (a.kind === 'path') { dl.dirty = true; markDirty(dl, a); a.target.dx = 0; a.target.dy = 0 }
        for (let ei = 0; ei < a.onEnd.length; ei++) pushEvent(q, evT + a.onEnd[ei][1], 1, a.onEnd[ei][0])
      }
    }
    simT = targetT
    evalContinuous(simT, dl)
    if (!dl.dirty) return { full: false, dirty: [] }
    return dl.full ? { full: true, dirty: null } : { full: false, dirty: mergeRects(dl.rects, w, h) }
  }

  const binState = { buf: new Float32Array(16384), len: 0, strings: [], strMap: new Map(), pathCache: new Map() }
  let dirtyBuf = new Float32Array(64)

  return {
    vx, vy, w, h, bg, fontFamily,
    patterns,
    desks,
    tips,
    hasAnimations: anims.length > 0,
    durationHint: loopDur,
    frame(tSeconds = 0) {
      const adv = advanceTo(tSeconds)
      const ops = []
      emitTree(rootChildren, baseState, rootMat, ops, false, null, 0)
      return { t: simT, full: adv.full || adv.dirty === null, dirty: adv.dirty, ops }
    },
    frameBinary(tSeconds = 0, opts = {}) {
      const adv = advanceTo(tSeconds)
      const full = adv.full || adv.dirty === null
      const clipBoxes = opts && opts.dirtyOnly && !full && adv.dirty && adv.dirty.length ? adv.dirty : null
      const ops = []
      emitTree(rootChildren, baseState, rootMat, ops, false, clipBoxes, 0)
      const enc = encodeDrawOps(ops, binState)
      const dList = !full && adv.dirty ? adv.dirty : null
      const dc = dList ? dList.length : 0
      if (dc * 4 > dirtyBuf.length) {
        let cap = dirtyBuf.length || 64
        while (cap < dc * 4) cap *= 2
        dirtyBuf = new Float32Array(cap)
      }
      for (let i = 0; i < dc; i++) {
        const r = dList[i]
        dirtyBuf[i * 4] = r[0]
        dirtyBuf[i * 4 + 1] = r[1]
        dirtyBuf[i * 4 + 2] = r[2]
        dirtyBuf[i * 4 + 3] = r[3]
      }
      return {
        t: simT,
        full,
        dirty: dirtyBuf.subarray(0, dc * 4),
        dirtyCount: dc,
        buf: enc.buf,
        length: enc.length,
        strings: enc.strings,
        opCount: enc.opCount,
      }
    },
    card(convKey) {
      const hit = cards.get(convKey)
      if (!hit) return []
      const ops = [
        { t: 'rect', x: hit.desk.x, y: hit.desk.y, w: hit.desk.w, h: hit.desk.h, fill: '#ffe899', fa: 0.09, stroke: '#ffe899', sw: 1 },
      ]
      emitTree([hit.node], baseState, hit.mat, ops, true, null, 0)
      return ops
    },
    nextTime(tSeconds = simT) {
      if (!anims.length) return null
      let next = Infinity
      if (q.length) {
        const raw = q[0][0] - tSeconds
        next = raw < 0.02 ? 0.25 : Math.max(0.25, raw + 0.008)
      }
      if (continuous.length || continuousVal.length) next = Math.min(next, 0.25)
      // a gesture in flight is shown place by place, as on the page (svg-canvas.mjs)
      for (const g of activeCues) {
        if (!g.steps || !(g.startTime >= 0) || tSeconds < g.startTime || tSeconds >= g.activeUntil) continue
        const tick = g.dur / g.pts.length
        const due = g.startTime + (Math.floor((tSeconds - g.startTime) / tick + 1e-6) + 1) * tick
        next = Math.min(next, Math.max(0.03, due - tSeconds + 0.002))
      }
      return Number.isFinite(next) ? next : null
    },
    stats() {
      return {
        desks: desks.length,
        tips: tips.length,
        patterns: Object.keys(patterns).length,
        clips: clips.size,
        defs: defs.size,
        anims: anims.length,
      }
    },
  }
}
