// A card of the Agent Recap, or its whole year, as a film to share: the seconds it lasts, and the file it goes out in. The
// browser compresses the pictures itself (WebCodecs, H.264) and mp4() puts them in the one container every feed takes, a
// sound that is already compressed beside them (soundOf()), so a film is made on this computer and nowhere else. Where a
// browser cannot, filming() says so and the card goes out as a picture.

/** A film's pace, how long a card's lasts and how many of its pixels make one of the art's. */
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

// ---- the sound

const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000], BLOCK = 1024 // samples a packet of AAC holds

/** An AAC file as it is streamed (ADTS) as the packets an MP4 keeps, with what it says of them; null when it is not one. */
export function soundOf(file) {
  const packets = []
  let about = null
  for (let at = 0; at + 7 <= file.length;) {
    if (file[at] !== 255 || (file[at + 1] & 246) !== 240) return null
    const head = file[at + 1] & 1 ? 7 : 9, size = (file[at + 3] & 3) << 11 | file[at + 4] << 3 | file[at + 5] >> 5
    if (size <= head || at + size > file.length) return null
    about ??= { kind: (file[at + 2] >> 6) + 1, rate: file[at + 2] >> 2 & 15, channels: (file[at + 2] & 1) << 2 | file[at + 3] >> 6 }
    packets.push(file.subarray(at + head, at + size))
    at += size
  }
  if (!about || !RATES[about.rate] || !about.channels) return null
  return { packets, rate: RATES[about.rate], channels: about.channels, config: u8(about.kind << 3 | about.rate >> 1, (about.rate & 1) << 7 | about.channels << 3) }
}
// what a player needs to open the packets: a descriptor in a descriptor in a descriptor
const told = (tag, ...parts) => { const body = join(parts); return join([u8(tag, body.length), body]) }
const esds = (config) => box('esds', u32(0), told(3, u8(0, 2, 0), told(4, u8(0x40, 0x15, 0, 0, 0), u32(0, 0), told(5, config)), told(6, u8(2))))

/**
 * An MP4 of H.264 pictures `w` × `h`, `fps` a second: `samples` in the order they came out, each `{ data, key, at }`, `at`
 * the number of the picture it shows. `config` is the encoder's own description of them (an avcC box's content), `color`
 * a VideoColorSpace, `sound` what soundOf() read, cut to the pictures' length. Its index stands ahead of its pictures, and
 * the sound of each second beside that second's, so a feed can play it while it loads.
 */
export function mp4(samples, { w, h, fps, config, color = null, sound = null }) {
  const n = samples.length, step = 1000, scale = fps * step, long = n * step
  // an encoder puts one packet of silence ahead of what it was given, which the edit list skips
  const lasts = sound && Math.round(long / scale * sound.rate), packets = sound ? sound.packets.slice(0, Math.ceil(lasts / BLOCK) + 1) : []
  // a second of pictures, then the packets heard by its end, and so on
  const runs = []
  for (let at = 0, heard = 0; at < n; at += fps) {
    const until = Math.min(n, at + fps), by = until === n ? packets.length : sound ? Math.min(packets.length, Math.ceil(until / fps * sound.rate / BLOCK) + 1) : 0
    runs.push({ pictures: samples.slice(at, until).map((s) => s.data), packets: packets.slice(heard, Math.max(heard, by)) })
    heard = Math.max(heard, by)
  }
  const heavy = (list) => list.reduce((sum, d) => sum + d.length, 0)
  // where each second's pictures and packets are, from the first byte of them all
  const places = { pictures: [], packets: [] }
  let end = 0
  for (const run of runs) for (const kind of ['pictures', 'packets']) if (run[kind].length) { places[kind].push([end, run[kind].length]); end += heavy(run[kind]) }
  // how many samples a chunk holds, told once for all that hold as many
  const chunks = (list) => list.flatMap(([, held], i) => (i && list[i - 1][1] === held ? [] : [i + 1, held, 1]))
  const table = (list, start) => { const held = chunks(list); return [box('stsc', u32(0, held.length / 3, ...held)), box('stco', u32(0, list.length, ...list.map(([at]) => start + at)))] }
  // a picture shown out of the order it is stored in says by how much
  const late = samples.map((s, i) => s.at - i), first = Math.max(0, -Math.min(...late)), moved = late.some(Boolean)
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []))
  const nclx = color && [PRIMARIES[color.primaries], TRANSFER[color.transfer], SPACE[color.matrix]]
  const entry = box('avc1', u32(0), u16(0, 1), u32(0, 0, 0, 0), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff),
    box('avcC', config), ...(nclx?.every(Boolean) ? [box('colr', text('nclx'), u16(...nclx), u8(0))] : []))
  const head = box('ftyp', text('isom'), u32(512), text('isomiso2avc1mp41'))
  const heard = (start) => box('trak',
    box('tkhd', u32(3, 0, 0, 2, 0, long, 0, 0), u16(0, 1, 0x100, 0), MATRIX, u32(0, 0)),
    box('edts', box('elst', u32(0, 1, long, BLOCK), u16(1, 0))),
    box('mdia',
      box('mdhd', u32(0, 0, 0, sound.rate, packets.length * BLOCK), u16(0x55c4, 0)),
      box('hdlr', u32(0, 0), text('soun'), u32(0, 0, 0), text('SoundHandler\0')),
      box('minf', box('smhd', u32(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
        box('stbl',
          box('stsd', u32(0, 1), box('mp4a', u32(0), u16(0, 1), u32(0, 0), u16(sound.channels, 16, 0, 0), u32(sound.rate * 65536), esds(sound.config))),
          box('stts', u32(0, 1, packets.length, BLOCK)),
          box('stsz', u32(0, 0, packets.length, ...packets.map((p) => p.length))),
          ...table(places.packets, start)))))
  const moov = (start) => box('moov',
    box('mvhd', u32(0, 0, 0, scale, long, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, sound ? 3 : 2)),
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
            box('stsz', u32(0, 0, n, ...samples.map((s) => s.data.length))),
            ...table(places.pictures, start))))),
    ...(sound ? [heard(start)] : []))
  const size = head.length + moov(0).length
  return join([head, moov(size + 8), u32(end + 8), text('mdat'), ...runs.flatMap((run) => [...run.pictures, ...run.packets])])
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
 * Films `config`'s pictures: `paint(n)` returns the canvas with picture `n` on it. Resolves to the file, `seconds` long and
 * with its `sound` if it has one, or to null once `stopped()` says nobody waits for it any more. `onProgress` is told how
 * much is done, 0 to 1.
 */
export async function film(config, paint, { seconds = FILM.seconds, sound = null, stopped = () => false, onProgress = () => {}, page = globalThis.window } = {}) {
  const { fps, type } = FILM, all = Math.round(fps * seconds), samples = []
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
    return new Blob([mp4(samples, { w: config.width, h: config.height, fps, config: about, color, sound })], { type })
  } finally { if (encoder.state !== 'closed') encoder.close() }
}
