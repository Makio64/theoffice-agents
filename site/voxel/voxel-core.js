/**
 * Zero-dependency, DOM-free WebGPU voxel renderer shared by the browser scene
 * (site/voxel/scene.js) and native QuickJS-NG + wgpu hosts (office-pure).
 *
 * Uses only `navigator.gpu` (or an injected GPUDevice/GPUCanvasContext) and
 * typed arrays. Zero imports, zero DOM references, zero per-frame allocations.
 *
 * Packed box format (`OVOX` v1): 16 bytes per axis-aligned box:
 *   u32[0] = i16(round(x * 16)) | (i16(round(y * 16)) << 16)
 *   u32[1] = u16(round(w * 16)) | (u16(round(h * 16)) << 16)
 *   u32[2] = i16(round(z * 32)) | (u16(round(t * 32)) << 16)
 *   u32[3] = (rgb & 0xffffff) | ((flags & 0xff) << 24)
 *     flags: bit 0 = castShadow, bit 1 = unlit
 *
 * Vertex pulling draws only the 3 camera-facing faces per box (18 verts, no
 * vertex or index buffers), cutting vertex/triangle work in half vs 6-face cubes
 * and cutting instance memory from 76 B/voxel (Three.js mat4+vec3) to 16 B/voxel.
 */

export const OVOX_MAGIC = 0x584f564f // 'OVOX' LE
export const OVOX_VERSION = 1
export const BOX_STRIDE_U32 = 4
export const BOX_STRIDE_BYTES = 16
export const FLAG_CAST = 1
export const FLAG_UNLIT = 2
export const QUAD_STRIDE_F32 = 10 // x, y, z, w, h, u0, v0, u1, v1, alpha
export const QUAD_STRIDE_BYTES = 40

const clampI16 = v => (v < -32768 ? -32768 : v > 32767 ? 32767 : v | 0)
const clampU16 = v => (v < 0 ? 0 : v > 65535 ? 65535 : v | 0)

/** Pack one box descriptor `{ x, y, w, h, z, t, c }` into `u32` at word offset `off`. */
export function packBoxAt(u32, off, x, y, w, h, z, t, c, flags = 0) {
  const xq = clampI16(Math.round(x * 16)) & 0xffff
  const yq = clampI16(Math.round(y * 16)) & 0xffff
  const wq = clampU16(Math.round(w * 16))
  const hq = clampU16(Math.round(h * 16))
  const zq = clampI16(Math.round(z * 32)) & 0xffff
  const tq = clampU16(Math.round(t * 32))
  u32[off] = xq | (yq << 16)
  u32[off + 1] = wq | (hq << 16)
  u32[off + 2] = zq | (tq << 16)
  u32[off + 3] = (c & 0xffffff) | ((flags & 0xff) << 24)
}

/** Pack an array of box objects into a tight 16 B/box Uint32Array. */
export function packBoxes(list, defaultFlags = 0) {
  const u32 = new Uint32Array(list.length * BOX_STRIDE_U32)
  for (let i = 0; i < list.length; i++) {
    const b = list[i]
    const f = (b.cast ? FLAG_CAST : 0) | defaultFlags
    packBoxAt(u32, i * 4, b.x, b.y, b.w, b.h, b.z, b.t, b.c, f)
  }
  return u32
}

/**
 * Encode packed static boxes into a standalone `OVOX` v1 binary buffer suitable
 * for shipping to native `office-pure` hosts or loading via `fetch()`.
 */
export function encodeOvox({ width = 544, height = 380, footY = 300, boxes, sky = null }) {
  const boxData = boxes instanceof Uint32Array ? boxes : packBoxes(boxes)
  const boxCount = boxData.length >>> 2
  const headerBytes = 32
  const skyW = sky?.width ?? 0
  const skyH = sky?.height ?? 0
  const skyBytes = sky?.data ? sky.data.byteLength : 0
  const out = new ArrayBuffer(headerBytes + boxData.byteLength + skyBytes)
  const hdr = new Uint32Array(out, 0, 8)
  hdr[0] = OVOX_MAGIC
  hdr[1] = OVOX_VERSION
  hdr[2] = width | 0
  hdr[3] = height | 0
  hdr[4] = footY | 0
  hdr[5] = boxCount
  hdr[6] = skyW | (skyH << 16)
  hdr[7] = skyBytes
  new Uint32Array(out, headerBytes, boxData.length).set(boxData)
  if (skyBytes) new Uint8Array(out, headerBytes + boxData.byteLength, skyBytes).set(new Uint8Array(sky.data.buffer ?? sky.data, sky.data.byteOffset ?? 0, skyBytes))
  return out
}

