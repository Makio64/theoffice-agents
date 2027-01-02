// The voxel office's base: the pixel office's own drawing read as a scene (site/voxel/drawing.js), given depth
// (relief.js), set in its city (city.js), and the sample it is shown with (sample.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { renderSvg } from '../plugin/lib/svg.mjs'
import { deskWords, tagTime, statusOfKind, NEEDY, YOURS } from '../plugin/lib/voxel-model.mjs'
import { parseXml, readDrawing } from '../site/voxel/drawing.js'
import { PLACE, buildRelief, sampleParts } from '../site/voxel/relief.js'
import { STREET, buildCity, castFigure, streetCut } from '../site/voxel/city.js'
import { lapseClock, lapseLanes } from '../site/voxel/lapse.js'
import { buildSample, sampleTimeline } from '../site/voxel/sample.mjs'
import { VIEWS } from '../site/voxel/data.js'

const facts = JSON.parse(fs.readFileSync(new URL('./fixtures/facts-sample.json', import.meta.url), 'utf8'))
const svg = (body, attrs = 'viewBox="0 0 40 20"') => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`

test('the reader flattens rects, paths, uses and patterns to paints on the art grid, in paint order', () => {
  const d = readDrawing(svg('<defs><g id="v-dot"><path fill="currentColor" d="M0 0h2v2h-2z"/></g><pattern id="v-tile" width="2" height="1" patternUnits="userSpaceOnUse"><rect width="1" height="1" fill="#ff0000"/></pattern></defs>' +
    '<rect x="0" y="0" width="40" height="20" fill="#102030"/><path fill="#fff" fill-opacity=".5" d="M4 4h3v2h-3zM10 4h1v1h-1z"/>' +
    '<g transform="translate(20 10)"><use href="#v-dot" x="1" y="2" color="#00ff00"/></g><rect x="0" y="19" width="4" height="1" fill="url(#v-tile)"/>'), { prefix: 'v-' })
  assert.equal(d.W, 40); assert.equal(d.H, 20)
  assert.deepEqual(d.ops.map(o => [o.x, o.y, o.w, o.h, o.rgb.join(), o.a]), [
    [0, 0, 40, 20, '16,32,48', 1], [4, 4, 3, 2, '255,255,255', .5], [10, 4, 1, 1, '255,255,255', .5], [21, 12, 2, 2, '0,255,0', 1], [0, 19, 1, 1, '255,0,0', 1], [2, 19, 1, 1, '255,0,0', 1],
  ])
  assert.deepEqual(d.ops[3].tags, ['dot'], 'a paint knows the sprite it is in, without the drawing\'s prefix')
  assert.ok(d.ops[3].furn > 0 && d.ops[0].furn === 0, 'and the placed group it belongs to')
  assert.deepEqual(d.ops.at(-1).tags, ['tile'])
})

test('what SMIL drives is a part of its own, with its animations, its window and its tooltip', () => {
  const d = readDrawing(svg('<defs><clipPath id="v-w"><path d="M0 0h10v6h-10z"/></clipPath></defs><rect width="40" height="20" fill="#000"/>' +
    '<g transform="translate(5 5)" clip-path="url(#v-w)"><g transform="translate(64)"><animateTransform attributeName="transform" type="translate" values="64;0" dur="2s" calcMode="discrete" repeatCount="indefinite"/><rect width="4" height="4" fill="#f00"/></g></g>' +
    '<g opacity="0"><title>a desk · typing</title><rect x="30" y="2" width="2" height="2" fill="#0f0"/><animate attributeName="opacity" values="0;1" dur="1s" calcMode="discrete" repeatCount="indefinite"/></g>' +
    '<text x="2" y="18" font-size="5" fill="#fff">3F<tspan fill="#f00" fill-opacity="0"> x</tspan><tspan x="9" y="12">next</tspan></text>'), { prefix: 'v-' })
  assert.equal(d.parts.length, 3)
  const [, strip, blink] = d.parts
  assert.deepEqual(strip.clip, { x0: 5, y0: 5, x1: 15, y1: 11 }, 'the window a replay\'s seat slides behind')
  assert.equal(strip.base.transform, 'translate(64)')
  const moved = d.ops.find(o => o.part === strip.id)
  assert.deepEqual([moved.x, moved.y], [5, 5], 'an animated transform is the part\'s to say: its paints sit at the window')
  assert.equal(blink.base.opacity, '0')
  assert.deepEqual(d.hits, [{ tip: 'a desk · typing', x0: 30, y0: 2, x1: 32, y1: 4, part: blink.id }])
  const lines = d.ops.filter(o => o.type === 'text')
  assert.deepEqual(lines.map(t => [t.x, t.y, t.spans.map(s => `${s.text}@${s.a}`).join('|')]), [[2, 18, '3F@1| x@0'], [9, 12, 'next@1']])
  // a part's place over time: the strip slides in, the blinker shows
  const relief = buildRelief(d, { cut: 0 })
  const at = t => sampleParts(relief.parts, t).map(s => [s.dx, s.dy, s.alpha])
  assert.deepEqual(at(0).slice(1), [[64, 0, 1], [0, 0, 0]])
  assert.deepEqual(at(1.5).slice(1), [[0, 0, 1], [0, 0, 1]])
})

test('the voxel office follows the coworking gestures along their paths while the props are visible', () => {
  const paths = [
    'M0 0Q13 -9 27 1',                  // the card thrown onto the meeting board
    'M0 0q-4 -5 0 -10',                 // the heart above the coffee cups
    'M0 0l-3 -3 3 3',                   // a sip and back
    'M0 0h16v-6',                       // relative steps along both axes
    'M0 0q9 -13 13 -12q-2 -20 -13 -15', // the cat hopping onto the sill
  ]
  const drawing = readDrawing(svg(paths.map(path => '<g opacity="0"><rect width="2" height="2" fill="#fff"/>' +
    '<set attributeName="opacity" to="1" begin="1s" dur="2s"/>' +
    `<animateMotion path="${path}" begin="1s" dur="2s"/></g>`).join('')))
  const { parts } = buildRelief(drawing)
  const at = t => sampleParts(parts, t).slice(1).map(s => [s.dx, s.dy, s.alpha])
  assert.deepEqual(at(2), [[14, -4, 1], [-2, -5, 1], [-3, -3, 1], [11, 0, 1], [13, -15, 1]])
  assert.deepEqual(at(2.999), [[27, 1, 1], [0, -10, 1], [0, 0, 1], [16, -6, 1], [0, -27, 1]])
  assert.deepEqual(at(3), paths.map(() => [0, 0, 0]))
})

test('a gesture told as places goes from one to the next and never between them', () => {
  const { parts } = buildRelief(readDrawing(svg('<g><rect width="2" height="2" fill="#fff"/>' +
    '<animateMotion values="-6 3;-4 -5;0 1;0 0" calcMode="discrete" begin="1s" dur="2s"/></g>')))
  const at = t => sampleParts(parts, t).slice(1).map(s => [s.dx, s.dy])[0]
  assert.deepEqual([0.9, 1, 1.49, 1.5, 1.99, 2, 2.5, 3].map(at), [[0, 0], [-6, 3], [-6, 3], [-4, -5], [-4, -5], [0, 1], [0, 0], [0, 0]])
})

test('seen from the front the relief is the drawing, pixel for pixel, by night and by day', () => {
  for (const night of [true, false]) {
    const drawing = readDrawing(renderSvg({ ...facts, now: { ...facts.now, is_night: night, hour: night ? 1 : 13 } }, { view: 'live', width: 1088, animate: false, idPrefix: 'v' }), { prefix: 'v-' })
    const { W, H } = drawing
    // the drawing as a painter lays it: every paint over the last
    const flat = new Uint8ClampedArray(W * H * 3), inked = new Uint8Array(W * H)
    for (const op of drawing.ops) {
      if (op.type || op.a <= .004) continue
      const x0 = Math.max(0, Math.round(op.x)), x1 = Math.min(W, Math.round(op.x + op.w)), y0 = Math.max(0, Math.round(op.y)), y1 = Math.min(H, Math.round(op.y + op.h))
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        if (op.a >= .995) inked[y * W + x] = 1
        for (let k = 0, q = (y * W + x) * 3; k < 3; k++) flat[q + k] = op.a < .995 ? flat[q + k] + (op.rgb[k] - flat[q + k]) * op.a : op.rgb[k]
      }
    }
    // the relief from the front: at each pixel, the nearest voxel
    const relief = buildRelief(drawing, { cut: streetCut(26) })
    const front = new Int32Array(W * H).fill(-1), depth = new Float32Array(W * H).fill(-Infinity)
    for (const b of relief.boxes) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) if (b.z > depth[y * W + x]) { depth[y * W + x] = b.z; front[y * W + x] = b.c }
    let wrong = 0
    // (where the drawing paints nothing, its page shows through: no voxel either)
    for (let p = 0; p < W * H; p++) if (front[p] !== (inked[p] ? (flat[p * 3] << 16) | (flat[p * 3 + 1] << 8) | flat[p * 3 + 2] : -1)) wrong++
    assert.equal(wrong, 0, `${night ? 'night' : 'day'}: every pixel of the ${W} × ${H} drawing`)
    // and it has depth: rooms behind the front, desks and characters between, the block's cut face nearer still
    const zs = new Set(relief.boxes.filter(b => !b.sky).map(b => b.z))
    assert.ok(zs.has(0) && zs.has(26) && zs.has(14) && zs.has(24), 'a room\'s wall, the front, a character, a desk')
    assert.ok(zs.has(streetCut(26)) && zs.has(streetCut(26) + 26), 'the basement\'s wall and the cut face under the street')
    assert.ok(relief.footY > relief.roofY && relief.edges.left.length === H - relief.footY)
  }
})

test('the animated drawing keeps its moving parts apart: typing arms, blinking screens, walkers, the train', () => {
  const drawing = readDrawing(renderSvg(facts, { view: 'live', width: 1088, idPrefix: 'v' }), { prefix: 'v-' })
  const relief = buildRelief(drawing, { cut: streetCut(26) })
  const moving = relief.parts.filter(p => p.boxes.length)
  assert.ok(moving.length > 50, `${moving.length} moving parts`)
  assert.ok(relief.hits.length >= facts.live.desks.length, 'a tooltip a desk at least')
  const a = sampleParts(relief.parts, 0).map(s => `${s.dx},${s.dy},${s.alpha}`), b = sampleParts(relief.parts, 1.3).map(s => `${s.dx},${s.dy},${s.alpha}`)
  assert.ok(a.filter((v, i) => v !== b[i]).length > 20, 'time moves them')
  assert.ok(PLACE.every(([re, z, t]) => re instanceof RegExp && z > 0 && t > 0))
})

test('the city is the same on every visit, in whole boxes, with the cast round the block and cars both ways', () => {
  for (const night of [true, false]) {
    const city = buildCity({ W: 544, H: 517, footY: 295, depth: 26, night })
    assert.deepEqual(buildCity({ W: 544, H: 517, footY: 295, depth: 26, night }).boxes.length, city.boxes.length)
    assert.ok(city.boxes.length > 4000 && city.boxes.length < 20000, `${city.boxes.length} boxes`)
    for (const b of [...city.boxes, ...city.movers.flatMap(m => m.boxes)]) assert.ok([b.x, b.y, b.w, b.h, b.z, b.t, b.c].every(Number.isFinite) && b.w > 0 && b.h > 0 && b.t > 0)
    assert.equal(city.cut, streetCut(26)); assert.equal(city.front, streetCut(26) + 26)
    const kinds = city.movers.map(m => m.kind)
    assert.equal(kinds.filter(k => k === 'drive').length, 4)
    assert.ok(kinds.filter(k => k === 'bob').length >= 12 && kinds.filter(k => k === 'pace').length >= 3, 'the cast takes it easy round the block')
    // nothing of the city stands in the office's own place, in front of its rooms
    assert.ok(!city.boxes.some(b => b.x >= 8 && b.x + b.w <= 536 && b.y + b.h < 290 && b.z > 0 && b.z - b.t < 26), 'the office keeps its place')
    assert.ok(STREET.reach >= 600)
  }
  const clawd = castFigure('claude'), seated = castFigure('claude', { legs: false }), mini = castFigure('grok', { kind: 'mini' })
  assert.equal(Math.min(...clawd.map(b => b.y)), -10); assert.equal(Math.min(...seated.map(b => b.y)), -8); assert.equal(Math.min(...mini.map(b => b.y)), -6)
  assert.ok(clawd.some(b => b.t < 1), 'its eyes on its face')
})

test('the replay clock names its slot as the pixel replay does, and the reel counts each slot', () => {
  const week = { kind: 'week', days: ['2026-11-01', '2026-11-02'], slotMinutes: 60, start: 0 }
  assert.deepEqual(lapseClock(week, 0), { date: '2026-11-01', hour: 0, label: 'Sun 00:00' })
  assert.equal(lapseClock(week, 33).label, 'Mon 09:00')
  assert.equal(lapseClock({ ...week, start: 2 }, 0).label, 'Sun 02:00')
  assert.equal(lapseClock({ kind: 'month', days: ['2026-10-27'], slotMinutes: 240 }, 4).label, 'Tue 27 16:00')
  assert.equal(lapseClock({ kind: 'yesterday', days: ['2026-11-06'], slotMinutes: 15 }, 37).label, 'Fri 09:15')
  assert.equal(lapseClock(week, 999).label, 'Mon 23:00', 'a slot past the range is its last')
  const lanes = lapseLanes({ slots: 6, desks: [{ runs: [[0, 3]], interns: [[1, 2], [2, 0]] }, { runs: [[2, 6]] }], commits: [{ slot: 5, n: 3 }, { slot: 9, n: 1 }] })
  assert.deepEqual(lanes, { sessions: [1, 1, 2, 1, 1, 1], interns: [0, 2, 0, 0, 0, 0], commits: [0, 0, 0, 0, 0, 3] })
})

test('the sample is the plugin\'s own: a snapshot and the pixel office\'s drawings, for the live building and each replay', () => {
  assert.deepEqual(VIEWS.map(v => v.id), ['live', 'timelapse'])
  const live = buildSample('live')
  assert.equal(live.source, 'sample'); assert.equal(live.view, 'live')
  assert.equal(live.agents.length, facts.live.desks.length)
  assert.ok(new Set(live.agents.map(a => a.agent)).size >= 5, 'the whole cast at the desks')
  for (const shift of ['night', 'day']) {
    assert.match(live.drawing[shift], /^<svg [^>]*viewBox="0 0 544 \d+"/)
    const drawing = readDrawing(live.drawing[shift], { prefix: 'v-' })
    // every agent of the snapshot is found at a desk of the drawing by what its tooltip says
    for (const agent of live.agents) assert.ok(drawing.hits.some(h => h.tip.startsWith(`${agent.project} · ${(agent.title ?? '').slice(0, 18)}`)), `${agent.project} · ${agent.title}`)
  }
  assert.notEqual(live.drawing.night, live.drawing.day)
  assert.notEqual(buildSample('quiet').drawing.night, live.drawing.night, 'the quiet floor is another drawing')
  const timeline = sampleTimeline(facts, 'week')
  assert.equal(timeline.days.length, 7)
  for (const desk of timeline.desks) for (const [from, to] of desk.runs) assert.ok(from >= 0 && to > from && to <= timeline.slots)
  const lapse = buildSample('week')
  const replay = readDrawing(lapse.drawing.lapse, { prefix: 'v-' })
  assert.equal(replay.lapse.kind, 'week'); assert.equal(replay.lapse.slots, lapse.timeline.slots)
  assert.ok(replay.parts.some(p => p.clip), 'its seats slide behind their windows')
  assert.equal(lapseLanes(lapse.timeline).sessions.length, lapse.timeline.slots)
})

test('desk words say what the pixel office tags say, with the time in its steps', () => {
  const now = Date.parse('2026-11-05T12:00:00Z')
  const ago = minutes => new Date(now - minutes * 60e3).toISOString()
  assert.deepEqual(deskWords('working', { label: 'cape.js', tool: 'Edit', activityKind: 'coding', startedAt: ago(95) }), { doing: 'edit cape.js', words: 'coding', clock: { from: ago(95), fine: true } })
  assert.equal(deskWords('asking', { label: 'Which cape anchor?' }).words, 'asks: Which cape anchor?')
  assert.equal(deskWords('waiting', { meetings: [{ name: 'review' }] }).words, 'in a meeting')
  assert.equal(deskWords('waiting', { interns: [{}, {}, {}] }).words, '3 interns')
  assert.equal(deskWords('done', { since: ago(12) }).words, 'your turn')
  assert.equal(deskWords('error', { label: 'usage limit', idleReason: 'error' }).doing, 'error: usage limit')
  assert.equal(deskWords('break', {}).clock, null)
  assert.equal(tagTime({ from: ago(5), fine: true }, now), '<20m')
  assert.equal(tagTime({ from: ago(95), fine: true }, now), '1h30+')
  assert.equal(tagTime({ from: ago(700), fine: true }, now), '11h+')
  assert.equal(tagTime({ from: ago(95), fine: false }, now), '1h+')
  assert.equal(tagTime({ from: ago(3000), fine: true }, now), '2d+')
  assert.equal(tagTime(null, now), '')
  assert.deepEqual(['asking', 'done', 'thinking', 'waiting', 'dozing', 'error'].map(statusOfKind), ['waiting', 'done', 'working', 'working', 'idle', 'idle'])
  assert.ok(NEEDY.has('stopped') && !NEEDY.has('done') && YOURS.has('done'))
})

test('static pixels painted over moving sky sprites stay in the sky and never leak behind the city', () => {
  const lapse = buildSample('month')
  const relief = buildRelief(readDrawing(lapse.drawing.lapse, { prefix: 'v-' }), { cut: streetCut(26) })
  const leaked = relief.boxes.filter(b => !b.sky && b.z < 0)
  assert.equal(leaked.length, 0, 'no non-sky box behind the building from sky parts')
  const synthetic = readDrawing(svg(
    '<rect width="40" height="20" fill="#102030"/>' +
    '<g id="v-moon"><rect x="4" y="4" width="6" height="6" fill="#fff0aa"/><animateTransform attributeName="transform" type="translate" values="0 0;1 0" dur="2s" repeatCount="indefinite"/></g>' +
    '<rect x="5" y="5" width="2" height="2" fill="#cccccc"/>',
    'viewBox="0 0 40 20"',
  ), { prefix: 'v-' })
  const sr = buildRelief(synthetic, { cut: streetCut(26) })
  assert.equal(sr.boxes.filter(b => !b.sky && b.z < 0).length, 0)
  assert.ok(sr.boxes.some(b => b.sky && b.c === 0xcccccc && !b.cast))
})

test('boxesOf handles runs >= 1024 px wide without key overflow', () => {
  const wide = readDrawing(svg('<rect x="0" y="0" width="1100" height="2" fill="#112233"/>', 'viewBox="0 0 1200 4"'))
  const relief = buildRelief(wide)
  assert.equal(relief.boxes.length, 1)
  assert.deepEqual({ x: relief.boxes[0].x, y: relief.boxes[0].y, w: relief.boxes[0].w, h: relief.boxes[0].h, c: relief.boxes[0].c }, { x: 0, y: 0, w: 1100, h: 2, c: 0x112233 })
})

test('pre-compiled SMIL sampleParts matches reference sampleAnim and motionPoint across monotonic and jumped times', async () => {
  const { sampleAnim, motionPoint } = await import('../plugin/lib/timelapse-player.mjs')
  const refSample = (parts, t) => {
    const out = []
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i], up = p.parent >= 0 ? out[p.parent] : null
      let dx = p.at[0] * p.sx, dy = p.at[1] * p.sy, wide = 1, fill = null
      let opacity = p.base.opacity != null ? Number(p.base.opacity) : 1
      let fillOpacity = p.base['fill-opacity'] != null ? Number(p.base['fill-opacity']) : 1
      let shown = !(p.base.display === 'none' || p.base.visibility === 'hidden')
      for (const a of p.anims) {
        let v = sampleAnim(a.c, t)
        if (v == null) continue
        if (a.attr === 'transform' && a.type === 'translate') {
          if (a.path) v = motionPoint(a.path, Number(v)).join(' ')
          const [x = 0, y = 0] = String(v).trim().split(/[\s,]+/).map(Number)
          if (a.additive) { dx += x * p.sx; dy += y * p.sy } else { dx = x * p.sx; dy = y * p.sy }
        } else if (a.attr === 'opacity') opacity = Number(v)
        else if (a.attr === 'fill-opacity') fillOpacity = Number(v)
        else if (a.attr === 'width' && Number(p.base.width) > 0) wide = Number(v) / Number(p.base.width)
        else if (a.attr === 'x' && p.base.x != null) dx += (Number(v) - Number(p.base.x)) * p.sx
        else if (a.attr === 'y' && p.base.y != null) dy += (Number(v) - Number(p.base.y)) * p.sy
        else if (a.attr === 'fill') fill = String(v)
        else if (a.attr === 'display' || a.attr === 'visibility') shown = !(v === 'none' || v === 'hidden')
      }
      if (!shown) opacity = 0
      const alpha = (Number.isFinite(opacity) ? opacity : 1) * (Number.isFinite(fillOpacity) ? fillOpacity : 1)
      out[i] = { dx: Math.round(dx) + (up ? up.dx : 0), dy: Math.round(dy) + (up ? up.dy : 0), alpha: Math.max(0, Math.min(1, alpha)) * (up ? up.alpha : 1), wide, fill: fill ?? (up ? up.fill : null) }
    }
    return out
  }
  const times = [0, 0.37, 1.25, 2.9, 5.1, 1.1, 0, 8.75, 3.33]
  for (const drawing of [readDrawing(buildSample('live').drawing.night, { prefix: 'v-' }), readDrawing(buildSample('week').drawing.lapse, { prefix: 'v-' }), readDrawing(buildSample('month').drawing.lapse, { prefix: 'v-' })]) {
    const relief = buildRelief(drawing, { cut: streetCut(26) })
    const out = []
    for (const t of times) {
      assert.deepEqual(sampleParts(relief.parts, t, out), refSample(relief.parts, t))
    }
  }
})

