// PURE: a picture of the recap as a PNG, for a surface module, which has neither a canvas nor a compressor: it draws by
// handing the app an SVG, and a painted picture goes in it as a PNG. Written for pixel art at 12 pictures a second:
// runs, the row above and what was seen lately are all it looks for, in the format's fixed code.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0 })
function crc(bytes, from, to) {
  let c = 0xffffffff
  for (let i = from; i < to; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function adler(bytes) {
  let a = 1, b = 0
  for (let i = 0; i < bytes.length;) {
    for (const end = Math.min(i + 3800, bytes.length); i < end; i++) { a += bytes[i]; b += a }
    a %= 65521; b %= 65521
  }
  return ((b << 16) | a) >>> 0
}

// the format's fixed code, its bits already turned round: a byte or a length, then a distance
const turn = (code, bits) => { let r = 0; for (let i = 0; i < bits; i++) r |= ((code >> i) & 1) << (bits - 1 - i); return r }
const LIT = new Uint16Array(288), LIT_BITS = new Uint8Array(288)
for (let i = 0; i < 288; i++) {
  const [code, bits] = i < 144 ? [48 + i, 8] : i < 256 ? [400 + i - 144, 9] : i < 280 ? [i - 256, 7] : [192 + i - 280, 8]
  LIT[i] = turn(code, bits); LIT_BITS[i] = bits
}
const steps = (count, flat, first) => { const out = []; for (let i = 0, at = first; i < count; i++) { const extra = i < flat * 2 ? 0 : (i >> (flat / 2)) - 1; out.push([at, extra]); at += 1 << extra } return out }
// lengths by fours from 11 up, distances by twos from 5 up
const LENGTHS = [...steps(28, 4, 3), [258, 0]], DISTANCES = steps(30, 2, 1)
const LENGTH_OF = new Uint8Array(259), NEAR = new Uint8Array(257), FAR = new Uint8Array(257)
LENGTHS.forEach(([from], i) => LENGTH_OF.fill(i, from))
LENGTH_OF[258] = 28
DISTANCES.forEach(([from], i) => { if (from <= 256) NEAR.fill(i, from); FAR.fill(i, Math.min(257, Math.ceil((from - 1) / 128))) })

const SHIFT = 15, seen = new Int32Array(1 << SHIFT)

/** `w` × `h` pixels (a Uint32Array as a canvas keeps them: red in the low byte), opaque, as the bytes of a PNG. */
export function png(px, w, h) {
  const stride = w * 3 + 1, raw = new Uint8Array(stride * h), out = new Uint8Array(raw.length + (raw.length >> 3) + 128)
  for (let y = 0, i = 0, n = 0; y < h; y++) { i++; for (let x = 0; x < w; x++, n++) { const c = px[n]; raw[i++] = c & 255; raw[i++] = (c >> 8) & 255; raw[i++] = (c >> 16) & 255 } }
  let at = 0, acc = 0, have = 0
  const u32 = (v) => { out[at++] = v >>> 24; out[at++] = (v >>> 16) & 255; out[at++] = (v >>> 8) & 255; out[at++] = v & 255 }
  const put = (value, bits) => { acc |= value << have; have += bits; while (have >= 8) { out[at++] = acc & 255; acc >>>= 8; have -= 8 } }
  const word = (s) => { for (let i = 0; i < s.length; i++) out[at++] = s.charCodeAt(i) }
  const chunk = (name, fill) => { const from = at; at += 4; word(name); fill(); const end = at; at = from; u32(end - from - 8); at = end; u32(crc(out, from + 4, end)) }
  for (const b of [137, 80, 78, 71, 13, 10, 26, 10]) out[at++] = b
  chunk('IHDR', () => { u32(w); u32(h); for (const b of [8, 2, 0, 0, 0]) out[at++] = b })
  chunk('IDAT', () => {
    out[at++] = 0x78; out[at++] = 1
    put(1, 1); put(1, 2)
    seen.fill(-1)
    for (let y = 0; y < h; y++) {
      const row = y * w
      put(LIT[0], LIT_BITS[0])
      for (let x = 0; x < w;) {
        const n = row + x, c = px[n], hash = (Math.imul(c, 0x9e3779b1) ^ Math.imul(x + 1 < w ? px[n + 1] : 0, 0x85ebca6b)) >>> (32 - SHIFT), last = seen[hash]
        // a match stays within its row and within the row it repeats: a row's first byte is not a pixel's
        let best = 0, back = 0
        for (let k = 0; k < 3; k++) {
          const from = k === 0 ? n - 1 : k === 1 ? n - w : last
          if (from < 0 || (k === 0 && !x) || px[from] !== c) continue
          const fx = from % w, most = Math.min(86, w - x, k ? w - fx : 86), d = (n - from) * 3 + y - (from - fx) / w
          if (d > 32768) continue
          let len = 1
          while (len < most && px[from + len] === px[n + len]) len++
          // a pixel alone costs as much far away as said again
          if (len > best && (len > 1 || d <= 1024)) { best = len; back = d }
        }
        seen[hash] = n
        if (!best) {
          const i = n * 3 + y + 1
          put(LIT[raw[i]], LIT_BITS[raw[i]]); put(LIT[raw[i + 1]], LIT_BITS[raw[i + 1]]); put(LIT[raw[i + 2]], LIT_BITS[raw[i + 2]])
          x++
          continue
        }
        const size = best * 3, l = LENGTH_OF[size], d = back <= 256 ? NEAR[back] : FAR[(back - 1) >> 7]
        put(LIT[257 + l], LIT_BITS[257 + l]); put(size - LENGTHS[l][0], LENGTHS[l][1])
        put(turn(d, 5), 5); put(back - DISTANCES[d][0], DISTANCES[d][1])
        x += best
      }
    }
    put(LIT[256], LIT_BITS[256])
    if (have) put(0, 8 - have)
    u32(adler(raw))
  })
  chunk('IEND', () => {})
  return out.subarray(0, at)
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const PAIRS = Array.from({ length: 4096 }, (_, n) => B64[n >> 6] + B64[n & 63])
/** Bytes as base64. */
export function base64(bytes) {
  let out = ''
  const whole = bytes.length - bytes.length % 3
  for (let i = 0; i < whole; i += 3) { const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]; out += PAIRS[n >> 12] + PAIRS[n & 4095] }
  const left = bytes.length - whole
  if (left === 1) out += PAIRS[bytes[whole] << 4] + '=='
  if (left === 2) { const n = (bytes[whole] << 10) | (bytes[whole + 1] << 2); out += PAIRS[n >> 6] + B64[n & 63] + '=' }
  return out
}
