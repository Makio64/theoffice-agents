import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DRAW_OP, compileDrawList, encodeDrawOps, parsePathD, parseSvgXml } from '../plugin/lib/svg-drawlist.mjs'
import { renderSvg, renderTimelapse, onBeat } from '../plugin/lib/svg.mjs'
import { renderMenu } from '../plugin/lib/svg-menu.mjs'
import { renderPeriod } from '../plugin/lib/svg-period.mjs'
import { sampleTimeline } from '../site/voxel/sample.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/facts-sample.json'), 'utf8'))
const MIX = ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']
const rich = structuredClone(base)
rich.live.desks.forEach((d, i) => { d.agent = MIX[i % MIX.length] })
const lapseFacts = { ...rich, timeline: sampleTimeline(rich, 'week') }
const clockAt = Date.parse(rich.now.iso)

function verifyBinaryStream(buf, strings, label = 'stream') {
  for (let i = 0; i < buf.length; i++) {
    assert.ok(Number.isFinite(buf[i]), `${label}: non-finite float ${buf[i]} at index ${i}`)
  }
  let p = 0, clips = 0, alphas = 0, mats = 0, inPath = false
  while (p < buf.length) {
    const op = buf[p++]
    if (op === DRAW_OP.RECT) p += 11
    else if (op === DRAW_OP.PATH_BEGIN) {
      assert.equal(inPath, false, `${label}: nested PATH_BEGIN`)
      inPath = true
      const dc = buf[p + 6]
      p += 7 + dc
    } else if (op === DRAW_OP.PATH_MOVE || op === DRAW_OP.PATH_LINE) { assert.ok(inPath, `${label}: move/line outside path`); p += 2 }
    else if (op === DRAW_OP.PATH_QUAD) { assert.ok(inPath, `${label}: quad outside path`); p += 4 }
    else if (op === DRAW_OP.PATH_CUBIC) { assert.ok(inPath, `${label}: cubic outside path`); p += 6 }
    else if (op === DRAW_OP.PATH_CLOSE) { assert.ok(inPath, `${label}: close outside path`) }
    else if (op === DRAW_OP.PATH_END) { assert.ok(inPath, `${label}: PATH_END outside path`); inPath = false }
    else if (op === DRAW_OP.LINE) p += 8
    else if (op === DRAW_OP.CIRCLE) p += 9
    else if (op === DRAW_OP.TEXT) {
      const textIdx = buf[p + 2]
      assert.ok(textIdx === -1 || (textIdx >= 0 && textIdx < strings.length), `${label}: textIdx out of bounds`)
      p += 12
    } else if (op === DRAW_OP.TEXT_PARTS) {
      const cnt = buf[p + 2]
      p += 9 + cnt * 5
    } else if (op === DRAW_OP.PUSH_CLIP) {
      clips++
      const rc = buf[p++]
      if (rc === -1) inPath = true
      else p += rc * 5
    } else if (op === DRAW_OP.POP_CLIP) {
      clips--
      assert.ok(clips >= 0, `${label}: clip underflow`)
    } else if (op === DRAW_OP.PUSH_ALPHA) { alphas++; p += 1 }
    else if (op === DRAW_OP.POP_ALPHA) {
      alphas--
      assert.ok(alphas >= 0, `${label}: alpha underflow`)
    } else if (op === DRAW_OP.PUSH_MAT) { mats++; p += 6 }
    else if (op === DRAW_OP.POP_MAT) {
      mats--
      assert.ok(mats >= 0, `${label}: mat underflow`)
    } else assert.fail(`${label}: unknown opcode ${op} at ${p - 1}`)
  }
  assert.equal(p, buf.length, `${label}: consumed exact buffer length`)
  assert.equal(clips, 0, `${label}: balanced clips`)
  assert.equal(alphas, 0, `${label}: balanced alphas`)
  assert.equal(mats, 0, `${label}: balanced mats`)
  assert.equal(inPath, false, `${label}: closed path`)
}

