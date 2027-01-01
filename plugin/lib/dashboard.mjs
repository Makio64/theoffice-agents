// Local browser host for the same collector and drawings as the Claude pane. No agent settings are changed.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { collect } from './collect.mjs'
import { DESK_SOURCE, releaseDashboardCaches } from './agents.mjs'
import { claudeDirsOf, createHistoryWatch, othersOf, sessionDirsOf, watchOffice } from './dashboard-watch.mjs'
import { deskActions, refreshActivity, sameWork } from './dashboard-actions.mjs'
import { FRAME_VIEWS } from './frame-views.mjs'
import { ACTIONS_VERSION } from './shared-dashboard.mjs'
import { cacheFile, defaultCacheDir } from './cache.mjs'

// A menu-only session may never request a single page. Node caches each
// renderer after first use and keeps the waiting room and export APIs synchronous.
const require = createRequire(import.meta.url)
const annualRecap = async options => (await import('./annual-recap.mjs')).annualRecap(options)

const VIEWS = [...FRAME_VIEWS, 'timelapse']
const RANGES = ['yesterday', 'week', 'month']
const THEMES = ['auto', 'classic', 'christmas', 'nye']
const QUERY = new Set(['theme', 'token', 'view', 'range', 'back', 'quiet', 'zoom', 'width', 'screen', 'smooth', 'renderer'])
const HOST = '127.0.0.1'
// Require the matching list and opening protocol when reusing a detached server.
export { ACTIONS_VERSION }
const RESTART_WINDOW = 30 * 60_000
const SHARED_GRACE_MS = 8_000

// Keep exact export revisions in memory without pinning the parsed history,
// player or month SVG. These buffers never come from a client or from disk.
function compactRevision(saved) {
  if (Buffer.isBuffer(saved.data)) return
  delete saved.data.player
  try {
    const raw = require('node:v8').serialize(saved.data)
    if (raw.length >= 32 * 1024) saved.data = require('node:zlib').deflateRawSync(raw, { level: 1 })
  } catch { /* Custom renderers may supply non-serializable facts. Keep the original. */ }
}
/** Every interface of this computer: where a frame's server listens, so a screen on the same network reaches it. */
const LAN_HOST = '0.0.0.0'
/** A screen a frame fills (lib/frame-page.mjs), in its own device pixels. */
const SCREEN = { min: 240, max: 8192 }
/**
 * A frame's fit (fitScreen): the art's width moves in steps of `step` art pixels; a whole number of the screen's pixels
 * to an art pixel is kept where the building then still fills `crisp` of the screen's height; an art pixel is never
 * more than `pixel` of the screen's.
 */
const FIT = { step: 4, crisp: 0.9, pixel: 8 }
/**
 * How old a frame's drawing of a tab other than Live may be handed out again, whatever moved meanwhile: those tabs are
 * hours and days, read from across a room, and a month costs seconds to read. Live keeps the pages' own rule.
 */
const FRAME_AGE = { today: 30_000, week: 60_000, work: 60_000, month: 180_000 }
const MAX_PENDING = 12
/** The pane's Zoom: every tab's art drawn bigger (hooks/register.tsx ZOOM_SCALE; renderSvg's own scale is 2). */
const ZOOM_SCALE = 2.5
/**
 * The drawing's width when the page names none, and the bounds of one it names (the pane's svgWidth stops at 2400);
 * `upright`: a frame's waiting room for a screen held upright, where a narrow room stands bigger.
 */
const WIDTH = { default: 960, min: 320, max: 2400, upright: 520 }
/** A drawing whose desks only changed what they are doing waits this long to be drawn again (the pane's ACTIVITY_MS). */
const ACTIVITY_MS = 60_000
/** A comment line on the event stream this often, so no proxy or browser takes it for dead. */
const PING_MS = 25_000
/**
 * Pure browser modules served as they are from /lib/: the console's parts (svg-console/menu/period, period), the Agent
 * Recap player and scenes (recap-player.mjs), and svg-client.mjs's zero-node:* rendering closure for client-side /facts.
 * Nothing else under lib/ is served.
 */
export const PAGE_MODULES = [
  'svg-console.mjs', 'svg-menu.mjs', 'svg-period.mjs', 'period.mjs',
  'svg-client.mjs', 'svg.mjs', 'svg-beat.mjs', 'svg-canvas.mjs', 'svg-cowork.mjs', 'svg-drawlist.mjs', 'svg-festive.mjs', 'svg-kit.mjs',
  'svg-live.mjs', 'svg-loading.mjs', 'svg-month.mjs', 'svg-roof.mjs', 'svg-street.mjs', 'svg-timelapse.mjs', 'svg-today.mjs', 'svg-week.mjs', 'svg-work.mjs',
  'activity.mjs', 'cast.mjs', 'conversation-list.mjs', 'format.mjs', 'live-moments.mjs', 'model.mjs',
  'recap-player.mjs', 'recap-tracks.mjs', 'recap-facts.mjs', 'recap-scenes.mjs', 'recap-cards.mjs', 'recap-calendar.mjs', 'recap-quiz.mjs', 'recap-poster.mjs', 'recap-arcade.mjs', 'recap-busiest.mjs',
  'recap-share.mjs', 'recap-film.mjs', 'recap-titles.mjs', 'recap-touch.mjs', 'recap-set.mjs', 'recap-stage.mjs', 'recap-type.mjs', 'recap-year.mjs', 'recap-deck.mjs',
]
/** The office's sprites the recap paints with, baked from the drawing kit when first asked for (lib/recap-atlas.mjs). */
const RECAP_ART = 'recap-atlas.json'
/** The sound of a year's film (sounds/), as it is streamed: the film keeps its packets as they are (lib/recap-film.mjs). */
const RECAP_SOUND = 'recap-year.aac'
const LIB_DIR = path.dirname(fileURLToPath(import.meta.url))

/**
 * The recap this copy of The Office ships, as a short mark of its files: a server answers it on its page (the
 * X-Office-Recap header), so the pane's Recap key (scripts/dashboard.mjs `--recap`) never opens an older one's.
 */
export function recapBuild() {
  const mark = createHash('sha256')
  for (const name of fs.readdirSync(LIB_DIR).filter((file) => /^(?:recap-[\w-]+|annual-recap|dashboard-page)\.mjs$/.test(file)).sort()) {
    mark.update(`${name}\0`).update(fs.readFileSync(path.join(LIB_DIR, name)))
  }
  return mark.digest('base64url').slice(0, 22)
}

/** Only harmless view preferences are persisted; storage is fixed by the host, never selected by an HTTP request. */
export function dashboardPreferences(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some((key) => !['view', 'range', 'quiet', 'zoom', 'theme', 'backs'].includes(key))) throw new Error('Invalid preferences')
  const { view, range, quiet, zoom, theme, backs } = raw
  if (theme !== undefined && !THEMES.includes(theme)) throw new Error('Invalid theme')
  if (!VIEWS.includes(view) || !RANGES.includes(range) || typeof quiet !== 'boolean' || (zoom !== undefined && typeof zoom !== 'boolean') || !backs || typeof backs !== 'object' || Array.isArray(backs) || Object.keys(backs).some((key) => !['today', 'week', 'month'].includes(key))) throw new Error('Invalid preferences')
  for (const [unit, max] of [['today', 3660], ['week', 520], ['month', 1200]]) if (!Number.isInteger(backs[unit]) || backs[unit] < 0 || backs[unit] > max) throw new Error('Invalid calendar page')
  return { view, range, quiet, ...(theme ? { theme } : {}), ...(zoom === undefined ? {} : { zoom }), backs: { today: backs.today, week: backs.week, month: backs.month } }
}

function readPreferences(file) {
  if (!file) return null
  try {
    const stat = fs.lstatSync(file)
    return stat.isFile() && stat.size <= 4096 ? dashboardPreferences(JSON.parse(fs.readFileSync(file, 'utf8'))) : null
  } catch { return null }
}

function writePreferences(file, preferences) {
  if (!file) return
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid cache directory')
  fs.chmodSync(dir, 0o700)
  const temporary = path.join(dir, `.dashboard-${randomBytes(8).toString('hex')}.tmp`)
  try { fs.writeFileSync(temporary, `${JSON.stringify(preferences)}\n`, { flag: 'wx', mode: 0o600 });fs.renameSync(temporary, file) } finally { try { fs.unlinkSync(temporary) } catch {} }
}

function smallJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    const cleanup = () => { req.off('data', data);req.off('end', end);req.off('error', fail) }
    const fail = (error) => { cleanup();reject(error) }
    const data = (chunk) => {
      size += chunk.length
      if (size > 4096) { cleanup();req.resume();reject(new Error('Body is too large')) } else chunks.push(chunk)
    }
    const end = () => { cleanup();try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { reject(new Error('Invalid JSON')) } }
    req.on('data', data);req.once('end', end);req.once('error', fail)
  })
}

/** Only named views and bounded calendar pages ever reach the collector. */
export function dashboardSelection(params) {
  for (const key of params.keys()) {
    if (!QUERY.has(key) || params.getAll(key).length !== 1) throw new Error('Invalid query')
  }
  const view = params.get('view') ?? 'live'
  const range = params.get('range') ?? 'week'
  const raw = params.get('back') ?? '0'
  const quiet = params.get('quiet') ?? '0'
  const zoom = params.get('zoom') ?? '0'
  const width = params.get('width')
  const screen = params.get('screen')
  const theme = params.get('theme')
  const rendererMode = params.get('renderer')
  if (theme !== null && !THEMES.includes(theme)) throw new Error('Invalid theme')
  if (rendererMode !== null && rendererMode !== 'svg' && rendererMode !== 'canvas') throw new Error('Invalid renderer')
  const smooth = params.get('smooth') ?? '0'
  if (!VIEWS.includes(view) || !RANGES.includes(range) || !/^(0|[1-9]\d{0,3})$/.test(raw) || !['0', '1'].includes(quiet) || !['0', '1'].includes(zoom) || !['0', '1'].includes(smooth)) throw new Error('Invalid selection')
  if (width !== null && (!/^[1-9]\d{2,3}$/.test(width) || Number(width) < WIDTH.min || Number(width) > WIDTH.max)) throw new Error('Invalid width')
  if (screen !== null && !screenOf(screen)) throw new Error('Invalid screen')
  const back = Number(raw)
  if (back > (view === 'month' ? 1200 : view === 'today' ? 3660 : 520)) throw new Error('Page is too old')
  if ((view === 'live' || view === 'timelapse') && back) throw new Error('This view has no calendar pages')
  // Quiet is the Live tab's alone, as in the pane: elsewhere it draws nothing different, so it is not a selection of its own
  return {
    ...(theme && view === 'live' ? { theme } : {}), view, range: view === 'timelapse' ? range : 'week', back, ...(quiet === '1' && view === 'live' ? { quiet: true } : {}),
    ...(zoom === '1' ? { zoom: true } : {}), ...(width === null ? {} : { width: Number(width) }),
    // a frame's alone: the drawing as it glides, not stepped on the pane's beat
    ...(screen === null ? {} : { screen, ...(smooth === '1' ? { smooth: true } : {}) }),
  }
}

