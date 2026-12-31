// The Office Ultra — 100% REAL The Office pixel-art console + dirty-rect Canvas 2D compositor
// driven directly by pure zero-Node plugin/lib/svg-client.mjs + in-process office-core::collect_facts.
// Zero Node process, zero HTTP daemon, zero SVG DOM overhead, zero-CPU pause on blur/hide.
import {
  conversationStyles,
  createCanvasRenderer,
  cropRoom,
  momentSchedule,
  mountConversations,
  onBeat,
  pageName,
  renderMenu,
  renderPeriod,
  renderSvg,
  renderTimelapse,
} from './lib/svg-client.mjs'
import { CAST } from './lib/cast.mjs'
import { DEPARTMENT_WORK } from './lib/model.mjs'

const RECAP_KIT = {
  names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])),
  work: DEPARTMENT_WORK,
}
let recapMod = null
const loadRecap = () => (recapMod ??= import('./lib/recap-player.mjs').catch((err) => { recapMod = null; throw err }))

const convStyle = document.createElement('style')
convStyle.textContent = conversationStyles
document.head.append(convStyle)

const VIEWS = [
  ['live', 'Live', 'Live', 'live', '1'],
  ['today', 'Today', 'Today', 'today', '2'],
  ['week', 'Week', 'Week', 'week', '3'],
  ['month', 'Month', 'Month', 'month', '4'],
  ['work', 'What they did', 'Work', 'work', '5'],
  ['timelapse', 'Timelapse', 'Lapse', 'timelapse', '6'],
]
const LAPSES = [
  ['yesterday', 'Yesterday', 'y'],
  ['week', 'Week', 'w'],
  ['month', 'Month', 'm'],
]
const THEMES = ['auto', 'classic', 'christmas', 'nye']
const UNIT = { today: 'day', week: 'week', month: 'month', work: 'week' }
const MAX_BACK = { today: 3660, week: 520, month: 1200 }
const STEP_WORDS = { older: 'Older (p)', newer: 'Newer (n)', 'leap-older': 'Much older', 'leap-newer': 'Much newer', now: 'Now (c)' }
const DECK_CACHE_MAX = 64

const byId = (id) => document.getElementById(id)
const drawingEl = byId('drawing')
const statusDot = byId('status-dot')
const sourceBadge = byId('source-badge')
const statusText = byId('status-text')
const blobStatEl = byId('blob-stat')
const engineEl = byId('engine-info')
const themeSel = byId('theme-select')
const recapBtn = byId('recap-btn')
const convToggle = byId('conv-toggle')
const refreshBtn = byId('refresh-btn')
const studioEl = byId('studio')
const noticeEl = byId('notice')

const canvasRenderer = createCanvasRenderer(momentSchedule())
const hasUltra = () => typeof window.ultra !== 'undefined'
const deckCache = new Map()
const deckShown = new Map()

const st = {
  view: 'live',
  range: 'week',
  backs: { today: 0, week: 0, month: 0 },
  quiet: false,
  zoom: false,
  theme: 'auto',
}

let facts = null
let source = 'sample'
let today = '2026-10-26'
let reading = false
let pressed = null
let convOpen = false
let exportOpen = false
let deskKeys = {}
let lastBlobBytes = 0
let lastRenderedKind = 'none'
let noticeTimer = 0
let pausedByBlur = false
let lastConsoleW = 0

const pageKey = () => (st.view === 'work' ? 'week' : st.view)
const curBack = () => (UNIT[st.view] ? st.backs[pageKey()] : 0)

const conversations = mountConversations(byId('conversations'), (key) => openConversation(key))

function notice(text, ms = 3600) {
  clearTimeout(noticeTimer)
  noticeEl.textContent = text
  if (text) noticeTimer = setTimeout(() => { noticeEl.textContent = '' }, ms)
}

function openConversation(key) {
  if (!key || !hasUltra() || !window.ultra?.invoke) return
  window.ultra.invoke('ext:open_conversation', { key })
    .then((res) => {
      if (res && res.opened === false) notice('Conversation unavailable or Accessibility permission needed.')
    })
    .catch(() => notice('Could not open conversation.'))
}

