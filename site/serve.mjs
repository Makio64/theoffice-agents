#!/usr/bin/env node
// Serves site/ here, for `pnpm site`: with no cache, a plain server leaves a stale art.js in the Browser pane, on the first
// free port from 4173. The pictures come from site/build.mjs, which `pnpm site` runs first, and the voxel office at /3d/
// from dist/voxel, which it builds next (scripts/build-site.mjs puts it at the same place on the published site).
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SITE = path.dirname(fileURLToPath(import.meta.url))
// the voxel office, compiled by `pnpm site` into dist/voxel and served at /3d/ as the published site has it
const VOXEL = path.join(SITE, '..', 'dist', 'voxel')
const HOST = '127.0.0.1'
const PORT = 4173
const TRIES = 20
// Normal development serves editable source URLs with no cache. --built mirrors
// the generated Netlify page rewrites and headers for publish-output checks.
const BUILT = process.argv.includes('--built')
const PAGES = BUILT ? JSON.parse(await fs.readFile(path.join(SITE, 'assets/pages.json'), 'utf8')) : {}
const routes = new Map()
for (const [file, generated] of Object.entries(PAGES)) {
  routes.set(`/${file}`, generated)
  if (file.endsWith('index.html')) {
    const route = `/${file.slice(0, -'index.html'.length)}`
    routes.set(route, generated)
    if (route !== '/') routes.set(route.slice(0, -1), generated)
  }
}
const cacheRules = new Map()
if (BUILT) {
  let route
  for (const line of (await fs.readFile(path.join(SITE, '_headers'), 'utf8')).split('\n')) {
    if (line.startsWith('/')) route = line.trim()
    else if (/^\s+Cache-Control:/i.test(line)) cacheRules.set(route, line.trim().slice('Cache-Control:'.length).trim())
  }
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.png': 'image/png', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8' }
const SEC_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin' }
const REAL_SITE = await fs.realpath(SITE)
const REAL_VOXEL = await fs.realpath(VOXEL).catch(() => null)

let port = PORT
const server = http.createServer(async (req, res) => {
  try {
    const allowedHosts = new Set([`${HOST}:${port}`, `localhost:${port}`])
    if (!allowedHosts.has(String(req.headers.host ?? '').toLowerCase())) {
      res.writeHead(403, { ...SEC_HEADERS, 'Cache-Control': 'no-store' }).end('Forbidden')
      return
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { ...SEC_HEADERS, 'Cache-Control': 'no-store' }).end('Method not allowed')
      return
    }
    const url = new URL(req.url, `http://${HOST}:${port}`)
    const name = decodeURIComponent(url.pathname)
    if (name.includes('\0') || name.includes('\\')) throw new Error('invalid path')
    // its assets are relative to the page: /3d (and the old /voxel) go to /3d/, the query kept (?mode=demo&view=week)
    if (name === '/3d' || name === '/voxel' || name === '/voxel/') {
      res.writeHead(302, { ...SEC_HEADERS, Location: `/3d/${url.search}`, 'Cache-Control': 'no-store' }).end()
      return
    }
    const isVoxel = name.startsWith('/3d/')
    const [root, realRoot, rest] = isVoxel ? [VOXEL, REAL_VOXEL ?? await fs.realpath(VOXEL), name.slice(3)] : [SITE, REAL_SITE, name]
    let file = path.join(root, rest.endsWith('/') ? `${rest}index.html` : rest)
    if (root === SITE && routes.has(name)) file = path.join(SITE, routes.get(name))
    if (!file.startsWith(`${root}${path.sep}`)) throw new Error('outside site/')
    const realFile = await fs.realpath(file)
    if (!realFile.startsWith(`${realRoot}${path.sep}`)) throw new Error('outside site/')
    const body = await fs.readFile(realFile)
    const cache = BUILT ? cacheRules.get(name) ?? 'public, max-age=0, must-revalidate' : 'no-store'
    res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': TYPES[path.extname(realFile)] ?? 'application/octet-stream', 'Cache-Control': cache }).end(req.method === 'HEAD' ? undefined : body)
  } catch {
    res.writeHead(404, { ...SEC_HEADERS, 'Cache-Control': 'no-store' }).end('Not found')
  }
})
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE' || ++port >= PORT + TRIES) throw e
  server.listen(port, HOST)
})
server.on('listening', () => console.log(`The site: http://${HOST}:${port}/ · the voxel office: http://${HOST}:${port}/3d/`))
server.listen(port, HOST)
