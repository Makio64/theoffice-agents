// PURE: client-side ES5-safe Canvas 2D compositor for onBeat SVGs (zero node:* imports).
// Parses a finished SVG drawing once, detaches the SVG DOM completely, and renders
// crisp pixel-art onto one `image-rendering: pixelated` <canvas> driven by a discrete
// beat-scheduled timer (0 Hz when hidden/paused/reduced-motion/static) with zero-extra-VRAM
// dirty-rect clipping and world-space bounding-box culling.
// Keeps accessible focusable button overlays for clickable [data-conversation] desks
// and native tooltips for <title> regions. Falls back cleanly to pure SVG if the host
// lacks DOMParser/Path2D/Canvas2D or if the drawing uses continuous <animate>/<animateTransform>.
import { momentSchedule } from './live-moments.mjs'

export function createCanvasRenderer(scheduleMoments) {
  var CSS_NS = 'http://www.w3.org/2000/svg'
  var NUM_RX = /[-\d.]+(?:e[-+]?\d+)?/gi
  var TF_RX = /(translate|scale|matrix)\(([^)]*)\)/g
  var BEGIN_REF_RX = /^([A-Za-z_][\w-]*)\.(begin|end)(?:([+-])([\d.]+)(ms|s)?)?$/
  var DASH_SEP_RX = /[\s,]+/

  function parseSecs(v) {
    if (!v) return 0
    var s = String(v).trim()
    var n = parseFloat(s)
    if (!isFinite(n)) return 0
    return s.slice(-2) === 'ms' ? n / 1000 : n
  }

  function parseNums(s) {
    var out = []
    if (!s) return out
    NUM_RX.lastIndex = 0
    var m
    while ((m = NUM_RX.exec(s)) !== null) out.push(Number(m[0]))
    return out
  }

  function parseTransform(str) {
    if (!str) return null
    var ops = []
    TF_RX.lastIndex = 0
    var m
    while ((m = TF_RX.exec(str)) !== null) {
      var n = parseNums(m[2])
      if (m[1] === 'translate') ops.push([1, 0, 0, 1, n[0] || 0, n[1] || 0])
      else if (m[1] === 'scale') ops.push([n[0] != null ? n[0] : 1, 0, 0, n[1] != null ? n[1] : (n[0] != null ? n[0] : 1), 0, 0])
      else if (m[1] === 'matrix' && n.length >= 6) ops.push([n[0], n[1], n[2], n[3], n[4], n[5]])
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

  function applyMat(ctx, m) {
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5])
  }

  function transformBox(box, m) {
    if (!box) return null
    var x0 = m[0] * box[0] + m[2] * box[1] + m[4]
    var y0 = m[1] * box[0] + m[3] * box[1] + m[5]
    var x1 = m[0] * box[2] + m[2] * box[1] + m[4]
    var y1 = m[1] * box[2] + m[3] * box[1] + m[5]
    var x2 = m[0] * box[0] + m[2] * box[3] + m[4]
    var y2 = m[1] * box[0] + m[3] * box[3] + m[5]
    var x3 = m[0] * box[2] + m[2] * box[3] + m[4]
    var y3 = m[1] * box[2] + m[3] * box[3] + m[5]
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
    var x0 = a[0] > b[0] ? a[0] : b[0]
    var y0 = a[1] > b[1] ? a[1] : b[1]
    var x1 = a[2] < b[2] ? a[2] : b[2]
    var y1 = a[3] < b[3] ? a[3] : b[3]
    if (x1 <= x0 || y1 <= y0) return [x0, y0, x0, y0]
    return [x0, y0, x1, y1]
  }

  function boxesHit(a, list) {
    if (!a) return true
    for (var i = 0; i < list.length; i++) {
      var b = list[i]
      if (a[2] >= b[0] && a[0] <= b[2] && a[3] >= b[1] && a[1] <= b[3]) return true
    }
    return false
  }

  function parseStyleBg(el) {
    var st = el.getAttribute('style') || ''
    var m = /background\s*:\s*([^;]+)/i.exec(st)
    return m ? m[1].trim() : null
  }

  function parseStyle(el) {
    var props = Object.create(null)
    for (var i = 0; i < el.attributes.length; i++) {
      var a = el.attributes[i]
      var name = a.name
      if (name === 'id' || name === 'href' || name === 'xlink:href' || name === 'd' || name === 'transform' || name === 'style' || name === 'data-conversation') continue
      props[name] = a.value
    }
    if (el.hasAttribute('href')) props._href = el.getAttribute('href')
    else if (el.hasAttribute('xlink:href')) props._href = el.getAttribute('xlink:href')
    return props
  }

  function pathBounds(d) {
    if (!d) return null
    var cx = 0, cy = 0, sx = 0, sy = 0
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    function add(x, y) {
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
    var toks = d.match(/[a-zA-Z]|[-\d.]+(?:e[-+]?\d+)?/gi)
    if (!toks) return null
    var cmd = '', i = 0
    function n() { return Number(toks[i++]) || 0 }
    while (i < toks.length) {
      var t = toks[i]
      if ((t >= 'A' && t <= 'Z') || (t >= 'a' && t <= 'z')) { cmd = t; i++ }
      if (cmd === 'Z' || cmd === 'z') { cx = sx; cy = sy; continue }
      if (cmd === 'M') { cx = n(); cy = n(); sx = cx; sy = cy; add(cx, cy); cmd = 'L' }
      else if (cmd === 'm') { cx += n(); cy += n(); sx = cx; sy = cy; add(cx, cy); cmd = 'l' }
      else if (cmd === 'L') { cx = n(); cy = n(); add(cx, cy) }
      else if (cmd === 'l') { cx += n(); cy += n(); add(cx, cy) }
      else if (cmd === 'H') { cx = n(); add(cx, cy) }
      else if (cmd === 'h') { cx += n(); add(cx, cy) }
      else if (cmd === 'V') { cy = n(); add(cx, cy) }
      else if (cmd === 'v') { cy += n(); add(cx, cy) }
      else if (cmd === 'Q' || cmd === 'q') {
        var x1 = cmd === 'q' ? cx + n() : n(), y1 = cmd === 'q' ? cy + n() : n()
        var x2 = cmd === 'q' ? cx + n() : n(), y2 = cmd === 'q' ? cy + n() : n()
        add(x1, y1); add(x2, y2); cx = x2; cy = y2
      } else { i++ }
    }
    return isFinite(minX) ? [minX, minY, maxX, maxY] : null
  }

  function compileNode(el, defs, anims, pathCache, cues, helpers, sampleSvg, defOwner) {
    var tag = (el.localName || el.tagName).toLowerCase()
    if (tag === 'defs' || tag === 'title' || tag === 'clippath' || tag === 'pattern') return null
    var props = parseStyle(el)
    var node = {
      tag: tag,
      props: props,
      tf: parseTransform(el.getAttribute('transform')),
      children: null,
      text: null,
      textParts: null,
      path2d: null,
      _d: null,
      title: null,
      dx: 0,
      dy: 0,
      conv: el.getAttribute('data-conversation') || null,
      id: el.getAttribute('id') || null,
      _defOwner: defOwner || null,
      _wbox: null,
      _wboxes: null,
      _animBox: null,
    }
    if (el.hasAttribute('data-helpers')) {
      var h = el.getAttribute('data-helpers')
      if (h) {
        var hs = h.split(' ')
        for (var hi = 0; hi < hs.length; hi++) if (hs[hi]) helpers.push(hs[hi])
      }
    }
    if (tag === 'path' && el.getAttribute('d')) {
      var d = el.getAttribute('d')
      node._d = d
      var p = pathCache.get(d)
      if (!p) { p = new Path2D(d); pathCache.set(d, p) }
      node.path2d = p
    }
    if (tag === 'text' || tag === 'tspan') {
      var parts = []
      var hasChild = false
      for (var ti = 0; ti < el.childNodes.length; ti++) {
        var ch = el.childNodes[ti]
        if (ch.nodeType === 3) {
          if (ch.nodeValue) parts.push({ text: ch.nodeValue })
        } else if (ch.nodeType === 1) {
          var ct = (ch.localName || ch.tagName).toLowerCase()
          if (ct === 'title') node.title = ch.textContent || ''
          else if (ct === 'tspan') {
            hasChild = true
            var tsn = compileNode(ch, defs, anims, pathCache, cues, helpers, sampleSvg, defOwner)
            if (tsn) parts.push(tsn)
          } else if (ct === 'set' || ct === 'animatemotion') {
            registerAnim(ch, node, anims, cues, sampleSvg)
          }
        }
      }
      if (hasChild) node.textParts = parts
      else {
        var joined = ''
        for (var pi = 0; pi < parts.length; pi++) joined += parts[pi].text
        node.text = joined
      }
      return node
    }
    var children = []
    for (var i = 0; i < el.children.length; i++) {
      var child = el.children[i]
      var ctag = (child.localName || child.tagName).toLowerCase()
      if (ctag === 'title') {
        node.title = child.textContent || ''
        continue
      }
      if (ctag === 'set' || ctag === 'animatemotion') {
        registerAnim(child, node, anims, cues, sampleSvg)
        continue
      }
      var cn = compileNode(child, defs, anims, pathCache, cues, helpers, sampleSvg, defOwner)
      if (cn) children.push(cn)
    }
    if (children.length) node.children = children
    return node
  }

  function samplePath(d, sampleSvg) {
    var p = document.createElementNS(CSS_NS, 'path')
    p.setAttribute('d', d)
    sampleSvg.appendChild(p)
    var len = p.getTotalLength()
    var steps = Math.max(2, Math.min(48, Math.ceil(len / 2)))
    var pts = new Array(steps + 1)
    for (var i = 0; i <= steps; i++) {
      var pt = p.getPointAtLength((len * i) / steps)
      pts[i] = [pt.x, pt.y]
    }
    sampleSvg.removeChild(p)
    return { pts: pts, len: len }
  }

  function registerAnim(el, target, anims, cues, sampleSvg) {
    var tag = (el.localName || el.tagName).toLowerCase()
    var id = el.getAttribute('id') || null
    var beginRaw = el.getAttribute('begin') || '0s'
    var dur = parseSecs(el.getAttribute('dur') || '0s')
    var cue = el.getAttribute('data-cue') || null
    var lag = Number(el.getAttribute('data-lag')) || 0
    var repeat = el.getAttribute('repeatCount') === 'indefinite'
    var anim = {
      id: id,
      kind: tag === 'set' ? 'set' : el.getAttribute('path') || el.getAttribute('values') ? 'path' : 'hop',
      target: target,
      attr: el.getAttribute('attributeName') || '',
      to: el.getAttribute('to') || '',
      dur: dur,
      beginRaw: beginRaw,
      repeat: repeat,
      cue: cue,
      lag: lag,
      onBegin: [],
      onEnd: [],
      activeUntil: -1,
      startTime: -1,
      hx: 0,
      hy: 0,
      pts: null,
      steps: false,
      keyPoints: null,
      keyTimes: null,
      path2d: null,
      _dbox: null,
    }
    if (anim.kind === 'hop') {
      var pts = parseNums(anim.to)
      anim.hx = pts[0] || 0
      anim.hy = pts[1] || 0
    } else if (anim.kind === 'path') {
      var d = el.getAttribute('path') || ''
      // places one after the other (the live floors' gestures), or a way along a path
      anim.steps = !d
      anim.pts = d ? samplePath(d, sampleSvg).pts : el.getAttribute('values').split(';').map(function (v) {
        var at = parseNums(v)
        return [at[0] || 0, at[1] || 0]
      })
      var kp = el.getAttribute('keyPoints')
      var kt = el.getAttribute('keyTimes')
      if (kp && kt) {
        anim.keyPoints = kp.split(';').map(Number)
        anim.keyTimes = kt.split(';').map(Number)
      }
      if (cue) {
        var list = cues.get(cue)
        if (!list) { list = []; cues.set(cue, list) }
        list.push(anim)
      }
    } else if (cue) {
      var clist = cues.get(cue)
      if (!clist) { clist = []; cues.set(cue, clist) }
      clist.push(anim)
    }
    if (anim.attr === 'd' && anim.to) {
      anim.path2d = new Path2D(anim.to)
      anim._dbox = pathBounds(anim.to)
    }
    anims.push(anim)
  }

  function interpPath(anim, u) {
    var pts = anim.pts
    if (!pts || !pts.length) return [0, 0]
    var f = u < 0 ? 0 : u > 1 ? 1 : u
    if (anim.steps) return pts[Math.min(pts.length - 1, Math.floor(f * pts.length + 1e-6))]
    if (anim.keyPoints && anim.keyTimes && anim.keyTimes.length === anim.keyPoints.length) {
      var kt = anim.keyTimes, kp = anim.keyPoints
      var j = 0
      while (j < kt.length - 2 && f >= kt[j + 1]) j++
      var span = kt[j + 1] - kt[j]
      var t = span > 0 ? Math.max(0, Math.min(1, (f - kt[j]) / span)) : 1
      f = kp[j] + (kp[j + 1] - kp[j]) * t
    }
    var idx = f * (pts.length - 1)
    var i0 = Math.floor(idx)
    var i1 = Math.min(pts.length - 1, i0 + 1)
    var k = idx - i0
    return [pts[i0][0] + (pts[i1][0] - pts[i0][0]) * k, pts[i0][1] + (pts[i1][1] - pts[i0][1]) * k]
  }

  function buildScene(svgText) {
    var doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
    var root = doc.documentElement
    if (!root || (root.localName || root.tagName).toLowerCase() !== 'svg') return null
    if (root.querySelector('animate, animateTransform')) return null
    var vb = parseNums(root.getAttribute('viewBox'))
    var vx = vb.length >= 4 ? (vb[0] || 0) : 0
    var vy = vb.length >= 4 ? (vb[1] || 0) : 0
    var w = vb[2] || Number(root.getAttribute('width')) || 480
    var h = vb[3] || Number(root.getAttribute('height')) || 320
    var rootMat = (vx || vy) ? [1, 0, 0, 1, -vx, -vy] : [1, 0, 0, 1, 0, 0]
    var bg = parseStyleBg(root)
    var fontFamily = root.getAttribute('font-family') || 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'

    var sampleSvg = document.createElementNS(CSS_NS, 'svg')
    sampleSvg.style.position = 'fixed'
    sampleSvg.style.width = '0'
    sampleSvg.style.height = '0'
    sampleSvg.style.visibility = 'hidden'
    document.body.appendChild(sampleSvg)

    var defs = new Map()
    var clips = new Map()
    var patterns = new Map()
    var patternRaw = new Map()
    var pathCache = new Map()
    var anims = []
    var cues = new Map()
    var helpers = []

    var allClips = root.querySelectorAll('clipPath')
    for (var ci = 0; ci < allClips.length; ci++) {
      var cel = allClips[ci]
      var cid = cel.getAttribute('id')
      if (!cid) continue
      var shapes = []
      for (var cj = 0; cj < cel.children.length; cj++) {
        var cc = cel.children[cj]
        var cct = (cc.localName || cc.tagName).toLowerCase()
        if (cct === 'rect') {
          shapes.push({
            tag: 'rect',
            x: Number(cc.getAttribute('x')) || 0,
            y: Number(cc.getAttribute('y')) || 0,
            w: Number(cc.getAttribute('width')) || 0,
            h: Number(cc.getAttribute('height')) || 0,
            rx: Number(cc.getAttribute('rx')) || 0,
          })
        } else if (cct === 'path' && cc.getAttribute('d')) {
          shapes.push({ tag: 'path', p: new Path2D(cc.getAttribute('d')) })
        }
      }
      clips.set(cid, shapes)
    }
    var allPatterns = root.querySelectorAll('pattern')
    for (var pi = 0; pi < allPatterns.length; pi++) {
      var pel = allPatterns[pi]
      var pid = pel.getAttribute('id')
      if (pid) patternRaw.set(pid, pel)
    }
    var defEls = root.querySelectorAll('defs > *')
    for (var di = 0; di < defEls.length; di++) {
      var del = defEls[di]
      var did = del.getAttribute('id')
      if (!did) continue
      var dtag = (del.localName || del.tagName).toLowerCase()
      if (dtag === 'clippath' || dtag === 'pattern') continue
      var compiled = compileNode(del, defs, anims, pathCache, cues, helpers, sampleSvg, did)
      if (compiled) defs.set(did, compiled)
    }

    function resolvePattern(id) {
      if (patterns.has(id)) return patterns.get(id)
      var el = patternRaw.get(id)
      if (!el) return null
      var href = (el.getAttribute('href') || el.getAttribute('xlink:href') || '').replace(/^#/, '')
      var base = href ? resolvePattern(href) : null
      var px = el.hasAttribute('x') ? Number(el.getAttribute('x')) || 0 : base ? base.x : 0
      var py = el.hasAttribute('y') ? Number(el.getAttribute('y')) || 0 : base ? base.y : 0
      var pw = el.hasAttribute('width') ? Number(el.getAttribute('width')) || 1 : base ? base.w : 1
      var ph = el.hasAttribute('height') ? Number(el.getAttribute('height')) || 1 : base ? base.h : 1
      var tf = parseTransform(el.getAttribute('patternTransform')) || (base ? base.tf : null)
      var tile = base ? base.tile : null
      if (el.children.length) {
        var kids = []
        for (var ki = 0; ki < el.children.length; ki++) {
          var kn = compileNode(el.children[ki], defs, anims, pathCache, cues, helpers, sampleSvg, null)
          if (kn) kids.push(kn)
        }
        tile = document.createElement('canvas')
        tile.width = Math.max(1, Math.ceil(pw))
        tile.height = Math.max(1, Math.ceil(ph))
        var tc = tile.getContext('2d')
        tc.imageSmoothingEnabled = false
        drawTree(tc, kids, { fill: '#000', stroke: 'none', strokeW: 1, strokeDash: 'none', opacity: 1, fillOp: 1, strokeOp: 1, color: '#000', fontSize: 5, fontWeight: '', letterSpacing: '', textAnchor: 'start', fontFamily: fontFamily }, defs, clips, patterns, null)
      }
      var pat = { x: px, y: py, w: pw, h: ph, tf: tf, tile: tile, cached: null }
      patterns.set(id, pat)
      return pat
    }
    patternRaw.forEach(function (_, id) { resolvePattern(id) })

    var rootChildren = []
    for (var ri = 0; ri < root.children.length; ri++) {
      var rch = root.children[ri]
      var rct = (rch.localName || rch.tagName).toLowerCase()
      if (rct === 'defs' || rct === 'title') continue
      var rcn = compileNode(rch, defs, anims, pathCache, cues, helpers, sampleSvg, null)
      if (rcn) rootChildren.push(rcn)
    }

    document.body.removeChild(sampleSvg)

    // Wire <set>/<animateMotion> dependency graph
    var byId = new Map()
    var animTargets = new Set()
    for (var ai = 0; ai < anims.length; ai++) {
      var an = anims[ai]
      if (an.id) byId.set(an.id, an)
      animTargets.add(an.target)
    }

    // Compute local bounds of <clipPath> and <defs> (with memoization) for tight dirty-rect culling
    var clipBoxCache = new Map()
    function clipLocalBox(clipAttr) {
      if (!clipAttr || clipAttr.indexOf('url(#') !== 0) return null
      var cid = clipAttr.slice(5, -1)
      if (clipBoxCache.has(cid)) return clipBoxCache.get(cid)
      var shapes = clips.get(cid)
      var box = null
      if (shapes) {
        for (var i = 0; i < shapes.length; i++) {
          var s = shapes[i]
          if (s.tag === 'rect') box = unionBox(box, [s.x, s.y, s.x + s.w, s.y + s.h])
        }
      }
      clipBoxCache.set(cid, box)
      return box
    }
    var defBounds = new Map()
    var defHasUnknown = new Set()
    function localBoxOf(node, seenDefs) {
      var cb0 = clipLocalBox(node.props['clip-path'])
      var box = null
      if (node.tag === 'path') {
        box = pathBounds(node._d)
        if (box && node.props.stroke && node.props.stroke !== 'none') {
          var sw = Number(node.props['stroke-width']) || 1
          box = [box[0] - sw, box[1] - sw, box[2] + sw, box[3] + sw]
        }
      } else if (node.tag === 'rect') {
        var rx = Number(node.props.x) || 0, ry = Number(node.props.y) || 0
        var rw = Number(node.props.width) || 0, rh = Number(node.props.height) || 0
        box = [rx, ry, rx + rw, ry + rh]
      } else if (node.tag === 'text') {
        var tx = Number(node.props.x) || 0, ty = Number(node.props.y) || 0
        var fs = Number(node.props['font-size']) || 8
        var tlen = node.text ? node.text.length : 16
        var tw = Math.max(8, tlen * fs * 0.72)
        var ta = node.props['text-anchor']
        var tx0 = ta === 'middle' ? tx - tw / 2 : ta === 'end' ? tx - tw : tx
        box = [tx0, ty - fs - 2, tx0 + tw, ty + 4]
      } else if (node.tag === 'use') {
        var uid = (node.props._href || '').replace(/^#/, '')
        if (!seenDefs.has(uid)) {
          var db = getDefBox(uid, seenDefs)
          if (db) {
            var ux = Number(node.props.x) || 0, uy = Number(node.props.y) || 0
            box = [db[0] + ux, db[1] + uy, db[2] + ux, db[3] + uy]
          }
        }
      } else if (node.children) {
        for (var i = 0; i < node.children.length; i++) {
          var cb = localBoxOf(node.children[i], seenDefs)
          if (!cb) return null
          box = unionBox(box, cb)
        }
      }
      if (cb0) box = box ? intersectBox(box, cb0) : cb0
      if (!box) return null
      if (node.tf) {
        var m = [1, 0, 0, 1, 0, 0]
        for (var k = 0; k < node.tf.length; k++) m = mulMat(m, node.tf[k])
        box = transformBox(box, m)
      }
      return box
    }
    function getDefBox(id, seenDefs) {
      if (defBounds.has(id)) return defBounds.get(id)
      if (defHasUnknown.has(id)) return null
      var def = defs.get(id)
      if (!def) { defHasUnknown.add(id); return null }
      seenDefs.add(id)
      var b = localBoxOf(def, seenDefs)
      seenDefs.delete(id)
      if (b) defBounds.set(id, b)
      else defHasUnknown.add(id)
      return b
    }

    // Track world boxes for every node AND for every <use> instance of each <def>
    var defInstances = new Map()
    var canCull = true
    function assignWorldBoxes(nodes, mat, clipBox) {
      var groupBox = null
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i]
        var m = mat
        if (n.tf) for (var k = 0; k < n.tf.length; k++) m = mulMat(m, n.tf[k])
        var localClip = clipLocalBox(n.props['clip-path'])
        var nClip = localClip ? intersectBox(clipBox, transformBox(localClip, m)) : clipBox
        n._clipBox = nClip
        n._wmat = m
        var nbox = null
        if (n.tag === 'path') {
          var pb = pathBounds(n._d)
          if (pb) {
            if (n.props.stroke && n.props.stroke !== 'none') {
              var sw = Number(n.props['stroke-width']) || 1
              pb = [pb[0] - sw, pb[1] - sw, pb[2] + sw, pb[3] + sw]
            }
            nbox = transformBox(pb, m)
          }
        } else if (n.tag === 'rect') {
          var rx = Number(n.props.x) || 0, ry = Number(n.props.y) || 0
          var rw = Number(n.props.width) || 0, rh = Number(n.props.height) || 0
          nbox = transformBox([rx, ry, rx + rw, ry + rh], m)
        } else if (n.tag === 'text') {
          var tx = Number(n.props.x) || 0, ty = Number(n.props.y) || 0
          var fs = Number(n.props['font-size']) || 8
          var tlen = n.text ? n.text.length : 16
          var tw = Math.max(8, tlen * fs * 0.72)
          var ta = n.props['text-anchor']
          var tx0 = ta === 'middle' ? tx - tw / 2 : ta === 'end' ? tx - tw : tx
          nbox = transformBox([tx0, ty - fs - 2, tx0 + tw, ty + 4], m)
        } else if (n.tag === 'use') {
          var uid = (n.props._href || '').replace(/^#/, '')
          var ux = Number(n.props.x) || 0, uy = Number(n.props.y) || 0
          var um = (ux || uy) ? mulMat(m, [1, 0, 0, 1, ux, uy]) : m
          var db = getDefBox(uid, new Set())
          if (db) nbox = transformBox(db, um)
          if (nClip) nbox = nbox ? intersectBox(nbox, nClip) : nClip
          var inst = defInstances.get(uid)
          if (!inst) { inst = []; defInstances.set(uid, inst) }
          inst.push(nbox)
        } else if (n.children) {
          nbox = assignWorldBoxes(n.children, m, nClip)
        }
        if (nbox && nClip) nbox = intersectBox(nbox, nClip)
        // Only allow culling when this node is not a moving transform target
        if (nbox && animTargets.has(n)) {
          n._animBox = nbox
          n._wbox = null
        } else {
          n._wbox = nbox
        }
        if (nbox) groupBox = unionBox(groupBox, nbox)
      }
      return groupBox
    }
    assignWorldBoxes(rootChildren, rootMat, [0, 0, w, h])

    // Expand animation target boxes across all possible set:x/y/d and hop/path motions
    for (var ax = 0; ax < anims.length; ax++) {
      var am = anims[ax]
      var tgt = am.target
      var baseB = tgt._animBox || tgt._wbox
      if (!baseB) {
        if (!tgt._defOwner) canCull = false
        continue
      }
      if (am.kind === 'hop') {
        tgt._animBox = unionBox(baseB, [baseB[0] + am.hx, baseB[1] + am.hy, baseB[2] + am.hx, baseB[3] + am.hy])
      } else if (am.kind === 'path' && am.pts) {
        var extra = baseB
        for (var qi = 0; qi < am.pts.length; qi++) {
          var qpt = am.pts[qi]
          extra = unionBox(extra, [baseB[0] + qpt[0], baseB[1] + qpt[1], baseB[2] + qpt[0], baseB[3] + qpt[1]])
        }
        tgt._animBox = extra
      } else if (am.kind === 'set' && am.attr === 'd' && am._dbox) {
        if (am.to !== 'M0 0' && am.to !== 'M0,0') {
          var wdb = tgt._wmat ? transformBox(am._dbox, tgt._wmat) : am._dbox
          if (tgt._d === 'M0 0' || tgt._d === 'M0,0') tgt._animBox = tgt._hasRealD ? unionBox(baseB, wdb) : wdb
          else tgt._animBox = unionBox(baseB, wdb)
          tgt._hasRealD = true
        }
      } else if (am.kind === 'set' && (am.attr === 'x' || am.attr === 'y')) {
        var val = Number(am.to)
        var cur = Number(tgt.props[am.attr]) || 0
        if (isFinite(val)) {
          var delta = val - cur
          if (Math.abs(delta) > 500) {
            // Sheet frame shift (e.g., x="-2000" behind clip-path): keep target's clipped viewport box
            tgt._animBox = baseB
          } else if (am.attr === 'x') {
            tgt._animBox = unionBox(baseB, [baseB[0] + delta, baseB[1], baseB[2] + delta, baseB[3]])
          } else {
            tgt._animBox = unionBox(baseB, [baseB[0], baseB[1] + delta, baseB[2], baseB[3] + delta])
          }
        }
      }
      if (tgt._animBox && tgt._clipBox) tgt._animBox = intersectBox(tgt._animBox, tgt._clipBox)
    }

    // Collect world boxes for any animation inside a <def> (including nested <use> chains)
    for (var aj = 0; aj < anims.length; aj++) {
      var aobj = anims[aj]
      var owner = aobj.target._defOwner
      if (!owner) {
        aobj._wboxes = aobj.target._animBox ? [aobj.target._animBox] : null
      } else {
        var insts = defInstances.get(owner)
        if (!insts || !insts.length) {
          aobj._wboxes = []
        } else {
          var valid = true
          var wbs = []
          for (var ii = 0; ii < insts.length; ii++) {
            if (!insts[ii]) { valid = false; break }
            wbs.push(insts[ii])
          }
          aobj._wboxes = valid ? wbs : null
        }
      }
    }

    var queue = []
    var continuous = []
    for (var qi2 = 0; qi2 < anims.length; qi2++) {
      var qa = anims[qi2]
      if (qa.kind === 'path' && qa.repeat && !qa.cue) {
        continuous.push(qa)
        continue
      }
      if (qa.cue) continue
      var bparts = qa.beginRaw.split(';')
      for (var bi = 0; bi < bparts.length; bi++) {
        var part = bparts[bi].trim()
        if (!part || part === 'indefinite') continue
        var m = BEGIN_REF_RX.exec(part)
        if (m) {
          var ref = byId.get(m[1])
          if (!ref) continue
          var sign = m[3] === '-' ? -1 : 1
          var off = m[4] ? sign * (m[5] === 'ms' ? Number(m[4]) / 1000 : Number(m[4])) : 0
          if (m[2] === 'begin') ref.onBegin.push([qa, off])
          else ref.onEnd.push([qa, off])
        } else {
          var at = parseSecs(part)
          if (at >= 0) queue.push([at, 1, qa])
        }
      }
    }

    // Track base values for attributes controlled by <set>
    for (var si = 0; si < anims.length; si++) {
      var sa = anims[si]
      if (sa.kind === 'set') {
        var st = sa.target
        if (!st._base) st._base = Object.create(null)
        if (!(sa.attr in st._base)) {
          if (sa.attr === 'd') st._base[sa.attr] = st.path2d
          else st._base[sa.attr] = st.props[sa.attr]
        }
      }
    }

    // Collect clickable desks ([data-conversation]) & <title> hit regions
    var desks = []
    var tips = []
    var cards = new Map()
    function pushBox(list, n, box, m) {
      var tb = transformBox([box[0], box[1], box[0] + box[2], box[1] + box[3]], m)
      var item = {
        key: n.conv,
        x: tb[0],
        y: tb[1],
        w: tb[2] - tb[0],
        h: tb[3] - tb[1],
        title: n.title || '',
        cardNode: null,
        cardMat: null,
      }
      list.push(item)
      return item
    }
    function walkHits(nodes, mat, parentDisplay) {
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i]
        var disp = n.props.display !== undefined ? n.props.display : parentDisplay
        var m = mat
        if (n.tf) for (var k = 0; k < n.tf.length; k++) m = mulMat(m, n.tf[k])
        if (n.tag === 'use') {
          var ux = Number(n.props.x) || 0, uy = Number(n.props.y) || 0
          if (ux || uy) m = mulMat(m, [1, 0, 0, 1, ux, uy])
          if (n.conv) {
            var ubox = n.path2d ? pathBounds(n._d) : null
            if (ubox) pushBox(desks, n, [ubox[0], ubox[1], ubox[2] - ubox[0], ubox[3] - ubox[1]], m)
          }
          continue
        }
        if (n.conv) {
          var box = null
          if (n.tag === 'rect') box = [Number(n.props.x) || 0, Number(n.props.y) || 0, Number(n.props.width) || 0, Number(n.props.height) || 0]
          else if (n.tag === 'path') {
            var dbox = pathBounds(n._d)
            if (dbox) box = [dbox[0], dbox[1], dbox[2] - dbox[0], dbox[3] - dbox[1]]
          }
          if (box) {
            var item = pushBox(desks, n, box, m)
            if (i + 1 < nodes.length && nodes[i + 1].props.display === 'none') {
              item.cardNode = nodes[i + 1]
              item.cardMat = mat
              cards.set(n.conv, item)
            }
          }
        }
        if (n.title && disp !== 'none') {
          var tbox = null
          if (n.tag === 'path' && n._d) {
            var tb0 = pathBounds(n._d)
            if (tb0) tbox = [tb0[0], tb0[1], tb0[2] - tb0[0], tb0[3] - tb0[1]]
          } else if (n.tag === 'rect') {
            tbox = [Number(n.props.x) || 0, Number(n.props.y) || 0, Number(n.props.width) || 0, Number(n.props.height) || 0]
          } else if (n.children) {
            for (var j = 0; j < n.children.length; j++) {
              var c = n.children[j]
              if (c.tag === 'path' && c._d && (c.props['fill-opacity'] === '0' || c.props.opacity === '0')) {
                var cb0 = pathBounds(c._d)
                if (cb0) tbox = [cb0[0], cb0[1], cb0[2] - cb0[0], cb0[3] - cb0[1]]
                break
              }
            }
          }
          if (tbox) {
            var twb = transformBox([tbox[0], tbox[1], tbox[0] + tbox[2], tbox[1] + tbox[3]], m)
            tips.push([twb[0], twb[1], twb[2] - twb[0], twb[3] - twb[1], n.title])
          }
        }
        if (n.children && disp !== 'none') walkHits(n.children, m, disp)
      }
    }
    walkHits(rootChildren, rootMat, 'inline')

    return {
      vx: vx, vy: vy, w: w, h: h, rootMat: rootMat, bg: bg, fontFamily: fontFamily,
      rootChildren: rootChildren, defs: defs, defBounds: defBounds, clips: clips, patterns: patterns,
      anims: anims, queue: queue, continuous: continuous, cues: cues, helpers: helpers,
      desks: desks, tips: tips, cards: cards, canCull: canCull,
    }
  }

  function resolvePaint(val, state, ctx, patterns) {
    if (!val || val === 'none') return null
    if (val === 'currentColor') return state.color
    if (val.charCodeAt(0) === 117 && val.indexOf('url(#') === 0) {
      var id = val.slice(5, -1)
      var pat = patterns.get(id)
      if (!pat || !pat.tile) return null
      if (!pat.cached) {
        pat.cached = ctx.createPattern(pat.tile, 'repeat')
        if (pat.cached && pat.cached.setTransform) {
          var pm = new DOMMatrix()
          if (pat.tf) {
            for (var i = 0; i < pat.tf.length; i++) pm = pm.multiply(new DOMMatrix(pat.tf[i]))
          }
          if (pat.x || pat.y) pm = pm.translate(pat.x, pat.y)
          pat.cached.setTransform(pm)
        }
      }
      return pat.cached
    }
    return val
  }

  function drawClip(ctx, clipId, clips) {
    var shapes = clips.get(clipId)
    if (!shapes || !shapes.length) return false
    ctx.beginPath()
    for (var i = 0; i < shapes.length; i++) {
      var s = shapes[i]
      if (s.tag === 'rect') {
        if (s.rx > 0 && ctx.roundRect) ctx.roundRect(s.x, s.y, s.w, s.h, s.rx)
        else ctx.rect(s.x, s.y, s.w, s.h)
      } else {
        ctx.clip(s.p)
        return true
      }
    }
    ctx.clip()
    return true
  }

  function applyState(parent, props) {
    if (!props.fill && !props.stroke && !props['stroke-width'] && !props['stroke-dasharray'] &&
      !props.opacity && !props['fill-opacity'] && !props['stroke-opacity'] && !props.color &&
      !props['font-size'] && !props['font-weight'] && !props['letter-spacing'] && !props['text-anchor'] &&
      !props['font-family']) return parent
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

  function setFont(ctx, s) {
    var f = (s.fontWeight ? s.fontWeight + ' ' : '') + s.fontSize + 'px ' + s.fontFamily
    if (ctx._lastFont !== f) { ctx.font = f; ctx._lastFont = f }
    if ('letterSpacing' in ctx) {
      var ls = s.letterSpacing ? (String(s.letterSpacing).slice(-2) === 'px' ? s.letterSpacing : s.letterSpacing + 'px') : '0px'
      if (ctx._lastLS !== ls) { ctx.letterSpacing = ls; ctx._lastLS = ls }
    }
  }

  function drawText(ctx, node, state, patterns) {
    var x = node._x !== undefined ? node._x : (node._x = Number(node.props.x) || 0)
    var y = node._y !== undefined ? node._y : (node._y = Number(node.props.y) || 0)
    setFont(ctx, state)
    ctx.textBaseline = 'alphabetic'
    if (node.textParts) {
      var cached = node._runs
      if (!cached || cached.fontSize !== state.fontSize || cached.fontWeight !== state.fontWeight) {
        var totalW = 0
        var runs = []
        var hasDisp = false
        for (var i = 0; i < node.textParts.length; i++) {
          var p = node.textParts[i]
          if (p.text !== undefined && !p.props) {
            var w = ctx.measureText(p.text).width
            runs.push({ text: p.text, props: null, w: w })
            totalW += w
          } else {
            var ps = applyState(state, p.props)
            setFont(ctx, ps)
            var txt = p.text || ''
            var pw = ctx.measureText(txt).width
            if (p.props.display !== undefined) hasDisp = true
            runs.push({ text: txt, props: p.props, w: pw })
            totalW += pw
          }
        }
        cached = { runs: runs, totalW: totalW, fontSize: state.fontSize, fontWeight: state.fontWeight }
        if (!hasDisp) node._runs = cached
      }
      var cx = state.textAnchor === 'middle' ? x - cached.totalW / 2 : state.textAnchor === 'end' ? x - cached.totalW : x
      ctx.textAlign = 'left'
      for (var ri = 0; ri < cached.runs.length; ri++) {
        var r = cached.runs[ri]
        if (r.props && r.props.display === 'none') continue
        var rs = r.props ? applyState(state, r.props) : state
        var fill = resolvePaint(rs.fill, rs, ctx, patterns)
        var alpha = rs.opacity * rs.fillOp
        if (fill && alpha > 0) {
          setFont(ctx, rs)
          ctx.globalAlpha = alpha
          ctx.fillStyle = fill
          ctx.fillText(r.text, cx, y)
        }
        cx += r.w
      }
    } else if (node.text) {
      var sfill = resolvePaint(state.fill, state, ctx, patterns)
      var salpha = state.opacity * state.fillOp
      if (sfill && salpha > 0) {
        ctx.textAlign = state.textAnchor === 'middle' ? 'center' : state.textAnchor === 'end' ? 'right' : 'left'
        ctx.globalAlpha = salpha
        ctx.fillStyle = sfill
        ctx.fillText(node.text, x, y)
      }
    }
  }

  function setStyleState(ctx, prop, val) {
    if (prop === 'fill') { if (ctx._lastFill !== val) { ctx.fillStyle = val; ctx._lastFill = val } }
    else if (prop === 'stroke') { if (ctx._lastStroke !== val) { ctx.strokeStyle = val; ctx._lastStroke = val } }
    else if (prop === 'alpha') { if (ctx._lastAlpha !== val) { ctx.globalAlpha = val; ctx._lastAlpha = val } }
    else if (prop === 'lw') { if (ctx._lastLW !== val) { ctx.lineWidth = val; ctx._lastLW = val } }
  }

  // Mark which <def>s contain zero animations and have known bounded local boxes (safe to stamp as cached bitmaps).
  function findAnimDefs(anims, defs) {
    var animDefs = new Set()
    for (var i = 0; i < anims.length; i++) {
      if (anims[i].target._defOwner) animDefs.add(anims[i].target._defOwner)
    }
    // Propagate through nested <use> inside <defs>
    var changed = true
    while (changed) {
      changed = false
      defs.forEach(function (node, id) {
        if (animDefs.has(id)) return
        if (refsAnyDef(node, animDefs)) { animDefs.add(id); changed = true }
      })
    }
    return animDefs
  }
  function refsAnyDef(node, set) {
    if (node.tag === 'use') {
      var uid = (node.props._href || '').replace(/^#/, '')
      if (set.has(uid)) return true
    }
    if (node.children) {
      for (var i = 0; i < node.children.length; i++) {
        if (refsAnyDef(node.children[i], set)) return true
      }
    }
    return false
  }
  function usesCurrentColor(node) {
    if (node.props.fill === 'currentColor' || node.props.stroke === 'currentColor') return true
    if (node.children) {
      for (var i = 0; i < node.children.length; i++) {
        if (usesCurrentColor(node.children[i])) return true
      }
    }
    return false
  }

  function drawNode(ctx, node, parentState, defs, clips, patterns, forceShow, dirty, stamps) {
    var props = node.props
    if (!forceShow && props.display === 'none') return
    if (dirty && !forceShow && node._wbox && !boxesHit(node._wbox, dirty)) return
    var state = applyState(parentState, props)
    if (state.opacity <= 0) return
    var hasTf = !!(node.tf || node.dx || node.dy || (node.tag === 'use' && (props.x || props.y)))
    var clipAttr = props['clip-path']
    var hasClip = clipAttr && clipAttr.indexOf('url(#') === 0
    // Fast path for sprite-sheet frame <g clip-path="url(#R)"><use x="-10000" href="#Sheet"/></g>:
    // caches each clipped static frame once and skips all off-clip frames even for animated strips.
    if (stamps && hasClip && node.tag === 'g' && node.children && node.children.length === 1 && !node.dx && !node.dy) {
      var uChild = node.children[0]
      if (uChild.tag === 'use' && !uChild.tf && !uChild.dx && !uChild.dy && uChild.props.display !== 'none' && !uChild.props.opacity && !uChild.props.fill && !uChild.props.stroke && !uChild.props['clip-path'] && state.opacity === 1 && state.fill === '#000' && state.stroke === 'none' && state.fillOp === 1 && state.strokeOp === 1) {
        var cid0 = clipAttr.slice(5, -1)
        var cShapes = clips.get(cid0)
        var fUid = (uChild.props._href || '').replace(/^#/, '')
        var fDef = defs.get(fUid)
        if (fDef && cShapes && cShapes.length === 1 && cShapes[0].tag === 'rect') {
          var cr0 = cShapes[0]
          var fux = Number(uChild.props.x) || 0, fuy = Number(uChild.props.y) || 0
          var fColor = uChild.props.color !== undefined ? uChild.props.color : state.color
          if (stamps.stripSafe && stamps.stripSafe.has(fUid)) {
            var fkey = cid0 + '|' + fUid + '|' + fux + '|' + fuy + '|' + (stamps.tint.has(fUid) ? fColor : '')
            var fst = stamps.cache.get(fkey)
            if (fst === undefined) {
              var px0 = stamps.pxScale
              var fcw = Math.ceil(cr0.w), fch = Math.ceil(cr0.h)
              if (fcw > 0 && fch > 0 && fcw <= 128 && fch <= 128 && stamps.bytes + fcw * fch * px0 * px0 * 4 <= 2621440) {
                var fsc = document.createElement('canvas')
                fsc.width = fcw * px0
                fsc.height = fch * px0
                var fctx = fsc.getContext('2d')
                fctx.imageSmoothingEnabled = false
                if (cr0.rx > 0 && fctx.roundRect) {
                  fctx.setTransform(px0, 0, 0, px0, -cr0.x * px0, -cr0.y * px0)
                  fctx.beginPath(); fctx.roundRect(cr0.x, cr0.y, cr0.w, cr0.h, cr0.rx); fctx.clip()
                }
                fctx.setTransform(px0, 0, 0, px0, (fux - cr0.x) * px0, (fuy - cr0.y) * px0)
                var fState = { fill: '#000', stroke: 'none', strokeW: 1, strokeDash: 'none', opacity: 1, fillOp: 1, strokeOp: 1, color: fColor, fontSize: state.fontSize, fontWeight: '', letterSpacing: '', textAnchor: 'start', fontFamily: state.fontFamily }
                if (fDef.children && stamps.isStrip.has(fUid)) {
                  var minX = cr0.x - fux - 500, maxX = cr0.x + cr0.w - fux + 500
                  for (var fi = 0; fi < fDef.children.length; fi++) {
                    var fc = fDef.children[fi]
                    var fcx = Number(fc.props.x) || 0
                    if (fcx < minX || fcx > maxX) continue
                    drawNode(fctx, fc, fState, defs, clips, patterns, false, null, null)
                  }
                } else {
                  drawNode(fctx, fDef, fState, defs, clips, patterns, false, null, null)
                }
                fst = { canvas: fsc, x: cr0.x, y: cr0.y, w: cr0.w, h: cr0.h }
                stamps.cache.set(fkey, fst)
                stamps.bytes += fcw * fch * px0 * px0 * 4
              } else {
                fst = null
                stamps.cache.set(fkey, null)
              }
            }
            if (fst) {
              if (node.tf) {
                ctx.save()
                ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
                for (var ti = 0; ti < node.tf.length; ti++) applyMat(ctx, node.tf[ti])
              }
              setStyleState(ctx, 'alpha', 1)
              ctx.drawImage(fst.canvas, fst.x, fst.y, fst.w, fst.h)
              if (node.tf) {
                ctx.restore()
                ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
              }
              return
            }
          } else if (fDef.children && stamps.isStrip && stamps.isStrip.has(fUid)) {
            // Animated strip: cull all off-clip frames instead of drawing the whole 22000px filmstrip
            ctx.save()
            ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
            if (node.tf) for (var t2 = 0; t2 < node.tf.length; t2++) applyMat(ctx, node.tf[t2])
            drawClip(ctx, cid0, clips)
            if (fux || fuy) ctx.translate(fux, fuy)
            var aState = fColor !== state.color ? applyState(state, uChild.props) : state
            var minX2 = cr0.x - fux - 500, maxX2 = cr0.x + cr0.w - fux + 500
            for (var f2 = 0; f2 < fDef.children.length; f2++) {
              var fc2 = fDef.children[f2]
              var fcx2 = Number(fc2.props.x) || 0
              if (fcx2 < minX2 || fcx2 > maxX2) continue
              drawNode(ctx, fc2, aState, defs, clips, patterns, false, null, stamps)
            }
            ctx.restore()
            ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
            return
          }
        }
      }
    }
    if (hasTf || hasClip) {
      ctx.save()
      ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
      if (node.tf) for (var i = 0; i < node.tf.length; i++) applyMat(ctx, node.tf[i])
      if (node.dx || node.dy) ctx.translate(node.dx, node.dy)
      if (node.tag === 'use') {
        var ux = Number(props.x) || 0, uy = Number(props.y) || 0
        if (ux || uy) ctx.translate(ux, uy)
      }
      if (hasClip) drawClip(ctx, clipAttr.slice(5, -1), clips)
    }
    if (node.tag === 'use') {
      var uid = (props._href || '').replace(/^#/, '')
      var def = defs.get(uid)
      if (def) {
        if (stamps && stamps.canStamp.has(uid) && state.opacity === 1 && state.fill === '#000' && state.stroke === 'none' && state.fillOp === 1 && state.strokeOp === 1 && !props.fill && !props.stroke) {
          var skey = uid + '|' + (stamps.tint.has(uid) ? state.color : '')
          var st = stamps.cache.get(skey)
          if (st === undefined) {
            var db = stamps.boxes.get(uid)
            var sw = db ? Math.ceil(db[2] - db[0]) : 0
            var sh = db ? Math.ceil(db[3] - db[1]) : 0
            var px = stamps.pxScale
            if (sw > 0 && sh > 0 && sw <= 128 && sh <= 128 && stamps.bytes + sw * sh * px * px * 4 <= 2097152) {
              var ox = Math.floor(db[0])
              var oy = Math.floor(db[1])
              var cw = Math.ceil(db[2]) - ox
              var ch = Math.ceil(db[3]) - oy
              var sc = document.createElement('canvas')
              sc.width = Math.max(1, cw * px)
              sc.height = Math.max(1, ch * px)
              var sctx = sc.getContext('2d')
              sctx.imageSmoothingEnabled = false
              sctx.setTransform(px, 0, 0, px, -ox * px, -oy * px)
              drawNode(sctx, def, { fill: '#000', stroke: 'none', strokeW: 1, strokeDash: 'none', opacity: 1, fillOp: 1, strokeOp: 1, color: state.color, fontSize: state.fontSize, fontWeight: '', letterSpacing: '', textAnchor: 'start', fontFamily: state.fontFamily }, defs, clips, patterns, false, null, null)
              st = { canvas: sc, x: ox, y: oy, w: cw, h: ch }
              stamps.cache.set(skey, st)
              stamps.bytes += cw * ch * px * px * 4
            } else {
              st = null
              stamps.cache.set(skey, null)
            }
          }
          if (st) {
            setStyleState(ctx, 'alpha', 1)
            ctx.drawImage(st.canvas, st.x, st.y, st.w, st.h)
          } else {
            drawNode(ctx, def, state, defs, clips, patterns, false, null, stamps)
          }
        } else {
          drawNode(ctx, def, state, defs, clips, patterns, false, null, stamps)
        }
      }
    } else if (node.tag === 'path') {
      var p = node.path2d
      if (p) {
        var fill = resolvePaint(state.fill, state, ctx, patterns)
        if (fill && state.fillOp > 0) {
          setStyleState(ctx, 'alpha', state.opacity * state.fillOp)
          setStyleState(ctx, 'fill', fill)
          ctx.fill(p)
        }
        var stroke = resolvePaint(state.stroke, state, ctx, patterns)
        if (stroke && state.strokeOp > 0 && state.strokeW > 0) {
          setStyleState(ctx, 'alpha', state.opacity * state.strokeOp)
          setStyleState(ctx, 'stroke', stroke)
          setStyleState(ctx, 'lw', state.strokeW)
          if (state.strokeDash && state.strokeDash !== 'none') {
            if (ctx._lastDash !== state.strokeDash) {
              var arr = state.strokeDash.trim().split(DASH_SEP_RX).map(Number)
              ctx.setLineDash(arr.length === 1 ? [arr[0], arr[0]] : arr)
              ctx._lastDash = state.strokeDash
            }
          } else if (ctx._lastDash !== '') {
            ctx.setLineDash([])
            ctx._lastDash = ''
          }
          ctx.stroke(p)
        }
      }
    } else if (node.tag === 'rect') {
      var x = Number(props.x) || 0, y = Number(props.y) || 0
      var w = Number(props.width) || 0, h = Number(props.height) || 0
      var rx = Number(props.rx) || 0
      if (w > 0 && h > 0) {
        var rfill = resolvePaint(state.fill, state, ctx, patterns)
        if (rfill && state.fillOp > 0) {
          setStyleState(ctx, 'alpha', state.opacity * state.fillOp)
          setStyleState(ctx, 'fill', rfill)
          if (rx > 0 && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, rx); ctx.fill() }
          else ctx.fillRect(x, y, w, h)
        }
        var rstroke = resolvePaint(state.stroke, state, ctx, patterns)
        if (rstroke && state.strokeOp > 0 && state.strokeW > 0) {
          setStyleState(ctx, 'alpha', state.opacity * state.strokeOp)
          setStyleState(ctx, 'stroke', rstroke)
          setStyleState(ctx, 'lw', state.strokeW)
          if (ctx._lastDash !== '') { ctx.setLineDash([]); ctx._lastDash = '' }
          if (rx > 0 && ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, rx); ctx.stroke() }
          else ctx.strokeRect(x, y, w, h)
        }
      }
    } else if (node.tag === 'text') {
      drawText(ctx, node, state, patterns)
    } else if (node.children) {
      drawTree(ctx, node.children, state, defs, clips, patterns, dirty, stamps)
    }
    if (hasTf || hasClip) {
      ctx.restore()
      ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
    }
  }

  function drawTree(ctx, nodes, state, defs, clips, patterns, dirty, stamps) {
    for (var i = 0; i < nodes.length; i++) {
      drawNode(ctx, nodes[i], state, defs, clips, patterns, false, dirty, stamps)
    }
  }

  function pushEvent(q, t, kind, anim) {
    var ev = [t, kind, anim]
    var lo = 0, hi = q.length
    while (lo < hi) {
      var mid = (lo + hi) >> 1
      if (q[mid][0] <= t) lo = mid + 1
      else hi = mid
    }
    q.splice(lo, 0, ev)
  }

  function mergeRects(rects, maxW, maxH) {
    if (!rects || !rects.length) return null
    var area = 0
    var out = []
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i]
      if (!r) return null
      var x0 = Math.max(0, Math.floor(r[0] - 3))
      var y0 = Math.max(0, Math.floor(r[1] - 3))
      var x1 = Math.min(maxW, Math.ceil(r[2] + 3))
      var y1 = Math.min(maxH, Math.ceil(r[3] + 3))
      if (x1 <= x0 || y1 <= y0) continue
      var merged = false
      for (var j = 0; j < out.length; j++) {
        var o = out[j]
        if (x0 <= o[2] + 4 && x1 >= o[0] - 4 && y0 <= o[3] + 4 && y1 >= o[1] - 4) {
          o[0] = Math.min(o[0], x0)
          o[1] = Math.min(o[1], y0)
          o[2] = Math.max(o[2], x1)
          o[3] = Math.max(o[3], y1)
          merged = true
          break
        }
      }
      if (!merged) out.push([x0, y0, x1, y1])
    }
    if (!out.length) return []
    if (out.length > 64) {
      // Collapse into one bounding box only when too many tiny regions arrive at once
      var ux0 = out[0][0], uy0 = out[0][1], ux1 = out[0][2], uy1 = out[0][3]
      for (var m = 1; m < out.length; m++) {
        if (out[m][0] < ux0) ux0 = out[m][0]
        if (out[m][1] < uy0) uy0 = out[m][1]
        if (out[m][2] > ux1) ux1 = out[m][2]
        if (out[m][3] > uy1) uy1 = out[m][3]
      }
      out = [[ux0, uy0, ux1, uy1]]
    }
    for (var k = 0; k < out.length; k++) area += (out[k][2] - out[k][0]) * (out[k][3] - out[k][1])
    if (area > maxW * maxH * 0.55) return null
    return out
  }

  var active = null

  function clearActive() {
    if (!active) return
    clearTimeout(active.timer)
    clearTimeout(active.catTimer)
    if (active.stamps) {
      active.stamps.cache.forEach(function (st) {
        if (st && st.canvas) { st.canvas.width = 0; st.canvas.height = 0 }
      })
      active.stamps.cache.clear()
    }
    if (active.canvas) {
      active.canvas.width = 0
      active.canvas.height = 0
    }
    active = null
  }

  function mount(container, svgText, opts) {
    if (typeof DOMParser !== 'function' || typeof Path2D !== 'function') return false
    var probe = document.createElement('canvas')
    if (!probe.getContext || !probe.getContext('2d')) return false
    if (typeof location !== 'undefined' && (location.hash === '#svg' || (typeof URLSearchParams === 'function' && new URLSearchParams(location.search).get('renderer') === 'svg'))) return false

    var scene = buildScene(svgText)
    if (!scene) return false

    clearActive()

    var dpr = Math.round(window.devicePixelRatio || 1) || 2
    var pxScale = Math.max(2, Math.min(2, dpr))
    var canvas = document.createElement('canvas')
    canvas.width = Math.ceil(scene.w * pxScale)
    canvas.height = Math.ceil(scene.h * pxScale)
    canvas.style.display = 'block'
    canvas.style.width = '100%'
    canvas.style.height = 'auto'
    canvas.style.imageRendering = 'pixelated'

    var wrap = document.createElement('div')
    wrap.style.position = 'relative'
    wrap.style.lineHeight = '0'
    wrap.appendChild(canvas)

    var overlay = document.createElement('div')
    overlay.style.position = 'absolute'
    overlay.style.inset = '0'
    overlay.style.pointerEvents = 'none'
    var buttons = []
    var hoverKey = null
    function bindDeskBtn(btn, key) {
      btn.addEventListener('pointerenter', function () { hoverKey = key; render(null) })
      btn.addEventListener('pointerleave', function () { if (hoverKey === key) { hoverKey = null; render(null) } })
      btn.addEventListener('focus', function () { hoverKey = key; render(null) })
      btn.addEventListener('blur', function () { if (hoverKey === key) { hoverKey = null; render(null) } })
    }
    for (var i = 0; i < scene.desks.length; i++) {
      var d = scene.desks[i]
      var btn = document.createElement('button')
      btn.type = 'button'
      btn.dataset.conversation = d.key
      btn.setAttribute('aria-label', d.title || 'Open conversation')
      btn.title = d.title || ''
      btn.style.position = 'absolute'
      btn.style.left = (d.x / scene.w * 100) + '%'
      btn.style.top = (d.y / scene.h * 100) + '%'
      btn.style.width = (d.w / scene.w * 100) + '%'
      btn.style.height = (d.h / scene.h * 100) + '%'
      btn.style.margin = '0'
      btn.style.padding = '0'
      btn.style.border = '0'
      btn.style.background = 'transparent'
      btn.style.cursor = 'pointer'
      btn.style.pointerEvents = 'auto'
      bindDeskBtn(btn, d.key)
      overlay.appendChild(btn)
      buttons.push(btn)
    }
    if (buttons.length) wrap.appendChild(overlay)

    var lastTip = ''
    canvas.addEventListener('pointermove', function (e) {
      var rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      var mx = ((e.clientX - rect.left) / rect.width) * scene.w
      var my = ((e.clientY - rect.top) / rect.height) * scene.h
      var found = ''
      for (var ti = scene.tips.length - 1; ti >= 0; ti--) {
        var t = scene.tips[ti]
        if (mx >= t[0] && mx <= t[0] + t[2] && my >= t[1] && my <= t[1] + t[3]) { found = t[4]; break }
      }
      if (found !== lastTip) { lastTip = found; canvas.title = found }
    })
    canvas.addEventListener('pointerleave', function () { if (lastTip) { lastTip = ''; canvas.title = '' } })

    var ctx = canvas.getContext('2d')
    ctx.imageSmoothingEnabled = false
    var animDefs = findAnimDefs(scene.anims, scene.defs)
    var canStamp = new Set()
    var tintDefs = new Set()
    var stripSafe = new Set()
    var isStrip = new Set()
    scene.defs.forEach(function (dn, id) {
      var isAnim = animDefs.has(id)
      if (!isAnim) {
        stripSafe.add(id)
        if (usesCurrentColor(dn)) tintDefs.add(id)
      }
      if (dn.tag === 'g' && !dn.tf && dn.children && dn.children.length > 1) {
        var maxX = 0
        var allShiftable = true
        for (var k = 0; k < dn.children.length; k++) {
          var ch = dn.children[k]
          if (ch.tag !== 'use' || ch.tf) { allShiftable = false; break }
          var cx = Math.abs(Number(ch.props.x) || 0)
          if (cx > maxX) maxX = cx
        }
        if (allShiftable && maxX >= 1000) isStrip.add(id)
      }
    })
    scene.defBounds.forEach(function (_, id) {
      if (animDefs.has(id)) return
      var dn = scene.defs.get(id)
      if (!dn) return
      canStamp.add(id)
    })
    var stamps = { canStamp: canStamp, stripSafe: stripSafe, isStrip: isStrip, tint: tintDefs, boxes: scene.defBounds, cache: new Map(), pxScale: pxScale, bytes: 0 }
    var baseState = {
      fill: '#000', stroke: 'none', strokeW: 1, strokeDash: 'none',
      opacity: 1, fillOp: 1, strokeOp: 1, color: '#000',
      fontSize: 5, fontWeight: '', letterSpacing: '', textAnchor: 'start',
      fontFamily: scene.fontFamily,
    }

    var q = scene.queue.slice().sort(function (a, b) { return a[0] - b[0] })
    var activeSets = new Map()
    var activeCues = []
    var simT = 0
    var startWall = performance.now()
    var pausedOpt = !!(opts && opts.paused)
    var isPaused = pausedOpt || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    var timer = 0
    var catTimer = 0
    var pausedAt = isPaused ? startWall : 0
    var totalPaused = 0

    if (!isPaused && scene.cues.size) {
      var nowSec = Date.now() / 1000
      var keys = new Set()
      scene.cues.forEach(function (_, k) { keys.add(k) })
      var starts = scheduleMoments(keys, scene.helpers, nowSec)
      scene.cues.forEach(function (list, key) {
        if (!starts.has(key)) return
        var delay = starts.get(key) - nowSec
        for (var li = 0; li < list.length; li++) {
          var a = list[li]
          var begin = delay + a.lag
          if (begin + a.dur <= 0) continue
          pushEvent(q, Math.max(0, begin), 1, a)
          if (a.kind === 'path' && a.pts && a.pts.length > 1) {
            var p0 = a.pts[0], p1 = a.pts[a.pts.length - 1]
            var moves = p0[0] !== p1[0] || p0[1] !== p1[1] || a.pts.length > 2
            if (moves) activeCues.push(a)
          }
        }
      })
      if (keys.has('cat')) {
        var nextCat = Math.ceil((starts.get('cat') + 72 - nowSec) * 1000)
        catTimer = setTimeout(function visit() {
          if (!active || active.canvas !== canvas) return
          if (isPaused || document.hidden) { catTimer = setTimeout(visit, 72000); active.catTimer = catTimer; return }
          var t = Date.now() / 1000
          var st = scheduleMoments(new Set(['cat']), [], t).get('cat')
          var list = scene.cues.get('cat') || []
          for (var ci = 0; ci < list.length; ci++) {
            var ca = list[ci]
            pushEvent(q, simT + Math.max(0, st - t + ca.lag), 1, ca)
          }
          scheduleNext()
          catTimer = setTimeout(visit, Math.ceil((st + 72 - t) * 1000))
          active.catTimer = catTimer
        }, Math.max(1000, nextCat))
      }
    }

    function applySetEnd(a) {
      var map = activeSets.get(a.target)
      if (!map) return
      if (map.get(a.attr) === a) {
        map.delete(a.attr)
        var base = a.target._base ? a.target._base[a.attr] : undefined
        if (a.attr === 'd') a.target.path2d = base || null
        else if (base === undefined) delete a.target.props[a.attr]
        else a.target.props[a.attr] = base
      }
    }

    function markDirty(dirtyList, anim) {
      if (!dirtyList || dirtyList.full) return
      if (!anim._wboxes) { dirtyList.full = true; return }
      for (var i = 0; i < anim._wboxes.length; i++) dirtyList.rects.push(anim._wboxes[i])
    }

    function advance(targetT) {
      var dirty = false
      var dirtyList = { full: !scene.canCull, rects: [] }
      var steps = 0
      while (q.length && q[0][0] <= targetT && steps < 4000) {
        steps++
        var ev = q.shift()
        var evT = ev[0], kind = ev[1], a = ev[2]
        if (kind === 1) {
          a.startTime = evT
          dirty = true
          markDirty(dirtyList, a)
          if (a.kind === 'set') {
            var map = activeSets.get(a.target)
            if (!map) { map = new Map(); activeSets.set(a.target, map) }
            map.set(a.attr, a)
            if (a.attr === 'd') a.target.path2d = a.path2d
            else a.target.props[a.attr] = a.to
          } else if (a.kind === 'hop') {
            a.target.dx = a.hx
            a.target.dy = a.hy
          }
          for (var bi = 0; bi < a.onBegin.length; bi++) {
            pushEvent(q, evT + a.onBegin[bi][1], 1, a.onBegin[bi][0])
          }
          var endT = evT + a.dur
          a.activeUntil = endT
          if (a.kind !== 'hop' || a.onEnd.length) pushEvent(q, endT, 2, a)
        } else {
          if (Math.abs(a.activeUntil - evT) > 1e-6) continue
          if (a.kind === 'set') { dirty = true; markDirty(dirtyList, a); applySetEnd(a) }
          else if (a.kind === 'path') { dirty = true; markDirty(dirtyList, a); a.target.dx = 0; a.target.dy = 0 }
          for (var ei = 0; ei < a.onEnd.length; ei++) {
            pushEvent(q, evT + a.onEnd[ei][1], 1, a.onEnd[ei][0])
          }
        }
      }
      simT = targetT
      for (var ci = 0; ci < scene.continuous.length; ci++) {
        var ca = scene.continuous[ci]
        var u = ca.dur > 0 ? (simT % ca.dur) / ca.dur : 0
        var cp = interpPath(ca, u)
        var crx = Math.round(cp[0])
        var cry = Math.round(cp[1])
        if (crx !== ca.target.dx || cry !== ca.target.dy) {
          markDirty(dirtyList, ca)
          ca.target.dx = crx
          ca.target.dy = cry
          dirty = true
        }
      }
      for (var ai = 0; ai < activeCues.length; ai++) {
        var ac = activeCues[ai]
        if (ac.startTime >= 0 && simT >= ac.startTime && simT <= ac.activeUntil && ac.dur > 0) {
          var ap = interpPath(ac, (simT - ac.startTime) / ac.dur)
          var rx = Math.round(ap[0])
          var ry = Math.round(ap[1])
          if (rx !== ac.target.dx || ry !== ac.target.dy) {
            ac.target.dx = rx
            ac.target.dy = ry
            dirty = true
            markDirty(dirtyList, ac)
          }
        }
      }
      if (!dirty) return null
      return dirtyList.full ? { full: true } : { full: false, rects: mergeRects(dirtyList.rects, scene.w, scene.h) }
    }

    function render(dirtyRects) {
      ctx.save()
      ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0)
      ctx.globalAlpha = 1
      ctx._lastFill = ctx._lastStroke = ctx._lastAlpha = ctx._lastLW = ctx._lastDash = ctx._lastFont = ctx._lastLS = undefined
      var clip = !hoverKey && dirtyRects && dirtyRects.length ? dirtyRects : null
      if (clip) {
        ctx.beginPath()
        for (var ri = 0; ri < clip.length; ri++) {
          var cr = clip[ri]
          ctx.rect(cr[0], cr[1], cr[2] - cr[0], cr[3] - cr[1])
        }
        ctx.clip()
        if (scene.bg) {
          ctx.fillStyle = scene.bg
          for (var fi = 0; fi < clip.length; fi++) {
            var fr = clip[fi]
            ctx.fillRect(fr[0], fr[1], fr[2] - fr[0], fr[3] - fr[1])
          }
        } else {
          for (var ei = 0; ei < clip.length; ei++) {
            var er = clip[ei]
            ctx.clearRect(er[0], er[1], er[2] - er[0], er[3] - er[1])
          }
        }
      } else {
        if (scene.bg) {
          ctx.fillStyle = scene.bg
          ctx.fillRect(0, 0, scene.w, scene.h)
        } else {
          ctx.clearRect(0, 0, scene.w, scene.h)
        }
      }
      if (scene.vx || scene.vy) ctx.translate(-scene.vx, -scene.vy)
      drawTree(ctx, scene.rootChildren, baseState, scene.defs, scene.clips, scene.patterns, clip, stamps)
      if (hoverKey) {
        var item = scene.cards.get(hoverKey)
        if (item) {
          ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0)
          ctx.save()
          ctx.globalAlpha = 0.09
          ctx.fillStyle = '#ffe899'
          ctx.fillRect(item.x, item.y, item.w, item.h)
          ctx.globalAlpha = 1
          ctx.strokeStyle = '#ffe899'
          ctx.lineWidth = 1
          ctx.strokeRect(item.x, item.y, item.w, item.h)
          ctx.restore()
          if (item.cardNode) {
            ctx.save()
            applyMat(ctx, item.cardMat)
            drawNode(ctx, item.cardNode, baseState, scene.defs, scene.clips, scene.patterns, true, null, stamps)
            ctx.restore()
          }
        }
      }
      ctx.restore()
    }

    function scheduleNext() {
      clearTimeout(timer)
      if (!active || active.canvas !== canvas || isPaused || document.hidden) return
      // Align all wakes to the shared 0.25s beat (0.008s lead groups simultaneous beat events).
      var nextDelay = Infinity
      if (q.length) {
        var raw = q[0][0] - simT
        nextDelay = raw < 0.02 ? 0.25 : Math.max(0.25, raw + 0.008)
      }
      if (scene.continuous.length) nextDelay = Math.min(nextDelay, 1.0)
      // A gesture in flight is shown place by place: on the beat alone, a thrown envelope would be seen four times a second.
      for (var gi = 0; gi < activeCues.length; gi++) {
        var g = activeCues[gi]
        if (!g.steps || !(g.startTime >= 0) || simT < g.startTime || simT >= g.activeUntil) continue
        var tick = g.dur / g.pts.length
        var due = g.startTime + (Math.floor((simT - g.startTime) / tick + 1e-6) + 1) * tick
        nextDelay = Math.min(nextDelay, Math.max(0.03, due - simT + 0.002))
      }
      if (!isFinite(nextDelay)) return
      timer = setTimeout(function () {
        if (!active || active.canvas !== canvas || isPaused || document.hidden) return
        var nowT = (performance.now() - startWall - totalPaused) / 1000
        var info = advance(nowT)
        if (info) render(info.full ? null : info.rects)
        scheduleNext()
      }, Math.ceil(nextDelay * 1000))
      active.timer = timer
    }

    advance(0)
    render(null)

    container.replaceChildren(wrap)
    active = {
      canvas: canvas,
      stamps: stamps,
      timer: timer,
      catTimer: catTimer,
      w: scene.w,
      h: scene.h,
      pause: function () {
        if (isPaused) return
        isPaused = true
        pausedAt = performance.now()
        clearTimeout(timer)
      },
      resume: function () {
        if (!isPaused || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) return
        isPaused = false
        if (pausedAt) totalPaused += performance.now() - pausedAt
        pausedAt = 0
        var nowT = (performance.now() - startWall - totalPaused) / 1000
        var info = advance(nowT)
        if (info) render(info.full ? null : info.rects)
        scheduleNext()
      },
      destroy: function () { clearActive() },
    }
    scheduleNext()
    return true
  }

  return {
    mount: mount,
    clear: clearActive,
    pause: function () { if (active) active.pause() },
    resume: function () { if (active) active.resume() },
    getSize: function () { return active ? { w: active.w, h: active.h } : null },
  }
}

export var canvasRendererScript = '(' + createCanvasRenderer.toString() + ')((' + momentSchedule.toString() + ')())'
