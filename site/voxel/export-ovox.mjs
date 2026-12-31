/**
 * Pure Node exporter producing real `OVOX` v1 voxel scene binaries + sky RGBA
 * for native zero-WebView hosts (`integrations/ultra/office-pure*` on QuickJS-NG + wgpu).
 *
 * Library usage:
 *   import { exportOvoxScene } from './export-ovox.mjs'
 *   const { buffer, meta } = exportOvoxScene({ svg, night: true })
 *
 * CLI usage:
 *   node site/voxel/export-ovox.mjs <out.ovox> [--shift night|day] [--no-city]
 *   (or --meta <out.json> to also emit camera/bounds/text metadata)
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readDrawing } from './drawing.js'
import { buildRelief, sampleParts, DEPTH, SKY_Z } from './relief.js'
import { buildCity, streetCut } from './city.js'
import { encodeOvox, FLAG_CAST, packBoxAt, BOX_STRIDE_U32 } from './voxel-core.js'
import { buildSample } from './sample.mjs'

/** Render the drawing's sky bands/dither/stars/moon/sun into a compact RGBA buffer. */
function bakeSkyRgba(relief, skyW = 544, skyH = 320) {
  const skyBoxes = relief.boxes.filter(b => b.sky && b.z === SKY_Z)
  const skyThings = relief.boxes.filter(b => b.sky && b.z !== SKY_Z)
  let horizon = 0
  for (const b of skyBoxes) horizon = Math.max(horizon, b.y + b.h)
  horizon ||= 1
  const data = new Uint8Array(skyW * skyH * 4)
  const fill = (x0, y0, w, h, rgb) => {
    const r = (rgb >> 16) & 255, g = (rgb >> 8) & 255, b = rgb & 255
    const xa = Math.max(0, Math.floor(x0)), xb = Math.min(skyW, Math.ceil(x0 + w))
    const ya = Math.max(0, Math.floor(y0)), yb = Math.min(skyH, Math.ceil(y0 + h))
    for (let y = ya; y < yb; y++) {
      let off = (y * skyW + xa) * 4
      for (let x = xa; x < xb; x++) { data[off] = r; data[off + 1] = g; data[off + 2] = b; data[off + 3] = 255; off += 4 }
    }
  }
  const sy = skyH / horizon
  const sx = skyW / relief.W
  for (const b of skyBoxes) fill(b.x * sx, b.y * sy, Math.max(1, b.w * sx), Math.max(1, Math.ceil(b.h * sy) + 1), b.c)
  for (const b of skyThings) fill(b.x * sx, (b.y + 6) * sy, Math.max(1, b.w * sx), Math.max(1, b.h * sy), b.c)
  return { width: skyW, height: skyH, data }
}

/**
 * Build a complete `OVOX` v1 scene buffer (casters partitioned first for fast
 * shadow draws) plus optional label/camera metadata.
 */
