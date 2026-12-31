// The recap's dialog on a page of its own: the few parts of a browser it asks for, and no more. Its frames and its timers run
// only when a test lets them.
import assert from 'node:assert/strict'
import { recapAtlas } from '../../plugin/lib/recap-atlas.mjs'
import { openRecap } from '../../plugin/lib/recap-player.mjs'
import { Sheet } from '../../plugin/lib/recap-stage.mjs'

const ATLAS = JSON.parse(JSON.stringify(recapAtlas()))
// every word a scene paints, in order
export const painted = []
const say = Sheet.prototype.say
Sheet.prototype.say = function (words, ...rest) { painted.push(String(words)); return say.call(this, words, ...rest) }

/** Opens the recap on a page of its own; `still`, for a reader who wants no motion; `clipboard`, whether pictures can be copied; `page`, what else its window has. */
export function overlay(t, fetchYear, { still = true, pixels = 1, clipboard = false, page: more = {}, ...options } = {}) {
  const copied = [], downloads = [], saved = [], frames = [], doc = new EventTarget(), win = new EventTarget(), timers = new Map(), asked = []
  let id = 0
  class Node extends EventTarget {
    constructor(tag) {
      super()
      this.tag = tag
      this.children = []
      this.dataset = {}
      const vars = new Map()
      this.style = { setProperty: (k, v) => vars.set(k, v), getPropertyValue: (k) => vars.get(k) ?? '' }
    }
    append(...nodes) { for (const n of nodes) assert.ok(n instanceof Node, 'nodes, never strings'); this.children.push(...nodes) }
    replaceChildren(...nodes) { this.children = nodes }
    setAttribute(key, value) { this[key] = value }
    remove() { doc.body.children = doc.body.children.filter((n) => n !== this) }
    showModal() { this.open = true }
    close() { this.open = false; this.dispatchEvent(new Event('close')) }
    click() {
      if (this.tag === 'a') {
        const e = new Event('click', { cancelable: true })
        if (this.dispatchEvent(e)) downloads.push([this.href, this.download])
      }
      else if (!this.disabled) this.dispatchEvent(new Event('click'))
    }
    getContext() {
      return {
        putImageData: (image) => { assert.equal(image.data.length, image.width * image.height * 4); if (this.className === 'art') frames.push(1) },
        drawImage: () => { if (this.className === 'art') frames.push(1) },
      }
    }
    toDataURL() { saved.push([this.width, this.height]); return 'data:image/png;base64,pixels' }
    toBlob(done) { saved.push([this.width, this.height]); done(new Blob(['pixels'], { type: 'image/png' })) }
    set innerHTML(_) { assert.fail('recap data must never be parsed as markup') }
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 240, height: 300 } }
  }
  doc.createElement = (tag) => new Node(tag)
  doc.createElementNS = (_, tag) => new Node(tag)
  doc.body = new Node('body')
  doc.getElementById = (id) => doc.body.children.find((n) => n.id === id)
  Object.assign(win, { matchMedia: () => ({ matches: still }), innerWidth: 1200, innerHeight: 900, devicePixelRatio: pixels, ...more })
  if (clipboard) win.ClipboardItem = class { constructor(types) { this.types = types } }
  let loop = null, now = 1000
  const page = {
    document: doc, window: win,
    navigator: { clipboard: clipboard ? { write: async ([item]) => { if (clipboard === 'refused') throw new Error('refused'); copied.push(await item.types['image/png']) } } : undefined },
    ImageData: class { constructor(data, width, height) { Object.assign(this, { data, width, height }) } },
    fetch: async (url) => { asked.push(url); return { ok: true, json: async () => ATLAS } },
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id },
    clearTimeout(i) { timers.delete(i) },
    requestAnimationFrame(fn) { loop = fn; return 1 },
    cancelAnimationFrame() { loop = null },
  }
  const before = Object.fromEntries(Object.keys(page).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, value] of Object.entries(page)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true })
  t.after(() => { for (const [k, d] of Object.entries(before)) d ? Object.defineProperty(globalThis, k, d) : delete globalThis[k] })

  painted.length = 0
  openRecap({ names: { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor' }, work: { coding: 'coding' } }, fetchYear, 2026, options)
  const dialog = doc.body.children[0]
  const find = (condition, n = dialog) => (condition(n) ? n : n.children.map((child) => find(condition, child)).find(Boolean))
  return {
    doc, dialog, copied, downloads, saved, frames, asked, find, timers,
    get status() { return find((n) => n.role === 'status') },
    /** What a screen reader hears of the card on screen. */
    get caption() { return find((n) => n.className === 'sr caption') },
    /** The year in the picture's corner, as last painted. */
    get marks() { return painted.findLast((w) => /^(?:[A-Z ]+ · )?20\d\d$/.test(w)) },
    get running() { return loop !== null },
    key(key) {
      const e = Object.assign(new Event('keydown', { cancelable: true }), { key })
      doc.dispatchEvent(e)
      return e.defaultPrevented
    },
    /** Lets the only timer there is run out; it was set for `ms`. */
    wait(ms) {
      assert.equal(timers.size, 1)
      const [id, timer] = [...timers][0]
      assert.equal(timer.ms, ms)
      timers.delete(id)
      timer.fn()
    },
    /** Plays `seconds` of frames, sixty a second; a longer stretch may take fewer, no further than a tenth of one apart. */
    run(seconds, each = 1 / 60) { for (const end = now + seconds * 1000; now < end && loop;) { const f = loop; loop = null; f(now += each * 1000) } },
    click(label) { find((n) => n['aria-label'] === label).click() },
    /** A pointer on the picture, in the art's own pixels: down at the first point, over the others, and up at the last. */
    touch(...points) {
      const canvas = find((n) => n.className === 'art'), send = (type, [clientX, clientY]) => canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, button: 0, clientX, clientY }))
      send('pointerdown', points[0])
      for (const at of points.slice(1)) send('pointermove', at)
      send('pointerup', points.at(-1))
    },
  }
}

export const flush = () => new Promise((resolve) => setImmediate(resolve))