/** Decode an `OVOX` v1 ArrayBuffer into typed-array views without copying box data. */
export function decodeOvox(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 32) throw new Error('Invalid OVOX buffer')
  const hdr = new Uint32Array(buffer, 0, 8)
  if (hdr[0] !== OVOX_MAGIC || hdr[1] !== OVOX_VERSION) throw new Error('Unsupported OVOX header')
  const boxCount = hdr[5]
  const boxBytes = boxCount * BOX_STRIDE_BYTES
  const skyBytes = hdr[7]
  if (32 + boxBytes + skyBytes > buffer.byteLength) throw new Error('Truncated OVOX payload')
  const boxes = new Uint32Array(buffer, 32, boxCount * BOX_STRIDE_U32)
  const skyW = hdr[6] & 0xffff, skyH = hdr[6] >>> 16
  const sky = skyBytes ? { width: skyW, height: skyH, data: new Uint8Array(buffer, 32 + boxBytes, skyBytes) } : null
  return { width: hdr[2], height: hdr[3], footY: hdr[4], boxCount, boxes, sky }
}

/** Fetch and decode an `OVOX` binary asset using standard `fetch()`. */
export async function loadOvox(url, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl(url)
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`)
  return decodeOvox(await res.arrayBuffer())
}

// Column-major 4x4 matrix math (zero allocations).
export function mat4Identity(out) {
  out.fill(0)
  out[0] = out[5] = out[10] = out[15] = 1
  return out
}

export function mat4Multiply(out, a, b) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3]
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7]
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11]
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15]
  for (let i = 0; i < 4; i++) {
    const o = i * 4
    const b0 = b[o], b1 = b[o + 1], b2 = b[o + 2], b3 = b[o + 3]
    out[o] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3
    out[o + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3
    out[o + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3
    out[o + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3
  }
  return out
}

/** WebGPU clip-space perspective (z in [0, 1]). */
export function mat4PerspectiveZO(out, fovyRad, aspect, near, far) {
  const f = 1 / Math.tan(fovyRad / 2)
  const nf = 1 / (near - far)
  out.fill(0)
  out[0] = f / aspect
  out[5] = f
  out[10] = far * nf
  out[11] = -1
  out[14] = far * near * nf
  return out
}

/** WebGPU clip-space orthographic (z in [0, 1]). */
export function mat4OrthoZO(out, left, right, bottom, top, near, far) {
  const lr = 1 / (left - right)
  const bt = 1 / (bottom - top)
  const nf = 1 / (near - far)
  out.fill(0)
  out[0] = -2 * lr
  out[5] = -2 * bt
  out[10] = nf
  out[12] = (left + right) * lr
  out[13] = (top + bottom) * bt
  out[14] = near * nf
  out[15] = 1
  return out
}

export function mat4LookAt(out, ex, ey, ez, tx, ty, tz, ux = 0, uy = 1, uz = 0) {
  let zx = ex - tx, zy = ey - ty, zz = ez - tz
  let len = Math.hypot(zx, zy, zz) || 1
  zx /= len; zy /= len; zz /= len
  let xx = uy * zz - uz * zy, xy = uz * zx - ux * zz, xz = ux * zy - uy * zx
  len = Math.hypot(xx, xy, xz) || 1
  xx /= len; xy /= len; xz /= len
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0
  out[12] = -(xx * ex + xy * ey + xz * ez)
  out[13] = -(yx * ex + yy * ey + yz * ez)
  out[14] = -(zx * ex + zy * ey + zz * ez)
  out[15] = 1
  return out
}

const WGSL_UNIFORMS = /* wgsl */ `
struct Uniforms {
  viewProj: mat4x4f,
  lightVP: mat4x4f,
  camPos: vec4f,      // xyz = eye, w = middleX
  lightDir: vec4f,    // xyz = normalized dir to light, w = shadowBias
  shadowParams: vec4f // x = 1/mapSize, y = shadowEnabled (0/1), z = screenW, w = screenH
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct Box {
  xy: u32,
  wh: u32,
  zt: u32,
  cf: u32,
};

fn signExt16(v: u32) -> f32 {
  let s = i32(v << 16u) >> 16;
  return f32(s);
}

struct UnpackedBox {
  p0: vec3f, // min x, min y (world Y-up), min z (back)
  p1: vec3f, // max x, max y, max z (front)
  color: vec3f, // linear RGB
  flags: u32,
};

fn srgbToLinear(c: vec3f) -> vec3f {
  let lo = c / 12.92;
  let hi = pow((c + 0.055) / 1.055, vec3f(2.4));
  return select(hi, lo, c <= vec3f(0.04045));
}

fn linearToSrgb(c: vec3f) -> vec3f {
  let cl = clamp(c, vec3f(0.0), vec3f(1.0));
  let lo = cl * 12.92;
  let hi = 1.055 * pow(cl, vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, cl <= vec3f(0.0031308));
}

fn unpackBox(b: Box) -> UnpackedBox {
  let ax = signExt16(b.xy & 0xffffu) * 0.0625;
  let ay = signExt16(b.xy >> 16u) * 0.0625;
  let aw = f32(b.wh & 0xffffu) * 0.0625;
  let ah = f32(b.wh >> 16u) * 0.0625;
  let az = signExt16(b.zt & 0xffffu) * 0.03125;
  let at = f32(b.zt >> 16u) * 0.03125;
  let rgb = vec3f(
    f32((b.cf >> 16u) & 0xffu) / 255.0,
    f32((b.cf >> 8u) & 0xffu) / 255.0,
    f32(b.cf & 0xffu) / 255.0,
  );
  return UnpackedBox(
    vec3f(ax, -(ay + ah), az - at),
    vec3f(ax + aw, -ay, az),
    srgbToLinear(rgb),
    b.cf >> 24u,
  );
}

// 6 vertices of a unit quad (2 triangles).
const QUAD_UV = array<vec2f, 6>(
  vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
  vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0),
);
`

const WGSL_COMMON = WGSL_UNIFORMS + /* wgsl */ `
@group(0) @binding(1) var skyTex: texture_2d<f32>;
@group(0) @binding(2) var skySamp: sampler;
@group(0) @binding(3) var shadowTex: texture_depth_2d;
@group(0) @binding(4) var shadowSamp: sampler_comparison;
`

const WGSL_SHADOW = WGSL_UNIFORMS + /* wgsl */ `
@group(1) @binding(0) var<storage, read> boxes: array<Box>;

fn faceCorner(b: UnpackedBox, face: u32, q: vec2f, eye: vec3f) -> vec4f {
  let c = (b.p0 + b.p1) * 0.5;
  if (face == 0u) {
    let sx = select(0.0, 1.0, eye.x >= c.x);
    let x = mix(b.p0.x, b.p1.x, sx);
    return vec4f(x, mix(b.p0.y, b.p1.y, q.y), mix(b.p0.z, b.p1.z, q.x), select(-1.0, 1.0, sx > 0.5));
  } else if (face == 1u) {
    let sy = select(0.0, 1.0, eye.y >= c.y);
    let y = mix(b.p0.y, b.p1.y, sy);
    return vec4f(mix(b.p0.x, b.p1.x, q.x), y, mix(b.p0.z, b.p1.z, q.y), select(-1.0, 1.0, sy > 0.5));
  } else {
    let sz = select(0.0, 1.0, eye.z >= c.z);
    let z = mix(b.p0.z, b.p1.z, sz);
    return vec4f(mix(b.p0.x, b.p1.x, q.x), mix(b.p0.y, b.p1.y, q.y), z, select(-1.0, 1.0, sz > 0.5));
  }
}

@vertex fn vs_shadow(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
  let b = unpackBox(boxes[ii]);
  if ((b.flags & 1u) == 0u) { return vec4f(2.0, 2.0, 2.0, 1.0); }
  let face = vi / 6u;
  let q = QUAD_UV[vi % 6u];
  let wp = faceCorner(b, face, q, u.lightDir.xyz * 10000.0 + (b.p0 + b.p1) * 0.5).xyz;
  return u.lightVP * vec4f(wp, 1.0);
}
`

const WGSL_SKY = WGSL_COMMON + /* wgsl */ `
struct SkyOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};
@vertex fn vs_sky(@builtin(vertex_index) vi: u32) -> SkyOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let xy = p[vi];
  return SkyOut(vec4f(xy, 0.999999, 1.0), vec2f(xy.x * 0.5 + 0.5, 0.5 - xy.y * 0.5));
}
@fragment fn fs_sky(in: SkyOut) -> @location(0) vec4f {
  let c = textureSampleLevel(skyTex, skySamp, in.uv, 0.0);
  return vec4f(c.rgb, 1.0);
}
`

const WGSL_BOX = WGSL_COMMON + /* wgsl */ `
@group(1) @binding(0) var<storage, read> boxes: array<Box>;

