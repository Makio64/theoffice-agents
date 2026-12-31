/**
 * Thin DOM adapter over the zero-dependency voxel-core.js (WebGPU) and
 * voxel-gl.js (WebGL2 fallback) renderers. Keeps the exact createOfficeScene()
 * contract consumed by app.js while eliminating Three.js (~935 KB raw JS),
 * cutting instance buffers from 76 B/voxel to 16 B/voxel, cutting shadow VRAM
 * to 2 MiB (depth16unorm 1024x1024), and dropping draw calls from ~31 to ~7.
 */
import { renderResolution } from './render-settings.js'
import { readDrawing } from './drawing.js'
import { momentSchedule } from '../../plugin/lib/live-moments.mjs'
import { buildRelief, sampleParts, DEPTH, SKY_Z } from './relief.js'
import { buildCity, streetCut } from './city.js'
import { lapseClock, lapseLanes } from './lapse.js'
import {
  BOX_STRIDE_U32, FLAG_CAST, FLAG_UNLIT, QUAD_STRIDE_F32,
  packBoxAt, createVoxelRenderer,
  mat4PerspectiveZO, mat4OrthoZO, mat4LookAt, mat4Multiply,
} from './voxel-core.js'

export const DRAWING_PREFIX = 'v-'
export const ANGLES = { front: [-17, 12], office: [0, 2], isometric: [-36, 27], overview: [-18, 44], street: [16, 3], focus: [-17, 12], project: [-17, 12], floor: [-17, 12] }
const FOV = 26
const DEG = Math.PI / 180
const FONT = '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace'
const TEXT_PX = 4
const ATLAS_PAD = 4
const HOLD_SECONDS = 1.6
const SHADOW_SIZE = 1024
const BASE_SHADOW_SPAN = 2390
const BASE_SHADOW_BIAS = -0.0008
const WORD_CACHE_LIMIT = 600
const HIT_CELL = 32
const HEX_COLOR = /^#[0-9a-f]{3,6}$/i
const MAX_PIXEL_SCALE = [1, 2, 3]

const LIGHT_DIR = (() => {
  const x = -0.25, y = 0.45, z = 0.86
  const l = Math.hypot(x, y, z)
  return new Float32Array([x / l, y / l, z / l])
})()

const parseHexInt = (str, fallback) => {
  if (!HEX_COLOR.test(str ?? '')) return fallback
  const h = str.slice(1)
  if (h.length === 3) return parseInt(h[0] + h[0] + h[1] + h[1] + h[2] + h[2], 16)
  return parseInt(h, 16)
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)

function packBestFit(items, maxWidth) {
  const shelves = []
  let nextY = ATLAS_PAD, usedW = 0
  const rects = new Map()
  for (const item of items) {
    if (item.pw + ATLAS_PAD * 2 > maxWidth) return null
    let best = null, bestWaste = Infinity
    for (const sh of shelves) {
      if (item.ph <= sh.h && sh.x + item.pw + ATLAS_PAD <= maxWidth) {
        const waste = sh.h - item.ph
        if (waste < bestWaste) { bestWaste = waste; best = sh; if (waste === 0) break }
      }
    }
    if (best) {
      rects.set(item.key, { x: best.x, y: best.y, pw: item.pw, ph: item.ph })
      best.x += item.pw + ATLAS_PAD
      if (best.x > usedW) usedW = best.x
    } else {
      const sh = { y: nextY, h: item.ph, x: ATLAS_PAD + item.pw + ATLAS_PAD }
      rects.set(item.key, { x: ATLAS_PAD, y: nextY, pw: item.pw, ph: item.ph })
      if (sh.x > usedW) usedW = sh.x
      nextY += item.ph + ATLAS_PAD
      shelves.push(sh)
    }
  }
  return { width: Math.max(4, Math.ceil(usedW / 4) * 4), height: Math.max(4, Math.ceil(nextY / 4) * 4), rects }
}

function packAtlas(items) {
  let maxItemW = 0
  for (const it of items) if (it.pw > maxItemW) maxItemW = it.pw
  const minW = Math.max(64, Math.ceil((maxItemW + ATLAS_PAD * 2) / 4) * 4)
  const maxW = Math.min(4096, Math.max(minW, 2048))
  let best = null, bestArea = Infinity
  for (let w = minW; w <= maxW; w += 32) {
    const res = packBestFit(items, w)
    if (!res) continue
    const area = res.width * res.height
    if (area < bestArea) { bestArea = area; best = res }
  }
  return best ?? packBestFit(items, minW)
}

function writeQuad(f32, off, x, y, z, w, h, u0, v0, u1, v1, alpha) {
  f32[off] = x; f32[off + 1] = y; f32[off + 2] = z; f32[off + 3] = w; f32[off + 4] = h
  f32[off + 5] = u0; f32[off + 6] = v0; f32[off + 7] = u1; f32[off + 8] = v1; f32[off + 9] = alpha
}

const MERGE_GAP = 32 // coalesce dirty buffer slices separated by <= 32 boxes (512 B)
const FULL_RANGE_LIMIT = 64 // <= 1 KiB uploads in one single writeBuffer call

function flushBoxRanges(gpu, name, data, dirty, limit, minIdx, maxIdx) {
  const hi = Math.min(maxIdx, limit - 1)
  if (hi < minIdx) return false
  if (hi - minIdx <= FULL_RANGE_LIMIT) {
    dirty.fill(0, minIdx, hi + 1)
    gpu.updateBoxSlice(name, data, minIdx, hi - minIdx + 1)
    return true
  }
  let updated = false
  for (let i = minIdx; i <= hi;) {
    if (!dirty[i]) { i++; continue }
    const start = i
    let end = i
    while (i <= hi) {
      if (dirty[i]) { dirty[i] = 0; end = i; i++ }
      else if (i - end <= MERGE_GAP) i++
      else break
    }
    gpu.updateBoxSlice(name, data, start, end - start + 1)
    updated = true
  }
  return updated
}

/** Pack boxes with shadow casters partitioned into [0..castCount) for zero-waste shadow draws. */
function packBoxesPartitioned(list, isCaster = b => b.cast) {
  const u32 = new Uint32Array(list.length * BOX_STRIDE_U32)
  let out = 0
  for (let i = 0; i < list.length; i++) {
    const b = list[i]
    if (!isCaster(b)) continue
    packBoxAt(u32, out * 4, b.x, b.y, b.w, b.h, b.z, b.t, b.c, FLAG_CAST)
    out++
  }
  const castCount = out
  for (let i = 0; i < list.length; i++) {
    const b = list[i]
    if (isCaster(b)) continue
    packBoxAt(u32, out * 4, b.x, b.y, b.w, b.h, b.z, b.t, b.c, 0)
    out++
  }
  return { u32, count: out, castCount }
}

async function initGpuBackend(canvas, width, height, sampleCount) {
  if (globalThis.navigator?.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter()
      if (adapter) {
        const device = await adapter.requestDevice()
        const context = canvas.getContext('webgpu')
        const format = navigator.gpu.getPreferredCanvasFormat?.() || 'bgra8unorm'
        if (context) {
          const gpu = createVoxelRenderer({
            device, context, format, width, height,
            sampleCount, shadowSize: SHADOW_SIZE, shadows: true, depthFormat: 'depth16unorm',
          })
          return { gpu, backend: 'WebGPU', device }
        }
      }
    } catch {}
  }
  const { createVoxelGLRenderer } = await import('./voxel-gl.js')
  const gpu = createVoxelGLRenderer(canvas, { width, height, antialias: sampleCount > 1 })
  return { gpu, backend: 'WebGL2', device: null }
}