export function exportOvoxScene({ svg, night = true, includeCity = true, skyWidth = 272, skyHeight = 160 } = {}) {
  const cut = streetCut(DEPTH)
  const drawing = readDrawing(svg, { prefix: 'v-' })
  const relief = buildRelief(drawing, { depth: DEPTH, cut })
  const { W, H, footY } = relief
  const allBoxes = []
  for (let i = 0; i < relief.boxes.length; i++) {
    const b = relief.boxes[i]
    if (!b.sky) allBoxes.push(b)
  }
  // Sample moving parts at t=0.5s so characters, typing arms, monitors, and interns render in lively poses.
  const sampled = sampleParts(relief.parts, 0.5)
  for (let i = 1; i < relief.parts.length; i++) {
    const p = relief.parts[i], s = sampled[i]
    if (!s || s.alpha < 0.5) continue
    const pane = p.clip
    const px0 = pane ? Math.max(pane.x0, 0) : 0, px1 = pane ? Math.min(pane.x1, W) : W
    for (let j = 0; j < p.boxes.length; j++) {
      const b = p.boxes[j]
      if (b.z < SKY_Z + 100) continue
      const x0 = Math.max(px0, b.x + s.dx), x1 = Math.min(px1, b.x + s.dx + b.w * s.wide)
      const y0 = pane ? Math.max(pane.y0, b.y + s.dy) : b.y + s.dy
      const y1 = pane ? Math.min(pane.y1, b.y + s.dy + b.h) : b.y + s.dy + b.h
      if (!(x1 > x0 && y1 > y0)) continue
      const c = s.fill && /^#[0-9a-f]{6}$/i.test(s.fill) ? parseInt(s.fill.slice(1), 16) : b.c
      allBoxes.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, z: b.z, t: b.t, c, cast: true })
    }
  }
  let cityBoxCount = 0
  let moverBoxCount = 0
  if (includeCity) {
    const city = buildCity({ W, H, footY, depth: DEPTH, night, edges: relief.edges })
    cityBoxCount = city.boxes.length
    for (let i = 0; i < city.boxes.length; i++) allBoxes.push(city.boxes[i])
    for (let i = 0; i < city.movers.length; i++) {
      const mv = city.movers[i], mx = mv.x ?? 0, my = mv.y ?? 0, mz = mv.z ?? 0
      for (let j = 0; j < mv.boxes.length; j++) {
        const b = mv.boxes[j]
        allBoxes.push({ x: mx + b.x, y: my + b.y, w: b.w, h: b.h, z: mz + b.z, t: b.t, c: b.c, cast: Boolean(b.cast) })
        moverBoxCount++
      }
    }
  }
  // Partition shadow casters first into [0..castCount)
  const packed = new Uint32Array(allBoxes.length * BOX_STRIDE_U32)
  let out = 0
  for (let i = 0; i < allBoxes.length; i++) {
    const b = allBoxes[i]
    if (!b.cast) continue
    packBoxAt(packed, out * 4, b.x, b.y, b.w, b.h, b.z, b.t, b.c, FLAG_CAST)
    out++
  }
  const castCount = out
  for (let i = 0; i < allBoxes.length; i++) {
    const b = allBoxes[i]
    if (b.cast) continue
    packBoxAt(packed, out * 4, b.x, b.y, b.w, b.h, b.z, b.t, b.c, 0)
    out++
  }
  const sky = bakeSkyRgba(relief, skyWidth, skyHeight)
  const buffer = encodeOvox({ width: W, height: H, footY, boxes: packed, sky })
  const meta = {
    version: 1,
    width: W,
    height: H,
    footY,
    depth: DEPTH,
    cut,
    night,
    boxCount: allBoxes.length,
    castCount,
    cityBoxCount,
    moverBoxCount,
    bytes: buffer.byteLength,
    sky: { width: sky.width, height: sky.height },
    camera: { yawDeg: -17, pitchDeg: 12, fovDeg: 26, center: [W / 2, -H / 2, DEPTH] },
    texts: relief.texts.map(t => ({
      text: t.spans.map(s => s.text).join(''),
      x: t.x, y: t.y, z: t.z, size: t.size, anchor: t.anchor,
      color: t.spans[0]?.fill ?? '#ffffff',
    })),
  }
  return { buffer, meta }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = process.argv.slice(2)
  const outPath = args[0]
  if (!outPath) {
    console.error('Usage: node site/voxel/export-ovox.mjs <out.ovox> [--shift night|day] [--no-city] [--meta out.json]')
    process.exit(1)
  }
  const shiftIdx = args.indexOf('--shift')
  const shift = shiftIdx >= 0 ? args[shiftIdx + 1] : 'night'
  const metaIdx = args.indexOf('--meta')
  const metaPath = metaIdx >= 0 ? args[metaIdx + 1] : null
  const includeCity = !args.includes('--no-city')
  const sample = buildSample('live')
  const svg = sample.drawing[shift === 'day' ? 'day' : 'night']
  const { buffer, meta } = exportOvoxScene({ svg, night: shift !== 'day', includeCity })
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  fs.writeFileSync(outPath, Buffer.from(buffer))
  if (metaPath) {
    fs.mkdirSync(path.dirname(path.resolve(metaPath)), { recursive: true })
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))
  }
  console.log(`Exported ${outPath}: ${meta.boxCount} boxes (${meta.castCount} cast), ${meta.bytes} B, sky ${meta.sky.width}x${meta.sky.height}, ${meta.texts.length} labels`)
}