/** A screen as a page names it, `2360x1640` (device pixels, each side SCREEN.min to SCREEN.max): [wide, high], else null. */
function screenOf(screen) {
  const sides = /^([1-9]\d{2,3})x([1-9]\d{2,3})$/.exec(typeof screen === 'string' ? screen : '')?.slice(1).map(Number)
  return sides?.every((side) => side >= SCREEN.min && side <= SCREEN.max) ? sides : null
}

/**
 * The drawing that fills a screen, for a frame: the screen's own shape, the building as big on it as it can stand whole.
 * A wider drawing is a lower building (more rooms to a floor), so the art is drawn as narrow as the building still fits
 * the height the screen then leaves it (found by halving, on a grid of FIT.step art pixels), and what the building does
 * not fill grows bedrock under its commits line (renderSvg's minHeight). An art pixel is then some number of the
 * screen's own, 2.8 say; where the whole number just under it still has the building fill FIT.crisp of the height, that
 * one is drawn instead, pixel for pixel. Never bigger than FIT.pixel of the screen's pixels: a small office is not
 * blown up to fill a wall. A building too high at every width comes at the widest, for the page to scale down.
 * A screen held upright, and a view that has an upright plan (`upright`: renderSvg's `tall`, the Month's calendar over
 * its directory): where the building as it is drawn wide leaves the sky more of the screen than FIT.crisp allows (a
 * Month's two rooms side by side fill two thirds of an iPad held tall), the upright plan is fitted too, and drawn when
 * it stands whole and fills more.
 * `drawAt({ width, minHeight?, tall? })` draws one size (CSS px, as renderSvg takes them; no minHeight: the building's
 * own height). `hint`: the narrowest art the last drawing of this screen fitted, tried first, since most redraws change
 * no height. `measure` estimates natural height in art pixels without painting, to propose a hint on a new screen.
 * Returns `{ svg, size, narrowest }`: `size` what the drawing was drawn with, `narrowest` the next hint.
 */
export function fitScreen(screen, drawAt, { hint = 0, upright = false, measure = null } = {}) {
  const [wide, high] = screenOf(screen) ?? []
  if (!wide) throw new Error('Invalid screen')
  const most = WIDTH.max / 2
  const snap = (across) => Math.round(across / FIT.step) * FIT.step
  const least = Math.min(most, Math.max(WIDTH.min / 2, snap(Math.ceil(wide / FIT.pixel / FIT.step) * FIT.step)))
  // the rows of art the screen holds when the art is `across` wide
  const rowsAt = (across) => Math.max(1, Math.floor((across * high) / wide))
  const near = hint ? Math.min(most, Math.max(least, snap(hint))) : 0
  // one plan fitted (`plan`: nothing, or { tall: true }): its size, and how much of the screen's height the building fills
  const fit = (plan) => {
    // the building's own height where the art is `across` wide, drawn once
    const heights = new Map()
    const heightAt = (across) => {
      if (!heights.has(across)) heights.set(across, Number(/\bviewBox="0 0 \d+ (\d+)"/.exec(drawAt({ width: across * 2, ...plan }))?.[1]))
      return heights.get(across)
    }
    const fits = (across) => heightAt(across) <= rowsAt(across)
    const search = (height) => {
      let result = most
      for (let low = least / FIT.step, top = most / FIT.step; low <= top;) {
        const middle = (low + top) >> 1
        const across = middle * FIT.step
        if (height(across) <= rowsAt(across)) { result = across;top = middle - 1 } else low = middle + 1
      }
      return result
    }
    let narrowest = near && fits(near) && (near === least || !fits(near - FIT.step)) ? near : 0
    if (!narrowest && measure) {
      // A crowded office can shed the line or some desks. Check both sides of the estimated boundary
      // against the real drawing, and fall back to the normal search if either layout changed.
      const estimate = (across) => measure({ width: across * 2, ...plan })
      const candidate = search(estimate)
      const agrees = (across) => heightAt(across) === estimate(across)
      if (agrees(candidate) && (candidate === least || agrees(candidate - FIT.step))) narrowest = candidate
    }
    if (!narrowest) narrowest = search(heightAt)
    let across = narrowest
    let rows = rowsAt(narrowest)
    // pixel for pixel when that costs the building little of the screen
    const pixel = Math.floor(wide / narrowest)
    if (pixel >= 1 && fits(narrowest)) {
      const whole = Math.floor(wide / pixel)
      const held = Math.floor(high / pixel)
      if (whole <= most && heightAt(whole) <= held && heightAt(whole) >= FIT.crisp * held) { across = whole;rows = held }
    }
    return { size: { width: across * 2, minHeight: rows * 2, ...plan }, narrowest, fill: heightAt(across) / rows }
  }
  let best = fit({})
  if (upright && high > wide && best.fill < FIT.crisp) {
    const stood = fit({ tall: true })
    if (stood.fill <= 1 && stood.fill > best.fill) best = stood
  }
  return { svg: drawAt(best.size), size: best.size, narrowest: best.narrowest }
}

export function dashboardSelectionParams(selection) {
  return new URLSearchParams(Object.entries(selection).map(([key, value]) => [key, key === 'quiet' || key === 'zoom' || key === 'smooth' ? (value ? '1' : '0') : String(value)]))
}

/** What each tab shows, for a reader that cannot see it (the pane's own words, hooks/register.tsx TABS). */
const ALT = {
  live: "the live office of your coding agents in pixel art, floor by floor, one room per project, every desk and what it is doing, what they did this week in the basement, and today's commits on a train under it",
  today: 'today in pixel art, the time clock and the timesheets',
  week: 'this week in pixel art, the office tower',
  month: 'this month in pixel art, the wall calendar and the building directory',
  work: 'what they did in pixel art, one room per kind of work',
  timelapse: 'a timelapse in pixel art, every desk coming and going slot by slot, on a loop',
}
const PAST_ALT = { today: 'the time clock and the timesheets', week: 'the office tower', month: 'the wall calendar and the building directory', work: 'what they did, one room per kind of work' }

/**
 * The facts with every busy desk doing one and the same thing and no tool call counted: what changes with every tool
 * call (the pane's calmFacts). Two facts whose calm drawings match differ only in that.
 */
export function calmFacts(facts) {
  const desks = (facts.live?.desks ?? []).map((d) => (d.state === 'working' ? { ...d, activity: { kind: 'tools' } } : d))
  const projects = Array.isArray(facts.projects) ? facts.projects.map((p) => ({ ...p, tool_calls: 0, activity: {} })) : facts.projects
  return { ...facts, live: { ...facts.live, desks }, projects, totals: { ...facts.totals, tool_calls: 0, activity: {} } }
}

/** The moment a drawing's clocks are phased from: now, when the facts are of now; else the facts' own now. */
function anchorOf(facts, now) {
  const at = Date.parse(facts.now?.iso ?? '')
  if (Number.isFinite(now) && Number.isFinite(at) && now >= at - 60_000 && now <= at + 86_400_000) return now
  return Number.isFinite(at) ? at : undefined
}

/**
 * Shared pure renderers keep the browser's office identical to the other hosts' office: the pane's card, its Quiet and
 * its Zoom, at the width the page asks for. `previous` is the drawing the page shows of this selection: when the new
 * facts draw the same (its clocks phased as they were), or only change what busy desks are doing within ACTIVITY_MS,
 * it is handed back as it is, so a page never reloads a drawing (and restarts its walkers) for nothing.
 */
/**
 * Fast structural check matching renderSvg's inputs: avoids painting 1-3 SVGs on unchanged or tool-only refreshes.
 * When `calm` is true, ignores busy-desk activity and project/total tool counts (matching calmFacts).
 * Live's rolling end time follows the same clock as `now`. Its display changes in ten-minute steps.
 */
