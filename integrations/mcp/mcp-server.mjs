// Local MCP adapter. The UI and its private activity stay on the loopback dashboard;
// the model receives a link and selection or aggregate counts, never the underlying transcripts.
import { createHash } from 'node:crypto'
import fs from 'node:fs'

// The other hosts' MCP server (Codex, Cursor, Antigravity), kept out of the Claude Code plugin, which never runs it. It
// goes into the portable bundle's scripts/ (scripts/package-plugin.mjs), where lib/ and assets/ sit one folder up; in
// this repository they are under plugin/.
const HOME = fs.existsSync(new URL('../lib/dashboard.mjs', import.meta.url)) ? new URL('../', import.meta.url) : new URL('../../plugin/', import.meta.url)
// Discovery and app navigation need none of the collector, server or renderer modules.
const library = name => import(new URL(`lib/${name}.mjs`, HOME).href)
const maxBack = { live: 0, today: 3660, week: 520, month: 1200, work: 520, timelapse: 0 }
const ranges = ['yesterday', 'week', 'month']

export const OFFICE_UI = 'ui://theoffice/dashboard.html'
const MIME = 'text/html;profile=mcp-app'
const versions = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']
const identity = { name: 'theoffice', version: '2.0.3', title: 'The Office' }
const escapeHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
// Where a host lists The Office (Codex's sidebar and its entrypoints): the plugins' icon, inlined so no file is served.
// A copy with no icon (a test bundle) lists none.
// Load the plugin icon only when a host asks for initialize or tools/list.
let cachedIcons
function getIcons() {
  if (cachedIcons !== undefined) return cachedIcons
  try { cachedIcons = [{ src: `data:image/png;base64,${fs.readFileSync(new URL('assets/icon.png', HOME)).toString('base64')}`, mimeType: 'image/png', sizes: ['1024x1024'] }] }
  catch { cachedIcons = null }
  return cachedIcons
}

function select(args = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Expected an object')
  if (Object.keys(args).some(key => !['view', 'range', 'back', 'quiet', 'zoom'].includes(key))) throw new Error('Unknown option')
  const { view = 'live', range = 'week', back = 0 } = args
  if (typeof view !== 'string' || !Object.hasOwn(maxBack, view) || !ranges.includes(range)) throw new Error('Invalid selection')
  if (!Number.isInteger(back) || back < 0 || back > maxBack[view]) throw new Error('Invalid page')
  for (const key of ['quiet', 'zoom']) if (args[key] !== undefined && typeof args[key] !== 'boolean') throw new Error('Invalid preference')
  return { view, range: view === 'timelapse' ? range : 'week', back }
}

// Keep the nested page on the same route and loopback capability.
function mountOffice(initial, version, maxBack, ranges) {
  const base = new URL(initial)
  const frame = document.getElementById('office')
  const fallback = document.getElementById('fallback')
  const send = (method, params) => parent.postMessage({ jsonrpc: '2.0', method, params }, '*')
  let visible = true, closed = false, initialLink = false, received = false, changed = false
  function visibility() {
    frame.contentWindow?.postMessage({ type: 'theoffice:visibility', visible: visible && !document.hidden && !closed }, base.origin)
  }
  frame.addEventListener('load', visibility)
  document.addEventListener('visibilitychange', visibility)
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting;visibility() }).observe(frame)
  }

  function show(value, deep = false) {
    if (typeof value !== 'string') return
    let url
    try { url = new URL(value, base) } catch { return }
    if (url.origin !== base.origin || url.pathname !== '/' || url.username || url.password || url.hash) return
    const q = url.searchParams
    if (deep ? !value.startsWith('/') || value.startsWith('//') || q.has('token') : q.get('token') !== base.searchParams.get('token')) return
    const view = q.get('view') ?? 'live'
    if (!Object.hasOwn(maxBack, view)) return
    const back = q.get('back') ?? '0'
    if (!/^(0|[1-9]\d{0,3})$/.test(back) || Number(back) > maxBack[view]) return
    if (!ranges.includes(q.get('range') ?? 'week')) return
    for (const key of q.keys()) {
      if (!['token', 'view', 'range', 'back', 'quiet', 'zoom'].includes(key) || q.getAll(key).length !== 1) return
      if ((key === 'quiet' || key === 'zoom') && !['0', '1'].includes(q.get(key))) return
    }
    const next = new URL(base)
    next.searchParams.set('view', view)
    for (const key of ['range', 'back', 'quiet', 'zoom']) if (q.has(key)) next.searchParams.set(key, q.get(key))
    // The initial {} tool call on global launch defaults to Live. A link to a specific page wins.
    if (deep && !received) initialLink = true
    if (!deep && initialLink && next.href === initialLive.href) return
    if (!changed && frame.src === next.href) return
    changed = false
    frame.src = next.href
    fallback.href = next.href
  }
  const initialLive = new URL(base)
  initialLive.searchParams.set('view', 'live')
  // An older host may serve the resource without sending a tool result.
  const timer = setTimeout(() => { if (!frame.src && !closed) show(initialLive.href) }, 600)
  window.addEventListener('message', event => {
    // replaceState inside a tab does not update iframe.src. A repeat launch can now mean "go back".
    if (event.source === frame.contentWindow && event.origin === base.origin && event.data?.type === 'theoffice:changed') {
      changed = true
      return
    }
    if (closed || event.source !== parent || event.data?.jsonrpc !== '2.0') return
    const { id, method, result, params } = event.data
    if (id === 'office-init' && result) {
      send('ui/notifications/initialized', {})
      send('ui/notifications/size-changed', { height: 760 })
      const link = result.hostContext?.['openai/deepLink']?.url
      if (link !== '/') show(link, true)
    } else if (method === 'ui/notifications/tool-result') {
      show(params?.structuredContent?.url)
      received = true
      initialLink = false
    }
    else if (method === 'openai/notifications/navigate') show(params?.url, true)
    else if (method === 'ui/notifications/host-context-changed') show(params?.['openai/deepLink']?.url, true)
    else if (method === 'ui/resource-teardown' && id !== undefined) {
      clearTimeout(timer)
      closed = true
      visibility()
      frame.removeAttribute('src')
      parent.postMessage({ jsonrpc: '2.0', id, result: {} }, '*')
    }
  })
  parent.postMessage({ jsonrpc: '2.0', id: 'office-init', method: 'ui/initialize', params: {
    protocolVersion: '2026-01-26', appInfo: { name: 'The Office', version }, appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
  } }, '*')
}

