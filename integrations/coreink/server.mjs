#!/usr/bin/env node
// The board gets a separate port and capability. This server has no dashboard, export or control routes.
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomBytes } from 'node:crypto'
import { parseArgs } from 'node:util'
import { collect } from '../../plugin/lib/collect.mjs'
import { authorized, lanOrigin } from '../../plugin/lib/dashboard.mjs'
import { frameAddresses, frameDir, keepPrivate, readFrameLink } from '../../plugin/scripts/dashboard.mjs'
import { renderCanvas } from './canvas.mjs'

// A local, one-shot preview of the very bytes a board would receive.
const PREVIEW_SCRIPT = `
fetch('/canvas'+location.search).then(r=>{if(!r.ok)throw Error();return r.arrayBuffer()}).then(data=>{
  const bytes=new Uint8Array(data),ctx=document.querySelector('canvas').getContext('2d');
  for(let i=0;i<40000;i++)if(bytes[i>>3]&(128>>(i&7)))ctx.fillRect(i%200,i/200|0,1,1)
}).catch(()=>{document.body.textContent='Could not draw the office. Reload to try again.'})
`
const PREVIEW_CSP = `default-src 'none'; script-src 'sha256-${createHash('sha256').update(PREVIEW_SCRIPT).digest('base64')}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
const preview = `<!doctype html><html lang="en"><meta charset="utf-8"><title>The Office · CoreInk</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#191919;color:white;font:16px system-ui}
canvas{width:min(85vmin,600px);image-rendering:pixelated;background:white}</style>
<canvas width="200" height="200" aria-label="The Office, monochrome preview"></canvas>
<script>${PREVIEW_SCRIPT}</script></html>`

export async function startCanvas({ port = 0, lan = false, token = randomBytes(24).toString('base64url'), collectFacts = collect, cacheMs = 15_000 } = {}) {
  if (!/^[\w-]{32}$/.test(token)) throw new Error('Invalid canvas token')
  let saved, pending
  async function read() {
    if (saved && Date.now() - saved.at < cacheMs) return saved
    // One scan across readers, no history, git or continuously running file watcher.
    pending ??= (async () => {
      const facts = await collectFacts({ view: 'live', firstLight: true })
      if (facts?.error || !Array.isArray(facts?.live?.desks)) throw new Error('Unavailable')
      const bits = renderCanvas(facts)
      const etag = '"' + createHash('sha256').update(bits).digest('hex').slice(0, 16) + '"'
      return saved = { bits, etag, at: Date.now() }
    })().finally(() => { pending = null })
    return pending
  }
  const server = http.createServer(async (req, res) => {
    const send = (status, body, headers) => {
      res.writeHead(status, {
        'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': PREVIEW_CSP,
        ...headers,
      }).end(req.method === 'HEAD' ? undefined : body)
    }
    const fetchSite = req.headers['sec-fetch-site']
    if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) return send(403)
    const local = req.socket.remoteAddress === '127.0.0.1' && req.headers.host === '127.0.0.1:' + port
    const origin = (local || lan) && lanOrigin(req.headers.host, port)
    if (!origin || (req.headers.origin && req.headers.origin !== origin)) return send(403)
    let url
    try { url = new URL(req.url, origin) } catch { return send(400) }
    if (url.origin !== origin || url.searchParams.size !== 1 || !authorized(url.searchParams.get('token'), token)) return send(403)
    if (!['GET', 'HEAD'].includes(req.method)) return send(405)
    if (local && url.pathname === '/') return send(200, preview, { 'Content-Type': 'text/html; charset=utf-8' })
    if (url.pathname !== '/canvas') return send(404)
    try {
      const { bits, etag } = await read()
      if (req.headers['if-none-match'] === etag) return send(304, null, { ETag: etag })
      send(200, bits, { 'Content-Type': 'application/octet-stream', 'Content-Length': bits.length, ETag: etag })
    } catch { send(503) }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', resolve)
  })
  port = server.address().port
  const route = '/canvas?token=' + token
  return {
    port, token, url: 'http://127.0.0.1:' + port + route,
    addresses: lan ? frameAddresses(port, route) : [],
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

async function main() {
  const { values } = parseArgs({ options: { lan: { type: 'boolean' }, 'new-link': { type: 'boolean' }, port: { type: 'string' } } })
  const file = path.join(frameDir(), 'canvas.json')
  const saved = readFrameLink(file)
  const port = Number(values.port ?? saved?.port ?? 3376)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Expected a port from 1 to 65535')
  const app = await startCanvas({ port, lan: values.lan, token: values['new-link'] ? undefined : saved?.token })
  try { keepPrivate(file, { token: app.token, port }) }
  catch (error) { await app.close();throw error }
  console.log('Local preview (reload to refresh)\n' + app.url.replace('/canvas?', '/?'))
  if (values.lan) {
    console.log('Device links for trusted Wi-Fi only. HTTP sends the token and image unencrypted.')
    console.log(app.addresses.join('\n') || 'No network address found.')
  } else console.log('Local only. Pass --lan to allow a device on your network.')
  console.log('Press Ctrl+C to stop.')
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error('The Office: ' + error.message);process.exitCode = 1 })
}
