import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { canvasRendererScript } from '../plugin/lib/svg-canvas.mjs'
import { dashboardPage } from '../plugin/lib/dashboard-page.mjs'
import { framePage } from '../plugin/lib/frame-page.mjs'

describe('svg-canvas', () => {
  test('is pure (no node:* imports) and emits valid JS', () => {
    const src = fs.readFileSync(new URL('../plugin/lib/svg-canvas.mjs', import.meta.url), 'utf8')
    assert.doesNotMatch(src, /from\s+['"]node:/)
    assert.ok(canvasRendererScript.length > 0)
    const api = vm.runInNewContext(canvasRendererScript, {
      Map, Set, Array, Object, Math, Number, String, Date, RegExp, isFinite, parseFloat,
      setTimeout, clearTimeout,
      document: { createElement: () => ({ getContext: () => null }) },
    })
    assert.equal(typeof api.mount, 'function')
    assert.equal(typeof api.clear, 'function')
    assert.equal(typeof api.pause, 'function')
    assert.equal(typeof api.resume, 'function')
  })

  test('falls back cleanly to SVG when Canvas 2D / DOMParser / Path2D are unavailable', () => {
    const api = vm.runInNewContext(canvasRendererScript, {
      Map, Set, Array, Object, Math, Number, String, Date, RegExp, isFinite, parseFloat,
      setTimeout, clearTimeout,
      document: { createElement: () => ({ getContext: () => null }) },
    })
    assert.equal(api.mount({}, '<svg viewBox="0 0 10 10"/>'), false)
    assert.doesNotThrow(() => api.pause())
    assert.doesNotThrow(() => api.resume())
    assert.doesNotThrow(() => api.clear({}))
  })

  test('falls back cleanly when ?renderer=svg is requested or continuous SMIL is present', () => {
    const doc = {
      documentElement: {
        localName: 'svg',
        tagName: 'svg',
        querySelector: (sel) => (sel.includes('animate') ? {} : null),
        getAttribute: () => null,
      },
    }
    const api = vm.runInNewContext(canvasRendererScript, {
      Map, Set, Array, Object, Math, Number, String, Date, RegExp, isFinite, parseFloat,
      URLSearchParams, setTimeout, clearTimeout,
      location: { search: '' },
      DOMParser: class { parseFromString() { return doc } },
      Path2D: class {},
      document: { createElement: () => ({ getContext: () => ({}) }) },
    })
    assert.equal(api.mount({}, '<svg><animate/></svg>'), false)

    const apiSvg = vm.runInNewContext(canvasRendererScript, {
      Map, Set, Array, Object, Math, Number, String, Date, RegExp, isFinite, parseFloat,
      URLSearchParams, setTimeout, clearTimeout,
      location: { search: '?renderer=svg' },
      DOMParser: class { parseFromString() { return doc } },
      Path2D: class {},
      document: { createElement: () => ({ getContext: () => ({}) }) },
    })
    assert.equal(apiSvg.mount({}, '<svg viewBox="0 0 10 10"/>'), false)
  })

  test('dashboardPage and framePage include the Canvas 2D compositor inline without external assets', () => {
    const html = dashboardPage({ nonce: 'n', selection: { view: 'live', range: 'week', back: 0 } })
    assert.match(html, /const canvasRenderer=/)
    assert.match(html, /image-rendering:pixelated/)
    assert.doesNotMatch(html.replaceAll('http://www.w3.org/2000/svg', ''), /https?:\/\//)
    const fhtml = framePage({ nonce: 'n', view: 'live' })
    assert.match(fhtml, /var canvasRenderer = /)
    assert.match(fhtml, /image-rendering:pixelated/)
    assert.doesNotMatch(fhtml.replaceAll('http://www.w3.org/2000/svg', ''), /https?:\/\//)
  })

  test('svg-client.mjs transitive module graph contains zero node:* imports', () => {
    const visited = new Set()
    const nodeImports = []
    function walk(file) {
      const abs = path.resolve(file)
      if (visited.has(abs)) return
      visited.add(abs)
      const src = fs.readFileSync(abs, 'utf8')
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1]
        if (spec.startsWith('node:')) nodeImports.push([path.basename(abs), spec])
        else if (spec.startsWith('.')) walk(path.resolve(path.dirname(abs), spec))
      }
    }
    walk(fileURLToPath(new URL('../plugin/lib/svg-client.mjs', import.meta.url)))
    assert.ok(visited.size >= 20)
    assert.deepEqual(nodeImports, [])
  })
})
