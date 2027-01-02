// PURE: a picture of the recap as a PNG, for a surface module, which has neither a canvas nor a compressor: it draws by
// handing the app an SVG, and a painted picture goes in it as a PNG. Written for pixel art at 60 pictures a second, two of
// which must fit in the 100,000 characters a module may draw: runs, the row above and what was seen lately are all it
// looks for, and each picture is written in a code made for it, its commonest bytes the shortest.
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0 })
function crc(bytes, from, to) {
  let c = 0xffffffff
  for (let i = from; i < to; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const steps = (count, flat, first) => { const out = []; for (let i = 0, at = first; i < count; i++) { const extra = i < flat * 2 ? 0 : (i >> (flat / 2)) - 1; out.push([at, extra]); at += 1 << extra } return out }
// lengths by fours from 11 up, distances by twos from 5 up
const LENGTHS = [...steps(28, 4, 3), [258, 0]], DISTANCES = steps(30, 2, 1)
const LENGTH_OF = new Uint8Array(259), NEAR = new Uint8Array(257), FAR = new Uint8Array(257)
LENGTHS.forEach(([from], i) => LENGTH_OF.fill(i, from))
LENGTH_OF[258] = 28
const LENGTH_FROM = Int32Array.from(LENGTHS, ([from]) => from), DISTANCE_FROM = Int32Array.from(DISTANCES, ([from]) => from)
DISTANCES.forEach(([from], i) => { if (from <= 256) NEAR.fill(i, from); FAR.fill(i, Math.min(257, Math.ceil((from - 1) / 128))) })

const SHIFT = 15, seen = new Int32Array(1 << SHIFT)
let chain = new Int32Array(0), said = new Int32Array(0), out = new Uint8Array(0)
const ENOUGH = 24 // pixels said at once, past which nothing better is looked for

/**
 * A code for symbols said `counts` times each, none longer than `most` bits: `{ bits, code }`, a symbol's length (0: never
 * said) and its bits, turned round as the format writes them.
 */
function codeFor(counts, most) {
  const bits = new Uint8Array(counts.length), code = new Uint16Array(counts.length), used = []
  counts.forEach((n, i) => { if (n) used.push(i) })
  // a code has two symbols at least
  for (let i = 0; used.length < 2; i++) if (!counts[i]) used.push(i)
  used.sort((a, b) => counts[a] - counts[b])
  // the two rarest become one, over and over: the leaves in order, then what they were joined into, in order too
  const n = used.length, weight = used.map((i) => counts[i]), up = [], deep = new Uint8Array(2 * n - 1), many = new Uint16Array(most + 1)
  for (let leaf = 0, node = n; weight.length < 2 * n - 1;) {
    let sum = 0
    for (let k = 0; k < 2; k++) { const i = leaf < n && (node >= weight.length || weight[leaf] <= weight[node]) ? leaf++ : node++; sum += weight[i]; up[i] = weight.length }
    weight.push(sum)
  }
  let over = -(1 << most)
  for (let i = 2 * n - 3; i >= 0; i--) { deep[i] = deep[up[i]] + 1; if (i < n) { const l = Math.min(deep[i], most); many[l]++; over += 1 << (most - l) } }
  // those too deep come up to `most`, and as many others go down one to make them room
  for (; over > 0; over--) { let l = most - 1; while (!many[l]) l--; many[l]--; many[l + 1] += 2; many[most]-- }
  for (let l = most, i = 0; l > 0; l--) for (let k = many[l]; k > 0; k--) bits[used[i++]] = l
  for (let l = 1, next = 0; l <= most; l++, next <<= 1) for (let i = 0; i < bits.length; i++) if (bits[i] === l) { let r = 0; for (let k = 0; k < l; k++) r |= ((next >> k) & 1) << (l - 1 - k); code[i] = r; next++ }
  return { bits, code }
}
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]
/** Code lengths as the format lists them: [symbol, what follows it, in how many bits], runs said once. */
function listed(all) {
  const out = []
  for (let i = 0; i < all.length;) {
    let run = 1
    while (i + run < all.length && all[i + run] === all[i]) run++
    if (!all[i] && run >= 3) { run = Math.min(run, 138); out.push(run < 11 ? [17, run - 3, 3] : [18, run - 11, 7]) } else {
      out.push([all[i], 0, 0])
      run = Math.min(run - 1, 6)
      if (run >= 3) out.push([16, run - 3, 2])
      run = run >= 3 ? run + 1 : 1
    }
    i += run
  }
  return out
}

/** `w` × `h` pixels (a Uint32Array as a canvas keeps them: red in the low byte), opaque, as the bytes of a PNG. */
export function png(pixels, w, h) {
  // read as signed numbers, which a slow core compares quicker; and never unpacked into bytes, only said as such
  const px = new Int32Array(pixels.buffer, pixels.byteOffset, w * h), length = (w * 3 + 1) * h, most = length + (length >> 3) + 512
  if (said.length < length) { said = new Int32Array(length); chain = new Int32Array(w * h) }
  if (out.length < most) out = new Uint8Array(most)

  // what there is to say: a byte, or (bit 31) a match, its length and its distance as the format splits them
  const often = new Uint32Array(286), far = new Uint32Array(30)
  let count = 0, a = 1, b = 0
  seen.fill(-1)
  for (let y = 0; y < h; y++) {
    const row = y * w, end = row + w
    said[count++] = 0; often[0]++
    // the sum of all bytes, and the sum of its sums, as the format checks them
    b += a
    for (let n = row; n < end; n++) { const c = px[n]; a += c & 255; b += a; a += c >>> 8 & 255; b += a; a += c >>> 16 & 255; b += a }
    a %= 65521; b %= 65521
    for (let n = row; n < end;) {
      const c = px[n], hash = (Math.imul(c, 0x9e3779b1) ^ Math.imul(n + 1 < end ? px[n + 1] : 0, 0x85ebca6b)) >>> (32 - SHIFT)
      let older = seen[hash]
      chain[n] = older
      seen[hash] = n
      // a match stays within its row and within the row it repeats: a row's first byte is not a pixel's
      const room = Math.min(86, end - n)
      let best = 0, back = 0
      if (n > row && px[n - 1] === c) { best = 1; while (best < room && px[n + best] === c) best++; back = 3 }
      if (y && best < room && px[n - w] === c && px[n - w + best] === px[n + best]) {
        let len = 1
        while (len < room && px[n - w + len] === px[n + len]) len++
        if (len > best && (len > 1 || w * 3 + 1 <= 1024)) { best = len; back = w * 3 + 1 }
      }
      // what was seen before those, when they say little
      for (let k = 0; k < 4 && older >= 0 && best < ENOUGH; k++) {
        const from = older
        older = chain[older]
        if (px[from] !== c || (best && px[from + best] !== px[n + best])) continue
        const above = (from / w) | 0, last = Math.min(room, (above + 1) * w - from), d = (n - from) * 3 + y - above
        if (d > 32768) break
        let len = 1
        while (len < last && px[from + len] === px[n + len]) len++
        // a pixel alone costs as much far away as said again
        if (len > best && (len > 1 || d <= 1024)) { best = len; back = d }
      }
      if (!best) {
        const red = c & 255, green = c >>> 8 & 255, blue = c >>> 16 & 255
        said[count] = red; said[count + 1] = green; said[count + 2] = blue
        often[red]++; often[green]++; often[blue]++
        count += 3
        n++
        continue
      }
      const size = best * 3, l = LENGTH_OF[size], d = back <= 256 ? NEAR[back] : FAR[(back - 1) >> 7]
      often[257 + l]++; far[d]++
      said[count++] = 0x80000000 | l | (size - LENGTH_FROM[l]) << 5 | d << 10 | (back - DISTANCE_FROM[d]) << 15
      n += best
    }
  }
  often[256] = 1

  let at = 0, acc = 0, have = 0
  const u32 = (v) => { out[at++] = v >>> 24; out[at++] = (v >>> 16) & 255; out[at++] = (v >>> 8) & 255; out[at++] = v & 255 }
  const put = (value, bits) => { acc |= value << have; have += bits; while (have >= 8) { out[at++] = acc & 255; acc >>>= 8; have -= 8 } }
  const word = (s) => { for (let i = 0; i < s.length; i++) out[at++] = s.charCodeAt(i) }
  const chunk = (name, fill) => { const from = at; at += 4; word(name); fill(); const end = at; at = from; u32(end - from - 8); at = end; u32(crc(out, from + 4, end)) }
  for (const b of [137, 80, 78, 71, 13, 10, 26, 10]) out[at++] = b
  chunk('IHDR', () => { u32(w); u32(h); for (const b of [8, 2, 0, 0, 0]) out[at++] = b })
  chunk('IDAT', () => {
    out[at++] = 0x78; out[at++] = 1
    const lit = codeFor(often, 15), dist = codeFor(far, 15), list = listed([...lit.bits, ...dist.bits]), uses = new Uint32Array(19)
    for (const [i] of list) uses[i]++
    const short = codeFor(uses, 7)
    put(1, 1); put(2, 2); put(286 - 257, 5); put(30 - 1, 5); put(19 - 4, 4)
    for (const i of ORDER) put(short.bits[i], 3)
    for (const [i, more, bits] of list) { put(short.code[i], short.bits[i]); if (bits) put(more, bits) }
    for (let i = 0; i < count; i++) {
      const s = said[i]
      if (s >= 0) { put(lit.code[s], lit.bits[s]); continue }
      const l = s & 31, d = (s >>> 10) & 31
      put(lit.code[257 + l], lit.bits[257 + l]); put((s >>> 5) & 31, LENGTHS[l][1])
      put(dist.code[d], dist.bits[d]); put((s >>> 15) & 0xffff, DISTANCES[d][1])
    }
    put(lit.code[256], lit.bits[256])
    if (have) put(0, 8 - have)
    u32((b << 16 | a) >>> 0)
  })
  chunk('IEND', () => {})
  return out.slice(0, at)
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
