// A card of the Agent Recap as a film to share: the seconds it lasts, and the file it goes out in. The browser compresses
// the pictures itself (WebCodecs, H.264) and mp4() puts them in the one container every feed takes, so a film is made on
// this computer and nowhere else. Where a browser cannot, filming() says so and the card goes out as a picture.

/** A film's pace, how long it lasts and how many of its pixels make one of the art's. */
export const FILM = { fps: 30, seconds: 8, scale: 4, type: 'video/mp4' }
const RATE = 10_000_000, EVERY = 60 // bits a second; frames from a whole picture to the next
// the best H.264 this size asks for, then the plainer kinds of it
const CODECS = ['avc1.64002a', 'avc1.4d402a', 'avc1.42e02a']

// ---- the file

const u8 = (...v) => Uint8Array.from(v)
const u16 = (...v) => Uint8Array.from(v.flatMap((n) => [n >> 8 & 255, n & 255]))
const u32 = (...v) => Uint8Array.from(v.flatMap((n) => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255]))
const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const box = (name, ...parts) => { const body = join(parts); return join([u32(body.length + 8), text(name), body]) }
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
// What the container calls the colors the encoder was given. Never their full range: the pictures are always stored in the
// narrow one, though Safari says otherwise, and a player that believed it would wash the blacks out.
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6 }, TRANSFER = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, SPACE = { bt709: 1, bt470bg: 5, smpte170m: 6 }

/**
 * An MP4 of H.264 pictures `w` × `h`, `fps` a second: `samples` in the order they came out, each `{ data, key, at }`, `at`
 * the number of the picture it shows. `config` is the encoder's own description of them (an avcC box's content), `color`
 * a VideoColorSpace. Its index stands ahead of its pictures, so a feed can play it while it loads.
 */
export function mp4(samples, { w, h, fps, config, color = null }) {
  const n = samples.length, step = 1000, scale = fps * step, long = n * step
  // a picture shown out of the order it is stored in says by how much
  const late = samples.map((s, i) => s.at - i), first = Math.max(0, -Math.min(...late)), moved = late.some(Boolean)
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []))
  const nclx = color && [PRIMARIES[color.primaries], TRANSFER[color.transfer], SPACE[color.matrix]]
  const entry = box('avc1', u32(0), u16(0, 1), u32(0, 0, 0, 0), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff),
    box('avcC', config), ...(nclx?.every(Boolean) ? [box('colr', text('nclx'), u16(...nclx), u8(0))] : []))
  const head = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'))
  const moov = (start) => box('moov',
    box('mvhd', u32(0, 0, 0, scale, long, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, 2)),
    box('trak',
      box('tkhd', u32(3, 0, 0, 1, 0, long, 0, 0), u16(0, 0, 0, 0), MATRIX, u32(w * 65536, h * 65536)),
      ...(first ? [box('edts', box('elst', u32(0, 1, long, first * step), u16(1, 0)))] : []),
      box('mdia',
        box('mdhd', u32(0, 0, 0, scale, long), u16(0x55c4, 0)),
        box('hdlr', u32(0, 0), text('vide'), u32(0, 0, 0), text('VideoHandler\0')),
        box('minf', box('vmhd', u32(1), u16(0, 0, 0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl',
            box('stsd', u32(0, 1), entry),
            box('stts', u32(0, 1, n, step)),
            ...(moved ? [box('ctts', u32(0, n, ...late.flatMap((d) => [1, (d + first) * step])))] : []),
            box('stss', u32(0, keys.length, ...keys)),
            box('stsc', u32(0, 1, 1, n, 1)),
            box('stsz', u32(0, 0, n, ...samples.map((s) => s.data.length))),
            box('stco', u32(0, 1, start)))))))
  const size = head.length + moov(0).length
  return join([head, moov(size + 8), u32(samples.reduce((sum, s) => sum + s.data.length, 8)), text('mdat'), ...samples.map((s) => s.data)])
}

// ---- the camera

/** How this browser would film a picture `width` × `height`; null when it cannot. */
export async function filming(width, height, page = globalThis.window) {
  if (!page?.VideoEncoder || !page.VideoFrame) return null
  for (const codec of CODECS) {
    const config = { codec, width, height, framerate: FILM.fps, bitrate: RATE, latencyMode: 'quality', avc: { format: 'avc' } }
    try { if ((await page.VideoEncoder.isConfigSupported(config)).supported) return config } catch { /* The next kind, then. */ }
  }
  return null
}
// lets the page draw and answer between two pictures; a timer would be slowed down in a tab left behind
const breathe = () => new Promise((go) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { port1.close(); go() }; port2.postMessage(0) })

/**
 * Films `config`'s pictures: `paint(n)` returns the canvas with picture `n` on it. Resolves to the file, or to null once
 * `stopped()` says nobody waits for it any more. `onProgress` is told how much is done, 0 to 1.
 */
export async function film(config, paint, { stopped = () => false, onProgress = () => {}, page = globalThis.window } = {}) {
  const { fps, seconds, type } = FILM, all = fps * seconds, samples = []
  let about = null, color = null, failed = null
  const encoder = new page.VideoEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      samples.push({ data, key: chunk.type === 'key', at: Math.round(chunk.timestamp * fps / 1e6) })
      const said = meta?.decoderConfig
      if (said?.description && !about) {
        const d = said.description
        about = new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0))
        color = said.colorSpace ?? null
      }
    },
    error(error) { failed = error },
  })
  try {
    encoder.configure(config)
    for (let n = 0; n < all; n++) {
      if (stopped()) return null
      const picture = new page.VideoFrame(paint(n), { timestamp: Math.round(n * 1e6 / fps), duration: Math.round(1e6 / fps) })
      try { encoder.encode(picture, { keyFrame: n % EVERY === 0 }) } finally { picture.close() }
      onProgress((n + 1) / all)
      do await breathe(); while (encoder.encodeQueueSize > 6 && !failed && !stopped())
      if (failed) throw failed
    }
    await encoder.flush()
    if (failed) throw failed
    if (stopped()) return null
    if (!about || samples.length !== all) throw new Error('No film')
    return new Blob([mp4(samples, { w: config.width, h: config.height, fps, config: about, color })], { type })
  } finally { if (encoder.state !== 'closed') encoder.close() }
}