function groupsFromSample(sampleFacts) {
  const desks = sampleFacts?.live?.desks || []
  const byProj = new Map()
  for (const d of desks) {
    const name = d.project || 'Office'
    if (!byProj.has(name)) byProj.set(name, [])
    byProj.get(name).push({
      id: d.id,
      key: null,
      agent: d.agent || 'claude',
      account: d.account || null,
      title: d.title || d.agent || 'Session',
      state: d.state === 'thinking' ? 'working' : d.state || 'idle',
      children: [],
    })
  }
  return [...byProj.entries()].map(([name, rows], idx) => ({
    id: `sample-${idx}`,
    name,
    conversations: rows,
  }))
}

async function loadConversations() {
  if (source === 'sample') {
    deskKeys = {}
    conversations.update(groupsFromSample(facts))
    return
  }
  try {
    const res = await fetch('ultra://app/_ext/conversations', { cache: 'no-store' })
    if (!res.ok) return
    const data = await res.json()
    deskKeys = data.keys || {}
    conversations.update(data.groups || [])
  } catch {}
}

function consoleWidth() {
  const w = Math.round(byId('console')?.clientWidth || 0)
  return w >= 320 ? Math.min(2400, w) : 960
}

function tabKeys() {
  return [
    ...VIEWS.map(([id, label, short, icon]) => ({ id, label, short, icon, ...(id === st.view ? { isOn: true } : {}) })),
    { id: 'quiet', label: 'Quiet', short: 'Quiet', icon: 'quiet', isSwitch: true, ...(st.quiet ? { isOn: true } : {}), ...(st.view === 'live' ? {} : { isHidden: true }) },
    { id: 'zoom', label: 'Zoom', short: 'Zoom', icon: 'zoom', isSwitch: true, ...(st.zoom ? { isOn: true } : {}) },
  ]
}

function lapseKeys() {
  return LAPSES.map(([id, label]) => ({ id, label, short: label, icon: id, ...(id === st.range ? { isOn: true, isRepeatable: true } : {}) }))
}

const hotkeyOf = {
  tabs: (id) => VIEWS.find(([v]) => v === id)?.[4] ?? ({ quiet: 'q', zoom: 'z' })[id],
  lapse: (id) => LAPSES.find(([v]) => v === id)?.[2] ?? '',
}

const EXPORT_KEYS = [
  { id: 'exp-calendar-svg', label: 'Calendar SVG', short: 'Cal SVG', icon: 'calendar' },
  { id: 'exp-building-svg', label: 'Building SVG', short: 'Bldg SVG', icon: 'building' },
  { id: 'exp-stats-csv', label: 'Stats CSV', short: 'CSV', icon: 'csv' },
  { id: 'exp-stats-json', label: 'Facts JSON', short: 'JSON', icon: 'json' },
  { id: 'exp-back', label: 'Back', short: 'Back', icon: 'back', isApart: true },
]

function activeDecks() {
  const showExport = st.view === 'month' && exportOpen
  const strip = UNIT[st.view] && today
    ? { unit: UNIT[st.view], back: curBack(), today, busy: reading, joined: true, exports: st.view === 'month', exporter: showExport ? 'open' : 'idle', hangs: showExport }
    : null
  const list = [{ id: 'tabs', kind: 'menu', keys: tabKeys(), joined: st.view === 'timelapse' || !!strip }]
  if (st.view === 'timelapse') list.push({ id: 'lapse', kind: 'menu', keys: lapseKeys(), under: true })
  if (strip) list.push({ id: 'strip', kind: 'period', props: strip })
  if (showExport) list.push({ id: 'export', kind: 'menu', keys: EXPORT_KEYS, prompt: 'EXPORT', under: true })
  return list
}

