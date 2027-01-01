// A recap's film made for the pane, where nothing can film (Node has no video encoder, a surface module no canvas): a
// browser already on this computer does it, unseen, in a profile of its own thrown away after. It opens one page of this
// process's, on this computer only and under an address that is a secret, and reaches nothing else; the year stays here.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = path.dirname(fileURLToPath(import.meta.url)), SCORE = path.join(LIB, '..', 'sounds', 'recap-year.aac')
const MOST = 200 << 20 // a film is some 12 MB

/** Where Chrome, Edge and their kin are on `platform`, the likeliest first. */
export function browsers(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'darwin') {
    return ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium', 'Google Chrome Beta', 'Google Chrome Canary']
      .flatMap((name) => ['/Applications', path.posix.join(home, 'Applications')].map((dir) => `${dir}/${name}.app/Contents/MacOS/${name}`))
  }
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)
    return ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe']
      .flatMap((file) => roots.map((root) => path.win32.join(root, file)))
  }
  const dirs = (env.PATH ?? '').split(':').filter((dir) => path.posix.isAbsolute(dir))
  return ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser', 'chromium', 'chromium-browser'].flatMap((name) => dirs.map((dir) => path.posix.join(dir, name)))
}

/** The browser that films (THEOFFICE_BROWSER names one), or null when there is none here. */
export function findBrowser(env = process.env) {
  const there = (file) => { try { return fs.statSync(file).isFile() } catch { return false } }
  if (env.THEOFFICE_BROWSER !== undefined) return there(env.THEOFFICE_BROWSER) ? env.THEOFFICE_BROWSER : null
  return browsers(process.platform, env).find(there) ?? null
}

const ARGS = [
  '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update',
  '--mute-audio', '--password-store=basic', '--use-mock-keychain', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', '--window-size=400,300',
]
const TYPES = { '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.aac': 'audio/aac' }

/**
 * The film of `job` ({ data, kit, atlas, what: 'year' or a card's id, named, over }) as the bytes of an MP4. It throws
 * when no browser here films, none has in `timeoutMs`, or `signal` stops it.
 */
export async function shootRecap(job, { browser = findBrowser(), timeoutMs = 100_000, signal } = {}) {
  if (!browser) throw new Error('no browser here can film')
  const room = `/${randomBytes(24).toString('base64url')}/`, profile = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-film-'))
  let child = null, timer
  const server = http.createServer()
  try {
    const reel = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('the film took too long')), timeoutMs)
      signal?.addEventListener('abort', () => reject(new Error('the film was stopped')), { once: true })
      server.on('error', reject)
      server.on('request', (req, res) => {
        const send = (status, body = '', type = 'text/plain') => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'" }); res.end(body) }
        if (req.headers.host !== `127.0.0.1:${server.address()?.port}` || !req.url.startsWith(room)) return send(404)
        const name = req.url.slice(room.length)
        if (req.method === 'PUT' && (name === 'film.mp4' || name === 'sorry')) {
          const parts = []
          let size = 0
          req.on('data', (part) => { size += part.length; size > MOST ? req.destroy() : parts.push(part) })
          req.on('end', () => { send(204); const all = Buffer.concat(parts); name === 'sorry' ? reject(new Error(`the browser could not film it (${all.toString('utf8').replace(/[^\x20-\x7e]/g, ' ')})`)) : resolve(all) })
          return
        }
        if (req.method !== 'GET') return send(405)
        if (name === '') return send(200, '<!doctype html><meta charset="utf-8"><title>The Office</title><script type="module" src="recap-shoot.mjs"></script>', 'text/html; charset=utf-8')
        if (name === 'job.json') return send(200, JSON.stringify(job), TYPES['.json'])
        const file = name === 'score.aac' ? SCORE : /^(?:recap|svg|cast|model)[\w-]*\.mjs$/.test(name) ? path.join(LIB, name) : null
        try { send(200, fs.readFileSync(file), TYPES[path.extname(file)]) } catch { send(404) }
      })
    })
    reel.catch(() => {})
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
    child = spawn(browser, [...ARGS, `--user-data-dir=${profile}`, `http://127.0.0.1:${server.address().port}${room}`], { stdio: 'ignore', windowsHide: true })
    const gone = new Promise((_, reject) => { child.once('error', () => reject(new Error('the browser did not start'))); child.once('exit', () => reject(new Error('the browser stopped'))) })
    gone.catch(() => {})
    const film = await Promise.race([reel, gone])
    if (film.toString('latin1', 4, 8) !== 'ftyp') throw new Error('the browser made no film')
    return film
  } finally {
    clearTimeout(timer)
    server.close()
    server.closeAllConnections()
    if (child?.pid && child.exitCode === null && child.signalCode === null) await new Promise((done) => { const late = setTimeout(() => { child.kill('SIGKILL'); done() }, 3000); child.once('exit', () => { clearTimeout(late); done() }); child.kill() })
    // what the browser still writes as it goes is waited for; a folder that stays is one of the system's own temporary ones
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }) } catch {}
  }
}