test('svg-drawlist is pure (zero node:* imports, zero DOMParser/Path2D/document globals)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'plugin/lib/svg-drawlist.mjs'), 'utf8')
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  assert.doesNotMatch(code, /from\s+['"]node:/)
  assert.doesNotMatch(code, /\b(?:DOMParser|Path2D|document|window)\b/)
})

test('parseSvgXml and parsePathD decode entities, comments, nested tspans, and relative commands', () => {
  const root = parseSvgXml('<svg viewBox="6 61 100 50" style="background:#14120f"><!-- c --><rect x="1" y="2" width="3" height="4"/><text x="5" y="10">A &amp; B <tspan fill="#fff">hi</tspan></text></svg>')
  assert.equal(root.low, 'svg')
  assert.equal(root.children.length, 2)
  assert.equal(root.children[1].parts.length, 2)
  assert.equal(root.children[1].parts[0].value, 'A & B ')
  assert.deepEqual(parsePathD('M10 20h5v3l-2 2z'), [
    ['M', 10, 20],
    ['L', 15, 20],
    ['L', 15, 23],
    ['L', 13, 25],
    ['Z'],
  ])
})

test('compileDrawList compiles live/themes/views/timelapse/menu/period into valid flat ops with patterns, clips, desks, tips, and tight dirty rects', () => {
  const livePlain = renderSvg(rich, { view: 'all', width: 960, liveClock: true, clockAt, surface: 'browser', theme: 'classic' })
  const liveBeat = onBeat(livePlain, 'to-', 440_000)
  const scene = compileDrawList(liveBeat)
  assert.ok(scene.w > 400 && scene.h > 300)
  assert.ok(scene.hasAnimations)
  const st = scene.stats()
  assert.ok(st.patterns > 0, 'patterns indexed')
  assert.ok(st.clips > 0, 'clips indexed')
  assert.ok(scene.tips.length > 0, 'tooltips indexed')
  assert.ok(scene.nextTime(0) !== null && scene.nextTime(0) >= 0.25)

  const f0 = scene.frame(0)
  assert.equal(f0.full, true)
  assert.ok(f0.ops.length > 200, `expected rich draw list, got ${f0.ops.length}`)
  assert.ok(f0.ops.some((op) => op.t === 'path' && op.d))
  assert.ok(f0.ops.some((op) => op.t === 'rect' && op.fill?.startsWith('url(#')))
  assert.ok(f0.ops.some((op) => op.t === 'text' && (op.text || op.parts)))
  assert.ok(f0.ops.some((op) => op.t === 'pushClip'))
  assert.equal(f0.ops.filter((o) => o.t === 'pushClip').length, f0.ops.filter((o) => o.t === 'popClip').length, 'balanced clips')
  assert.equal(f0.ops.filter((o) => o.t === 'pushAlpha').length, f0.ops.filter((o) => o.t === 'popAlpha').length, 'balanced alphas')

  // Verify subsequent beats produce tight dirty rects (not full-canvas thrashing)
  let nonFull = 0
  for (let i = 1; i <= 12; i++) {
    const fi = scene.frame(i * 0.25)
    assert.ok(fi.ops.length > 200)
    if (!fi.full && Array.isArray(fi.dirty)) nonFull++
  }
  assert.ok(nonFull >= 8, `expected tight dirty rects on most beats, got ${nonFull}/12`)

  // Rewind back to t=0 works cleanly
  const fRewind = scene.frame(0)
  assert.equal(fRewind.ops.length, f0.ops.length)

  // Check Christmas, NYE, Today, Week, Month, Work, Timelapse, Menu, Period
  for (const [label, svg] of [
    ['xmas', onBeat(renderSvg(rich, { view: 'all', width: 960, liveClock: true, clockAt, surface: 'browser', theme: 'christmas' }), 'to-', 440_000)],
    ['nye', onBeat(renderSvg(rich, { view: 'all', width: 960, liveClock: true, clockAt, surface: 'browser', theme: 'nye' }), 'to-', 440_000)],
    ['today', onBeat(renderSvg(rich, { view: 'today', width: 960, liveClock: true, clockAt }), 'to-')],
    ['week', onBeat(renderSvg(rich, { view: 'week', width: 960, liveClock: true, clockAt }), 'to-')],
    ['month', onBeat(renderSvg(rich, { view: 'month', width: 960, liveClock: true, clockAt }), 'to-')],
    ['work', onBeat(renderSvg(rich, { view: 'work', width: 960, liveClock: true, clockAt }), 'to-')],
    ['lapse', renderTimelapse(rich, { width: 960 })],
    ['menu', renderMenu({ keys: [{ id: 'live', label: 'Live', short: 'Live', icon: 'live', isOn: true }, { id: 'today', label: 'Today', short: 'Today', icon: 'today' }], width: 960 }).source],
    ['period', renderPeriod({ unit: 'week', back: 0, today: rich.now.local_date, width: 960 }).source],
  ]) {
    const sc = compileDrawList(svg)
    const fr = sc.frame(0)
    assert.ok(fr.ops.length > 0, `${label} produced ops`)
    assert.equal(fr.ops.filter((o) => o.t === 'pushClip').length, fr.ops.filter((o) => o.t === 'popClip').length, `${label} balanced clips`)
    assert.equal(fr.ops.filter((o) => o.t === 'pushAlpha').length, fr.ops.filter((o) => o.t === 'popAlpha').length, `${label} balanced alphas`)
  }
})

test('a gesture in flight asks for each of its places, and the office at rest keeps to the slow beat', () => {
  const nowSec = clockAt / 1000
  const scene = compileDrawList(renderSvg(rich, { surface: 'browser', clockAt }), { nowSec })
  const waits = []
  for (let t = 0; t < 30;) { scene.frame(t); const wait = scene.nextTime(t); waits.push([t, wait]); t += wait }
  const quick = waits.filter(([, wait]) => wait < 0.2)
  assert.ok(quick.length > 20, `${quick.length} quick frames`)
  assert.ok(quick.every(([, wait]) => wait >= 0.03), 'never faster than the places themselves')
  // once every gesture has played, nothing wakes the page more than four times a second again
  const last = quick.at(-1)[0]
  assert.ok(last < 20, `still quick at ${last}`)
})

test('compileDrawList offsets non-zero viewBox origins and preserves [data-conversation] hits + hover cards', () => {
  const svg = '<svg viewBox="6 61 100 50"><g transform="translate(10,65)"><rect x="2" y="3" width="20" height="10" fill="#123" data-conversation="k1"><title>Desk 1</title></rect><g display="none"><rect x="2" y="15" width="30" height="8" fill="#fff"/></g></g></svg>'
  const sc = compileDrawList(svg)
  assert.equal(sc.vx, 6)
  assert.equal(sc.vy, 61)
  assert.equal(sc.desks.length, 1)
  assert.deepEqual(sc.desks[0], { key: 'k1', x: 6, y: 7, w: 20, h: 10, title: 'Desk 1' })
  const f0 = sc.frame(0)
  assert.equal(f0.ops.length, 1)
  assert.equal(f0.ops[0].x, 6)
  assert.equal(f0.ops[0].y, 7)
  const card = sc.card('k1')
  assert.equal(card.length, 2, 'highlight rect + hidden card rect revealed')
  assert.equal(card[1].x, 6)
  assert.equal(card[1].y, 19)
})

test('frameBinary and encodeDrawOps produce balanced, reusable zero-GC Float32Array command buffers', () => {
  const livePlain = renderSvg(rich, { view: 'all', width: 960, liveClock: true, clockAt, surface: 'browser', theme: 'classic' })
  const liveBeat = onBeat(livePlain, 'to-', 440_000)
  const sc = compileDrawList(liveBeat)

  const b0 = sc.frameBinary(0, { dirtyOnly: true })
  assert.ok(b0.buf instanceof Float32Array)
  assert.ok(b0.dirty instanceof Float32Array)
  assert.equal(b0.full, true)
  assert.equal(b0.dirtyCount, 0)
  assert.equal(b0.length, b0.buf.length)
  assert.ok(b0.length > 5000)
  assert.ok(b0.strings.length > 10)

  // Walk entire binary buffer and assert every opcode is valid, finite, and balanced
  verifyBinaryStream(b0.buf, b0.strings, 'live-t0')

  // Dirty-only beat should reuse backing array storage and be dramatically smaller
  const b1 = sc.frameBinary(0.25, { dirtyOnly: true })
  assert.equal(b1.full, false)
  assert.ok(b1.dirtyCount > 0)
  assert.equal(b1.dirty.length, b1.dirtyCount * 4)
  assert.equal(b1.buf.buffer, b0.buf.buffer, 'reuses backing Float32Array')
  assert.ok(b1.length < b0.length, `dirty binary (${b1.length}) smaller than full (${b0.length})`)
  verifyBinaryStream(b1.buf, b1.strings, 'live-t0.25')

  // encodeDrawOps works standalone for pattern tiles and cards
  const patEnc = encodeDrawOps(Object.values(sc.patterns)[0].ops)
  verifyBinaryStream(patEnc.buf, patEnc.strings, 'pattern')
})

test('frameBinary edge-case certification across all 6 views, 4 themes, quiet, and zoom', () => {
  const VIEWS = ['live', 'today', 'week', 'month', 'work', 'timelapse']
  const THEMES = ['auto', 'classic', 'christmas', 'nye']
  const matrix = []
  for (const view of VIEWS) {
    for (const theme of THEMES) {
      if (view === 'timelapse') {
        matrix.push([`${view}/${theme}`, onBeat(renderTimelapse(lapseFacts, { width: 960 }), 'tl-')])
      } else {
        const isLive = view === 'live'
        const svg = renderSvg(rich, {
          view,
          width: 960,
          liveClock: true,
          clockAt,
          theme,
          ...(isLive ? { surface: 'browser' } : {}),
        })
        matrix.push([`${view}/${theme}`, onBeat(svg, 'to-', isLive ? 440_000 : undefined)])
      }
    }
  }
  matrix.push(
    ['live/quiet', onBeat(renderSvg(rich, { view: 'live', width: 960, liveClock: true, clockAt, surface: 'browser', quiet: true }), 'to-', 440_000)],
    ['live/zoom', onBeat(renderSvg(rich, { view: 'live', width: 960, liveClock: true, clockAt, surface: 'browser', scale: 2.5 }), 'to-', 440_000)],
    ['live/quiet+xmas', onBeat(renderSvg(rich, { view: 'live', width: 960, liveClock: true, clockAt, surface: 'browser', quiet: true, theme: 'christmas' }), 'to-', 440_000)],
    ['live/zoom+nye', onBeat(renderSvg(rich, { view: 'live', width: 960, liveClock: true, clockAt, surface: 'browser', scale: 3, theme: 'nye' }), 'to-', 440_000)],
  )
  for (const [label, svg] of matrix) {
    const sc = compileDrawList(svg)
    const b0 = sc.frameBinary(0, { dirtyOnly: true })
    assert.ok(b0.length > 0, `${label}@0 emitted ops`)
    verifyBinaryStream(b0.buf, b0.strings, `${label}@0`)
    const b1 = sc.frameBinary(0.25, { dirtyOnly: true })
    for (let i = 0; i < b1.dirty.length; i++) {
      assert.ok(Number.isFinite(b1.dirty[i]), `${label}@0.25 non-finite dirty float`)
    }
    verifyBinaryStream(b1.buf, b1.strings, `${label}@0.25-dirty`)
    const b1Full = sc.frameBinary(0.25, { dirtyOnly: false })
    verifyBinaryStream(b1Full.buf, b1Full.strings, `${label}@0.25-full`)
  }
})