function cachedDeck(deck, w, held) {
  const spec = deck.kind === 'period'
    ? ['p', w, held, deck.props]
    : ['m', w, held, deck.keys, deck.joined === true, deck.under === true, deck.prompt || '']
  const ck = JSON.stringify(spec)
  let entry = deckCache.get(ck)
  if (entry) {
    deckCache.delete(ck)
    deckCache.set(ck, entry)
    return { key: ck, entry }
  }
  const row = deck.kind === 'period'
    ? renderPeriod({ ...deck.props, width: w, pressed: held })
    : renderMenu({ keys: deck.keys, width: w, joined: deck.joined === true, under: deck.under === true, prompt: deck.prompt, pressed: held })
  entry = { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(row.source)}`, W: row.W, alt: row.alt || '', zones: row.zones }
  deckCache.set(ck, entry)
  if (deckCache.size > DECK_CACHE_MAX) deckCache.delete(deckCache.keys().next().value)
  return { key: ck, entry }
}

function keyButton(holder, id) {
  let b = [...holder.children].find((c) => c.dataset.id === id)
  if (!b) {
    b = document.createElement('button')
    b.type = 'button'
    b.dataset.id = id
    b.dataset.deck = holder.id
    b.addEventListener('pointerdown', (e) => {
      if (e.button === 0) {
        pressed = { deck: holder.id, id }
        drawConsole()
      }
    })
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
      b.addEventListener(ev, () => {
        if (pressed) {
          pressed = null
          drawConsole()
        }
      })
    }
    b.addEventListener('click', () => pressDeck(holder.id, b.dataset.id, b))
    holder.append(b)
  }
  return b
}

function stripWords(zone, props) {
  if (STEP_WORDS[zone.id]) return STEP_WORDS[zone.id]
  try { return pageName(props.unit, zone.back, props.today) } catch { return `Page ${zone.back}` }
}

function drawConsole() {
  studioEl.hidden = st.view !== 'live'
  const shown = activeDecks()
  const ids = new Set(shown.map((d) => d.id))
  for (const id of ['tabs', 'lapse', 'strip', 'export']) {
    byId(`deck-${id}`).hidden = !ids.has(id)
    if (!ids.has(id)) {
      deckShown.delete(id)
      byId(id).replaceChildren()
    }
  }
  const w = consoleWidth()
  lastConsoleW = w
  for (const deck of shown) {
    const holder = byId(deck.id)
    const img = byId(`deck-${deck.id}`).querySelector('img')
    const held = pressed?.deck === deck.id ? pressed.id : null
    const { key: ck, entry } = cachedDeck(deck, w, held)
    const prev = deckShown.get(deck.id)
    if (prev?.key === ck) continue
    if (img.src !== entry.src) img.src = entry.src
    const lk = JSON.stringify(deck.kind === 'period' ? ['p', w, deck.props] : ['m', w, deck.keys, deck.joined === true, deck.under === true])
    deckShown.set(deck.id, { key: ck, lk })
    if (prev?.lk === lk) continue
    byId(`deck-${deck.id}`).setAttribute('aria-label', entry.alt)
    const seen = new Set()
    for (const z of entry.zones) {
      seen.add(z.id)
      const b = keyButton(holder, z.id)
      b.style.left = `${(z.x / entry.W) * 100}%`
      b.style.width = `${(z.w / entry.W) * 100}%`
      const k = deck.keys?.find((x) => x.id === z.id)
      const words = deck.kind === 'period' ? stripWords(z, deck.props) : `${k.label}${hotkeyOf[deck.id]?.(z.id) ? ` (${hotkeyOf[deck.id](z.id)})` : ''}`
      b.title = words
      b.setAttribute('aria-label', words)
      b.textContent = k ? k.label : words
      if (k?.isSwitch || k?.isOn) b.setAttribute('aria-pressed', String(k.isOn === true))
      else b.removeAttribute('aria-pressed')
      if (deck.kind === 'period') b.dataset.back = String(z.back)
    }
    for (const ch of [...holder.children]) {
      if (!seen.has(ch.dataset.id)) ch.remove()
    }
  }
}

function downloadText(filename, mime, text) {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  notice(`Exported ${filename}`)
}

function runMonthExport(id) {
  if (!facts) return
  const stamp = (facts?.range?.to || today || 'month').slice(0, 10)
  if (id === 'exp-back') {
    exportOpen = false
    drawConsole()
    return
  }
  if (id === 'exp-stats-json') {
    downloadText(`theoffice-${stamp}.json`, 'application/json', JSON.stringify(facts, null, 2))
  } else if (id === 'exp-stats-csv') {
    const rows = [['project', 'sessions', 'agent_minutes', 'commits', 'tool_calls']]
    for (const p of facts.projects || []) {
      rows.push([p.name || '', p.sessions ?? 0, p.agent_minutes ?? 0, p.commits ?? 0, p.tool_calls ?? 0])
    }
    const csvCell = (v) => {
      const s = String(v ?? '')
      const safe = /^[=+\-@|\t\r\n]/.test(s) ? `'${s}` : s
      return `"${safe.replaceAll('"', '""')}"`
    }
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n')
    downloadText(`theoffice-${stamp}.csv`, 'text/csv', csv)
  } else if (id === 'exp-building-svg' || id === 'exp-calendar-svg') {
    const raw = renderSvg(facts, { view: 'month', width: 960, card: true, surface: 'export', theme: st.theme })
    const out = id === 'exp-calendar-svg' ? (cropRoom?.(raw, 'calendar') || raw) : raw
    downloadText(`theoffice-${id === 'exp-calendar-svg' ? 'calendar' : 'month'}-${stamp}.svg`, 'image/svg+xml', out)
  }
  exportOpen = false
  drawConsole()
}