function sameVisualFacts(a, b, view, calm) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const aKeys = Object.keys(a), bKeys = Object.keys(b)
  if (aKeys.length !== bKeys.length) return false
  for (const key of aKeys) {
    if (!Object.hasOwn(b, key)) return false
    if (key === 'generated_at' || key === 'sources') continue
    if (key === 'range' && view === 'live' && a.range && b.range && a.range.to === a.now?.iso && b.range.to === b.now?.iso) {
      if (!isDeepStrictEqual(a.range, { ...b.range, to: a.range.to })) return false
      continue
    }
    if (key === 'now') {
      const na = a.now, nb = b.now
      if (na === nb) continue
      if (!na || !nb || na.local_date !== nb.local_date || na.hour !== nb.hour || na.weekday !== nb.weekday || na.is_night !== nb.is_night) return false
      if (view === 'live') {
        const ta = Date.parse(na.iso ?? ''), tb = Date.parse(nb.iso ?? '')
        if (!Number.isFinite(ta) || !Number.isFinite(tb) || Math.floor(ta / 600_000) !== Math.floor(tb / 600_000)) return false
      } else if (na.local_time !== nb.local_time) return false
      continue
    }
    if (calm && key === 'live') {
      const la = a.live, lb = b.live
      if (la === lb) continue
      if (!la || !lb) return false
      const da = la.desks, db = lb.desks
      if (Array.isArray(da) && Array.isArray(db)) {
        if (da.length !== db.length) return false
        for (let i = 0; i < da.length; i++) {
          if (da[i] === db[i]) continue
          const x = da[i], y = db[i]
          if (!x || !y || x.state !== y.state) return false
          if (x.state === 'working') {
            const xk = Object.keys(x), yk = Object.keys(y)
            if (xk.length !== yk.length) return false
            for (const f of xk) if (f !== 'activity' && !isDeepStrictEqual(x[f], y[f])) return false
          } else if (!isDeepStrictEqual(x, y)) return false
        }
        const lka = Object.keys(la), lkb = Object.keys(lb)
        if (lka.length !== lkb.length) return false
        for (const f of lka) if (f !== 'desks' && !isDeepStrictEqual(la[f], lb[f])) return false
        continue
      }
    }
    if (calm && key === 'projects') {
      const pa = a.projects, pb = b.projects
      if (pa === pb) continue
      if (Array.isArray(pa) && Array.isArray(pb)) {
        if (pa.length !== pb.length) return false
        for (let i = 0; i < pa.length; i++) {
          if (pa[i] === pb[i]) continue
          const x = pa[i], y = pb[i]
          if (!x || !y) return false
          const xk = Object.keys(x), yk = Object.keys(y)
          if (xk.length !== yk.length) return false
          for (const f of xk) if (f !== 'tool_calls' && f !== 'activity' && !isDeepStrictEqual(x[f], y[f])) return false
        }
        continue
      }
    }
    if (calm && key === 'totals') {
      const ta = a.totals, tb = b.totals
      if (ta === tb) continue
      if (!ta || !tb) return false
      const tka = Object.keys(ta), tkb = Object.keys(tb)
      if (tka.length !== tkb.length) return false
      for (const f of tka) if (f !== 'tool_calls' && f !== 'activity' && !isDeepStrictEqual(ta[f], tb[f])) return false
      continue
    }
    if (!isDeepStrictEqual(a[key], b[key])) return false
  }
  return true
}

function sameConversations(a, b, conversation) {
  if (!conversation) return true
  const da = a?.live?.desks, db = b?.live?.desks
  if (!Array.isArray(da) || !Array.isArray(db) || da.length !== db.length) return false
  for (let i = 0; i < da.length; i++) {
    if (conversation(da[i])?.key !== conversation(db[i])?.key) return false
  }
  return true
}

export async function renderDashboard(selection, { collectFacts = collect, previous = null, now = Date.now(), conversation, includeText = true } = {}) {
  const { view, range, back } = selection
  const lapse = view === 'timelapse'
  const options = lapse ? { view: 'all', range, timeline: true, novi: false } : { view: view === 'live' ? 'all' : view, back }
  let facts
  try { facts = await collectFacts({ ...options, series: true }) } catch {
    // The CLI makes the same recovery from a broken incremental cache.
    facts = await collectFacts({ ...options, series: true, resetCache: true })
  }
  if (!facts || facts.error) throw new Error('Could not read agent activity')
  if (view === 'live' && previous && now - previous.at < ACTIVITY_MS && sameWork(previous.facts, facts)) return previous
  const width = selection.width ?? WIDTH.default
  const scale = selection.zoom ? { scale: ZOOM_SCALE } : {}
  const canCompare = typeof previous?.plain === 'string' && previous.facts && (previous.fit != null) === (selection.screen != null)
  if (canCompare && !lapse && sameConversations(previous.facts, facts, conversation)) {
    if (sameVisualFacts(previous.facts, facts, view, false)) return previous
    if (now - previous.at < ACTIVITY_MS && sameVisualFacts(previous.facts, facts, view, true)) return previous
  }
  const { liveFrameHeight, onBeat, renderSvg, renderTimelapse } = require('./svg.mjs')
  // a frame's drawing fills its screen (`fit`, fitScreen's size): the whole picture, sky and ground, not the pane's card
  const draw = (f, clockAt, fit = null) => renderSvg(f, {
    view: view === 'live' ? 'all' : view, liveClock: true, conversation, surface: 'browser', theme: selection.theme, ...(clockAt === undefined ? {} : { clockAt }),
    ...(selection.quiet === true ? { quiet: true } : {}), ...(fit ? { ...fit, skyFill: true } : { width, card: true, ...scale }),
  })
  let comparedPlain
  if (canCompare && !lapse) {
    comparedPlain = draw(facts, previous.clockAt, previous.fit)
    if (comparedPlain === previous.plain) return previous
    if (now - previous.at < ACTIVITY_MS) {
      previous.calm ??= draw(calmFacts(previous.facts), previous.clockAt, previous.fit)
      if (draw(calmFacts(facts), previous.clockAt, previous.fit) === previous.calm) return previous
    }
  }
  let svg, clockAt, fitted
  if (lapse) {
    svg = renderTimelapse(facts, { width, card: true, ...scale })
    if (previous?.svg === svg) return previous
  } else {
    clockAt = anchorOf(facts, now)
    // the Month has an upright plan (lib/svg-month.mjs: its calendar over its directory), for a screen held tall
    fitted = selection.screen ? fitScreen(selection.screen, (size) => draw(facts, clockAt, size), {
      hint: previous?.fitAt ?? 0, upright: view === 'month',
      measure: view === 'live' ? ({ width }) => liveFrameHeight(facts, { width, quiet: selection.quiet }) : null,
    }) : null
    const plain = fitted ? fitted.svg : (clockAt === previous?.clockAt && comparedPlain !== undefined ? comparedPlain : draw(facts, clockAt))
    svg = selection.smooth === true ? plain : onBeat(plain, 'to-', view === 'live' ? 440_000 : undefined)
    var renderedPlain = plain
  }
  const { renderOffice, renderStatus, toPlain } = require('./ascii.mjs')
  const status = renderStatus(facts, { width: 120 })
  const scene = facts.range?.back && PAST_ALT[view] ? `${facts.range.label} in pixel art, ${PAST_ALT[view]}` : ALT[view]
  const said = {
    text: includeText ? toPlain(lapse ? require('./ascii-timelapse.mjs').renderTimelapseText(facts, { width: 100 }) : renderOffice(facts, { view, width: 100 })) : '',
    label: facts.range?.label ?? 'The Office',
    status,
    alt: `The Office, ${scene}. Right now: ${status.replace(/^\S+ /u, '')}`,
    generatedAt: facts.generated_at ?? new Date().toISOString(),
    // today's date as the strip's calendar counts its pages (the pane's dayNow)
    today: /^\d{4}-\d\d-\d\d$/.test(facts.now?.local_date ?? '') ? facts.now.local_date : '',
    // Kept only by the server: exports use this exact revision, without sending raw session facts to the browser.
    facts,
  }
  if (lapse) return { svg, ...said }
  // on the beat as the pane puts it (lib/svg-beat.mjs): its animations aligned, so a browser repaints less. A frame
  // that asks for it (smooth) gets the drawing as it glides: its screen is all it has to draw
  return { svg, plain: renderedPlain, clockAt, at: now, ...(fitted ? { fit: fitted.size, fitAt: fitted.narrowest } : {}), ...said }
}