struct BoxOut {
  @builtin(position) pos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  @location(3) @interpolate(flat) flags: u32,
};

fn faceCorner(b: UnpackedBox, face: u32, q: vec2f, eye: vec3f) -> vec4f {
  let c = (b.p0 + b.p1) * 0.5;
  if (face == 0u) {
    let sx = select(0.0, 1.0, eye.x >= c.x);
    let x = mix(b.p0.x, b.p1.x, sx);
    return vec4f(x, mix(b.p0.y, b.p1.y, q.y), mix(b.p0.z, b.p1.z, q.x), select(-1.0, 1.0, sx > 0.5));
  } else if (face == 1u) {
    let sy = select(0.0, 1.0, eye.y >= c.y);
    let y = mix(b.p0.y, b.p1.y, sy);
    return vec4f(mix(b.p0.x, b.p1.x, q.x), y, mix(b.p0.z, b.p1.z, q.y), select(-1.0, 1.0, sy > 0.5));
  } else {
    let sz = select(0.0, 1.0, eye.z >= c.z);
    let z = mix(b.p0.z, b.p1.z, sz);
    return vec4f(mix(b.p0.x, b.p1.x, q.x), mix(b.p0.y, b.p1.y, q.y), z, select(-1.0, 1.0, sz > 0.5));
  }
}