async function openRecapDialog() {
  try {
    const mod = await loadRecap()
    const currentYear = Number((today || '2026-10-26').slice(0, 4)) || 2026
    const fetchYear = async (year) => {
      const res = await fetch(`ultra://app/_ext/recap?year=${encodeURIComponent(String(year))}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`/_ext/recap HTTP ${res.status}`)
      return res.json()
    }
    // in January the year just over
    const first = (today || '').slice(5, 7) === '01' ? currentYear - 1 : currentYear
    mod.openRecap(RECAP_KIT, fetchYear, currentYear, { first })
  } catch (err) {
    notice(`Could not open Agent Recap: ${err?.message || err}`)
  }
}

async function pressDeck(deckId, id, btn) {
  pressed = null
  if (deckId === 'export') {
    runMonthExport(id)
    return
  }
  if (deckId === 'tabs') {
    if (id === 'quiet') st.quiet = !st.quiet
    else if (id === 'zoom') st.zoom = !st.zoom
    else if (VIEWS.some(([v]) => v === id)) {
      st.view = id
      if (id !== 'month') exportOpen = false
    }
  } else if (deckId === 'lapse') {
    if (LAPSES.some(([r]) => r === id)) st.range = id
  } else if (deckId === 'strip' && UNIT[st.view]) {
    if (id === 'export') {
      exportOpen = !exportOpen
      drawConsole()
      return
    }
    const pk = pageKey()
    const nextBack = Number(btn?.dataset?.back ?? 0)
    st.backs[pk] = Math.max(0, Math.min(MAX_BACK[pk], Number.isFinite(nextBack) ? nextBack : 0))
  }
  drawConsole()
  if (source === 'office-core') {
    reading = true
    drawConsole()
    await loadFacts()
    reading = false
    drawConsole()
  }
  renderCurrent()
}

function toggleConversations() {
  const summaryBtn = byId('conversations').querySelector('button.summary')
  convOpen = !convOpen
  convToggle.setAttribute('aria-expanded', String(convOpen))
  if (convOpen) conversations.expand()
  else if (summaryBtn && summaryBtn.getAttribute('aria-expanded') === 'true') summaryBtn.click()
}

async function loadFacts() {
  let blobOk = false
  let blobUrl = null
  let blobErr = null

  try {
    const params = new URLSearchParams({ view: st.view })
    if (st.view === 'timelapse') params.set('range', st.range)
    if (UNIT[st.view]) params.set('back', String(curBack()))
    const res = await fetch(`ultra://app/_ext/facts?${params.toString()}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`/_ext/facts HTTP ${res.status}`)
    const meta = await res.json()
    source = meta.source || 'sample'
    if (meta.today) today = meta.today
    blobUrl = meta.blob_url || null
    if (meta.source === 'sample') {
      const sampleRes = await fetch('/sample-facts.json', { cache: 'no-store' })
      if (!sampleRes.ok) throw new Error(`/sample-facts.json HTTP ${sampleRes.status}`)
      const sampleText = await sampleRes.text()
      facts = JSON.parse(sampleText)
      if (facts?.now?.local_date) today = facts.now.local_date
      lastBlobBytes = sampleText.length
      blobStatEl.textContent = `sample: ${(lastBlobBytes / 1024).toFixed(1)} KiB`
      blobOk = !!blobUrl
    } else if (blobUrl) {
      const blobRes = await fetch(blobUrl, { cache: 'no-store' })
      if (!blobRes.ok) throw new Error(`_blob HTTP ${blobRes.status}`)
      facts = await blobRes.json()
      if (facts?.now?.local_date) today = facts.now.local_date
      lastBlobBytes = meta.bytes || 0
      blobStatEl.textContent = `blob: ${Math.max(0.1, lastBlobBytes / 1024).toFixed(1)} KiB`
      blobOk = true
    }
  } catch (err) {
    blobErr = String(err?.message || err)
    if (!facts) {
      try {
        const sampleRes = await fetch('/sample-facts.json', { cache: 'no-store' })
        if (sampleRes.ok) {
          const sampleText = await sampleRes.text()
          facts = JSON.parse(sampleText)
          if (facts?.now?.local_date) today = facts.now.local_date
          source = 'sample'
          lastBlobBytes = sampleText.length
          blobStatEl.textContent = `sample: ${(lastBlobBytes / 1024).toFixed(1)} KiB`
        }
      } catch {}
    }
  }

  await loadConversations()
  return { blobOk, blobUrl, blobErr }
}

function updateHeader() {
  const isLive = source === 'office-core'
  statusDot.className = `dot ${isLive ? 'live' : 'sample'}`
  sourceBadge.textContent = isLive ? 'office-core · FSEvents · 0 Node' : 'sample · 0 Node'
  const c = facts?.live?.counts
  if (c) {
    statusText.textContent = `${c.desks ?? 0} desks · ${c.busy ?? 0} working · ${c.waiting ?? 0} waiting · ${c.idle ?? 0} idle`
  } else {
    statusText.textContent = 'Ready'
  }
}

function renderCurrent() {
  if (!facts) return
  const width = Math.max(360, Math.min(1088, Math.round(drawingEl.clientWidth || 960)))
  // Crisp integer pixel-grid backing store: 1× art pixels pixelated upscaling cuts GPU VRAM ~4× with zero blur.
  const scale = st.zoom ? 2 : 1
  const svgRaw = st.view === 'timelapse'
    ? renderTimelapse(facts, { width, card: true, scale })
    : renderSvg(facts, {
        view: st.view === 'live' ? 'all' : st.view,
        width,
        card: true,
        liveClock: true,
        surface: 'browser',
        theme: st.theme,
        quiet: st.view === 'live' && st.quiet,
        scale,
        conversation: (desk) => deskKeys[desk?.id] || null,
      })
  const beatSvg = st.view === 'timelapse'
    ? svgRaw
    : onBeat(svgRaw, 'to-', st.view === 'live' ? 440_000 : undefined)

  const mounted = canvasRenderer.mount(drawingEl, beatSvg, { paused: pausedByBlur || document.hidden })
  if (mounted) {
    lastRenderedKind = 'canvas2d'
  } else {
    canvasRenderer.clear(drawingEl)
    drawingEl.innerHTML = beatSvg
    lastRenderedKind = 'svg'
  }
  updateHeader()
}

function setPaused(next) {
  pausedByBlur = next
  if (next || document.hidden) canvasRenderer.pause()
  else canvasRenderer.resume()
}

drawingEl.addEventListener('click', (e) => {
  const target = e.target?.closest?.('[data-conversation]')
  const key = target?.getAttribute?.('data-conversation')
  if (key) openConversation(key)
})

themeSel.addEventListener('change', (e) => {
  st.theme = THEMES.includes(e.target.value) ? e.target.value : 'auto'
  renderCurrent()
})

recapBtn.addEventListener('pointerenter', () => { loadRecap().then((m) => m.warm()).catch(() => {}) }, { once: true })
recapBtn.addEventListener('click', openRecapDialog)
convToggle.addEventListener('click', toggleConversations)

refreshBtn.addEventListener('click', async () => {
  if (hasUltra() && window.ultra?.invoke) {
    try { await window.ultra.invoke('ext:refresh', {}) } catch {}
  }
  await loadFacts()
  drawConsole()
  renderCurrent()
})

if (hasUltra() && window.ultra?.on) {
  window.ultra.on('office:update', async () => {
    await loadFacts()
    drawConsole()
    renderCurrent()
  })
  window.ultra.on('blur', () => setPaused(true))
  window.ultra.on('focus', () => setPaused(false))
}

document.addEventListener('visibilitychange', () => setPaused(document.hidden))
window.addEventListener('blur', () => setPaused(true))
window.addEventListener('focus', () => setPaused(false))

let resizeTimer = 0
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if (Math.abs(consoleWidth() - lastConsoleW) > 1) drawConsole()
    renderCurrent()
  }, 120)
})