/** Today's date here, YYYY-MM-DD, as the collector names a day. */
function localDate(at = new Date()) {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`
}

/** What the server keeps of a drawing and never sends: the facts and what it compares the next facts against. */
/** Full theoffice/1 facts for authorized loopback /facts consumers, with local home/cache/workspace paths stripped. */
export function publicFactsOf(facts, { conversation, groups } = {}) {
  const src = facts.sources
  const safeSources = src ? {
    ...(src.ms ? { ms: src.ms } : {}),
    ...(typeof src.files_scanned === 'number' ? { files_scanned: src.files_scanned } : {}),
    ...(typeof src.files_from_cache === 'number' ? { files_from_cache: src.files_from_cache } : {}),
    ...(typeof src.git_repos === 'number' ? { git_repos: src.git_repos } : {}),
    ...(src.novi ? { novi: src.novi } : {}),
  } : undefined
  const live = facts.live && typeof facts.live === 'object' ? {
    ...facts.live,
    ...(Array.isArray(facts.live.desks) ? {
      desks: facts.live.desks.map(source => {
        const { project_path: _pp, pid: _pid, ...desk } = source
        // Bind the action to the desk itself. Short display IDs can collide across accounts.
        const action = conversation?.(source)
        if (action) desk.conversation = action
        return desk
      }),
    } : {}),
  } : facts.live
  const projects = Array.isArray(facts.projects)
    ? facts.projects.map(({ path: _path, worktrees: _wt, ...proj }) => ({ ...proj, worktrees: [] }))
    : facts.projects
  const notes = Array.isArray(facts.notes)
    ? facts.notes.map((n) => (typeof n === 'string' && n.startsWith('no transcripts found under ') ? 'no transcripts found' : n))
    : facts.notes
  return {
    ...facts,
    ...(groups ? { groups } : {}),
    ...(live !== undefined ? { live } : {}),
    ...(projects !== undefined ? { projects } : {}),
    ...(notes !== undefined ? { notes } : {}),
    ...(safeSources ? { sources: safeSources } : {}),
  }
}

const PRIVATE = new Set(['facts', 'plain', 'calm', 'clockAt', 'at', 'player', 'fit', 'fitAt'])
const publicOf = (version) => {
  const out = {}
  for (const key in version) if (!PRIVATE.has(key)) out[key] = version[key]
  return out
}

/** The waiting room the pane shows while a tab's facts are read the first time (svg-loading.mjs), as a card. */
export function waitingDrawing(selection, { night = false } = {}) {
  const { onBeat, renderLoading } = require('./svg.mjs')
  const kind = selection.back ? 'past' : selection.view === 'today' ? 'today' : selection.view === 'month' ? 'month' : 'week'
  return onBeat(renderLoading(kind, { width: selection.width ?? WIDTH.default, card: true, night }), 'ld-')
}

const scriptHash = (script) => `sha256-${createHash('sha256').update(script).digest('base64')}`
const exportCsp = (script) => `default-src 'none'; style-src 'unsafe-inline'; script-src ${script ? `'${scriptHash(script)}'` : "'none'"}; img-src blob: data:; media-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`

/** The exact same pure exporters used by office.mjs. No request ever selects a filesystem path or command. */
export function dashboardExport(data, selection, { part = 'whole', format = 'html' } = {}) {
  if (selection.view !== 'month' || !data.facts) throw new Error('Month data is required')
  const formats = part === 'stats' ? ['html', 'csv', 'json'] : ['html', 'svg', 'png', 'gif', 'video']
  if (!['calendar', 'directory', 'whole', 'stats'].includes(part) || !formats.includes(format)) throw new Error('Invalid export')
  const facts = data.facts
  const date = /^\d{4}-\d\d-\d\d$/.test(facts.now?.local_date ?? '') ? facts.now.local_date : 'month'
  const name = `theoffice-month-${date}-${part}`
  let body
  let extension = format
  let script
  if (part === 'stats') {
    const { monthStats, statsCsv, statsJson, statsPage } = require('./month-stats.mjs')
    const stats = monthStats(facts)
    body = format === 'csv' ? statsCsv(stats) : format === 'json' ? statsJson(stats)
      : statsPage(stats, { svg: data.svg ?? require('./svg.mjs').renderSvg(facts, { view: 'month', width: 960, card: true }) })
  } else {
    const { cropRoom, renderSvg } = require('./svg.mjs')
    const whole = renderSvg(facts, { view: 'month', width: 960, rooms: part !== 'whole' })
    const svg = part === 'whole' ? whole : cropRoom(whole, part, `The Office, ${part}, ${facts.range?.label ?? ''}`)
    if (!svg) throw new Error('This month has no such room')
    if (format === 'svg') body = svg
    else {
      const { renderMonthPage, MONTH_JS } = require('./month-page.mjs')
      extension = 'html'
      script = MONTH_JS
      body = renderMonthPage({ svg, room: part, label: facts.range?.label ?? '', name, auto: format === 'html' ? undefined : format, scriptHash: scriptHash(MONTH_JS) })
    }
  }
  return {
    body,
    type: { html: 'text/html; charset=utf-8', svg: 'image/svg+xml', csv: 'text/csv; charset=utf-8', json: 'application/json; charset=utf-8' }[extension],
    headers: { 'Content-Security-Policy': exportCsp(script), ...(extension !== 'html' ? { 'Content-Disposition': `attachment; filename="${name}.${extension}"` } : {}) },
  }
}

export function authorized(value, token) {
  const actual = Buffer.from(value ?? '')
  const expected = Buffer.from(token)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** A capability token a host hands us (Antigravity's pane token): printable, no spaces, long enough to guess at no cost. */
function hostToken(value) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{16,512}$/.test(value)) throw new Error('A host token must be 16 to 512 printable characters')
  return value
}

/** A frame's link, as the launcher keeps it (scripts/dashboard.mjs): 32 URL-safe characters. */
function frameTokenOf(value) {
  if (typeof value !== 'string' || !/^[\w-]{32}$/.test(value)) throw new Error('A frame token must be 32 URL-safe characters')
  return value
}

function isPrivateOrLocalIpv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b] = parts
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
}

/**
 * The name a screen on the network may call this server by, to a frame's server: a private/loopback IPv4 address or a
 * `.local` name (Bonjour), on our port. Never a domain or public IP: a foreign page that points its own name at this
 * computer (DNS rebinding) is turned away before its token is even looked at.
 */
export function lanOrigin(host, port) {
  const name = /^((?:\d{1,3}\.){3}\d{1,3}|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.local):(\d{1,5})$/.exec(String(host ?? '').toLowerCase())
  if (!name || Number(name[2]) !== port) return null
  if (!name[1].endsWith('.local') && !isPrivateOrLocalIpv4(name[1])) return null
  return `http://${name[1]}:${port}`
}

const isLoopback = (address) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'

/** What a frame's page may be told to show (`/frame?view=…&rotate=…&smooth=1`): a tab, the minutes each tab stays when it turns, and its drawings as they glide. */
export function frameOptions(params) {
  for (const key of params.keys()) if (!['token', 'view', 'rotate', 'smooth'].includes(key) || params.getAll(key).length !== 1) throw new Error('Invalid query')
  const view = params.get('view') ?? 'live'
  const rotate = params.get('rotate') ?? '0'
  const smooth = params.get('smooth') ?? '0'
  if (!FRAME_VIEWS.includes(view) || !/^(0|[1-9]\d{0,2})$/.test(rotate) || !['0', '1'].includes(smooth)) throw new Error('Invalid frame')
  return { view, rotate: Number(rotate), smooth: smooth === '1' }
}

/**
 * Starts a loopback-only capability URL. `renderer` is injectable so tests never inspect the user's transcripts.
 * All renders are serialized, including different tabs, since they share one incremental collector cache.
 * A host that frames the page in a pane of its own (Antigravity's side pane) passes the token it adds to the page's URL
 * (`hostTokens`, accepted beside our own on every route), the query fields it adds besides (`hostParams`, dropped before
 * anything reads the query), whether it may name the server `localhost` as well as 127.0.0.1 (`localhostAlias`), and
 * whether the page may stop the server (`stoppable`: not when the host owns its life).
 * While a page listens on /events, `watcher` (lib/dashboard-watch.mjs) looks at the agents' files and each change it
 * sees is pushed to the pages, which ask for their drawing again; the cached drawings of now are dropped at once.
 * `idleMs` (0: never) stops a server no page has listened to or asked anything of for that long.
 * `frame` ({ token, lan? }) is the one way out of this computer: the server also answers `/frame`, a page that fills a
 * screen with the office (lib/frame-page.mjs), and listens on the network (`lan: false` keeps it on this computer) for
 * a tablet or a picture frame to open it. The frame's token is a link of its own, kept by the launcher so the address
 * a screen was given stays good, and it only looks: the frame's page, the drawings of now, their waiting room and the
 * event stream. Our own token stays this computer's: it is refused from anywhere else.
 */
