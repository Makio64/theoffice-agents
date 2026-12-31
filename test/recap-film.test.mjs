// A card's film: the file it is put in, the camera, and the sheet's keys once there is one.
import assert from 'node:assert/strict'
import test from 'node:test'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { FILM, film, filming, mp4 } from '../plugin/lib/recap-film.mjs'
import { flush, overlay, painted } from './helpers/recap-dialog.mjs'

const u32 = (b, at) => new DataView(b.buffer, b.byteOffset).getUint32(at)
const HOLDERS = new Set(['moov', 'trak', 'edts', 'mdia', 'minf', 'dinf', 'stbl'])
/** Every box of a file by name, its content's place and length; the boxes of each holder fill it exactly. */
function boxes(b, from = 0, to = b.length, all = new Map()) {
  while (from < to) {
    const size = u32(b, from), name = String.fromCharCode(...b.subarray(from + 4, from + 8))
    assert.ok(size >= 8 && from + size <= to, `${name} runs over`)
    all.set(name, b.subarray(from + 8, from + size))
    if (HOLDERS.has(name)) boxes(b, from + 8, from + size, all)
    from += size
  }
  assert.equal(from, to)
  return all
}
const sample = (at, key = false) => ({ data: Uint8Array.from({ length: 5 + at }, () => 0xa0 + at), key, at })
const ABOUT = { w: 1056, h: 1320, fps: 30, config: Uint8Array.of(1, 100, 0, 42), color: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: true } }

// a browser's encoder, as far as the camera asks: each picture comes out as three bytes
const camera = ({ refuses = false, breaks = 0 } = {}) => {
  const seen = { frames: [], open: 0, states: [] }
  class VideoFrame { constructor(canvas, { timestamp }) { this.canvas = canvas; this.timestamp = timestamp; seen.open++ } close() { seen.open-- } }
  class VideoEncoder {
    static async isConfigSupported(config) { return { supported: !refuses && config.codec.startsWith('avc1.4d') } }
    constructor(to) { this.to = to; this.state = 'unconfigured'; this.encodeQueueSize = 0 }
    configure() { this.state = 'configured' }
    encode(picture, { keyFrame }) {
      const n = seen.frames.push(picture.timestamp)
      if (n === breaks) { this.to.error(new Error('lost')); return }
      this.to.output({ byteLength: 3, type: keyFrame ? 'key' : 'delta', timestamp: picture.timestamp, copyTo: (d) => d.set([n & 255, 0, 0]) }, n === 1 ? { decoderConfig: { description: Uint8Array.of(1, 77, 0, 42).buffer } } : {})
    }
    async flush() {}
    close() { this.state = 'closed'; seen.states.push('closed') }
  }
  return { VideoEncoder, VideoFrame, seen }
}

test('a film is one whole file: its index first, each picture where it says', () => {
  const samples = [sample(0, true), sample(1), sample(2, true)], b = mp4(samples, ABOUT), all = boxes(b)
  assert.deepEqual([...all.keys()].filter((k) => ['ftyp', 'moov', 'mdat'].includes(k)), ['ftyp', 'moov', 'mdat'])
  assert.deepEqual([...all.get('mdat')], samples.flatMap((s) => [...s.data]))
  assert.equal(u32(all.get('stco'), 8), all.get('mdat').byteOffset - b.byteOffset)
  assert.deepEqual([0, 1, 2].map((i) => u32(all.get('stsz'), 12 + 4 * i)), [5, 6, 7])
  assert.deepEqual([1, 2, 3].map((i) => u32(all.get('stss'), 4 * i)), [2, 1, 3], 'two whole pictures, the first and the third')
  assert.equal(u32(all.get('mvhd'), 16) / u32(all.get('mvhd'), 12), 0.1, 'three thirtieths of a second')
  const entry = String.fromCharCode(...all.get('stsd'))
  assert.ok(entry.includes('avcC\x01\x64\x00\x2a') && entry.includes('colrnclx\0\x01\0\x01\0\x01\0'), 'in the narrow range, whatever the encoder says')
  assert.ok(!all.has('ctts') && !all.has('elst'))
})

