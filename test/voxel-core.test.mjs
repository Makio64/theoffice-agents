import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  OVOX_MAGIC, OVOX_VERSION, BOX_STRIDE_BYTES, FLAG_CAST, FLAG_UNLIT,
  packBoxAt, packBoxes, encodeOvox, decodeOvox,
  mat4Identity, mat4Multiply, mat4PerspectiveZO, mat4OrthoZO, mat4LookAt,
} from '../site/voxel/voxel-core.js'

test('packBoxes encodes axis-aligned boxes into 16 B/box with exact sub-pixel precision', () => {
  const packed = packBoxes([
    { x: -120.5, y: 12.25, w: 26, h: 4.5, z: 26.0625, t: 9.5, c: 0xd77757, cast: true },
    { x: 544, y: 0, w: 1944, h: 0.25, z: -120, t: 0.25, c: 0xffcf2e, cast: false },
  ], FLAG_UNLIT)
  assert.equal(packed.byteLength, 2 * BOX_STRIDE_BYTES)
  // Unpack word 0..3 matching WGSL shader math
  const signExt16 = v => (v << 16) >> 16
  assert.equal(signExt16(packed[0] & 0xffff) / 16, -120.5)
  assert.equal(signExt16(packed[0] >>> 16) / 16, 12.25)
  assert.equal((packed[1] & 0xffff) / 16, 26)
  assert.equal((packed[1] >>> 16) / 16, 4.5)
  assert.equal(signExt16(packed[2] & 0xffff) / 32, 26.0625)
  assert.equal((packed[2] >>> 16) / 32, 9.5)
  assert.equal(packed[3] & 0xffffff, 0xd77757)
  assert.equal(packed[3] >>> 24, FLAG_CAST | FLAG_UNLIT)
  // Second box bounds check (city full width 1944 px, z=-120)
  assert.equal((packed[5] & 0xffff) / 16, 1944)
  assert.equal(signExt16(packed[6] & 0xffff) / 32, -120)
  assert.equal(packed[7] >>> 24, FLAG_UNLIT)
  // Clamp extreme out-of-range coordinates safely without wrapping
  const ext = new Uint32Array(4)
  packBoxAt(ext, 0, -99999, 99999, 99999, -5, -99999, -1, 0x123456, 0)
  assert.equal(signExt16(ext[0] & 0xffff), -32768)
  assert.equal(signExt16(ext[0] >>> 16), 32767)
  assert.equal(ext[1] & 0xffff, 65535)
  assert.equal(ext[1] >>> 16, 0)
})

test('OVOX v1 round-trips boxes and sky pixels with header validation', () => {
  const sky = { width: 2, height: 1, data: new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]) }
  const buf = encodeOvox({
    width: 544, height: 537, footY: 300,
    boxes: [{ x: 1, y: 2, w: 3, h: 4, z: 14, t: 7, c: 0xabcdef, cast: true }],
    sky,
  })
  const hdr = new Uint32Array(buf, 0, 8)
  assert.equal(hdr[0], OVOX_MAGIC)
  assert.equal(hdr[1], OVOX_VERSION)
  const decoded = decodeOvox(buf)
  assert.equal(decoded.width, 544)
  assert.equal(decoded.height, 537)
  assert.equal(decoded.footY, 300)
  assert.equal(decoded.boxCount, 1)
  assert.deepEqual([...decoded.sky.data], [...sky.data])
  assert.throws(() => decodeOvox(new ArrayBuffer(8)), /Invalid OVOX/)
  const bad = buf.slice(0)
  new Uint32Array(bad, 0, 1)[0] = 0
  assert.throws(() => decodeOvox(bad), /Unsupported OVOX/)
  assert.throws(() => decodeOvox(buf.slice(0, 40)), /Truncated OVOX/)
})

test('column-major mat4 helpers match WebGPU [0,1] clip-space conventions', () => {
  const id = mat4Identity(new Float32Array(16))
  const persp = mat4PerspectiveZO(new Float32Array(16), Math.PI / 2, 16 / 9, 10, 100)
  const view = mat4LookAt(new Float32Array(16), 0, 0, 50, 0, 0, 0)
  const vp = mat4Multiply(new Float32Array(16), persp, view)
  assert.equal(mat4Multiply(new Float32Array(16), id, view)[14], -50)
  // Point at near plane (z = 40 in world -> z = -10 in view) maps to NDC z = 0
  const nearW = vp[11] * 40 + vp[15]
  const nearZ = (vp[10] * 40 + vp[14]) / nearW
  assert.ok(Math.abs(nearZ) < 1e-5, `nearZ=${nearZ}`)
  // Point at far plane (z = -50 in world -> z = -100 in view) maps to NDC z = 1
  const farW = vp[11] * -50 + vp[15]
  const farZ = (vp[10] * -50 + vp[14]) / farW
  assert.ok(Math.abs(farZ - 1) < 1e-5, `farZ=${farZ}`)
  const ortho = mat4OrthoZO(new Float32Array(16), -100, 100, -50, 50, 10, 110)
  assert.ok(Math.abs(ortho[10] * -10 + ortho[14]) < 1e-5)
  assert.ok(Math.abs(ortho[10] * -110 + ortho[14] - 1) < 1e-5)
})

test('voxel-core.js stays completely DOM-free for QuickJS-NG / ultra-pure hosts', async () => {
  const fs = await import('node:fs')
  const src = fs.readFileSync(new URL('../site/voxel/voxel-core.js', import.meta.url), 'utf8')
  for (const forbidden of ['document.', 'window.', 'HTMLElement', 'ResizeObserver', 'localStorage', "from 'three"]) {
    assert.ok(!src.includes(forbidden), `voxel-core.js must not reference ${forbidden}`)
  }
})

test('exportOvoxScene packs the real 30k+ voxel office diorama with casters partitioned first', async () => {
  const { exportOvoxScene } = await import('../site/voxel/export-ovox.mjs')
  const { buildSample } = await import('../site/voxel/sample.mjs')
  const sample = buildSample('live')
  const { buffer, meta } = exportOvoxScene({ svg: sample.drawing.night, night: true })
  const decoded = decodeOvox(buffer)
  assert.ok(decoded.boxCount > 25000, `expected >25k voxels, got ${decoded.boxCount}`)
  assert.ok(meta.castCount > 3000 && meta.castCount < decoded.boxCount)
  assert.equal(decoded.sky.width, 272)
  assert.equal(decoded.sky.height, 160)
  // Every box in [0..castCount) has FLAG_CAST set; none after castCount do.
  for (let i = 0; i < meta.castCount; i++) assert.ok((decoded.boxes[i * 4 + 3] >>> 24) & FLAG_CAST, `box ${i} should cast`)
  for (let i = meta.castCount; i < decoded.boxCount; i++) assert.equal((decoded.boxes[i * 4 + 3] >>> 24) & FLAG_CAST, 0, `box ${i} should not cast`)
})