export async function startDashboard({ port = 0, renderer = renderDashboard, collectFacts = collect, collectYear = annualRecap, opener, cacheMs = 5000, initialSelection = null, preferenceFile = path.join(defaultCacheDir(), 'dashboard-preferences.json'), sharedToken = null, hostTokens = [], hostParams = [], localhostAlias = false, stoppable = true, watcher = watchOffice, idleMs = 0, frame = null } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Port must be an integer from 0 to 65535')
  if (!Number.isInteger(idleMs) || idleMs < 0) throw new Error('idleMs must be a whole number of milliseconds')
  const recapMark = recapBuild() // of the files this server started with, whatever replaces them later
  const initial = initialSelection == null ? null : dashboardSelection(dashboardSelectionParams(initialSelection))
  const token = randomBytes(24).toString('base64url')
  const paneTokens = hostTokens.map(hostToken)
  const frameToken = frame ? frameTokenOf(frame.token) : null
  const shared = sharedToken !== null
  if (shared && (frame || paneTokens.length || typeof sharedToken !== 'string' || !/^[\w-]{32}$/.test(sharedToken))) throw new Error('Invalid shared dashboard configuration')
  const restartable = stoppable && !shared && !frameToken && !paneTokens.length
  // A browser cannot launch a local process. While stopped, leave only the
  // authenticated page and lifecycle controls available for a bounded time.
  let restartTimer = null
  let restartUntil = 0
  let epoch = 0
  const onLan = frame != null && frame.lan !== false
  const ignored = hostParams.filter((key) => /^[A-Za-z][\w-]{0,40}$/.test(key) && !QUERY.has(key))
  let origins = []
  const pending = new Map()
  const cache = new Map()
  const factsCache = new Map()
  const versions = new Map()
  // Page caches can outlive export history. Retain the version on screen on
  // both transports, including when a cached page is served as a 204.
  function keepExport(selection, { revision, facts, svg }) {
    if (selection.view !== 'month' && selection.view !== 'timelapse') return
    const existing = versions.get(revision)
    if (existing) versions.delete(revision)
    versions.set(revision, existing ?? { data: { facts, svg: selection.view === 'month' ? svg : undefined }, selection })
    while (versions.size > MAX_PENDING) versions.delete(versions.keys().next().value)
    if (shared && versions.size > 2) {
      let left = versions.size - 2
      for (const saved of versions.values()) {
        if (left-- <= 0) break
        compactRevision(saved)
      }
    }
  }
  // Only opening a story starts a historical scan. Share concurrent requests
  // and retain two years at most. A second year waits for the first worker.
  const years = new Map()
  const scans = new Map()
  let annualQueue = Promise.resolve()
  function recap(year, polling) {
    releaseTimer?.refresh()
    if (scans.has(year)) return scans.get(year).response
    const cached = years.get(year)
    if (cached && (!cached.paused || polling) && Date.now() - cached.time < 300_000) return cached.json
    if (scans.size >= 2) return null
    // Switching years should never make someone wait for an entire archive.
    // Stop at a saved checkpoint and let that year's next open resume it.
    for (const other of scans.values()) if (other.preview) other.stop.abort()
    // Answer with the first usable totals while the worker reads older logs.
    // Keep partial snapshots out of the finished-year cache. A later request
    // gets the newest snapshot, with no new worker and no per-client timers.
    const first = Promise.withResolvers()
    const scan = { response: first.promise, stop: new AbortController() }
    function onPreview(result) {
      if (scans.get(year) !== scan || !result?.partial) return
      scan.preview = result
      scan.response = JSON.stringify(result)
      first.resolve(scan.response)
      if (shared && !releaseTimer) releaseWhenHidden()
      if (scans.size > 1) scan.stop.abort()
    }
    scans.set(year, scan)
    const job = annualQueue.then(() => {
      if (scans.get(year) !== scan) throw new Error('Stopped')
      return collectYear({ year, signal: scan.stop.signal, onPreview })
    }).catch(error => {
      if (!closed && scan.stop.signal.aborted && scan.preview) return scan.preview
      throw error
    }).then(result => {
      if (scans.get(year) !== scan) throw new Error('Stopped')
      const paused = !!result.partial
      const json = JSON.stringify(paused ? { ...result, paused } : result)
      years.set(year, { time: Date.now(), json, paused })
      if (years.size > 2) years.delete(years.keys().next().value)
      first.resolve(json)
    }).catch(first.reject).finally(() => {
      if (scans.get(year) !== scan) return
      scans.delete(year)
      if (shared) releaseWhenHidden()
    })
    annualQueue = job
    return first.promise
  }
  let queue = Promise.resolve()
  let closed = false
  let closing
  let origin
  let resolveClosed
  const whenClosed = new Promise((resolve) => { resolveClosed = resolve })
  // what changed since: a watcher's nudge moves it, and a drawing of now cached before it is not handed out again
  let generation = 0
  // the facts of now last read, whose folders and files the watcher looks at
  let latest = null
  let liveScan = null
  const clients = new Set()
  const attention = new Map()
  let lightEntries = new Map()
  let actions = deskActions(opener)
  let group = null
  const groupOf = (desks) => (group ??= require('./conversation-groups.mjs').conversationGroups(actions.conversation))(desks)
  let attentionTimer = null
  let freshSessions = false
  let freshHands = false
  let readingHistory = false
  // Only the default Mac dashboard uses the disposable history process.
  // Menu-only sessions and status calls never start it.
  const isolated = shared && process.platform === 'darwin' && collectFacts === collect && renderer === renderDashboard
  const historyWatch = !isolated && shared && collectFacts === collect ? createHistoryWatch() : null
  let reader
  const onNovi = (arg, count) => {
    if (!closed && count > 0) {
      generation++
      broadcast('change', { why: 'novi', range: arg })
    }
  }
  async function readDashboard(options) {
    readingHistory = true
    try {
      if (!isolated) return await collectFacts(collectFacts === collect ? { ...options, backgroundNovi: true, onNovi: (arg, res) => onNovi(arg, res?.list?.length ?? 0) } : options)
      reader ??= require('./dashboard-collector.mjs').dashboardCollector({ onNovi })
      return await reader.read(options)
    } finally { readingHistory = false }
  }
  let watching = null
  let ping = null
  let lastSeen = Date.now()
  let idle = null

  // One change feed for the tray and the dashboard. Only send the identities
  // of raised hands. An unchanged set costs no network traffic.
  const publish = (facts, gen, light, fullAt = Date.now()) => {
    if (!facts?.live?.desks || facts.error || closed) return
    // A tool-only append preserves desk handles and parent links. Share the
    // projection and the serialized hand set across wakes and window sizes.
    const reuse = liveScan && (facts === liveScan.facts || sameWork(liveScan.facts, facts))
    const waiting = reuse ? liveScan.waiting : actions.update(facts)
    liveScan = { facts, gen, light, fullAt, at: Date.now(), waiting,
      groups: reuse ? liveScan.groups : null, hands: reuse ? liveScan.hands : null }
    latest = facts
    if (!attention.size || gen !== generation || facts.notes?.some(note => note.includes('unreadable'))) return
    const data = liveScan.hands ??= JSON.stringify(waiting.sort((a, b) => a.key.localeCompare(b.key)))
    for (const [client, last] of attention) {
      if (last === data || client.destroyed) continue
      client.write('data: ' + data + '\n\n')
      attention.set(client, data)
    }
  }
  // Give visible pages first use of the shared scan. With only the tray
  // listening, do a live-only read, with no git, history, export or painting.
  const checkAttention = () => {
    if (!attention.size || attentionTimer || closed) return
    const run = epoch
    attentionTimer = setTimeout(() => {
      attentionTimer = null
      const readHands = async () => {
        if (!attention.size || run !== epoch) return
        const gen = generation
        if (liveScan?.gen === gen && Date.now() - liveScan.at < cacheMs) {
          publish(liveScan.facts, gen, liveScan.light, liveScan.fullAt)
          return
        }
        const facts = await collectFacts({ view: 'live', firstLight: true, series: true, deskSources: true, freshSessions: freshHands, lightEntries, trayWatch: watching?.trayWatch })
        if (run === epoch) {
          if (gen === generation && !facts?.error) freshHands = false
          publish(facts, gen, true)
        }
      }
      // A cold Month can take minutes. The hands-only reader never opens
      // the history cache, so it can run between files while a tab waits.
      const failed = () => { /* Keep the previous hands through a failed scan. */ }
      if (shared && readingHistory) readHands().catch(failed)
      else queue = queue.then(readHands).catch(failed)
    }, 250)
  }
  // Multiple MCP transports can request a headcount at once. Use an existing
  // full live read when possible. A tray-only projection can omit quiet desks.
  let lastStatus = null
  const status = () => {
    const gen = generation
    if (lastStatus?.gen === gen && Date.now() - lastStatus.at < cacheMs) return lastStatus.task
    // A headcount never writes the history cache. Don't make MCP clients
    // wait behind an entire Month rebuild or replace its serialization queue.
    const concurrent = shared && readingHistory
    const task = (concurrent ? Promise.resolve() : queue).then(async () => {
      const { headcount } = await import('./office-status.mjs')
      const counts = await headcount(options =>
        liveScan?.gen === gen && !liveScan.light && Date.now() - liveScan.at < cacheMs
          ? liveScan.facts : collectFacts({ ...options, freshSessions }))
      return JSON.stringify(counts)
    })
    lastStatus = { task, gen, at: Date.now() }
    const finished = task.then(releaseWhenHidden, () => {
      if (lastStatus?.task === task) lastStatus = null
      releaseWhenHidden()
    })
    if (!concurrent) queue = finished
    return task
  }
  // Hidden tabs drop their event streams. Allow quick tab switches, then
  // release the large drawings and their compressed responses. Month exports
  // and replay links still work against their own exact revisions.
  let releaseTimer = null
  let awaitingDrawings = 0
  let drawingSession = 0
  function releaseWhenHidden() {
    if (closed || restartTimer || releaseTimer || clients.size !== attention.size) return
    releaseTimer = setTimeout(() => {
      releaseTimer = null
      if (closed || restartTimer || clients.size !== attention.size) return
      if (pending.size) {
        // A cold rebuild can outlive a closed window. Stop it only if all
        // HTTP readers and page streams have gone. The next open resumes
        // from disk checkpoints. Invalidate queued requests as well.
        if (!isolated || awaitingDrawings) return
        drawingSession++
      }
      cache.clear()
      factsCache.clear()
      years.clear()
      lastStatus = null
      if (shared) {
        // A pending first response still needs its worker. A preview has
        // already answered the request and the next open can resume it.
        for (const [year, scan] of scans) if (scan.preview) {
          scans.delete(year)
          scan.stop.abort()
        }
        modules.clear()
        reader?.close()
        historyWatch?.clear()
        releaseDashboardCaches()
        for (const saved of versions.values()) compactRevision(saved)
      }
      if (!attention.size) latest = liveScan = null
      else if (liveScan?.light) latest = liveScan.facts
      else {
        // Preserve the watch list while the lightweight tray read takes over.
        latest = { sources: latest?.sources }
        liveScan = null
        checkAttention()
      }
      // The detached child may stay in the menu for days without allocating
      // enough for a major collection. Reclaim the old heap once after a large
      // read, never on a polling interval or during a render.
      if (shared && !scans.size && typeof globalThis.gc === 'function') {
        const { heapTotal, external } = process.memoryUsage()
        if (heapTotal + external >= 32 * 1024 * 1024) {
          globalThis.gc({ type: 'major', execution: 'async', flavor: 'last-resort' })
        }
      }
    }, shared ? SHARED_GRACE_MS : 30_000)
    releaseTimer.unref()
  }
  const snapshot = (selection, interactive, preview = false) => {
    releaseTimer?.refresh()
    const run = epoch
    const session = drawingSession
    const checkRun = () => { if (run !== epoch || session !== drawingSession) throw new Error('Stopped') }
    const key = JSON.stringify(selection) + (interactive ? ':desktop' : '')
    // a page of the past and a replay stay as they were read: no nudge drops them
    const isNow = selection.view !== 'timelapse' && !selection.back
    const gen = isNow ? generation : -1
    const saved = cache.get(key)
    // The standard Live renderer asks for "all", the very same seven days
    // as Week and Work. Only the rendering differs. Replays need extra data.
    const weekly = shared && renderer === renderDashboard && ['week', 'work'].includes(selection.view)
    const period = selection.view === 'live' ? null : weekly ? 'week:' + selection.back
      : JSON.stringify([selection.view, selection.back, selection.range])
    // a frame's tab other than Live: its drawing will do for FRAME_AGE, whatever moved since
    // A tool call can arrive every few seconds. Keep the current period's
    // aggregate charts for 30s across those nudges. Live remains immediate.
    const maxAge = selection.screen ? FRAME_AGE[selection.view] : shared && period && cacheMs ? 30_000 : 0
    const lenient = isNow ? maxAge || 0 : 0
    const cachedAt = shared && saved?.readAt != null ? saved.readAt : saved?.at
    if (saved && (lenient ? Date.now() - cachedAt < lenient : saved.gen === gen && Date.now() - saved.at < cacheMs)) return Promise.resolve(saved.data)
    // Only a first, visible Live request opts into a provisional drawing.
    // The normal snapshot and the current week must never share that result.
    const firstLight = preview && interactive && renderer === renderDashboard && collectFacts === collect &&
      (!liveScan || liveScan.light) && !fs.existsSync(cacheFile(defaultCacheDir()))
    const job = `${run}:${session}:${gen}:${key}${firstLight ? ':preview' : ''}`
    if (pending.has(job)) return pending.get(job)
    if (pending.size >= MAX_PENDING) return Promise.reject(new Error('Busy'))
    const task = queue.then(async () => {
      checkRun()
      const kept = cache.get(key)?.data
      const previous = kept?.data ?? null
      // Live windows of different widths and zoom levels share one scan. A watcher notification
      // invalidates it just like a drawing. Never reuse a replay or calendar's partial facts here.
      let readAt
      const read = async options => {
        checkRun()
        if (options.resetCache) historyWatch?.clear()
        if (historyWatch) options = { ...options, historyWatch }
        if (period) {
          if (weekly && isNow && !options.resetCache && liveScan && !liveScan.light &&
              Date.now() - liveScan.fullAt < lenient) {
            readAt = liveScan.fullAt
            return liveScan.facts
          }
          // Only layout differs between these clients. Borrow the same facts
          // for a second width without retaining an extra history cache.
          if (shared && !options.resetCache) {
            for (const entry of cache.values()) {
              if (entry.period === period && entry.data.data.facts && Date.now() - entry.readAt < (lenient || cacheMs)) {
                readAt = entry.readAt
                return entry.data.data.facts
              }
            }
          }
          if (!weekly || !isNow) {
            const facts = await readDashboard(options)
            readAt = Date.now()
            return facts
          }
        }
        if (!period && !options.resetCache && liveScan?.gen === gen && !liveScan.light && Date.now() - liveScan.at < cacheMs) return liveScan.facts
        if (firstLight && !options.resetCache && (!liveScan || liveScan.light)) {
          // A hands-only tray read omits quiet desks and cannot stand in for the floor.
          if (liveScan?.gen === gen && liveScan.facts.spec === 'theoffice/1' && Date.now() - liveScan.at < cacheMs) return liveScan.facts
          let floor
          try {
            floor = await collectFacts({ ...options, firstLight: true, deskSources: true, freshSessions })
          } catch { /* A failed preview falls through to the ordinary history read. */ }
          checkRun()
          if (floor?.first_light && floor.live?.desks && !floor.error) {
            publish(floor, gen, true)
            return floor
          }
        }
        const facts = await readDashboard({ ...options, deskSources: true, freshSessions })
        checkRun()
        readAt = Date.now()
        if (gen === generation && facts && !facts.error) freshSessions = false
        publish(facts, gen, false)
        return facts
      }
      let data = await renderer(selection, { previous, collectFacts: read, conversation: interactive ? actions.conversation : undefined, ...(renderer === renderDashboard ? { includeText: false } : {}) })
      checkRun()
      const provisional = firstLight && data.facts?.first_light
      if (isNow && data?.facts) latest = liveScan?.gen === generation ? liveScan.facts : data.facts
      // A helper or a desk beyond the floor's capacity can change while its
      // drawing stays the same. Keep groups out of frames and hidden tray reads.
      if (interactive && liveScan?.gen === gen && (!liveScan.light || provisional)) {
        const groups = liveScan.groups ??= groupOf(liveScan.facts.live.desks)
        if (data !== previous || !isDeepStrictEqual(groups, previous?.groups)) data = { ...data, groups }
      }
      // the same drawing as the page shows: the same revision, kept fresh
      if (previous && data === previous) {
        cache.delete(key)
        cache.set(key, { at: Date.now(), gen, data: kept, period, readAt })
        return kept
      }
      if (!data || typeof data.svg !== 'string' || typeof data.text !== 'string') throw new Error('Invalid drawing')
      const revision = randomBytes(12).toString('base64url')
      const version = { ...data, revision, ...(provisional ? { first_light: true } : {}) }
      const { httpRepresentation } = require('./http-response.mjs')
      const response = httpRepresentation(JSON.stringify(publicOf(version)))
      if (provisional) return { data: version, response }
      cache.delete(key)
      const snapshot = { data: version, response, factsResponse: null }
      cache.set(key, { at: Date.now(), gen, data: snapshot, period, readAt })
      const cacheLimit = shared ? 6 : MAX_PENDING
      while (cache.size > cacheLimit) cache.delete(cache.keys().next().value)
      return snapshot
    })
    pending.set(job, task)
    // The queue is long lived. Never leave a drawing as its resolved value.
    const finish = () => { pending.delete(job);releaseWhenHidden() }
    queue = task.then(finish, finish)
    return task
  }

  // Zero-SVG /facts fast path: never loads svg.mjs/ascii.mjs or runs renderSvg/onBeat.
  const factsOf = (selection, interactive) => {
    releaseTimer?.refresh()
    const run = epoch
    const session = drawingSession
    const checkRun = () => { if (run !== epoch || session !== drawingSession) throw new Error('Stopped') }
    const key = JSON.stringify(selection) + (interactive ? ':desktop' : '')
    const isNow = selection.view !== 'timelapse' && !selection.back
    const gen = isNow ? generation : -1
    const weekly = shared && ['week', 'work'].includes(selection.view)
    const period = selection.view === 'live' ? null : weekly ? 'week:' + selection.back
      : JSON.stringify([selection.view, selection.back, selection.range])
    const maxAge = selection.screen ? FRAME_AGE[selection.view] : shared && period && cacheMs ? 30_000 : 0
    const lenient = isNow ? maxAge || 0 : 0
    // Reuse a fresh /snapshot entry first so /facts and /snapshot share identical revision IDs.
    const snapSaved = cache.get(key)
    const snapAt = shared && snapSaved?.readAt != null ? snapSaved.readAt : snapSaved?.at
    if (snapSaved?.data?.data?.facts && (lenient ? Date.now() - snapAt < lenient : snapSaved.gen === gen && Date.now() - snapSaved.at < cacheMs)) {
      const entry = snapSaved.data
      if (!entry.factsResponse) {
        const { httpRepresentation } = require('./http-response.mjs')
        entry.factsResponse = httpRepresentation(JSON.stringify(publicFactsOf(entry.data.facts,
          interactive ? { conversation: actions.conversation, groups: entry.data.groups } : undefined)))
      }
      return Promise.resolve({ revision: entry.data.revision, facts: entry.data.facts, svg: entry.data.svg, response: entry.factsResponse })
    }
    const saved = factsCache.get(key)
    const cachedAt = shared && saved?.readAt != null ? saved.readAt : saved?.at
    if (saved && (lenient ? Date.now() - cachedAt < lenient : saved.gen === gen && Date.now() - saved.at < cacheMs)) {
      return Promise.resolve(saved)
    }
    const job = `facts:${run}:${session}:${gen}:${key}`
    if (pending.has(job)) return pending.get(job)
    if (pending.size >= MAX_PENDING) return Promise.reject(new Error('Busy'))
    const task = queue.then(async () => {
      checkRun()
      const { view, range, back } = selection
      const lapse = view === 'timelapse'
      const options = lapse ? { view: 'all', range, timeline: true, novi: false, series: true } : { view: view === 'live' ? 'all' : view, back, series: true }
      let readAt, facts
      const load = async (opts) => {
        checkRun()
        if (opts.resetCache) historyWatch?.clear()
        if (historyWatch) opts = { ...opts, historyWatch }
        if (period) {
          if (weekly && isNow && !opts.resetCache && liveScan && !liveScan.light && Date.now() - liveScan.fullAt < lenient) {
            readAt = liveScan.fullAt
            return liveScan.facts
          }
          if (shared && !opts.resetCache) {
            for (const entry of factsCache.values()) {
              if (entry.period === period && entry.facts && Date.now() - entry.readAt < (lenient || cacheMs)) {
                readAt = entry.readAt
                return entry.facts
              }
            }
          }
          if (!weekly || !isNow) {
            const out = await readDashboard(opts)
            readAt = Date.now()
            return out
          }
        }
        if (!period && !opts.resetCache && liveScan?.gen === gen && !liveScan.light && Date.now() - liveScan.at < cacheMs) return liveScan.facts
        const out = await readDashboard({ ...opts, deskSources: true, freshSessions })
        checkRun()
        readAt = Date.now()
        if (gen === generation && out && !out.error) freshSessions = false
        publish(out, gen, false)
        return out
      }
      try { facts = await load(options) } catch {
        checkRun()
        facts = await load({ ...options, resetCache: true })
      }
      checkRun()
      if (!facts || facts.error) throw new Error('Could not read agent activity')
      if (isNow) latest = liveScan?.gen === generation ? liveScan.facts : facts
      // Ship the conversation list and the desk handles in the same revision.
      // A new object from the collector often means only the scan clock moved.
      let groups
      if (interactive && facts.live?.desks) {
        if (liveScan?.facts === facts) groups = liveScan.groups ??= groupOf(facts.live.desks)
        else groups = groupOf(facts.live.desks)
      }
      const unchanged = saved && interactive && isDeepStrictEqual(saved.groups, groups) &&
        sameConversations(saved.facts, facts, actions.conversation) &&
        (sameVisualFacts(saved.facts, facts, view, false) ||
          (Date.now() - saved.drawnAt < ACTIVITY_MS && (sameWork(saved.facts, facts) || sameVisualFacts(saved.facts, facts, view, true))))
      if (saved && (unchanged || (!interactive && saved.facts === facts))) {
        factsCache.delete(key)
        factsCache.set(key, { ...saved, at: Date.now(), gen, period, readAt: readAt ?? Date.now() })
        return saved
      }
      const revision = randomBytes(12).toString('base64url')
      const { httpRepresentation } = require('./http-response.mjs')
      const response = httpRepresentation(JSON.stringify(publicFactsOf(facts, interactive ? { conversation: actions.conversation, groups } : undefined)))
      factsCache.delete(key)
      const at = Date.now()
      factsCache.set(key, { at, drawnAt: at, gen, period, readAt: readAt ?? at, facts, groups, revision, response })
      while (factsCache.size > 6) factsCache.delete(factsCache.keys().next().value)
      return { revision, facts, response }
    })
    pending.set(job, task)
    const finish = () => { pending.delete(job); releaseWhenHidden() }
    queue = task.then(finish, finish)
    return task
  }

  // ---- the event stream: a nudge to every listening page when the watcher sees the office move
  const broadcast = (event, data) => {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const res of clients) if (!attention.has(res) && !res.destroyed) res.write(frame)
  }
  const changed = (why, files) => {
    // In menu-only mode with full native FSEvents coverage, skip idle beat scans
    // until the 5-minute reconcile or a desk actually ages across STALL/DESK thresholds.
    if (why === 'beat' && attention.size > 0 && attention.size === clients.size && watching?.trayWatch?.covered && liveScan && !liveScan.facts.notes?.length) {
      const now = Date.now()
      if (now - liveScan.at < 300_000) {
        const desks = liveScan.facts.live?.desks ?? []
        let due = false
        for (const d of desks) {
          const seen = d[DESK_SOURCE]?.mtimeMs ?? Date.parse(d.last_seen ?? '')
          if (Number.isFinite(seen) && ((d.state !== 'idle' && now - seen >= 600_000) || now - seen >= 1_800_000)) { due = true; break }
        }
        if (!due) return
      }
    }
    generation++
    if (why === 'sessions') freshHands = freshSessions = true
    if (why === 'state' && watching?.trayWatch?.pending) freshSessions = true
    // Keep historical totals at most 30s behind. A new session, a changed
    // directory or an unsupported reader always takes the normal path.
    if ((why === 'others' || why === 'activity') && liveScan?.gen === generation - 1 && Date.now() - liveScan.fullAt < 30_000) {
      try {
        const updated = refreshActivity(liveScan.facts, files)
        if (updated) publish(updated, generation, liveScan.light, liveScan.fullAt)
      } catch { /* An incomplete write falls back to the normal collector. */ }
    }
    broadcast('change', { why })
    if (liveScan?.gen !== generation) checkAttention()
  }
  const listen = (req, res, headers, alerts = false) => {
    res.writeHead(200, { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' })
    res.write('retry: 3000\n\n')
    // The next look switches off the tray watches. Carry a queued discovery
    // across that switch even if it hasn't reached its coalescing timer yet.
    if (!alerts && watching?.trayWatch?.pending) changed('sessions')
    clients.add(res)
    if (!alerts) { clearTimeout(releaseTimer);releaseTimer = null }
    if (alerts) { attention.set(res, null);checkAttention() }
    req.socket.setTimeout(0)
    if (!watching && watcher) {
      const run = epoch
      watching = watcher({ onChange: (...args) => { if (run === epoch) changed(...args) }, ...(shared ? { traySafetyMs: 60_000 } : {}), sources: () => ({
        claudeDirs: claudeDirsOf(latest), others: othersOf(latest), sessionDirs: sessionDirsOf(latest),
        alertsOnly: attention.size > 0 && attention.size === clients.size,
      }) })
    }
    watching?.modeChanged?.()
    ping ??= setInterval(() => { for (const client of clients) if (!client.destroyed) client.write(': ping\n\n') }, PING_MS)
    ping.unref?.()
    const leave = () => {
      if (!clients.delete(res)) return
      attention.delete(res)
      releaseWhenHidden()
      if (!attention.size) { clearTimeout(attentionTimer);attentionTimer = null }
      lastSeen = Date.now()
      if (clients.size) { watching?.modeChanged?.();return }
      watching?.stop()
      watching = null
      clearInterval(ping)
      ping = null
    }
    req.once('close', leave)
    res.once('close', leave)
  }

  // ---- the console's modules, read once, served to any page of this server (public code, no token: they name nothing)
  const modules = new Map()
  // The six waiting rooms are the same for every screen in the same shift.
  const frameLoaders = new Map()

  const pageCsp = (nonce, extra = '') => `default-src 'none'; script-src 'nonce-${nonce}' 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'${extra}`

  const server = http.createServer(async (req, res) => {
    const headers = {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    }
    const send = (status, body, type = 'text/plain; charset=utf-8', extraHeaders = {}) => {
      if (res.destroyed) return
      res.writeHead(status, { ...headers, 'Content-Type': type, ...extraHeaders })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    try {
      // Bind and Host checks prevent DNS rebinding; a foreign page cannot fetch even a leaked URL.
      // This computer's own pages name the server by its loopback address and come from it; a frame's server is also
      // called by its address on the network, and there only the frame's link opens anything.
      const own = isLoopback(req.socket.remoteAddress) ? origins.find((o) => new URL(o).host === req.headers.host) : undefined
      const here = own ?? (frameToken ? lanOrigin(req.headers.host, server.address().port) : null)
      if (!here || (req.headers.origin && req.headers.origin !== here)) return send(403, 'Forbidden')
      const url = new URL(req.url, here)
      lastSeen = Date.now()
      const lib = /^\/lib\/([\w-]+\.(?:mjs|json|aac))$/.exec(url.pathname)?.[1]
      if (lib && own && url.origin === here && (lib === RECAP_ART || lib === RECAP_SOUND || PAGE_MODULES.includes(lib)) && !url.search) {
        if (lib === 'svg-client.mjs' && renderer !== renderDashboard) return send(404, 'Not found')
        if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed')
        const { httpRepresentation, sendHttpRepresentation } = require('./http-response.mjs')
        if (lib === RECAP_SOUND) {
          const file = path.join(LIB_DIR, '..', 'sounds', lib)
          if (!fs.existsSync(file)) return send(404, 'Not found')
          if (!modules.has(lib)) modules.set(lib, httpRepresentation(fs.readFileSync(file), { compressible: false }))
          return await sendHttpRepresentation(req, res, { ...headers, 'Content-Type': 'audio/aac' }, modules.get(lib))
        }
        if (!modules.has(lib)) modules.set(lib, httpRepresentation(lib === RECAP_ART ? JSON.stringify(require('./recap-atlas.mjs').recapAtlas()) : fs.readFileSync(path.join(LIB_DIR, lib))))
        return await sendHttpRepresentation(req, res, { ...headers, 'Content-Type': `${lib === RECAP_ART ? 'application/json' : 'text/javascript'}; charset=utf-8` }, modules.get(lib))
      }
      const given = url.searchParams.get('token')
      const isPanel = shared && own !== undefined && authorized(given, sharedToken)
      const isHost = isPanel || own !== undefined && paneTokens.some((t) => authorized(given, t))
      const isOwner = isHost || (own !== undefined && authorized(given, token))
      if (url.origin !== here || !(isOwner || (frameToken !== null && authorized(given, frameToken)))) return send(403, 'Forbidden')
      if (url.pathname === '/frame') {
        if (!frameToken) return send(404, 'Not found')
        if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed')
        let options
        try { options = frameOptions(url.searchParams) } catch { return send(400, 'Invalid query') }
        // the waiting rooms go with the page: a tab picked shows its own at once, however busy this server is reading
        const night = latest?.now?.is_night === true
        // each as the pane draws it and, for a screen held upright, narrow: the same room, bigger across such a screen
        if (!frameLoaders.has(night)) frameLoaders.set(night, Object.fromEntries(['week', 'today', 'month'].flatMap((kind) => [
          [kind, waitingDrawing({ view: kind }, { night })], [`${kind}-tall`, waitingDrawing({ view: kind, width: WIDTH.upright }, { night })],
        ])))
        const { framePage } = require('./frame-page.mjs')
        const { httpRepresentation, sendHttpRepresentation } = require('./http-response.mjs')
        const reqNonce = randomBytes(18).toString('base64url')
        const page = framePage({ nonce: reqNonce, ...options, loaders: frameLoaders.get(night) })
        return await sendHttpRepresentation(req, res, { ...headers, 'Content-Security-Policy': pageCsp(reqNonce, "; frame-ancestors 'none'"), 'Content-Type': 'text/html; charset=utf-8' }, httpRepresentation(page))
      }
      // a frame's link only looks: the drawings of now, their waiting room and the stream that says they changed
      if (!isOwner && !['/snapshot', '/waiting', '/events'].includes(url.pathname)) return send(403, 'Forbidden')
      for (const key of ignored) url.searchParams.delete(key)
      if (closed) return send(503, 'The Office is closing')
      if (isPanel && ['/attention', '/shutdown', '/stop', '/restart'].includes(url.pathname)) return send(403, 'Forbidden')
      if (url.pathname === '/status' && shared) {
        if (req.method !== 'GET') return send(405, 'Method not allowed')
        if ([...url.searchParams.keys()].join() !== 'token') return send(400, 'Invalid query')
        try { return send(200, await status(), 'application/json; charset=utf-8') }
        catch { return send(503, 'Could not read office status') }
      }
      if (url.pathname === '/stop' || url.pathname === '/restart') {
        if (!restartable || req.headers.origin !== here) return send(403, 'Forbidden')
        if (req.method !== 'POST') return send(405, 'Method not allowed')
        if ([...url.searchParams.keys()].join() !== 'token') return send(400, 'Invalid query')
        if (url.pathname === '/stop' && !restartTimer) {
          const duration = Math.min(idleMs || RESTART_WINDOW, RESTART_WINDOW)
          restartUntil = Date.now() + duration
          retire('stopped')
          restartTimer = setTimeout(() => close().catch(() => {}), duration)
          restartTimer.unref()
        } else if (url.pathname === '/restart' && restartTimer) {
          clearTimeout(restartTimer)
          restartTimer = null
          restartUntil = 0
          startIdle()
        }
        if (restartUntil) headers['X-Office-Restart-Until'] = restartUntil
        return send(204)
      }
      const run = epoch
      const stopped = () => send(503, 'The Office is stopped', undefined, { 'X-Office-Restart-Until': restartUntil })
      if (restartTimer && !['/', '/shutdown'].includes(url.pathname)) {
        // A tab returning from the background may have missed the stop event.
        if (url.pathname === '/events' && req.method === 'GET' && [...url.searchParams.keys()].join() === 'token') {
          return send(200, `event: stopped\ndata: ${restartUntil}\n\n`, 'text/event-stream; charset=utf-8')
        }
        return stopped()
      }
      if (url.pathname === '/recap') {
        if (req.method !== 'GET') return send(405, 'Method not allowed')
        const raw = url.searchParams.get('year')
        if ([...url.searchParams.keys()].sort().join() !== 'token,year' || !/^\d{4}$/.test(raw) ||
            +raw < 2000 || +raw > new Date().getFullYear()) return send(400, 'Invalid recap year')
        try {
          const response = recap(+raw, req.headers['x-office-poll'] === '1')
          if (!response) return send(429, 'Another year is being read')
          return send(200, await response, 'application/json; charset=utf-8')
        } catch { return run === epoch ? send(500, 'Could not read the annual recap') : stopped() }
      }
      if (url.pathname === '/conversation') {
        if (req.method !== 'POST') return send(405, 'Method not allowed')
        if (req.headers.origin !== here) return send(403, 'Forbidden')
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '') || [...url.searchParams.keys()].join() !== 'token') return send(400, 'Invalid request')
        const body = await smallJson(req)
        if (run !== epoch) return stopped()
        if (typeof body?.key !== 'string' || !/^[\w-]{22}$/.test(body.key) || Object.keys(body).length !== 1) return send(400, 'Invalid desk')
        return send(await actions.open(body.key))
      }
      if (url.pathname === '/player' || url.pathname === '/export') {
        if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed')
        const keys = new Set(url.pathname === '/player' ? ['token', 'revision'] : ['token', 'revision', 'part', 'format'])
        if ([...url.searchParams.keys()].some((key) => !keys.has(key) || url.searchParams.getAll(key).length !== 1)) return send(400, 'Invalid query')
        const revision = url.searchParams.get('revision')
        if (!/^[\w-]{16}$/.test(revision ?? '')) return send(400, 'Invalid revision')
        const saved = versions.get(revision)
        if (!saved) return send(410, 'This drawing is no longer available. Refresh The Office and try again.')
        if (Buffer.isBuffer(saved.data)) {
          saved.data = require('node:v8').deserialize(require('node:zlib').inflateRawSync(saved.data))
        }
        if (shared) {
          if (releaseTimer) releaseTimer.refresh()
          else releaseWhenHidden()
        }
        if (url.pathname === '/player') {
          if (saved.selection.view !== 'timelapse' || !saved.data.facts) return send(400, 'This drawing has no replay')
          const { renderTimelapse } = require('./svg.mjs')
          const { renderTimelapsePage, PLAYER_JS } = require('./timelapse-page.mjs')
          // the page's own drawing, opaque and 960 px as `office.mjs timelapse --export` draws it, not the pane's card
          saved.data.player ??= renderTimelapse(saved.data.facts, { width: WIDTH.default })
          return send(200, renderTimelapsePage({ svg: saved.data.player, facts: saved.data.facts, scriptHash: scriptHash(PLAYER_JS) }), 'text/html; charset=utf-8', { 'Content-Security-Policy': exportCsp(PLAYER_JS) })
        }
        try {
          const exported = dashboardExport(saved.data, saved.selection, { part: url.searchParams.get('part') ?? 'whole', format: url.searchParams.get('format') ?? 'html' })
          return send(200, exported.body, exported.type, exported.headers)
        } catch { return send(400, 'Invalid export') }
      }
      let selection
      try { selection = dashboardSelection(url.searchParams) } catch { return send(400, 'Invalid query') }
      // nor does it turn the calendar's pages or play the replay: a page far back is the costliest thing to read
      if (!isOwner && (selection.back || !FRAME_VIEWS.includes(selection.view))) return send(403, 'Forbidden')
      if (url.pathname === '/preferences') {
        if ([...url.searchParams.keys()].some((key) => key !== 'token')) return send(400, 'Invalid query')
        if (req.method === 'GET') return send(200, JSON.stringify(readPreferences(preferenceFile)), 'application/json; charset=utf-8')
        if (req.method !== 'POST') return send(405, 'Method not allowed')
        if (req.headers.origin !== here) return send(403, 'Forbidden')
        try {
          const preferences = dashboardPreferences(await smallJson(req))
          if (run !== epoch) return stopped()
          writePreferences(preferenceFile, preferences)
          return send(200, JSON.stringify(preferences), 'application/json; charset=utf-8')
        } catch { return send(400, 'Invalid preferences') }
      }
      if (url.pathname === '/events' || url.pathname === '/attention') {
        if (req.method !== 'GET') return send(405, 'Method not allowed')
        if (url.pathname === '/attention' && req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) return send(403, 'Forbidden')
        if ([...url.searchParams.keys()].some((key) => key !== 'token')) return send(400, 'Invalid query')
        return listen(req, res, headers, url.pathname === '/attention')
      }
      if (url.pathname === '/shutdown') {
        // A managed pane's token is for its UI. The sidecar's own stop helper uses the private owner URL.
        if (isHost && !stoppable) return send(403, 'Forbidden')
        if (req.method !== 'POST') return send(405, 'Method not allowed')
        if (req.headers.origin !== here || [...url.searchParams.keys()].some((key) => key !== 'token')) return send(403, 'Forbidden')
        send(200, 'The Office is stopped')
        setImmediate(() => { close().catch(() => {}) })
        return
      }
      if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed')
      if (url.pathname === '/') {
        const reqNonce = randomBytes(18).toString('base64url')
        headers['X-Office-Actions'] = ACTIONS_VERSION
        headers['X-Office-Recap'] = recapMark
        headers['Content-Security-Policy'] = pageCsp(reqNonce)
        if (req.method === 'HEAD') return send(200, undefined, 'text/html; charset=utf-8')
        const { dashboardPage } = require('./dashboard-page.mjs')
        return send(200, dashboardPage({ nonce: reqNonce, selection, restore: !url.searchParams.has('view'), preferences: restartTimer ? null : readPreferences(preferenceFile), stoppable: stoppable && !isPanel, shared, restartable, restartUntil, today: latest?.now?.local_date ?? localDate() }), 'text/html; charset=utf-8')
      }
      if (url.pathname === '/waiting') {
        if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed')
        return send(200, waitingDrawing(selection, { night: latest?.now?.is_night === true }), 'image/svg+xml; charset=utf-8')
      }
      if (url.pathname !== '/snapshot' && url.pathname !== '/facts') return send(404, 'Not found')
      if (isolated) {
        awaitingDrawings++
        res.once('close', () => {
          awaitingDrawings--
          if (!res.writableEnded) releaseWhenHidden()
        })
      }
      try {
        const interactive = isOwner && selection.view === 'live' && !selection.screen
        if (frameToken) headers['X-Office-Page'] = require('./frame-page.mjs').FRAME_BUILD
        if (url.pathname === '/facts' && renderer === renderDashboard) {
          const entry = await factsOf(selection, interactive)
          keepExport(selection, entry)
          const { revision, response } = entry
          headers['X-Office-Revision'] = revision
          headers['X-Office-Facts'] = 'theoffice/1'
          if (req.headers['x-office-revision'] === revision) return send(204)
          const { sendHttpRepresentation } = require('./http-response.mjs')
          return await sendHttpRepresentation(req, res, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }, response)
        }
        const entry = await snapshot(selection, interactive, url.pathname === '/snapshot' && req.headers['x-office-preview'] === '1')
        const { data } = entry
        keepExport(selection, data)
        // a frame is told which page the server serves now, so one left open through an update loads the new one
        headers['X-Office-Revision'] = data.revision
        // Only a page still holding this exact drawing opts in. No HTTP cache stores session data.
        if (req.headers['x-office-revision'] === data.revision) return send(204)
        const { httpRepresentation, sendHttpRepresentation } = require('./http-response.mjs')
        if (url.pathname === '/facts') {
          if (!data.facts) return send(404, JSON.stringify({ error: 'Facts unavailable for this view.' }), 'application/json; charset=utf-8')
          headers['X-Office-Facts'] = 'theoffice/1'
          entry.factsResponse ??= httpRepresentation(JSON.stringify(publicFactsOf(data.facts)))
          return await sendHttpRepresentation(req, res, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }, entry.factsResponse)
        }
        await sendHttpRepresentation(req, res, { ...headers, 'Content-Type': 'application/json; charset=utf-8' }, entry.response)
      } catch {
        if (run !== epoch) return stopped()
        send(503, JSON.stringify({ error: 'Could not refresh The Office. Try again in a moment.' }), 'application/json; charset=utf-8')
      }
    } catch { send(400, 'Invalid request') }
  })
  server.requestTimeout = 600_000
  server.headersTimeout = 10_000
  const startIdle = () => {
    if (!idleMs) return
    idle = setInterval(() => { if (!clients.size && Date.now() - lastSeen >= idleMs) close().catch(() => {}) }, Math.min(idleMs, 60_000))
    idle.unref()
  }
  const retire = event => {
    // Discard late results from this run even if another tab immediately restarts.
    epoch++
    lastStatus = null
    clearTimeout(releaseTimer)
    releaseTimer = null
    for (const scan of scans.values()) scan.stop.abort()
    scans.clear()
    years.clear()
    watching?.stop()
    reader?.close()
    historyWatch?.clear()
    watching = null
    clearInterval(ping)
    ping = null
    clearInterval(idle)
    clearTimeout(attentionTimer)
    attentionTimer = null
    // the pages are told, and their streams end: an open stream would hold the server open
    broadcast(event, event === 'stopped' ? restartUntil : {})
    for (const res of clients) res.end()
    clients.clear()
    attention.clear()
    pending.clear()
    cache.clear()
    factsCache.clear()
    versions.clear()
    modules.clear()
    frameLoaders.clear()
    latest = liveScan = null
    lightEntries = new Map()
    freshHands = false
    freshSessions = true
    actions = deskActions(opener)
    group = null
  }
  const close = () => {
    if (closing) return closing
    closed = true
    clearTimeout(restartTimer)
    retire('bye')
    const stopped = new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve()))
    server.closeIdleConnections()
    // a connection a client opened ahead and never used (browsers and fetch both do) is not idle to node, and would
    // hold the close until it times out: what is left after a moment, a last answer written, is dropped
    setTimeout(() => server.closeAllConnections(), 300).unref()
    closing = Promise.all([stopped, queue]).then(() => {})
    closing.then(resolveClosed, resolveClosed)
    return closing
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, onLan ? LAN_HOST : HOST, () => { server.off('error', reject); resolve() })
  })
  // the loopback address written out (HOST): our own page is served on this computer only, never on a remote host
  origin = `http://127.0.0.1:${server.address().port}`
  origins = localhostAlias ? [origin, `http://localhost:${server.address().port}`] : [origin]
  startIdle()
  return {
    url: `${origin}/?token=${token}${initial ? `&${dashboardSelectionParams(initial)}` : ''}`,
    port: server.address().port,
    // a frame's address on any name this computer answers to: the path and query a host is put in front of
    framePath: frameToken ? `/frame?token=${frameToken}` : null,
    close,
    whenClosed,
    get isClosed() { return closed },
    get listeners() { return clients.size },
  }
}
