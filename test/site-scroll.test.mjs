import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'

function page(module, timeline = false) {
  const handlers = {}, motion = { matches: false, ...newTarget() }
  let measure, frame, reads = 0
  function newTarget() {
    return {
      addEventListener(type, callback) { handlers[type] = callback },
      removeEventListener(type) { delete handlers[type] },
    }
  }
  function element(top, height) {
    return {
      top, offsetHeight: height, style: {},
      closest() { return this },
      getBoundingClientRect() {
        reads++
        return { left: 60, top: this.top - env.scrollY, bottom: this.top + height - env.scrollY }
      },
      setAttribute() { this.lit = true },
      removeAttribute() { this.lit = false },
      animate(keys, options) {
        assert.ok(options.timeline instanceof env.ScrollTimeline)
        this.keys = keys
        return { cancel: () => { this.keys = null } }
      },
    }
  }
  const root = { scrollHeight: 3000, dataset: {} }
  const els = {
    main: element(0, 2400), '.tower': element(200, 2200),
    '.far': element(2200, 200), '.stars': element(0, 800), '.nb': element(1800, 600),
    '#live-title': element(300, 500), '#weekly-title': element(800, 500),
    '#monthly-title': element(1300, 1000), '.front': element(2300, 100),
  }
  const env = vm.createContext({
    ...newTarget(), innerHeight: 1000, innerWidth: 1280, scrollY: 0,
    matchMedia: () => motion, ScrollTimeline: timeline ? class {} : undefined,
    ResizeObserver: class { constructor(fn) { measure = fn } observe() {} disconnect() { measure = null } },
    requestAnimationFrame(fn) { frame = fn; return 1 }, cancelAnimationFrame() { frame = null },
    setTimeout, clearTimeout,
    document: {
      body: {}, documentElement: root, scrollingElement: root,
      querySelector: key => els[key], querySelectorAll: key => els[key] ? [els[key]] : [],
    },
  })
  const source = readFileSync(new URL(`../site/${module}.js`, import.meta.url), 'utf8')
  vm.runInContext(source.replace('export function', 'function'), env)
  return {
    env, els, handlers, motion, get reads() { return reads }, resize() { measure() },
    scroll(y) { env.scrollY = y; handlers.scroll?.(); frame?.() },
  }
}

test('native scroll timelines pin the skyline to the street and stop for reduced motion', () => {
  const p = page('parallax', true)
  const stop = p.env.startParallax()
  assert.equal(p.handlers.scroll, undefined)
  const skyline = p.els['.far']
  assert.equal(skyline.keys[1].offset, 1400 / 2000)
  assert.equal(skyline.keys[1].translate, '0 0px')
  assert.equal(skyline.keys[2].translate, '0 0px')
  p.env.innerHeight = 800
  p.resize()
  assert.equal(skyline.keys[1].offset, 1600 / 2200)
  p.motion.matches = true
  p.handlers.change()
  assert.equal(skyline.keys, null)
  p.motion.matches = false
  p.handlers.change()
  assert.ok(skyline.keys)
  stop()
  assert.equal(skyline.keys, null)
  assert.deepEqual(p.handlers, {})
})

test('the fallback scrolls on the pixel grid without measuring the building again', () => {
  const p = page('parallax')
  const stop = p.env.startParallax()
  const before = p.reads
  p.scroll(700)
  assert.equal(p.els['.nb'].style.translate, '0 -210px')
  p.scroll(1800)
  assert.equal(p.els['.nb'].style.translate, '0 0px')
  assert.equal(p.els['.stars'].style.translate, '0 -90px')
  assert.equal(p.reads, before)
  stop()
  assert.equal(p.els['.stars'].style.translate, '')
  assert.deepEqual(p.handlers, {})
})

test('the floor guide uses cached stops across scrolls and remeasures after a layout change', () => {
  const p = page('spotlight')
  const lights = p.env.mountSpotlight()
  assert.equal(lights.section, 'live')
  const before = p.reads
  for (let y = 0; y <= 500; y += 10) p.scroll(y)
  assert.equal(lights.section, 'week')
  assert.equal(p.reads, before)
  p.els['.office-dialogue'] = { offsetHeight: 200, classList: { contains: () => false } }
  p.resize()
  assert.equal(lights.section, 'live')
  p.scroll(1100)
  assert.equal(lights.section, 'month')
  assert.ok(p.els['#monthly-title'].lit)
  p.scroll(2000)
  assert.equal(lights.section, 'install')
  p.scroll(0)
  assert.equal(lights.section, 'welcome')
  lights.destroy()
  assert.deepEqual(p.handlers, {})
})