@vertex fn vs_box(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> BoxOut {
  let b = unpackBox(boxes[ii]);
  let face = vi / 6u;
  let q = QUAD_UV[vi % 6u];
  let res = faceCorner(b, face, q, u.camPos.xyz);
  let wp = res.xyz;
  var n = vec3f(0.0);
  if (face == 0u) { n.x = res.w; }
  else if (face == 1u) { n.y = res.w; }
  else { n.z = res.w; }
  return BoxOut(u.viewProj * vec4f(wp, 1.0), wp, n, b.color, b.flags);
}

@fragment fn fs_box(in: BoxOut) -> @location(0) vec4f {
  if ((in.flags & 2u) != 0u) {
    return vec4f(linearToSrgb(in.color), 1.0);
  }
  // Exact paint-first lighting matching Three.js HemisphereLight(0.93*pi, #fff, #b8b8b8) + DirectionalLight(0.233*pi)
  let hemiT = in.normal.y * 0.5 + 0.5;
  let groundLin = vec3f(0.47932);
  let hemi = mix(groundLin, vec3f(1.0), hemiT) * 0.93;
  let ndl = max(0.0, dot(in.normal, u.lightDir.xyz));
  var shade = 1.0;
  if (u.shadowParams.y > 0.5 && ndl > 0.0) {
    let normalOff = in.worldPos + in.normal * 0.35;
    let lp = u.lightVP * vec4f(normalOff, 1.0);
    let sc = lp.xyz / lp.w;
    let uv = vec2f(sc.x * 0.5 + 0.5, 0.5 - sc.y * 0.5);
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0 && sc.z >= 0.0 && sc.z <= 1.0) {
      let d = sc.z + u.lightDir.w;
      let t = u.shadowParams.x * 0.75;
      shade = 0.25 * (
        textureSampleCompareLevel(shadowTex, shadowSamp, uv + vec2f(-t, -t), d) +
        textureSampleCompareLevel(shadowTex, shadowSamp, uv + vec2f( t, -t), d) +
        textureSampleCompareLevel(shadowTex, shadowSamp, uv + vec2f(-t,  t), d) +
        textureSampleCompareLevel(shadowTex, shadowSamp, uv + vec2f( t,  t), d)
      );
    }
  }
  let litLin = in.color * (hemi + vec3f(ndl * 0.233 * shade));
  let litSrgb = linearToSrgb(litLin * 1.12);
  let behind = smoothstep(20.0, 230.0, -in.worldPos.z) * 0.8;
  let aside = smoothstep(480.0, 980.0, abs(in.worldPos.x - u.camPos.w));
  let fogF = max(behind, aside);
  if (fogF > 0.001) {
    let suv = vec2f(in.pos.x / u.shadowParams.z, in.pos.y / u.shadowParams.w);
    let sky = textureSampleLevel(skyTex, skySamp, suv, 0.0).rgb;
    return vec4f(mix(litSrgb, sky, fogF), 1.0);
  }
  return vec4f(litSrgb, 1.0);
}
`

const WGSL_QUAD = WGSL_COMMON + /* wgsl */ `
struct Quad {
  x: f32, y: f32, z: f32, w: f32, h: f32,
  u0: f32, v0: f32, u1: f32, v1: f32, alpha: f32,
};
@group(1) @binding(0) var<storage, read> quads: array<Quad>;
@group(1) @binding(1) var atlasTex: texture_2d<f32>;
@group(1) @binding(2) var atlasSamp: sampler;

struct QOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
};