window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const tag = e.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  const k = e.key.toLowerCase()
  if (k >= '1' && k <= '6') {
    pressDeck('tabs', VIEWS[Number(k) - 1][0])
  } else if (k === 'q' && st.view === 'live') {
    pressDeck('tabs', 'quiet')
  } else if (k === 'z') {
    pressDeck('tabs', 'zoom')
  } else if (k === 'e') {
    toggleConversations()
  } else if (k === 't') {
    st.theme = THEMES[(THEMES.indexOf(st.theme) + 1) % THEMES.length]
    themeSel.value = st.theme
    renderCurrent()
  } else if (k === 'r') {
    refreshBtn.click()
  } else if (st.view === 'timelapse' && (k === 'y' || k === 'w' || k === 'm')) {
    pressDeck('lapse', k === 'y' ? 'yesterday' : k === 'w' ? 'week' : 'month')
  } else if (UNIT[st.view] && (k === 'p' || k === 'n' || k === 'c')) {
    const pk = pageKey()
    const next = k === 'c' ? 0 : Math.max(0, Math.min(MAX_BACK[pk], st.backs[pk] + (k === 'p' ? 1 : -1)))
    st.backs[pk] = next
    pressDeck('strip', k === 'c' ? 'now' : k === 'p' ? 'older' : 'newer', { dataset: { back: String(next) } })
  } else if (k === 'b') {
    byId('strip').querySelector('button[data-id="older"]')?.focus()
  } else if (k === 'escape' && convOpen) {
    toggleConversations()
  }
})

