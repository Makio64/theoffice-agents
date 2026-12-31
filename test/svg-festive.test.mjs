import { test } from 'node:test'
import assert from 'node:assert/strict'
import { festiveGarland, festiveHat, festiveRoof, festiveStreet, festiveTheme, festiveWindow } from '../plugin/lib/svg-festive.mjs'
import { defsMarkup, MAX_SVG, SKY, signBox } from '../plugin/lib/svg-kit.mjs'
import { renderSvg } from '../plugin/lib/svg.mjs'
import { readDrawing } from '../site/voxel/drawing.js'
import { emptyFacts, SAMPLE } from './helpers/facts.mjs'

const context = (theme, date = '2026-12-31', W = 200, animate = true) => ({
  theme, W, animate, night: true, f: { now: { local_date: date } }, id: 'test-', defs: new Map(), roof: 0, sky: 1, surface: 'browser', caps: { art: 0 },
})

test('auto uses the local holiday dates, including both sides of midnight', () => {
  for (const [day, name] of [
    ['2026-11-30', 'classic'], ['2026-12-01', 'christmas'], ['2026-12-25', 'christmas'], ['2026-12-26', 'christmas'],
    ['2026-12-27', 'nye'], ['2026-12-31', 'nye'], ['2027-01-01', 'nye'], ['2027-01-02', 'classic'],
    [null, 'classic'], ['2027-01-01T00:00:00.000Z', 'classic'], ['2026-12-99', 'classic'],
  ]) {
    assert.equal(festiveTheme('auto', day), name)
    assert.equal(festiveTheme(undefined, day), name)
    for (const choice of ['classic', 'christmas', 'nye']) assert.equal(festiveTheme(choice, day), choice)
  }
  assert.equal(festiveTheme('invalid', '2026-12-24'), 'classic')
})

test('the incoming year stays on the marquee after midnight, without reading the wall clock', () => {
  const roof = date => festiveRoof(context('nye', date), 0)
  assert.equal(roof('2026-12-31'), roof('2027-01-01'))
  assert.notEqual(roof('2026-12-31'), roof('2027-12-31'))
  assert.equal(roof('<script onload="go()">'), roof(null))
})

function drawing(c) {
  const body = festiveRoof(c, 0) + festiveGarland(c, 11, 70, c.W - 22) + festiveHat(c, 40, 90) +
    festiveHat(c, 105, 90) + festiveStreet(c, Math.floor(c.W / 2), 168)
  return `<svg viewBox="0 0 ${c.W} 168"><defs>${defsMarkup(c)}</defs>${body}</svg>`
}

test('classic leaves no decorations, ids, animations or sprite definitions behind', () => {
  for (const theme of [undefined, 'classic', 'evil" onclick="go()']) {
    assert.equal(drawing(context(theme)), '<svg viewBox="0 0 200 168"><defs></defs></svg>')
    assert.equal(festiveWindow(context(theme)), '')
  }
})

test('snow and sky sparks stay in the window bay and respect still rendering', () => {
  for (const theme of ['christmas', 'nye']) {
    const c = context(theme)
    assert.match(festiveWindow(c), /<animate/)
    c.animate = false
    const still = festiveWindow(c)
    assert.doesNotMatch(still, /<animate/)
    const { ops } = readDrawing(`<svg viewBox="0 0 36 24">${still}</svg>`)
    assert.ok(ops.length > 0)
    assert.ok(ops.every(({ x, y, w, h }) => x >= 0 && x + w <= 36 && y >= 0 && y + h <= 24))
    assert.equal(festiveWindow({ ...c, surface: undefined }), '')
  }
})