test('pictures stored out of their order say when they are shown', () => {
  const all = boxes(mp4([sample(0, true), sample(2), sample(1)], { ...ABOUT, color: null }))
  assert.deepEqual([0, 1, 2].map((i) => u32(all.get('ctts'), 12 + 8 * i)), [1000, 2000, 0])
  assert.equal(u32(all.get('elst'), 12), 1000)
  assert.ok(!String.fromCharCode(...all.get('stsd')).includes('colr'))
})

test('the camera takes the first kind of film the browser makes, or says it has none', async () => {
  assert.equal((await filming(1056, 1320, camera())).codec, 'avc1.4d402a')
  assert.equal(await filming(1056, 1320, camera({ refuses: true })), null)
  assert.equal(await filming(1056, 1320, {}), null)
})

test('every picture is filmed once and let go; a film nobody waits for is dropped', async () => {
  const all = FILM.fps * FILM.seconds, page = camera(), config = await filming(1056, 1320, page), asked = [], told = []
  const file = await film(config, (n) => { asked.push(n); return {} }, { page, onProgress: (k) => told.push(k) })
  assert.equal(file.type, 'video/mp4')
  assert.deepEqual(asked, Array.from({ length: all }, (_, n) => n))
  assert.equal(told.at(-1), 1)
  assert.equal(page.seen.open, 0)
  assert.equal(boxes(new Uint8Array(await file.arrayBuffer())).get('mdat').length, all * 3)
  let n = 0
  assert.equal(await film(config, () => ({}), { page, stopped: () => ++n > 20 }), null)
  await assert.rejects(film(config, () => ({}), { page: camera({ breaks: 9 }) }), /lost/)
  assert.deepEqual(page.seen.states, ['closed', 'closed'])
})

const key = (app, label) => app.find((n) => n['aria-label'] === label)
const told = (app) => app.find((n) => n.className === 'done').textContent
const settled = async (app) => { while (key(app, 'Save the video of this card').disabled) await new Promise((go) => setImmediate(go)) }
const mine = () => ({ ...sampleRecap(2026), sample: false })

test('a card goes out as its film: saved, then the post opens', async (t) => {
  const page = camera(), app = overlay(t, async () => mine(), { page, clipboard: true })
  await flush()
  app.find((x) => x['aria-label']?.startsWith('Card 3:')).click()
  painted.length = 0
  app.click('Share this card')
  assert.equal(key(app, 'Save the video of this card').disabled, true)
  app.click('Post on X')
  assert.deepEqual(app.downloads, [], 'not before the film is there')
  await settled(app)
  assert.ok(painted.includes('Project 1') && !painted.includes('island-tour-3d'), 'and it names no project')
  assert.equal(key(app, 'Copy the picture').hidden, true)
  app.click('Save the video of this card')
  assert.match(app.downloads[0][0], /^blob:/)
  assert.equal(app.downloads[0][1], 'agent-recap-2026-projects.mp4')
  app.click('Post on X')
  assert.equal(app.downloads[1][1], 'agent-recap-2026-projects.mp4')
  assert.match(app.downloads[2][0], /^https:\/\/x\.com\//)
  assert.match(told(app), /Video saved: add it to your post on X/)
  assert.equal(app.copied.length, 0)
  app.key('Escape')
})

test('a camera that breaks leaves the picture to share', async (t) => {
  const app = overlay(t, async () => mine(), { page: camera({ breaks: 3 }), clipboard: true })
  await flush()
  app.click('Share this card')
  await settled(app)
  assert.equal(key(app, 'Save the video of this card').hidden, true)
  assert.equal(key(app, 'Copy the picture').hidden, false)
  app.click('Post on X')
  await flush()
  await flush()
  assert.match(told(app), /Picture copied/)
})