@vertex fn vs_quad(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> QOut {
  let q = quads[ii];
  let c = QUAD_UV[vi];
  let wx = q.x + c.x * q.w;
  let wy = q.y - c.y * q.h;
  let wp = vec3f(wx, wy, q.z);
  let uv = vec2f(mix(q.u0, q.u1, c.x), mix(q.v0, q.v1, c.y));
  return QOut(u.viewProj * vec4f(wp, 1.0), uv, q.alpha);
}

@fragment fn fs_quad(in: QOut) -> @location(0) vec4f {
  let t = textureSample(atlasTex, atlasSamp, in.uv);
  let a = t.a * in.alpha;
  if (a < 0.004) { discard; }
  return vec4f(t.rgb, a);
}
`

function createMipCanvas(rgba, w, h) {
  // Returns array of { data, w, h } downsampled 2x box filter for crisp minified labels.
  const levels = [{ data: rgba, w, h }]
  let cw = w, ch = h, cur = rgba
  while (cw > 1 || ch > 1) {
    const nw = Math.max(1, cw >> 1), nh = Math.max(1, ch >> 1)
    const next = new Uint8Array(nw * nh * 4)
    for (let y = 0; y < nh; y++) {
      const sy0 = Math.min(ch - 1, y * 2), sy1 = Math.min(ch - 1, sy0 + 1)
      for (let x = 0; x < nw; x++) {
        const sx0 = Math.min(cw - 1, x * 2), sx1 = Math.min(cw - 1, sx0 + 1)
        const i0 = (sy0 * cw + sx0) * 4, i1 = (sy0 * cw + sx1) * 4
        const i2 = (sy1 * cw + sx0) * 4, i3 = (sy1 * cw + sx1) * 4
        const a0 = cur[i0 + 3], a1 = cur[i1 + 3], a2 = cur[i2 + 3], a3 = cur[i3 + 3]
        const aSum = a0 + a1 + a2 + a3
        const dst = (y * nw + x) * 4
        if (aSum > 0) {
          next[dst] = (cur[i0] * a0 + cur[i1] * a1 + cur[i2] * a2 + cur[i3] * a3) / aSum
          next[dst + 1] = (cur[i0 + 1] * a0 + cur[i1 + 1] * a1 + cur[i2 + 1] * a2 + cur[i3 + 1] * a3) / aSum
          next[dst + 2] = (cur[i0 + 2] * a0 + cur[i1 + 2] * a1 + cur[i2 + 2] * a2 + cur[i3 + 2] * a3) / aSum
          next[dst + 3] = aSum >> 2
        }
      }
    }
    levels.push({ data: next, w: nw, h: nh })
    cur = next; cw = nw; ch = nh
  }
  return levels
}

/**
 * Create a pure WebGPU voxel renderer over an existing `GPUDevice` and
 * `GPUCanvasContext`. Returns null-safe methods with zero DOM coupling.
 */
export function createVoxelRenderer({
  device,
  context,
  format = 'bgra8unorm',
  width = 1,
  height = 1,
  sampleCount = 1,
  shadowSize = 1024,
  shadows = true,
  depthFormat = 'depth24plus',
}) {
  const GPUBuf = globalThis.GPUBufferUsage
  const GPUTex = globalThis.GPUTextureUsage
  let bufW = Math.max(1, width | 0), bufH = Math.max(1, height | 0)
  const sc = sampleCount === 4 ? 4 : 1
  const useShadows = Boolean(shadows && shadowSize > 0)
  const smSize = useShadows ? shadowSize : 4
  const dFmt = depthFormat === 'depth16unorm' ? 'depth16unorm' : 'depth24plus'

  context.configure({ device, format, alphaMode: 'premultiplied' })

  const uniformBuf = device.createBuffer({ size: 192, usage: GPUBuf.UNIFORM | GPUBuf.COPY_DST })
  const uniformData = new Float32Array(48)
  const shadowTex = device.createTexture({
    size: [smSize, smSize, 1],
    format: 'depth16unorm',
    usage: GPUTex.RENDER_ATTACHMENT | GPUTex.TEXTURE_BINDING,
  })
  const shadowView = shadowTex.createView()
  const shadowSamp = device.createSampler({ compare: 'less-equal', magFilter: 'linear', minFilter: 'linear' })
  const skySamp = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' })
  const atlasLinSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' })
  const atlasNearSamp = device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' })

  let skyTex = device.createTexture({ size: [2, 2, 1], format: 'rgba8unorm', usage: GPUTex.TEXTURE_BINDING | GPUTex.COPY_DST })
  let skyView = skyTex.createView()
  let skyW = 2, skyH = 2

  let depthTex = null, depthView = null, msaaTex = null, msaaView = null
  function ensureTargets(w, h) {
    if (depthTex && w === bufW && h === bufH) return
    bufW = Math.max(1, w | 0); bufH = Math.max(1, h | 0)
    depthTex?.destroy()
    msaaTex?.destroy()
    depthTex = device.createTexture({
      size: [bufW, bufH, 1],
      format: dFmt,
      sampleCount: sc,
      usage: GPUTex.RENDER_ATTACHMENT,
    })
    depthView = depthTex.createView()
    if (sc > 1) {
      msaaTex = device.createTexture({
        size: [bufW, bufH, 1],
        format,
        sampleCount: sc,
        usage: GPUTex.RENDER_ATTACHMENT,
      })
      msaaView = msaaTex.createView()
    } else { msaaTex = null; msaaView = null }
  }
  ensureTargets(bufW, bufH)

  const gShadowLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
  })
  const gShadow = device.createBindGroup({
    layout: gShadowLayout,
    entries: [{ binding: 0, resource: { buffer: uniformBuf } }],
  })
  const g0Layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
      { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
    ],
  })
  const boxLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } }],
  })
  const quadLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    ],
  })

  let g0 = null
  const rebuildG0 = () => {
    g0 = device.createBindGroup({
      layout: g0Layout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: skyView },
        { binding: 2, resource: skySamp },
        { binding: 3, resource: shadowView },
        { binding: 4, resource: shadowSamp },
      ],
    })
  }
  rebuildG0()

  const shadowMod = device.createShaderModule({ code: WGSL_SHADOW })
  const skyMod = device.createShaderModule({ code: WGSL_SKY })
  const boxMod = device.createShaderModule({ code: WGSL_BOX })
  const quadMod = device.createShaderModule({ code: WGSL_QUAD })

  const skyPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [g0Layout] }),
    vertex: { module: skyMod, entryPoint: 'vs_sky' },
    fragment: { module: skyMod, entryPoint: 'fs_sky', targets: [{ format }] },
    depthStencil: { format: dFmt, depthWriteEnabled: false, depthCompare: 'always' },
    multisample: { count: sc },
  })
  const shadowPipe = useShadows ? device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [gShadowLayout, boxLayout] }),
    vertex: { module: shadowMod, entryPoint: 'vs_shadow' },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'less' },
  }) : null
  const boxPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [g0Layout, boxLayout] }),
    vertex: { module: boxMod, entryPoint: 'vs_box' },
    fragment: { module: boxMod, entryPoint: 'fs_box', targets: [{ format }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: dFmt, depthWriteEnabled: true, depthCompare: 'less' },
    multisample: { count: sc },
  })
  const blendState = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  }
  const quadPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [g0Layout, quadLayout] }),
    vertex: { module: quadMod, entryPoint: 'vs_quad' },
    fragment: { module: quadMod, entryPoint: 'fs_quad', targets: [{ format, blend: blendState }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: dFmt, depthWriteEnabled: false, depthCompare: 'less-equal' },
    multisample: { count: sc },
  })

  // Dynamic slot pools
  const boxLayers = new Map() // name -> { buffer, bindGroup, count, castCount, capBytes }
  const quadLayers = new Map() // name -> { buffer, bindGroup, tex, view, count, capBytes, linear }
  const shadowColorDesc = useShadows ? {
    colorAttachments: [],
    depthStencilAttachment: { view: shadowView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
  } : null

  const mainColorAtt = { view: null, resolveTarget: undefined, clearValue: { r: 0, g: 0, b: 0, a: 0 }, loadOp: 'clear', storeOp: 'store' }
  const mainDepthAtt = { view: null, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' }
  const mainPassDesc = { colorAttachments: [mainColorAtt], depthStencilAttachment: mainDepthAtt }

  let shadowDirty = true
  let drawCount = 0

  function setBoxLayer(name, u32Data, count = (u32Data?.length ?? 0) >>> 2, hasCast = true, castCount = hasCast ? count : 0) {
    const prev = boxLayers.get(name)
    if (!count || !u32Data?.length) {
      if (prev) { prev.count = 0; prev.castCount = 0 }
      if (hasCast) shadowDirty = true
      return
    }
    const byteLen = count * BOX_STRIDE_BYTES
    let layer = prev
    if (!layer || layer.capBytes < byteLen) {
      prev?.buffer.destroy()
      const capBytes = Math.max(byteLen, Math.min(byteLen * 2, byteLen + 65536))
      const buffer = device.createBuffer({ size: Math.max(16, capBytes), usage: GPUBuf.STORAGE | GPUBuf.COPY_DST })
      const bindGroup = device.createBindGroup({ layout: boxLayout, entries: [{ binding: 0, resource: { buffer } }] })
      layer = { buffer, bindGroup, count, hasCast, castCount: Math.min(count, castCount), dynamicCast: castCount === count && hasCast, capBytes }
      boxLayers.set(name, layer)
    } else {
      layer.count = count
      layer.hasCast = hasCast
      layer.castCount = Math.min(count, castCount)
      layer.dynamicCast = castCount === count && hasCast
    }
    device.queue.writeBuffer(layer.buffer, 0, u32Data.buffer, u32Data.byteOffset, byteLen)
    if (hasCast) shadowDirty = true
  }

  function updateBoxSlice(name, u32Data, startBox, boxCount) {
    const layer = boxLayers.get(name)
    if (!layer || boxCount <= 0) return
    const byteOff = startBox * BOX_STRIDE_BYTES
    const byteLen = boxCount * BOX_STRIDE_BYTES
    device.queue.writeBuffer(layer.buffer, byteOff, u32Data.buffer, u32Data.byteOffset + byteOff, byteLen)
    if (layer.hasCast && startBox < layer.castCount) shadowDirty = true
  }

  function setBoxCount(name, count) {
    const layer = boxLayers.get(name)
    if (!layer || layer.count === count) return
    layer.count = count
    if (layer.dynamicCast) layer.castCount = count
    if (layer.hasCast) shadowDirty = true
  }

  function removeBoxLayer(name) {
    const prev = boxLayers.get(name)
    if (!prev) return
    prev.buffer.destroy()
    boxLayers.delete(name)
    if (prev.hasCast) shadowDirty = true
  }

  function setQuadAtlas(name, rgba, w, h, { mipmaps = false, linear = false } = {}) {
    let layer = quadLayers.get(name)
    const levels = mipmaps ? createMipCanvas(rgba, w, h) : [{ data: rgba, w, h }]
    if (layer && !layer.sharedTex) layer.tex?.destroy()
    const tex = device.createTexture({
      size: [w, h, 1],
      mipLevelCount: levels.length,
      format: 'rgba8unorm',
      usage: GPUTex.TEXTURE_BINDING | GPUTex.COPY_DST,
    })
    for (let m = 0; m < levels.length; m++) {
      const lv = levels[m]
      device.queue.writeTexture(
        { texture: tex, mipLevel: m },
        lv.data,
        { bytesPerRow: lv.w * 4, rowsPerImage: lv.h },
        [lv.w, lv.h, 1],
      )
    }
    const view = tex.createView()
    const buffer = layer?.buffer ?? device.createBuffer({ size: 256, usage: GPUBuf.STORAGE | GPUBuf.COPY_DST })
    const capBytes = layer?.capBytes ?? 256
    const samp = linear ? atlasLinSamp : atlasNearSamp
    const bindGroup = device.createBindGroup({
      layout: quadLayout,
      entries: [
        { binding: 0, resource: { buffer } },
        { binding: 1, resource: view },
        { binding: 2, resource: samp },
      ],
    })
    layer = { buffer, bindGroup, tex, view, count: layer?.count ?? 0, capBytes, linear, sharedTex: false }
    quadLayers.set(name, layer)
  }

  function shareQuadAtlas(name, sourceName) {
    const src = quadLayers.get(sourceName)
    if (!src) return
    let layer = quadLayers.get(name)
    if (layer && !layer.sharedTex) layer.tex?.destroy()
    const buffer = layer?.buffer ?? device.createBuffer({ size: 256, usage: GPUBuf.STORAGE | GPUBuf.COPY_DST })
    const capBytes = layer?.capBytes ?? 256
    const samp = src.linear ? atlasLinSamp : atlasNearSamp
    const bindGroup = device.createBindGroup({
      layout: quadLayout,
      entries: [
        { binding: 0, resource: { buffer } },
        { binding: 1, resource: src.view },
        { binding: 2, resource: samp },
      ],
    })
    layer = { buffer, bindGroup, tex: src.tex, view: src.view, count: layer?.count ?? 0, capBytes, linear: src.linear, sharedTex: true }
    quadLayers.set(name, layer)
  }

  function setQuadData(name, f32Data, count = (f32Data?.length ?? 0) / QUAD_STRIDE_F32) {
    const layer = quadLayers.get(name)
    if (!layer) return
    if (!count || !f32Data?.length) { layer.count = 0; return }
    const byteLen = count * QUAD_STRIDE_BYTES
    if (layer.capBytes < byteLen) {
      layer.buffer.destroy()
      const capBytes = Math.max(byteLen, layer.capBytes * 2)
      layer.buffer = device.createBuffer({ size: capBytes, usage: GPUBuf.STORAGE | GPUBuf.COPY_DST })
      layer.capBytes = capBytes
      layer.bindGroup = device.createBindGroup({
        layout: quadLayout,
        entries: [
          { binding: 0, resource: { buffer: layer.buffer } },
          { binding: 1, resource: layer.view },
          { binding: 2, resource: layer.linear ? atlasLinSamp : atlasNearSamp },
        ],
      })
    }
    layer.count = count
    device.queue.writeBuffer(layer.buffer, 0, f32Data.buffer, f32Data.byteOffset, byteLen)
  }

  function removeQuadLayer(name) {
    const prev = quadLayers.get(name)
    if (!prev) return
    prev.buffer.destroy()
    if (!prev.sharedTex) prev.tex.destroy()
    quadLayers.delete(name)
  }

  function setSkyPixels(rgba, w, h) {
    if (w !== skyW || h !== skyH) {
      skyTex.destroy()
      skyW = Math.max(1, w | 0); skyH = Math.max(1, h | 0)
      skyTex = device.createTexture({ size: [skyW, skyH, 1], format: 'rgba8unorm', usage: GPUTex.TEXTURE_BINDING | GPUTex.COPY_DST })
      skyView = skyTex.createView()
      rebuildG0()
    }
    device.queue.writeTexture({ texture: skyTex }, rgba, { bytesPerRow: skyW * 4, rowsPerImage: skyH }, [skyW, skyH, 1])
  }

  function setUniforms({ viewProj, lightVP, camPos, middleX, lightDir, shadowBias = -0.0008, screenW = bufW, screenH = bufH }) {
    uniformData.set(viewProj, 0)
    uniformData.set(lightVP, 16)
    uniformData[32] = camPos[0]; uniformData[33] = camPos[1]; uniformData[34] = camPos[2]; uniformData[35] = middleX
    uniformData[36] = lightDir[0]; uniformData[37] = lightDir[1]; uniformData[38] = lightDir[2]; uniformData[39] = shadowBias
    uniformData[40] = 1 / smSize; uniformData[41] = useShadows ? 1 : 0; uniformData[42] = screenW; uniformData[43] = screenH
    device.queue.writeBuffer(uniformBuf, 0, uniformData)
  }

  function resize(w, h) {
    if (w === bufW && h === bufH) return
    ensureTargets(w, h)
  }

  function render({ forceShadow = false } = {}) {
    const encoder = device.createCommandEncoder()
    let draws = 0
    if (useShadows && (shadowDirty || forceShadow)) {
      shadowDirty = false
      const sp = encoder.beginRenderPass(shadowColorDesc)
      sp.setPipeline(shadowPipe)
      sp.setBindGroup(0, gShadow)
      for (const layer of boxLayers.values()) {
        if (!layer.hasCast || !layer.castCount) continue
        sp.setBindGroup(1, layer.bindGroup)
        sp.draw(18, layer.castCount)
        draws++
      }
      sp.end()
    }
    const swapView = context.getCurrentTexture().createView()
    if (sc > 1) { mainColorAtt.view = msaaView; mainColorAtt.resolveTarget = swapView }
    else { mainColorAtt.view = swapView; mainColorAtt.resolveTarget = undefined }
    mainDepthAtt.view = depthView
    const mp = encoder.beginRenderPass(mainPassDesc)
    mp.setBindGroup(0, g0)
    mp.setPipeline(skyPipe)
    mp.draw(3)
    draws++
    mp.setPipeline(boxPipe)
    for (const layer of boxLayers.values()) {
      if (!layer.count) continue
      mp.setBindGroup(1, layer.bindGroup)
      mp.draw(18, layer.count)
      draws++
    }
    mp.setPipeline(quadPipe)
    const veil = quadLayers.get('veils')
    if (veil?.count) { mp.setBindGroup(1, veil.bindGroup); mp.draw(6, veil.count); draws++ }
    const textS = quadLayers.get('labels')
    if (textS?.count) { mp.setBindGroup(1, textS.bindGroup); mp.draw(6, textS.count); draws++ }
    const textD = quadLayers.get('labelsDyn')
    if (textD?.count) { mp.setBindGroup(1, textD.bindGroup); mp.draw(6, textD.count); draws++ }
    mp.end()
    device.queue.submit([encoder.finish()])
    drawCount = draws
  }

  function invalidateShadow() { shadowDirty = true }

  function getStats() {
    let boxCount = 0, castCount = 0, boxBytes = 0
    for (const l of boxLayers.values()) { boxCount += l.count; castCount += l.castCount; boxBytes += l.capBytes }
    return { backend: 'WebGPU', bufW, bufH, sampleCount: sc, depthFormat: dFmt, shadowSize: useShadows ? smSize : 0, drawCalls: drawCount, boxCount, castCount, boxBytes }
  }

  function dispose() {
    uniformBuf.destroy()
    shadowTex.destroy()
    skyTex.destroy()
    depthTex?.destroy()
    msaaTex?.destroy()
    for (const l of boxLayers.values()) l.buffer.destroy()
    for (const l of quadLayers.values()) { l.buffer.destroy(); if (!l.sharedTex) l.tex.destroy() }
    boxLayers.clear()
    quadLayers.clear()
  }

  return {
    setBoxLayer, updateBoxSlice, setBoxCount, removeBoxLayer,
    setQuadAtlas, shareQuadAtlas, setQuadData, removeQuadLayer,
    setSkyPixels, setUniforms, resize, render, invalidateShadow, getStats, dispose,
  }
}
