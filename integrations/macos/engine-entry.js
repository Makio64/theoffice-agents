// Build-time bundled via esbuild into Contents/Resources/office-engine.js.
// Zero node:* imports, zero DOMParser, zero WebKit — emits zero-copy Float32Array command buffers
// directly into macOS CoreGraphics via JSObjectGetTypedArrayBytesPtr!
import {
  compileDrawList,
  encodeDrawOps,
  momentSchedule,
  onBeat,
  renderMenu,
  renderPeriod,
  renderSvg,
  renderTimelapse,
} from '../../plugin/lib/svg-client.mjs'

let facts = null
let today = '2026-10-26'
let deskKeys = {}
let currentScene = null
let currentView = 'live'
let currentQuiet = false
let currentTheme = 'auto'
let lastBin = null
const schedule = momentSchedule()

function setFacts(jsonStr) {
  try {
    facts = JSON.parse(jsonStr)
    if (facts && facts.now && facts.now.local_date) today = facts.now.local_date
    return true
  } catch {
    return false
  }
}

function setDeskKeys(jsonStr) {
  try {
    deskKeys = JSON.parse(jsonStr) || {}
    return true
  } catch {
    deskKeys = {}
    return false
  }
}

function todayDate() {
  return today
}

function encodePatterns(patterns) {
  const out = []
  if (!patterns) return out
  for (const id of Object.keys(patterns)) {
    const p = patterns[id]
    if (!p || !p.ops) continue
    const enc = encodeDrawOps(p.ops)
    // Copy slice because encodeDrawOps reuses its internal scratch buffer.
    const buf = new Float32Array(enc.buf.subarray(0, enc.length))
    out.push({
      id,
      x: p.x || 0,
      y: p.y || 0,
      w: p.w || 1,
      h: p.h || 1,
      tf: p.tf || null,
      buf,
      strings: enc.strings,
    })
  }
  return out
}

function renderDeckBinary(paramsJson) {
  const p = JSON.parse(paramsJson || '{}')
  const w = Math.max(320, Math.min(2400, Number(p.width) || 960))
  const row = p.kind === 'period'
    ? renderPeriod({
        unit: p.unit,
        back: Number(p.back) || 0,
        today: p.today || today,
        busy: !!p.busy,
        joined: !!p.joined,
        width: w,
        pressed: p.pressed || null,
      })
    : renderMenu({
        keys: p.keys || [],
        width: w,
        joined: !!p.joined,
        under: !!p.under,
        prompt: p.prompt,
        pressed: p.pressed || null,
      })
  const dl = compileDrawList(row.source)
  const fr = dl.frameBinary(0, { dirtyOnly: false })
  const buf = new Float32Array(fr.buf.subarray(0, fr.length))
  return {
    W: row.W,
    H: row.H,
    alt: row.alt || '',
    zones: row.zones || [],
    bg: dl.bg || '#191919',
    patterns: encodePatterns(dl.patterns),
    buf,
    strings: fr.strings,
  }
}

function renderSceneBinary(paramsJson, t) {
  if (!facts) return null
  const p = JSON.parse(paramsJson || '{}')
  currentView = p.view || 'live'
  currentQuiet = !!p.quiet
  currentTheme = p.theme || 'auto'
  const width = Math.max(360, Math.min(1088, Math.round(Number(p.width) || 960)))
  const scale = Number(p.scale) || 2
  const svgRaw = currentView === 'timelapse'
    ? renderTimelapse(facts, { width, card: true, scale })
    : renderSvg(facts, {
        view: currentView === 'live' ? 'all' : currentView,
        width,
        card: true,
        liveClock: true,
        surface: 'browser',
        theme: currentTheme,
        quiet: currentView === 'live' && currentQuiet,
        scale,
        conversation: (desk) => deskKeys[desk && desk.id] || null,
      })
  const beatSvg = currentView === 'timelapse'
    ? svgRaw
    : onBeat(svgRaw, 'to-', currentView === 'live' ? 440_000 : undefined)
  const dl = compileDrawList(beatSvg, { scheduleMoments: schedule, nowSec: Number(t) || 0 })
  currentScene = dl
  const patterns = encodePatterns(dl.patterns)
  const fr = dl.frameBinary(Number(t) || 0, { dirtyOnly: false })
  lastBin = fr
  return {
    vx: dl.vx || 0,
    vy: dl.vy || 0,
    w: dl.w || width,
    h: dl.h || 480,
    bg: dl.bg || '#0e1526',
    desks: dl.desks || [],
    tips: dl.tips || [],
    hasAnimations: !!dl.hasAnimations,
    patterns,
    buf: fr.buf,
    strings: fr.strings,
    nextDelay: dl.nextTime(Number(t) || 0),
  }
}

function stepSceneBinary(t) {
  if (!currentScene) return null
  const sec = Number(t) || 0
  const fr = currentScene.frameBinary(sec, { dirtyOnly: true })
  lastBin = fr
  return {
    t: fr.t,
    full: !!fr.full,
    dirty: fr.dirty,
    dirtyCount: fr.dirtyCount || 0,
    buf: fr.buf,
    strings: fr.strings,
    nextDelay: currentScene.nextTime(sec),
  }
}

function releaseLast() {
  lastBin = null
  currentScene = null
}

globalThis.OfficeEngine = {
  setFacts,
  setDeskKeys,
  todayDate,
  renderDeckBinary,
  renderSceneBinary,
  stepSceneBinary,
  releaseLast,
}