test('the trim never obscures text, crosses the street or spills past the narrowest roof', () => {
  for (const theme of ['christmas', 'nye']) for (const w of [200, 239, 320, 1200]) {
    const make = animate => drawing(context(theme, '2026-12-31', w, animate))
    const still = make(false)
    const festive = make(true)
    assert.equal(make(true), festive)
    assert.match(festive, /<animateTransform/)
    assert.doesNotMatch(still, /<animate|<set\b/)
    assert.equal(still.match(/id="test-ft-lights"/g)?.length, 1)
    assert.equal(still.match(/id="test-ft-hat-[^"]+"/g)?.length, 1)
    assert.match(still, theme === 'christmas' ? /test-fr-tree-fir/ : /test-fr-box-party/)
    assert.ok(festive.length < 7500, `decorations cost ${festive.length} chars at ${w}`)
    const sign = signBox(w)
    const { ops } = readDrawing(still, { prefix: 'test-' })
    assert.ok(ops.some(op => op.tags.includes('ft-lights') && op.y >= 70 && op.y < 76))
    for (const { x, y, w: width, h } of ops) {
      assert.ok(x >= 0 && x + width <= w && y >= 0 && y + h <= 168, `${theme}: [${x},${y},${width},${h}] at ${w}`)
      if (y + h > 5 && y < SKY - 14) assert.ok(x + width <= sign.x || x >= sign.x + sign.w)
    }
  }
})

test('Live decorates the same seats in auto or manual mode and keeps the raised hand clear', () => {
  const f = emptyFacts()
  f.live.desks = ['working', 'asking'].map(state => ({ id: state, title: state, project: 'islands', state, activity: { kind: 'coding' } }))
  const options = { width: 400, surface: 'browser', animate: false }
  for (const [date, theme, hat] of [['2026-12-24', 'christmas', 'santa'], ['2026-12-31', 'nye', 'party']]) {
    f.now = { ...f.now, local_date: date }
    const live = renderSvg(f, options)
    assert.equal(live, renderSvg(f, { ...options, theme }))
    assert.equal(live.split(`href="#to-ft-hat-${hat}"`).length - 1, 1)
    assert.match(live, /href="#to-bq"/)
    assert.match(live, /url\(#to-ft-lights\)/)
    assert.match(live, theme === 'christmas' ? /href="#to-fr-tree-fir"/ : /href="#to-fr-box-party"/)
    assert.doesNotMatch(live, /<animate|<set\b/)
    assert.doesNotMatch(renderSvg(f, { ...options, theme: 'classic' }), /to-ft-|to-fr-tree-fir|to-fr-box-party/)
    const embedded = renderSvg(SAMPLE, { width: 400, theme })
    assert.ok(embedded.length <= MAX_SVG)
    assert.ok(embedded.includes(`href="#to-ft-hat-${hat}"`))
  }
})

test('holiday corners and lobby displays stay clear of desks on full, empty and zoomed floors', () => {
  const full = emptyFacts()
  full.live.desks = Array.from({ length: 6 }, (_, i) => ({
    id: String(i), title: `Seat ${i}`, project: 'north pole', state: i ? 'working' : 'asking', activity: { kind: 'coding' },
  }))
  const conversation = desk => ({ key: String(desk.id).padStart(22, '_'), agent: 'codex' })
  const cases = [[full, 420, 2], [full, 480, 4], [SAMPLE, 1116, 2], [emptyFacts(), 400, 2]]
  for (const [facts, width, scale] of cases) {
    const options = { width, scale, animate: false, surface: 'browser', conversation }
    const plain = renderSvg(facts, { ...options, theme: 'classic' })
    const box = text => text.match(/viewBox="[^"]+"/)[0]
    const actions = text => text.match(/data-conversation="[^"]+"/g)
    assert.doesNotMatch(plain, /to-ft-/)
    for (const theme of ['christmas', 'nye']) {
      const text = renderSvg(facts, { ...options, theme })
      assert.equal(box(text), box(plain))
      assert.deepEqual(actions(text), actions(plain))
      assert.doesNotMatch(text, /<animate|<set\b/)
      const { ops } = readDrawing(text, { prefix: 'to-' })
      const tagged = tag => ops.filter(op => op.tags.includes(tag))
      const desks = [...tagged('rm-desk'), ...tagged('rm-mon'), ...tagged('bq'), ...tagged('rm-counter'), ...tagged('rm-cooler')]
      const lobby = Math.min(...tagged('ft-bay').map(o => o.y))
      assert.ok(Number.isFinite(lobby))
      const artWidth = Number(box(text).split(' ')[2])
      for (const tag of ['ft-pine', 'ft-snowman']) {
        const pixels = tagged(tag)
        assert.ok(pixels.length, tag)
        for (const { x, y, w, h } of pixels) {
          assert.ok(x >= 0 && x + w <= artWidth && y >= 0 && y + h <= lobby + 44)
          assert.ok(!desks.some(d => x < d.x + d.w && x + w > d.x && y < d.y + d.h && y + h > d.y), tag)
        }
        if (width === 420) assert.ok(pixels.every(o => o.y > lobby), 'packed desks leave the tree and snowman in the lobby')
        if (facts !== full) assert.ok(pixels.some(o => o.y < lobby), 'a spare corner brings them upstairs')
      }
      if (facts !== full) assert.ok(tagged('ft-hearth').length)
    }
  }
})

test('the tree lights, waving twig and fire animate in both holiday styles', () => {
  for (const theme of ['christmas', 'nye']) {
    const text = renderSvg(emptyFacts(), { surface: 'voxel', theme })
    assert.ok(text.length < 260_000)
    const { ops } = readDrawing(text, { prefix: 'to-' })
    for (const tag of ['ft-pine', 'ft-snowman', 'ft-hearth']) {
      assert.ok(ops.some(op => op.tags.includes(tag) && op.part > 0), tag)
    }
    const portable = renderSvg(emptyFacts(), { theme })
    assert.ok(portable.length <= MAX_SVG)
    assert.match(portable, /href="#to-ft-snowman"/)
  }
})