/** One self-contained MCP Apps bridge. The UI works as a narrow panel and as a full page. */
export function officeAppHtml(url) {
  const escJs = (v) => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => ({ '<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' })[c])
  const origin = new URL(url).origin
  const script = `(${mountOffice.toString()})(${escJs(url)},${escJs(identity.version)},${escJs(maxBack)},${escJs(ranges)})`
  const hash = createHash('sha256').update(script).digest('base64')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${escapeHtml(origin)}; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Office</title>
<style>*{box-sizing:border-box}html,body{margin:0;height:100%;background:#191919}body{display:flex;flex-direction:column}
iframe{display:block;width:100%;flex:1;min-height:0;border:0}a{color:#f4ce65;font:12px system-ui}footer{padding:5px 10px}
@media(prefers-color-scheme:light){html,body{background:#f6f4ee}a{color:#785400}}</style></head><body>
<iframe id="office" title="The Office" sandbox="allow-scripts allow-same-origin allow-downloads"></iframe>
<footer><a id="fallback" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Open The Office in a browser</a></footer>
<script>${script}</script></body></html>`
}

const statusTool = {
  name: 'office_status', title: 'Office headcount',
  description: 'Get current desk counts by agent, including hands raised for you, errors and work in progress. No project or session names. Antigravity and Gemini share the gemini count. Use open_office for a visual dashboard.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}

async function status(collectFacts) {
  if (!collectFacts) {
    const { existingDashboard } = await library('shared-dashboard')
    const running = await existingDashboard()
    if (running) {
      const url = new URL(running.panelUrl)
      url.pathname = '/status'
      // Reuse node:http from the discovery probe. It never follows redirects.
      const { get } = await import('node:http')
      const response = await new Promise((resolve, reject) => {
        get(url, { signal: AbortSignal.timeout(15000) }, resolve).on('error', reject)
      })
      if (response.statusCode !== 200) {
        response.destroy()
        throw new Error('Headcount unavailable')
      }
      let body = ''
      for await (const chunk of response.setEncoding('utf8')) {
        body += chunk
        if (body.length > 16384) throw new Error('Invalid headcount')
      }
      return JSON.parse(body)
    }
    // A headcount alone must never start a listener.
    collectFacts = (await library('collect')).collect
  }
  const { headcount } = await library('office-status')
  return headcount(collectFacts)
}

export function createOfficeMcp({ start, collectFacts } = {}) {
  let dashboard
  let closed = false
  const ensure = async () => {
    if (closed) throw new Error('The Office is closed')
    if (!start) {
      // Rediscover on each open. The daemon outlives every individual host and
      // only its panel capability belongs in a tool result or embedded page.
      const { sharedDashboard } = await library('shared-dashboard')
      const { panelUrl } = await sharedDashboard()
      return { url: panelUrl }
    }
    // Only an explicitly supplied in-process dashboard belongs to this transport.
    if (dashboard) {
      const running = await dashboard
      // The server lives in this process. Use its lifecycle state: a cold history
      // scan must never be mistaken for a stopped server because an HTTP ping was slow.
      if (!running.isClosed) return running
      await running.close()
      dashboard = undefined
    }
    dashboard ??= start({ port: 0, stoppable: false })
    try { return await dashboard } catch (error) { dashboard = undefined;throw error }
  }
  const tool = () => {
    const icons = getIcons()
    return {
    name: 'open_office', title: 'The Office', ...(icons ? { icons } : {}),
    description: 'Open a live pixel-art office of the coding agents on this computer beside the conversation. Includes Live, Today, Week, Month, departments, and Timelapse with navigation and exports. Returns a local URL for clients without MCP Apps; open it in the host browser panel when available.',
    inputSchema: { type: 'object', properties: {
      view: { type: 'string', enum: Object.keys(maxBack), default: 'live' },
      range: { type: 'string', enum: ranges, default: 'week' },
      back: { type: 'integer', minimum: 0, maximum: 3660, default: 0 },
      quiet: { type: 'boolean', description: 'Show fewer labels on the live floor.' },
      zoom: { type: 'boolean', description: 'Draw larger desks and labels in a narrow panel.' },
    }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: OFFICE_UI },
      'openai/outputTemplate': OFFICE_UI,
      // a tab in any thread, and a page of its own in the sidebar, which codex://plugins/theoffice@makio64/app/open_office
      // ?path=%2F%3Fview%3Dmonth links open on a view (hostContext 'openai/deepLink')
      'openai/ui': { entrypoints: [{ type: 'thread' }, { type: 'global' }] },
      'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'The Office' }, { type: 'global', title: 'The Office' }] },
      'openai/toolInvocation/invoking': 'Opening The Office',
      'openai/toolInvocation/invoked': 'The Office is open',
    },
  }
  }
  const resource = { uri: OFFICE_UI, name: 'theoffice-dashboard', title: 'The Office', description: 'The live local pixel-art office.', mimeType: MIME }
  return {
    async request(method, params = {}) {
      if (method === 'initialize') {
        const icons = getIcons()
        return { protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions.at(-1), serverInfo: { ...identity, ...(icons ? { icons } : {}) }, capabilities: { tools: {}, resources: {} }, instructions: 'Use open_office for the interactive office. Open its local URL in a host browser panel only if no app was shown. Use office_status for current counts by agent without opening a view.' }
      }
      if (method === 'ping') return {}
      if (method === 'tools/list') return { tools: [tool(), statusTool] }
      if (method === 'resources/list') return { resources: [resource] }
      if (method === 'resources/templates/list') return { resourceTemplates: [] }
      if (method === 'tools/call') {
        if (params.name === statusTool.name) {
          const args = params.arguments === undefined ? {} : params.arguments
          if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) return { isError: true, content: [{ type: 'text', text: 'Office headcount takes no arguments.' }] }
          try { return await status(collectFacts) }
          catch { return { isError: true, content: [{ type: 'text', text: 'Could not read local desks.' }] } }
        }
        if (params.name !== 'open_office') throw Object.assign(new Error('Unknown tool'), { code: -32602 })
        let selection
        try { selection = select(params.arguments) } catch { return { isError: true, content: [{ type: 'text', text: 'Choose a supported office view, replay range, and nonnegative calendar page.' }] } }
        const running = await ensure()
        const url = new URL(running.url)
        url.searchParams.set('view', selection.view)
        if (selection.view === 'timelapse') url.searchParams.set('range', selection.range)
        if (selection.back) url.searchParams.set('back', String(selection.back))
        for (const key of ['quiet', 'zoom']) if (params.arguments?.[key] !== undefined) url.searchParams.set(key, params.arguments[key] ? '1' : '0')
        return { structuredContent: { url: url.href, view: selection.view, range: selection.range, back: selection.back }, content: [{ type: 'text', text: `The Office is ready: ${url.href}\nOpen this local URL in the host's browser panel if the live app is not displayed.` }] }
      }
      if (method === 'resources/read') {
        if (params.uri !== OFFICE_UI) throw Object.assign(new Error('Unknown resource'), { code: -32602 })
        const running = await ensure()
        const origin = new URL(running.url).origin
        return { contents: [{ ...resource, text: officeAppHtml(running.url), _meta: {
          ui: { prefersBorder: false, csp: { frameDomains: [origin] } },
          // Codex and ChatGPT draw inline or fullscreen (no pip); a page this tall reads best fullscreen
          'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'], preferredDisplayMode: 'fullscreen' },
          'openai/widgetDescription': 'The live office and its six activity views. No transcript data is sent to the model.',
        } }] }
      }
      throw Object.assign(new Error('Method not found'), { code: -32601 })
    },
    async close() {
      if (closed) return
      closed = true
      if (dashboard) await (await dashboard).close()
    },
  }
}