;(async () => {
  const { blobOk, blobUrl, blobErr } = await loadFacts()
  drawConsole()
  renderCurrent()

  let extInfo = null
  if (hasUltra()) {
    try {
      extInfo = await window.ultra.invoke('ext:office_info', {})
      const mib = extInfo?.rss_kib ? `${(extInfo.rss_kib / 1024).toFixed(1)} MiB RSS` : '0 Node'
      engineEl.textContent = `${extInfo?.engine || 'ultra-host'} · ${lastRenderedKind} · ${mib}`
      if (extInfo?.open_recap) setTimeout(openRecapDialog, 120)
    } catch {}
    try { await window.ultra.app.ready() } catch {}
  }
  if (window.__ULTRA_SMOKE__ && typeof window.__ultraReportSmoke === 'function') {
    window.__ultraReportSmoke({
      ok: !!facts && blobOk,
      blob_ok: blobOk,
      blob_url: blobUrl,
      blob_err: blobErr,
      renderer: lastRenderedKind,
      source,
      node_process: false,
      console_decks: activeDecks().length,
      desks: facts?.live?.counts?.desks ?? 0,
      working: facts?.live?.counts?.busy ?? 0,
      waiting: facts?.live?.counts?.waiting ?? 0,
      rss_kib: extInfo?.rss_kib ?? 0,
    })
  }
})()