export async function createOfficeScene(container, { onSelect = () => {}, onReady = () => {}, onHover = () => {}, onLayout = () => {}, lapse: onLapse = () => {} } = {}) {
  const datasetCache = Object.create(null)
  const setDataset = (key, value) => {
    const str = String(value)
    if (datasetCache[key] !== str) { datasetCache[key] = str; container.dataset[key] = str }
  }
  setDataset('cameraSettled', false)

  const initRes = renderResolution(Math.max(container.clientWidth, 1), Math.max(container.clientHeight, 1), globalThis.devicePixelRatio)
  const canvas = document.createElement('canvas')
  canvas.width = initRes.bufferWidth
  canvas.height = initRes.bufferHeight
  canvas.style.cssText = 'display:block;position:relative;width:100%;height:100%;touch-action:pan-y;outline:none'
  canvas.setAttribute('aria-label', 'The Office in voxels: the pixel office, one dimension deeper, in its city. Scroll through the floors, or explore in 3D to turn it. Point at a desk to read it.')
  canvas.setAttribute('role', 'img')
  container.append(canvas)

  const { gpu, backend, device } = await initGpuBackend(canvas, initRes.bufferWidth, initRes.bufferHeight, initRes.dpr < 2 ? 4 : 1)
  try { await Promise.all(['400 32px "DM Mono"', '500 32px "DM Mono"'].map(face => document.fonts?.load(face))) } catch {}

  const skyEl = document.createElement('canvas')
  skyEl.width = skyEl.height = 2
  const skyCtx = skyEl.getContext('2d', { willReadFrequently: true })

  // Zero-alloc camera & shadow math buffers
  const projMat = new Float32Array(16), viewMat = new Float32Array(16), viewProj = new Float32Array(16)
  const lightProj = new Float32Array(16), lightView = new Float32Array(16), lightVP = new Float32Array(16)
  const camPos = new Float32Array(3), camTarget = new Float32Array(3)
  const camForward = new Float32Array(3), camUp = new Float32Array(3), camRight = new Float32Array(3)
  const lightEye = new Float32Array(3), lightTarget = new Float32Array(3)

  // ---------------------------------------------------------------- state
  let snapshot = null, tab = 'live', theme = 'night', quiet = false, playing = true, disposed = false
  let relief = null, drawingText = '', city = null, cityKey = '', townLayoutKey = ''
  const townCache = new Map() // night -> { built, packedBoxes, movers, moverData, moverDirty, shadowNear, shadowFar }
  let activeTown = null, shadowNear = 10, shadowFar = 2400, shadowBias = BASE_SHADOW_BIAS
  let movingData = null, movingCap = 0, movingCount = 0, totalMoving = 0, base = [], ranges = []
  let boxToSlot = null, slotToBox = null, slotDirty = null, movingRebuilt = false
  let states = [], last = null
  let veilsMeta = [], veilsData = null, veilsDirty = false
  let wordsMeta = [], wordsData = null, wordsDirty = false
  let skyStill = [], skyMoving = [], skyVeils = [], skyPart = new Uint8Array(1), skyDirty = true
  const skyCanvasCache = new Map()
  let skyCacheKey = ''
  let W = 544, H = 380, footY = 300, cut = streetCut(DEPTH)
  let view = 'front', yaw = ANGLES.front[0], pitch = ANGLES.front[1], goal = null, scroll = 0, panX = 0, userZoom = 1, focus = null
  let orbitDist = 600, orbitYaw = 0, orbitPitch = 0, targetOrbitYaw = 0, targetOrbitPitch = 0, targetOrbitDist = 600
  let exploration = false, sceneVisible = true, dirty = true, cameraDirty = true
  let elapsed = 0, lastTime = performance.now(), rafId = 0
  let frameSamples = new Float32Array(90), sampleHead = 0, sampleCount = 0
  let pixelScale = 1, renderSize = initRes
  let agentHits = new Map(), selected = null, selectedProject = null, floors = [], markedKey = ''
  let hitGrid = null, hitZones = [], hitDynIdxs = []
  let canvasRect = null
  let lapse = null
  const markerData = new Uint32Array(8 * BOX_STRIDE_U32)

  const invalidateRect = () => { canvasRect = null }
  function clearSkyCanvasCache() {
    for (const cv of skyCanvasCache.values()) { cv.width = cv.height = 0 }
    skyCanvasCache.clear()
    skyCacheKey = ''
  }
  function clearOffice() {
    gpu.removeBoxLayer('office')
    gpu.removeBoxLayer('moving')
    gpu.removeQuadLayer('veils')
    gpu.removeQuadLayer('labels')
    gpu.removeQuadLayer('labelsDyn')
    hitGrid = null; hitZones = []; hitDynIdxs = []
    veilsMeta = []; veilsData = null; wordsMeta = []; wordsData = null
    clearSkyCanvasCache()
  }
  function clearTownCache() {
    townCache.clear()
    gpu.removeBoxLayer('city')
    gpu.removeBoxLayer('cars')
    activeTown = null; townLayoutKey = ''; cityKey = ''; city = null
  }

  // ---------------------------------------------------------------- moving active-only compaction
  function initMoving(count, initEst) {
    totalMoving = count
    movingCount = 0
    if (!count) { movingData = null; movingCap = 0; boxToSlot = slotToBox = slotDirty = null; return }
    movingCap = Math.min(count, Math.max(256, initEst))
    movingData = new Uint32Array(movingCap * BOX_STRIDE_U32)
    boxToSlot = new Int32Array(count).fill(-1)
    slotToBox = new Int32Array(movingCap).fill(-1)
    slotDirty = new Uint8Array(movingCap)
    movingRebuilt = true
  }
  function growMoving(needed) {
    const nextCap = Math.min(totalMoving, Math.max(needed, movingCap * 2))
    const nextData = new Uint32Array(nextCap * BOX_STRIDE_U32)
    nextData.set(movingData.subarray(0, movingCount * BOX_STRIDE_U32))
    movingData = nextData
    const nextS2B = new Int32Array(nextCap).fill(-1)
    nextS2B.set(slotToBox.subarray(0, movingCount))
    slotToBox = nextS2B
    slotDirty = new Uint8Array(nextCap)
    movingCap = nextCap
    movingRebuilt = true
  }

  // ---------------------------------------------------------------- shadow frustum (texel-snapped)
  function updateShadowMatrices() {
    const halfW = W / 2 + 240, halfTop = H / 2 + 110, halfBot = H / 2 + 80
    const texelW = (halfW * 2) / SHADOW_SIZE, texelH = (halfTop + halfBot) / SHADOW_SIZE
    const tx = Math.round((W / 2) / texelW) * texelW
    const ty = Math.round((-H / 2) / texelH) * texelH
    lightTarget[0] = tx; lightTarget[1] = ty; lightTarget[2] = 30
    lightEye[0] = tx + LIGHT_DIR[0] * 900
    lightEye[1] = ty + LIGHT_DIR[1] * 900
    lightEye[2] = 30 + LIGHT_DIR[2] * 900
    mat4LookAt(lightView, lightEye[0], lightEye[1], lightEye[2], lightTarget[0], lightTarget[1], lightTarget[2])
    mat4OrthoZO(lightProj, -halfW, halfW, -halfBot, halfTop, shadowNear, shadowFar)
    mat4Multiply(lightVP, lightProj, lightView)
    shadowBias = BASE_SHADOW_BIAS * (BASE_SHADOW_SPAN / Math.max(100, shadowFar - shadowNear))
    gpu.invalidateShadow()
  }

  function cityBoundsDepth(built, movers) {
    const halfW = W / 2 + 240, halfTop = H / 2 + 110, halfBot = H / 2 + 80
    mat4LookAt(lightView, W / 2 + LIGHT_DIR[0] * 900, -H / 2 + LIGHT_DIR[1] * 900, 30 + LIGHT_DIR[2] * 900, W / 2, -H / 2, 30)
    let minD = Infinity, maxD = -Infinity
    const m = lightView
    const addBoxD = (x0, x1, y0, y1, z0, z1) => {
      for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
        const d = -(m[2] * x + m[6] * y + m[10] * z + m[14])
        if (d < minD) minD = d
        if (d > maxD) maxD = d
      }
    }
    addBoxD(0, W, -H, 0, 0, cut + DEPTH)
    for (let i = 0; i < built.boxes.length; i++) {
      const b = built.boxes[i]
      if (!b.cast) continue
      const x0 = b.x, x1 = b.x + b.w, y0 = -(b.y + b.h), y1 = -b.y, z0 = b.z - b.t, z1 = b.z
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity, bMin = Infinity, bMax = -Infinity
      for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
        const u = m[0] * x + m[4] * y + m[8] * z + m[12]
        const v = m[1] * x + m[5] * y + m[9] * z + m[13]
        const d = -(m[2] * x + m[6] * y + m[10] * z + m[14])
        if (u < minU) minU = u; if (u > maxU) maxU = u
        if (v < minV) minV = v; if (v > maxV) maxV = v
        if (d < bMin) bMin = d; if (d > bMax) bMax = d
      }
      if (maxU >= -halfW && minU <= halfW && maxV >= -halfBot && minV <= halfTop) {
        if (bMin < minD) minD = bMin
        if (bMax > maxD) maxD = bMax
      } else {
        b._noCast = true
      }
    }
    for (const mv of movers) {
      const mx = mv.x ?? 0, my = mv.y ?? 0, mz = mv.z ?? 0
      addBoxD(mv.from ?? mx - 30, (mv.to ?? mx) + 30, -(my + 20), -my, mz - 15, mz + 15)
    }
    return {
      near: Number.isFinite(minD) ? Math.max(10, Math.floor(minD - 60)) : 10,
      far: Number.isFinite(maxD) ? Math.max(Math.max(10, Math.floor(minD - 60)) + 100, Math.ceil(maxD + 60)) : 2400,
    }
  }

  function packMoverBoxAt(u32, idx, b, x, baseY, z, lift, face) {
    const px = face > 0 ? x + b.x : x - (b.x + b.w)
    const py = baseY + b.y - lift
    packBoxAt(u32, idx * BOX_STRIDE_U32, px, py, b.w, b.h, z + b.z, b.t, b.c, b.cast ? FLAG_CAST : 0)
  }

  function useTown(night, keyOf) {
    cityKey = keyOf
    let entry = townCache.get(night)
    if (!entry) {
      const built = buildCity({ W, H, footY, depth: DEPTH, night, edges: relief?.edges })
      const movers = []
      let totalMoverBoxes = 0
      for (const mover of built.movers) {
        movers.push({ ...mover, start: totalMoverBoxes, count: mover.boxes.length, at: NaN })
        totalMoverBoxes += mover.boxes.length
      }
      const depthBounds = cityBoundsDepth(built, movers)
      const { u32: packedCity, count: cityCount, castCount: cityCastCount } = packBoxesPartitioned(built.boxes, b => b.cast && !b._noCast)
      const moverData = new Uint32Array(Math.max(1, totalMoverBoxes) * BOX_STRIDE_U32)
      for (const mv of movers) {
        const mx = mv.x ?? 0, my = mv.y ?? 0, mz = mv.z ?? 0
        for (let j = 0; j < mv.count; j++) packMoverBoxAt(moverData, mv.start + j, mv.boxes[j], mx, my, mz, 0, mv.dir ?? 1)
      }
      entry = {
        built, packedCity, cityCount, cityCastCount,
        movers, moverData, moverCount: totalMoverBoxes, moverDirty: new Uint8Array(Math.max(1, totalMoverBoxes)),
        shadowNear: depthBounds.near, shadowFar: depthBounds.far,
      }
      townCache.set(night, entry)
    }
    activeTown = entry
    city = entry.built
    for (const mv of entry.movers) mv.at = NaN
    gpu.setBoxLayer('city', entry.packedCity, entry.cityCount, entry.cityCastCount > 0, entry.cityCastCount)
    gpu.setBoxLayer('cars', entry.moverData, entry.moverCount, true)
    shadowNear = entry.shadowNear
    shadowFar = entry.shadowFar
    updateShadowMatrices()
    cameraDirty = true
    dirty = true
  }

  // ---------------------------------------------------------------- words + veils atlases
  const wordCache = new Map()
  let fontProbe = null
  const labelFont = (size, weight) => `${Number(weight) >= 600 || weight === 'bold' ? 500 : 400} ${size * TEXT_PX}px ${FONT}`
  function measureWord(t) {
    const key = JSON.stringify([t.spans, t.size])
    let entry = wordCache.get(key)
    if (entry) { wordCache.delete(key); wordCache.set(key, entry); return { key, entry } }
    fontProbe ??= document.createElement('canvas').getContext('2d')
    const widths = t.spans.map(s => { fontProbe.font = labelFont(t.size, s.weight); return fontProbe.measureText(s.text).width })
    const total = widths.reduce((a, b) => a + b, 0)
    if (!(total > 0)) return null
    const pw = Math.ceil(total) + 4, ph = Math.ceil(t.size * TEXT_PX * 1.45)
    entry = { widths, total: total / TEXT_PX, pw, ph, w: pw / TEXT_PX, h: ph / TEXT_PX, spans: t.spans, size: t.size }
    wordCache.set(key, entry)
    if (wordCache.size > WORD_CACHE_LIMIT) wordCache.delete(wordCache.keys().next().value)
    return { key, entry }
  }

  function buildWords(list) {
    wordsMeta = []; wordsData = null
    if (!list?.length) return
    const unique = new Map(), resolved = []
    for (const t of list) {
      const m = measureWord(t)
      if (!m) continue
      if (!unique.has(m.key)) unique.set(m.key, { key: m.key, ...m.entry })
      resolved.push({ t, ...m.entry, key: m.key })
    }
    if (!unique.size) return
    const sorted = [...unique.values()].sort((a, b) => b.ph - a.ph || b.pw - a.pw)
    const packed = packAtlas(sorted)
    if (!packed) return
    const cv = document.createElement('canvas')
    cv.width = packed.width; cv.height = packed.height
    const ctx = cv.getContext('2d', { willReadFrequently: true })
    ctx.textBaseline = 'alphabetic'
    for (const item of sorted) {
      const r = packed.rects.get(item.key)
      let x = r.x + 2
      const baseline = r.y + item.size * TEXT_PX * 1.08
      item.spans.forEach((s, i) => {
        ctx.font = labelFont(item.size, s.weight)
        ctx.globalAlpha = s.a ?? 1
        ctx.fillStyle = !s.fill || s.fill === 'none' ? '#0000' : s.fill
        ctx.fillText(s.text, x, baseline)
        x += item.widths[i]
      })
    }
    const img = ctx.getImageData(0, 0, packed.width, packed.height).data
    const aw = packed.width, ah = packed.height
    const statics = [], dynamics = []
    for (const item of resolved) (item.t.part ? dynamics : statics).push(item)
    gpu.setQuadAtlas('labels', img, aw, ah, { mipmaps: true, linear: true })
    if (statics.length) {
      const buf = new Float32Array(statics.length * QUAD_STRIDE_F32)
      for (let i = 0; i < statics.length; i++) {
        const { t, w, h, total, key: k } = statics[i], r = packed.rects.get(k)
        const left = t.anchor === 'middle' ? t.x - total / 2 : t.anchor === 'end' ? t.x - total : t.x
        const x0 = left - 2 / TEXT_PX, yTop = -(t.y - t.size * 1.08)
        writeQuad(buf, i * QUAD_STRIDE_F32, x0, yTop, t.z, w, h, r.x / aw, r.y / ah, (r.x + r.pw) / aw, (r.y + r.ph) / ah, t.a)
      }
      gpu.setQuadData('labels', buf, statics.length)
    } else gpu.setQuadData('labels', null, 0)
    if (dynamics.length) {
      gpu.shareQuadAtlas('labelsDyn', 'labels')
      wordsData = new Float32Array(dynamics.length * QUAD_STRIDE_F32)
      for (let i = 0; i < dynamics.length; i++) {
        const { t, w, h, total, key: k } = dynamics[i], r = packed.rects.get(k)
        const left = t.anchor === 'middle' ? t.x - total / 2 : t.anchor === 'end' ? t.x - total : t.x
        wordsMeta.push({
          part: t.part, clip: t.clip ?? null,
          atX: t.anchor === 'end' ? t.x - 1 : t.anchor === 'middle' ? t.x : t.x + 1,
          atY: t.y - t.size * 0.35,
          x0: left - 2 / TEXT_PX, yTop: -(t.y - t.size * 1.08), z: t.z, w, h,
          u0: r.x / aw, v0: r.y / ah, u1: (r.x + r.pw) / aw, v1: (r.y + r.ph) / ah, a: t.a,
          lastX: NaN, lastY: NaN, lastA: NaN,
        })
      }
      wordsDirty = true
    }
    cv.width = cv.height = 0
  }

  function buildVeils(parts) {
    veilsMeta = []; veilsData = null
    const sheetParts = []
    for (const part of parts) {
      if (part.veils.length) { skyVeils.push(part); skyPart[part.id] = 1 }
      if (part.sheet) sheetParts.push({ key: part.id, part, sheet: part.sheet, pw: part.sheet.w, ph: part.sheet.h })
    }
    if (!sheetParts.length) return
    const sorted = [...sheetParts].sort((a, b) => b.ph - a.ph || b.pw - a.pw)
    const packed = packAtlas(sorted)
    if (!packed) return
    const aw = packed.width, ah = packed.height
    const atlasPx = new Uint8Array(aw * ah * 4)
    for (const item of sorted) {
      const r = packed.rects.get(item.key), sh = item.sheet, rowBytes = sh.w * 4
      for (let y = 0; y < sh.h; y++) atlasPx.set(sh.px.subarray(y * rowBytes, (y + 1) * rowBytes), ((r.y + y) * aw + r.x) * 4)
    }
    gpu.setQuadAtlas('veils', atlasPx, aw, ah, { mipmaps: false, linear: false })
    veilsData = new Float32Array(sheetParts.length * QUAD_STRIDE_F32)
    for (const item of sheetParts) {
      const r = packed.rects.get(item.key), sh = item.sheet
      veilsMeta.push({
        part: item.part.id, sheet: sh,
        u0: r.x / aw, v0: r.y / ah, u1: (r.x + r.pw) / aw, v1: (r.y + r.ph) / ah,
        lastX: NaN, lastY: NaN, lastW: NaN, lastA: NaN,
      })
    }
    veilsDirty = true
  }

  // ---------------------------------------------------------------- drawing -> scene
  const drawingOf = s => (tab === 'timelapse' ? s?.drawing?.lapse : s?.drawing?.[theme] ?? s?.drawing?.night ?? s?.drawing?.day) ?? ''
  const schedule = momentSchedule()
  function rebuild() {
    const text = drawingOf(snapshot)
    if (text === drawingText && relief) { matchAgents(); return }
    drawingText = text
    clearOffice()
    relief = null; movingData = null; movingCap = 0; movingCount = 0; totalMoving = 0; base = []; ranges = []
    boxToSlot = slotToBox = slotDirty = null; last = null
    skyStill = []; skyMoving = []; skyVeils = []
    if (!text) { layout(); dirty = true; return }
    relief = buildRelief(readDrawing(text, { prefix: DRAWING_PREFIX, schedule, elapsed }), { depth: DEPTH, cut: streetCut(DEPTH) })
    ;({ W, H, footY, cut } = relief)
    const staticBoxes = []
    for (let i = 0; i < relief.boxes.length; i++) {
      const b = relief.boxes[i]
      if (b.sky) skyStill.push(b)
      else staticBoxes.push(b)
    }
    const { u32: officeData, count: officeCount, castCount: officeCastCount } = packBoxesPartitioned(staticBoxes)
    gpu.setBoxLayer('office', officeData, officeCount, officeCastCount > 0, officeCastCount)

    for (const part of relief.parts) {
      if (part.boxes.some(b => b.z < SKY_Z + 100)) { skyMoving.push(part); ranges.push([base.length, 0]); continue }
      ranges.push([base.length, part.boxes.length])
      for (let j = 0; j < part.boxes.length; j++) base.push(part.boxes[j])
    }
    if (base.length) initMoving(base.length, Math.min(base.length, 1024))
    last = {
      dx: new Float32Array(relief.parts.length), dy: new Float32Array(relief.parts.length),
      on: new Int8Array(relief.parts.length).fill(1), wide: new Float32Array(relief.parts.length).fill(1),
      alpha: new Float32Array(relief.parts.length).fill(-1), fill: new Array(relief.parts.length).fill(null),
    }
    skyPart = new Uint8Array(relief.parts.length)
    buildVeils(relief.parts)
    for (const part of skyMoving) skyPart[part.id] = 1
    buildWords(relief.texts)
    buildHitGrid()
    floors = relief.texts.map(t => ({ label: t.spans.map(s => s.text).join('').trim(), y: t.y })).filter(f => /^(\d+F|B\d)$/.test(f.label))
    const layoutKey = `${W}:${H}:${footY}:${relief.edges.left.length}:${relief.edges.left[4]}:${relief.edges.right.at(-3)}`
    if (layoutKey !== townLayoutKey) { clearTownCache(); townLayoutKey = layoutKey }
    const night = cityNight()
    const nextKey = `${night}:${layoutKey}`
    if (nextKey !== cityKey) useTown(night, nextKey)
    lapse = relief.lapse && tab === 'timelapse' ? { slots: Math.max(1, relief.lapse.slots), slotSeconds: relief.lapse.slotSeconds || 0.05, at: 0, speed: 1, playing: true, hold: 0, slot: -1, lanes: lapseLanes(snapshot?.timeline) } : null
    if (lapse) onLapse({ lanes: lapse.lanes, slots: lapse.slots, label: lapseClock(snapshot?.timeline, 0).label, at: 0, playing: true })
    matchAgents()
    tick(0, true)
    skyDirty = true
    layout()
    applyCamera(true)
    dirty = true
  }

  const cityNight = () => (lapse && tab === 'timelapse' ? lapse.night ?? theme === 'night' : theme === 'night')

  // ---------------------------------------------------------------- animation
  function tick(t, force = false) {
    if (!relief) return
    states = sampleParts(relief.parts, t, states)
    let minS = Infinity, maxS = -1, countChanged = false
    for (let i = 1; i < relief.parts.length; i++) {
      const s = states[i], on = s.alpha >= 0.5 ? 1 : 0
      const changed = force || s.dx !== last.dx[i] || s.dy !== last.dy[i] || on !== last.on[i] || s.wide !== last.wide[i] || s.fill !== last.fill[i]
      const faded = force || Math.abs(s.alpha - last.alpha[i]) > 0.004
      if (!changed && !faded) continue
      if (changed && movingData) {
        const [start, count] = ranges[i]
        const pane = relief.parts[i].clip
        const px0 = pane ? Math.max(pane.x0, 0) : 0, px1 = pane ? Math.min(pane.x1, W) : W
        for (let k = start; k < start + count; k++) {
          const b = base[k]
          const x0 = Math.max(px0, b.x + s.dx), x1 = Math.min(px1, b.x + s.dx + b.w * s.wide)
          const y0 = pane ? Math.max(pane.y0, b.y + s.dy) : b.y + s.dy
          const y1 = pane ? Math.min(pane.y1, b.y + s.dy + b.h) : b.y + s.dy + b.h
          const vis = on && x1 > x0 && y1 > y0
          let slot = boxToSlot[k]
          if (vis) {
            if (slot < 0) {
              if (movingCount === movingCap) growMoving(movingCount + 256)
              slot = movingCount++
              boxToSlot[k] = slot
              slotToBox[slot] = k
              countChanged = true
            }
            const color = s.fill ? parseHexInt(s.fill, b.c) : b.c
            packBoxAt(movingData, slot * BOX_STRIDE_U32, x0, y0, x1 - x0, y1 - y0, b.z, b.t, color, FLAG_CAST)
            slotDirty[slot] = 1
            if (slot < minS) minS = slot
            if (slot > maxS) maxS = slot
          } else if (slot >= 0) {
            const lastSlot = --movingCount
            countChanged = true
            boxToSlot[k] = -1
            if (slot !== lastSlot) {
              const lastBox = slotToBox[lastSlot]
              movingData.copyWithin(slot * 4, lastSlot * 4, lastSlot * 4 + 4)
              boxToSlot[lastBox] = slot
              slotToBox[slot] = lastBox
              slotDirty[slot] = 1
              if (slot < minS) minS = slot
              if (slot > maxS) maxS = slot
            }
            slotToBox[lastSlot] = -1
          }
        }
      }
      last.dx[i] = s.dx; last.dy[i] = s.dy; last.on[i] = on; last.wide[i] = s.wide; last.alpha[i] = s.alpha; last.fill[i] = s.fill
      if (skyPart[i]) skyDirty = true
    }
    if (movingData) {
      if (movingRebuilt) {
        movingRebuilt = false
        gpu.setBoxLayer('moving', movingData, movingCount, true)
        if (minS <= maxS) slotDirty.fill(0, minS, Math.min(maxS + 1, slotDirty.length))
        dirty = true
      } else {
        if (flushBoxRanges(gpu, 'moving', movingData, slotDirty, movingCount, minS, maxS)) dirty = true
        else if (minS <= maxS) slotDirty.fill(0, minS, Math.min(maxS + 1, slotDirty.length))
        if (countChanged) { gpu.setBoxCount('moving', movingCount); dirty = true }
      }
    }
    if (veilsData) {
      let vc = 0, anyV = force || veilsDirty
      for (let i = 0; i < veilsMeta.length; i++) {
        const vm = veilsMeta[i], s = states[vm.part], sh = vm.sheet
        const alpha = s?.alpha ?? 1
        const x0 = s ? Math.max(0, sh.x + s.dx) : sh.x
        const x1 = s ? Math.min(W, sh.x + s.dx + sh.w * s.wide) : sh.x + sh.w
        const yTop = -(s ? sh.y + s.dy : sh.y)
        const w = x1 - x0
        if (Math.abs(alpha - vm.lastA) > 0.003 || x0 !== vm.lastX || yTop !== vm.lastY || w !== vm.lastW || force) anyV = true
        vm.lastA = alpha; vm.lastX = x0; vm.lastY = yTop; vm.lastW = w
        if (alpha > 0.004 && w > 0) {
          writeQuad(veilsData, vc * QUAD_STRIDE_F32, x0, yTop, sh.z, w, sh.h, vm.u0, vm.v0, vm.u1, vm.v1, alpha)
          vc++
        }
      }
      if (anyV) { veilsDirty = false; gpu.setQuadData('veils', veilsData, vc); dirty = true }
    }
    if (wordsData) {
      let wc = 0, anyW = force || wordsDirty
      for (let i = 0; i < wordsMeta.length; i++) {
        const wm = wordsMeta[i], s = states[wm.part]
        const pane = wm.clip
        const vis = Boolean(s && s.alpha >= 0.5 && (!pane || (wm.atY + s.dy > pane.y0 && wm.atY + s.dy < pane.y1 && wm.atX + s.dx >= pane.x0 - 2 && wm.atX + s.dx <= pane.x1 + 2)))
        const a = vis ? wm.a : 0
        const x0 = wm.x0 + (s?.dx ?? 0), yTop = wm.yTop - (s?.dy ?? 0)
        if (a !== wm.lastA || x0 !== wm.lastX || yTop !== wm.lastY || force) anyW = true
        wm.lastA = a; wm.lastX = x0; wm.lastY = yTop
        if (vis) {
          writeQuad(wordsData, wc * QUAD_STRIDE_F32, x0, yTop, wm.z, wm.w, wm.h, wm.u0, wm.v0, wm.u1, wm.v1, wm.a)
          wc++
        }
      }
      if (anyW) { wordsDirty = false; gpu.setQuadData('labelsDyn', wordsData, wc); dirty = true }
    }
  }

  function driveCars(t) {
    if (!activeTown?.moverCount) return
    const movers = activeTown.movers, data = activeTown.moverData, mDirty = activeTown.moverDirty
    let minIdx = Infinity, maxIdx = -1
    for (let mi = 0; mi < movers.length; mi++) {
      const m = movers[mi]
      let x = m.x ?? 0, lift = 0, face = 1
      if (m.kind === 'drive') {
        const span = m.to - m.from, at = ((m.phase * span + t * m.speed) % span + span) % span
        x = Math.round((m.dir > 0 ? m.from + at : m.to - at) * 2) / 2; face = m.dir
      } else if (m.kind === 'pace') {
        const span = m.to - m.from, walk = span / m.speed, loop = 2 * (walk + m.rest), at = ((t + m.phase * loop) % loop + loop) % loop
        const going = at < walk + m.rest, k = going ? Math.min(1, at / walk) : Math.min(1, (at - walk - m.rest) / walk)
        x = Math.round(going ? m.from + span * k : m.to - span * k); face = going ? 1 : -1
        lift = k > 0 && k < 1 ? Math.floor(t * 3 + m.phase * 7) % 2 : 0
      } else lift = Math.floor(t * (m.rate ?? 1.1) + m.phase * 9) % (m.every ?? 4) === 0 ? (m.amp ?? 1) : 0
      const k = x * 8 + lift + face * 0.25
      if (k === m.at) continue
      m.at = k
      const my = m.y ?? 0, mz = m.z ?? 0
      for (let j = 0; j < m.count; j++) {
        const idx = m.start + j
        packMoverBoxAt(data, idx, m.boxes[j], x, my, mz, lift, face)
        mDirty[idx] = 1
      }
      if (m.start < minIdx) minIdx = m.start
      if (m.start + m.count - 1 > maxIdx) maxIdx = m.start + m.count - 1
    }
    if (flushBoxRanges(gpu, 'cars', data, mDirty, activeTown.moverCount, minIdx, maxIdx)) dirty = true
  }

  // ---------------------------------------------------------------- sky
  function skyLayer(paints) {
    const ink = p => p.c ?? ((p.rgb[0] << 16) | (p.rgb[1] << 8) | p.rgb[2])
    const rows = new Map()
    for (const p of paints) for (let y = p.y; y < p.y + p.h; y++) {
      let row = rows.get(y); if (!row) { row = new Map(); rows.set(y, row) }
      row.set(ink(p), (row.get(ink(p)) ?? 0) + p.w)
    }
    const main = new Map()
    for (const [y, widths] of rows) { let best = -1, most = 0; for (const [c, w] of widths) if (w > most) { most = w; best = c } if (most >= W * 0.45) main.set(y, best) }
    const layer = { bands: [], dither: [], stars: [], cacheable: true }, alpha = paints[0]?.a ?? 1
    for (const y of [...main.keys()].sort((a, b) => a - b)) {
      const prev = layer.bands.at(-1)
      if (prev && prev.c === main.get(y) && prev.y + prev.h === y) prev.h++
      else layer.bands.push({ x: 0, y, w: W, h: 1, c: main.get(y), a: alpha })
    }
    if (alpha < 0.999) layer.cacheable = false
    const small = paints.filter(p => ink(p) !== main.get(p.y)), count = new Map()
    for (const p of small) { count.set(p.y, (count.get(p.y) ?? 0) + 1); if ((p.a ?? 1) < 0.999) layer.cacheable = false }
    for (const p of small) (count.get(p.y) > 24 ? layer.dither : layer.stars).push(p)
    return layer
  }
  const layers = new WeakMap()
  const layerOf = (owner, paints) => { if (!layers.has(owner)) layers.set(owner, skyLayer(paints)); return layers.get(owner) }
  function paintSky() {
    skyDirty = false
    const scale = pageScale(), cw = Math.max(2, Math.ceil(container.clientWidth / scale)), ch = Math.max(2, Math.ceil(container.clientHeight / scale))
    if (skyEl.width !== cw || skyEl.height !== ch) { skyEl.width = cw; skyEl.height = ch }
    const css = c => `#${c.toString(16).padStart(6, '0')}`
    const still = layerOf(skyStill, skyStill.filter(b => b.z === SKY_Z))
    let horizon = 0
    for (const b of still.bands) horizon = Math.max(horizon, b.y + b.h)
    if (!horizon) for (const part of skyVeils) for (const v of layerOf(part, part.veils).bands) horizon = Math.max(horizon, v.y + v.h)
    horizon ||= 1
    const nextCacheKey = `${cw}:${ch}:${W}:${horizon}`
    if (nextCacheKey !== skyCacheKey) { clearSkyCanvasCache(); skyCacheKey = nextCacheKey }
    const down = y => Math.round(y / horizon * ch), tiles = Math.ceil(cw / W / 2) + 1
    const ink = p => (p.c != null ? css(p.c) : `rgb(${p.rgb.join(',')})`)
    const layRects = (ctx, layer, alpha) => {
      for (const p of layer.bands) { ctx.globalAlpha = alpha * (p.a ?? 1); ctx.fillStyle = ink(p); ctx.fillRect(0, down(p.y), cw, down(p.y + p.h) - down(p.y) + 1) }
      for (const p of layer.dither) {
        ctx.globalAlpha = alpha * (p.a ?? 1); ctx.fillStyle = ink(p)
        for (let k = -tiles; k <= tiles; k++) ctx.fillRect(Math.round(p.x - W / 2 + cw / 2 + k * W), down(p.y) + (p.y - Math.round(p.y)), p.w, p.h)
      }
      for (const p of layer.stars) {
        ctx.globalAlpha = alpha * (p.a ?? 1); ctx.fillStyle = ink(p)
        for (let k = -tiles; k <= tiles; k++) {
          if (k && (p.x * 7 + p.y * 3 + k) % 3) continue
          ctx.fillRect(Math.round((k & 1 ? W - p.x : p.x) - W / 2 + cw / 2 + k * W), Math.round(down(p.y) * (k ? 0.86 : 0.72) + (k & 1) * 9), p.w, p.h)
        }
      }
      ctx.globalAlpha = 1
    }
    const lay = (owner, layer, alpha) => {
      if (!layer.cacheable) { layRects(skyCtx, layer, alpha); return }
      let cached = skyCanvasCache.get(owner)
      if (!cached) {
        cached = document.createElement('canvas'); cached.width = cw; cached.height = ch
        layRects(cached.getContext('2d'), layer, 1)
        skyCanvasCache.set(owner, cached)
      }
      skyCtx.globalAlpha = alpha; skyCtx.drawImage(cached, 0, 0); skyCtx.globalAlpha = 1
    }
    skyCtx.clearRect(0, 0, cw, ch)
    lay(skyStill, still, 1)
    for (const part of skyVeils) { const shown = states[part.id]?.alpha ?? 1; if (shown > 0.004) lay(part, layerOf(part, part.veils), shown) }
    const top = 6
    for (const b of skyStill) if (b.z !== SKY_Z) { skyCtx.fillStyle = css(b.c); skyCtx.fillRect(Math.round(b.x - W / 2 + cw / 2), b.y + top, b.w, b.h) }
    for (const part of skyMoving) {
      const s = states[part.id]
      if (!s || s.alpha < 0.05) continue
      skyCtx.globalAlpha = s.alpha
      for (const b of part.boxes) { skyCtx.fillStyle = css(b.c); skyCtx.fillRect(Math.round(b.x + s.dx - W / 2 + cw / 2), b.y + s.dy + top, b.w, b.h) }
      skyCtx.globalAlpha = 1
    }
    const px = skyCtx.getImageData(0, 0, cw, ch).data
    gpu.setSkyPixels(px, cw, ch)
    dirty = true
  }

  // ---------------------------------------------------------------- camera & orbit
  const narrow = () => container.clientWidth < 700
  function pageScale() {
    const cw = Math.max(1, container.clientWidth)
    return Math.max(0.4, Math.min(2, narrow() ? cw / (W * 0.58) : cw / (W + 110)))
  }
  function updateBasis(yawDeg, pitchDeg) {
    const yr = yawDeg * DEG, pr = -pitchDeg * DEG
    const cy = Math.cos(yr), sy = Math.sin(yr), cp = Math.cos(pr), sp = Math.sin(pr)
    // YXZ Euler applied to (0,0,-1), (0,1,0), (1,0,0) matching Three.js camera basis
    camForward[0] = -sy * cp; camForward[1] = sp; camForward[2] = -cy * cp
    camRight[0] = cy; camRight[1] = 0; camRight[2] = -sy
    camUp[0] = sy * sp; camUp[1] = cp; camUp[2] = cy * sp
  }
  function frame() {
    updateBasis(yaw, pitch)
    const scale = pageScale() * userZoom, vw = container.clientWidth / scale, vh = container.clientHeight / scale
    const distance = vh / 2 / Math.tan(FOV * DEG / 2)
    const front = cut + DEPTH, cx = W / 2, cy = -H / 2, cz = DEPTH
    let lo = Infinity, hi = -Infinity
    for (const y of [34, -(H + 12)]) for (const z of [0, front]) {
      const py = y - cy, pz = z - cz
      const pDotF = py * camForward[1] + pz * camForward[2]
      const pDotU = py * camUp[1] + pz * camUp[2]
      const near = distance / Math.max(distance * 0.5, distance + pDotF)
      const s = pDotU * near
      if (s < lo) lo = s; if (s > hi) hi = s
    }
    const over = Math.max(0, hi - lo - vh)
    return { scale, vw, vh, cx, cy, cz, lo, hi, over, distance }
  }
  function layout() {
    const f = frame()
    onLayout({ pages: 1 + f.over / f.vh, tab, floors: floors.map(fl => Number(/^(\d+)F$/.exec(fl.label)?.[1])).filter(n => n >= 2) })
  }
  function pushCameraUniforms() {
    cameraDirty = false
    gpu.setUniforms({
      viewProj, lightVP, camPos, middleX: W / 2, lightDir: LIGHT_DIR,
      shadowBias, screenW: canvas.width, screenH: canvas.height,
    })
  }
  function applyCamera(immediate = false) {
    setDataset('cameraSettled', false)
    const f = frame()
    const limit = Math.max(0, (W + 120 - f.vw) / 2)
    panX = clamp(panX, -limit, limit)
    let offset = f.over ? f.hi - f.vh / 2 - scroll * f.over : (f.lo + f.hi) / 2
    let tx = f.cx + camUp[0] * offset + camRight[0] * panX
    let ty = f.cy + camUp[1] * offset + camRight[1] * panX
    let tz = f.cz + camUp[2] * offset + camRight[2] * panX
    if (focus) {
      const px = focus.x - f.cx, py = -focus.y - f.cy, pz = (focus.z ?? 14) - f.cz
      const pu = px * camUp[0] + py * camUp[1] + pz * camUp[2]
      const pr = px * camRight[0] + py * camRight[1] + pz * camRight[2]
      const uOff = f.over ? clamp(pu, f.lo + f.vh / 2 - 40, f.hi - f.vh / 2 + 40) : (f.lo + f.hi) / 2
      const rOff = focus.wide ? 0 : pr * 0.6
      tx = f.cx + camUp[0] * uOff + camRight[0] * rOff
      ty = f.cy + camUp[1] * uOff + camRight[1] * rOff
      tz = f.cz + camUp[2] * uOff + camRight[2] * rOff
    }
    camTarget[0] = tx; camTarget[1] = ty; camTarget[2] = tz
    camPos[0] = tx - camForward[0] * f.distance
    camPos[1] = ty - camForward[1] * f.distance
    camPos[2] = tz - camForward[2] * f.distance
    const aspect = container.clientWidth / Math.max(1, container.clientHeight)
    const near = Math.max(40, f.distance - 550), far = f.distance + 2600
    mat4PerspectiveZO(projMat, FOV * DEG, aspect, near, far)
    mat4LookAt(viewMat, camPos[0], camPos[1], camPos[2], tx, ty, tz, camUp[0], camUp[1], camUp[2])
    mat4Multiply(viewProj, projMat, viewMat)
    orbitDist = targetOrbitDist = f.distance
    orbitYaw = targetOrbitYaw = yaw
    orbitPitch = targetOrbitPitch = pitch
    cameraDirty = true
    if (immediate) setDataset('cameraSettled', !goal)
    dirty = true
  }
  function applyOrbitCamera() {
    updateBasis(orbitYaw, orbitPitch)
    camPos[0] = camTarget[0] - camForward[0] * orbitDist
    camPos[1] = camTarget[1] - camForward[1] * orbitDist
    camPos[2] = camTarget[2] - camForward[2] * orbitDist
    const aspect = container.clientWidth / Math.max(1, container.clientHeight)
    const near = Math.max(40, orbitDist - 550), far = orbitDist + 2600
    mat4PerspectiveZO(projMat, FOV * DEG, aspect, near, far)
    mat4LookAt(viewMat, camPos[0], camPos[1], camPos[2], camTarget[0], camTarget[1], camTarget[2], camUp[0], camUp[1], camUp[2])
    mat4Multiply(viewProj, projMat, viewMat)
    cameraDirty = true
    dirty = true
  }
  function setView(value) {
    view = Object.hasOwn(ANGLES, value) ? value : 'front'
    if (view === 'focus' && !selected) selected = agentHits.keys().next().value ?? null
    const hit = view === 'focus' ? agentHits.get(selected) : null
    focus = hit ? { x: (hit.x0 + hit.x1) / 2, y: (hit.y0 + hit.y1) / 2, z: hit.z } : view === 'focus' ? null : focus
    if (!['focus', 'project', 'floor'].includes(view)) { focus = null; userZoom = 1 }
    else userZoom = view === 'floor' ? 1 : 1.6
    goal = { yaw: ANGLES[view][0], pitch: ANGLES[view][1] }
    if (exploration) setExploration(false, true)
    layout()
    dirty = true
  }
  function setScroll(value) {
    const next = clamp(Number(value) || 0, 0, 1)
    if (next === scroll) return
    scroll = next
    invalidateRect()
    if (!exploration && !focus) applyCamera(true)
  }
  function setExploration(enabled, keep = false) {
    exploration = Boolean(enabled)
    canvas.style.touchAction = exploration ? 'none' : 'pan-y'
    canvas.style.cursor = exploration ? 'grab' : 'default'
    setDataset('exploration', exploration)
    if (exploration) { targetOrbitYaw = orbitYaw = yaw; targetOrbitPitch = orbitPitch = pitch; targetOrbitDist = orbitDist = Math.hypot(camPos[0] - camTarget[0], camPos[1] - camTarget[1], camPos[2] - camTarget[2]) }
    else if (!keep) { goal = { yaw: ANGLES[view][0], pitch: ANGLES[view][1] }; applyCamera(true) }
    dirty = true
  }

  // ---------------------------------------------------------------- picking + marker
  function matchAgents() {
    agentHits = new Map()
    if (!relief) return
    const taken = new Set()
    for (const agent of snapshot?.agents ?? []) {
      const want = [`${agent.project} · ${agent.title ?? ''}`.trim(), `${agent.project} · ${(agent.title ?? '').slice(0, 18)}`]
      const hit = relief.hits.find(h => !taken.has(h) && want.some(w => w.length > 4 && h.tip.startsWith(w)))
      if (hit) { taken.add(hit); agentHits.set(agent.id, hit) }
    }
    mark()
  }
  function mark() {
    const hit = selected ? agentHits.get(selected) : null
    const nextKey = hit ? `${hit.x0},${hit.y0},${hit.x1},${hit.y1},${hit.z}` : ''
    if (nextKey === markedKey) return
    markedKey = nextKey
    if (!hit) { gpu.removeBoxLayer('marker'); dirty = true; return }
    const z = hit.z + 12, x0 = hit.x0 - 2, x1 = hit.x1 + 2, y0 = hit.y0 - 2, y1 = hit.y1 + 1, n = 5
    const ends = [[x0, y0, n, 1], [x0, y0, 1, n], [x1 - n, y0, n, 1], [x1 - 1, y0, 1, n], [x0, y1 - 1, n, 1], [x0, y1 - n, 1, n], [x1 - n, y1 - 1, n, 1], [x1 - 1, y1 - n, 1, n]]
    for (let i = 0; i < 8; i++) packBoxAt(markerData, i * 4, ends[i][0], ends[i][1], ends[i][2], ends[i][3], z, 1, 0xffcf2e, FLAG_UNLIT)
    gpu.setBoxLayer('marker', markerData, 8, false)
    dirty = true
  }
  function buildHitGrid() {
    hitGrid = new Map(); hitZones = [14, cut + 14]; hitDynIdxs = []
    if (!relief?.hits.length) return
    for (let i = 0; i < relief.hits.length; i++) {
      const h = relief.hits[i]
      if (h.part) { hitDynIdxs.push(i); continue }
      const cx0 = Math.floor(h.x0 / HIT_CELL), cx1 = Math.floor(h.x1 / HIT_CELL)
      const cy0 = Math.floor(h.y0 / HIT_CELL), cy1 = Math.floor(h.y1 / HIT_CELL)
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        const key = `${h.z}:${cx}:${cy}`
        let bucket = hitGrid.get(key)
        if (!bucket) { bucket = []; hitGrid.set(key, bucket) }
        bucket.push(i)
      }
    }
  }
  function hitAt(event) {
    if (!relief) return null
    const r = (canvasRect ??= canvas.getBoundingClientRect())
    const ndcX = (event.clientX - r.left) / r.width * 2 - 1
    const ndcY = -((event.clientY - r.top) / r.height) * 2 + 1
    const tanHalf = Math.tan(FOV * DEG / 2), aspect = r.width / Math.max(1, r.height)
    const rx = ndcX * tanHalf * aspect, ry = ndcY * tanHalf
    const dx = camForward[0] + camRight[0] * rx + camUp[0] * ry
    const dy = camForward[1] + camRight[1] * rx + camUp[1] * ry
    const dz = camForward[2] + camRight[2] * rx + camUp[2] * ry
    const len = Math.hypot(dx, dy, dz) || 1
    const rdx = dx / len, rdy = dy / len, rdz = dz / len
    if (Math.abs(rdz) < 1e-4) return null
    for (const z of hitZones) {
      const k = (z - camPos[2]) / rdz, x = camPos[0] + rdx * k, y = -(camPos[1] + rdy * k)
      let best = -1
      const bucket = hitGrid?.get(`${z}:${Math.floor(x / HIT_CELL)}:${Math.floor(y / HIT_CELL)}`)
      if (bucket) {
        for (let bi = bucket.length - 1; bi >= 0; bi--) {
          const idx = bucket[bi], h = relief.hits[idx]
          if (x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) { best = idx; break }
        }
      }
      for (let di = hitDynIdxs.length - 1; di >= 0; di--) {
        const idx = hitDynIdxs[di]
        if (idx <= best) break
        const h = relief.hits[idx]
        if (h.z !== z) continue
        const s = states[h.part], ox = s?.dx ?? 0, oy = s?.dy ?? 0
        if (x >= h.x0 + ox && x <= h.x1 + ox && y >= h.y0 + oy && y <= h.y1 + oy) return h
      }
      if (best >= 0) return relief.hits[best]
    }
    return null
  }
  const agentOf = hit => { for (const [id, h] of agentHits) if (h === hit) return id; return null }
  let pointerDown = null, dragging = false
  const down = e => {
    pointerDown = { x: e.clientX, y: e.clientY, pan: panX, yaw: targetOrbitYaw, pitch: targetOrbitPitch }
    dragging = false
    if (exploration) canvas.style.cursor = 'grabbing'
  }
  const upEvent = e => {
    if (exploration) canvas.style.cursor = 'grab'
    if (!pointerDown || Math.hypot(pointerDown.x - e.clientX, pointerDown.y - e.clientY) > 6) { pointerDown = null; dragging = false; return }
    pointerDown = null; dragging = false
    const hit = hitAt(e), id = hit && agentOf(hit)
    if (id) { selectAgent(id); onSelect(id) }
    else if (hit) { const project = (snapshot?.projects ?? []).find(p => hit.tip.startsWith(`${p.name} ·`)); if (project) onSelect(null, project.name) }
  }
  const move = e => {
    if (pointerDown && e.buttons) {
      if (exploration) {
        dragging = true
        targetOrbitYaw = clamp(pointerDown.yaw - (e.clientX - pointerDown.x) * 0.25, -64, 64)
        targetOrbitPitch = clamp(pointerDown.pitch + (e.clientY - pointerDown.y) * 0.25, -3, 58)
        dirty = true; return
      }
      if (narrow()) { panX = pointerDown.pan - (e.clientX - pointerDown.x) / pageScale(); applyCamera(true); return }
    }
    const hit = hitAt(e)
    canvas.style.cursor = hit ? 'pointer' : exploration ? 'grab' : 'default'
    onHover(hit ? { id: agentOf(hit) ?? undefined, text: hit.tip, clientX: e.clientX, clientY: e.clientY } : null)
  }
  const wheel = e => {
    if (!exploration) return
    e.preventDefault()
    targetOrbitDist = clamp(targetOrbitDist * Math.exp(e.deltaY * 0.0015), 260, 3600)
    dirty = true
  }
  const leave = () => { canvas.style.cursor = exploration ? 'grab' : 'default'; onHover(null) }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointerup', upEvent)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('wheel', wheel, { passive: false })
  canvas.addEventListener('pointerleave', leave)

  function selectAgent(id) { selected = id ?? null; mark(); if (view === 'focus') setView('focus') }
  function projectBox(name) {
    const hits = (relief?.hits ?? []).filter(h => h.tip.startsWith(`${name} ·`))
    if (!hits.length) return null
    return { x: (Math.min(...hits.map(h => h.x0)) + Math.max(...hits.map(h => h.x1))) / 2, y: (Math.min(...hits.map(h => h.y0)) + Math.max(...hits.map(h => h.y1))) / 2, z: hits[0].z }
  }

  // ---------------------------------------------------------------- size
  function resize() {
    invalidateRect()
    const w = Math.max(container.clientWidth, 1), h = Math.max(container.clientHeight, 1)
    const next = renderResolution(w, h, globalThis.devicePixelRatio, pixelScale)
    if (next.bufferWidth !== renderSize.bufferWidth || next.bufferHeight !== renderSize.bufferHeight || canvas.width !== next.bufferWidth) {
      canvas.width = next.bufferWidth; canvas.height = next.bufferHeight
      gpu.resize(next.bufferWidth, next.bufferHeight)
      cameraDirty = true
    }
    renderSize = next
    setDataset('displayDpr', renderSize.nativeDpr); setDataset('renderDpr', renderSize.dpr)
    setDataset('bufferSize', `${canvas.width}x${canvas.height}`)
    skyDirty = true
    layout()
    if (!exploration) applyCamera(true)
    dirty = true
  }
  let densityQuery
  function densityChanged() { resize(); watchDensity() }
  function watchDensity() {
    densityQuery?.removeEventListener('change', densityChanged)
    densityQuery = matchMedia(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`)
    densityQuery.addEventListener('change', densityChanged, { once: true })
  }
  const observer = new ResizeObserver(resize); observer.observe(container)
  window.addEventListener('resize', resize); window.addEventListener('scroll', invalidateRect, { passive: true })
  resize(); watchDensity()

  // ---------------------------------------------------------------- frame loop
  function scheduleLoop() { if (!disposed && sceneVisible && !rafId) rafId = requestAnimationFrame(loop) }
  function stopLoop() { if (rafId) { cancelAnimationFrame(rafId); rafId = 0 } }
  function loop() {
    rafId = 0
    if (disposed || !sceneVisible) return
    const now = performance.now(), rawDt = now - lastTime, dt = Math.min(rawDt / 1000, 0.1); lastTime = now
    if (rawDt > 0 && rawDt < 1000) {
      frameSamples[sampleHead] = rawDt
      sampleHead = (sampleHead + 1) % 90
      if (sampleCount < 90) sampleCount++
    }
    if (playing) elapsed += dt
    let clock = elapsed
    if (lapse) {
      if (playing && lapse.playing) {
        if (lapse.hold > 0) { lapse.hold -= dt; if (lapse.hold <= 0) lapse.at = 0 }
        else { lapse.at += dt * lapse.speed / lapse.slotSeconds; if (lapse.at >= lapse.slots - 1) { lapse.at = lapse.slots - 1; lapse.hold = HOLD_SECONDS } }
      }
      clock = lapse.at * lapse.slotSeconds
      const slot = Math.floor(lapse.at)
      if (slot !== lapse.slot) {
        lapse.slot = slot
        const said = lapseClock(snapshot?.timeline, slot)
        onLapse({ at: slot, slots: lapse.slots, label: said.label, playing: lapse.playing })
        const night = said.hour >= 20 || said.hour < 6
        if (night !== lapse.night) { lapse.night = night; if (relief) useTown(night, `${night}:${townLayoutKey}`) }
      }
    }
    if (playing || lapse) tick(clock)
    if (playing) driveCars(elapsed)
    if (goal) {
      const blend = 1 - Math.exp(-dt * 7)
      yaw += (goal.yaw - yaw) * blend; pitch += (goal.pitch - pitch) * blend
      if (Math.abs(goal.yaw - yaw) < 0.02 && Math.abs(goal.pitch - pitch) < 0.02) { yaw = goal.yaw; pitch = goal.pitch; goal = null }
      applyCamera()
      skyDirty = true
    } else if (exploration) {
      const d = 1 - Math.exp(-dt * 10)
      const dy = targetOrbitYaw - orbitYaw, dp = targetOrbitPitch - orbitPitch, dd = targetOrbitDist - orbitDist
      if (Math.abs(dy) > 0.01 || Math.abs(dp) > 0.01 || Math.abs(dd) > 0.1 || dragging) {
        orbitYaw += dy * d; orbitPitch += dp * d; orbitDist += dd * d
        yaw = orbitYaw; pitch = orbitPitch
        applyOrbitCamera()
      }
    }
    setDataset('cameraSettled', !goal)
    if (skyDirty) paintSky()
    if (cameraDirty) pushCameraUniforms()
    if (dirty) { gpu.render(); dirty = false }
    scheduleLoop()
  }

  function setVisible(value) {
    const visible = Boolean(value)
    if (visible === sceneVisible) return
    sceneVisible = visible; lastTime = performance.now(); dirty = true
    if (visible) scheduleLoop(); else stopLoop()
    setDataset('rendering', visible ? 'active' : 'paused')
  }
  function getMetrics() {
    let sum = 0
    for (let i = 0; i < sampleCount; i++) sum += frameSamples[i]
    const frameMs = sampleCount ? sum / sampleCount : 0
    const s = gpu.getStats()
    return {
      postProcessing: false, ao: 'off', nativeDpr: renderSize.nativeDpr, dpr: renderSize.dpr, pixelScale,
      bufferWidth: canvas.width, bufferHeight: canvas.height,
      voxels: (relief?.boxes.length ?? 0) + totalMoving, city: city?.boxes.length ?? 0,
      parts: ranges.filter(r => r[1]).length, labels: relief?.texts.length ?? 0,
      drawCalls: s.drawCalls, triangles: s.boxCount * 6, geometries: 0,
      frameMs, fps: frameMs ? 1000 / frameMs : 0, backend,
    }
  }

  setExploration(false)
  setDataset('rendering', 'active'); setDataset('postProcessing', 'direct'); setDataset('projection', 'perspective')
  onReady({ backend, revision: 'lite1' })
  scheduleLoop()

  return {
    renderer: { domElement: canvas },
    selectAgent, setView, setVisible, setExploration, setScroll, getMetrics,
    setSnapshot(next, { tab: nextTab = tab } = {}) { snapshot = next; if (nextTab !== tab) { tab = nextTab; drawingText = '' } rebuild() },
    setQuiet(value) { quiet = Boolean(value) },
    setTheme(value) { const next = value === 'day' ? 'day' : 'night'; if (next === theme) return; theme = next; rebuild() },
    setSelectedProject(name) { selectedProject = name || null },
    focusProject(name) { const box = projectBox(name); if (!box) return false; focus = { ...box, wide: true }; selectedProject = name; setView('project'); return true },
    focusFloor(number) {
      const floor = floors.find(f => f.label === `${number}F`) ?? (Number(number) === 1 ? floors.find(f => f.label === '1F') : null)
      if (!floor) return false
      focus = { x: W / 2, y: floor.y - 26, wide: true }; setView('floor'); return true
    },
    resetCamera() { setView('front') },
    getVisibleAgents() { return [...agentHits.keys()] },
    get tab() { return tab },
    get storeyCount() { return floors.length },
    get quiet() { return quiet },
    get selectedProject() { return selectedProject },
    setPlaying(value) { playing = Boolean(value); dirty = true },
    setLapse({ playing: play, speed, at } = {}) {
      if (!lapse) return
      if (typeof play === 'boolean') { lapse.playing = play; if (play && lapse.at >= lapse.slots - 1) { lapse.at = 0; lapse.hold = 0 } }
      if (Number.isFinite(speed) && speed > 0) lapse.speed = speed
      if (Number.isFinite(at)) { lapse.at = clamp(at, 0, lapse.slots - 1); lapse.hold = 0 }
      lapse.slot = -1; dirty = true
    },
    setExploded() {}, setFacade() {}, setStats() {},
    setPixelScale(value) { pixelScale = MAX_PIXEL_SCALE.includes(value) ? value : 1; resize() },
    zoomBy(value) {
      if (!Number.isFinite(value) || value <= 0) return
      if (exploration) { targetOrbitDist = clamp(orbitDist / value, 260, 3600); dirty = true }
      else { userZoom = clamp(userZoom * value, 0.5, 4); layout(); applyCamera(true) }
    },
    screenshot() {
      if (cameraDirty) pushCameraUniforms()
      gpu.render()
      return canvas.toDataURL('image/png')
    },
    dispose() {
      if (disposed) return
      disposed = true; stopLoop(); observer.disconnect()
      window.removeEventListener('resize', resize); window.removeEventListener('scroll', invalidateRect); densityQuery?.removeEventListener('change', densityChanged)
      canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointerup', upEvent); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('wheel', wheel); canvas.removeEventListener('pointerleave', leave)
      clearOffice(); clearTownCache(); wordCache.clear(); gpu.dispose(); device?.destroy?.(); canvas.remove()
    },
  }
}
