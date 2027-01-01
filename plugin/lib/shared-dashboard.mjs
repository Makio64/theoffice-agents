// Discovery for all local clients, including MCP hosts that may never open the Office.
// Keep the collector, renderer and launcher out of the warm path.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

export const ACTIONS_VERSION = '6'
const OWNER = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/\?token=([\w-]{32})$/

// CLAUDE_PLUGIN_DATA is host-specific. All clients must agree on this one location.
export function readyFile(dir = process.env.THEOFFICE_CACHE_DIR || path.join(process.env.THEOFFICE_HOME || os.homedir(), '.cache', 'theoffice')) {
  return path.join(dir, 'dashboard-ready.json')
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff) return false
  try { process.kill(pid, 0);return true } catch (error) { return error.code === 'EPERM' }
}

function readReady(file) {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.size > 4096 || (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))) return null
    const { url, panelToken, pid, version } = JSON.parse(fs.readFileSync(file, 'utf8'))
    const match = typeof url === 'string' && OWNER.exec(url)
    if (!match || Number(match[1]) > 65535 || version !== ACTIONS_VERSION || !alive(pid)) return null
    if (typeof panelToken !== 'string' || !/^[\w-]{32}$/.test(panelToken) || panelToken === match[2]) return null
    return { url, panelUrl: `http://127.0.0.1:${match[1]}/?token=${panelToken}` }
  } catch { return null }
}

/** Probe only a local, private record. Never follow redirects or send the owner token. */
export async function existingDashboard({ timeoutMs = 1500 } = {}) {
  const ready = readReady(readyFile())
  if (!ready) return null
  const { request } = await import('node:http')
  return new Promise((resolve) => {
    const req = request(ready.panelUrl, { method: 'HEAD', agent: false }, (res) => {
      res.resume()
      resolve(res.statusCode === 200 && res.headers['x-office-actions'] === ACTIONS_VERSION ? ready : null)
    })
    // A long scan can stall the event loop while the listener remains connected.
    // A slow response from this live PID isn't a reason to create a second server.
    const timer = setTimeout(() => { resolve(ready);req.destroy() }, timeoutMs)
    req.once('close', () => clearTimeout(timer))
    req.once('error', () => resolve(null))
    req.end()
  })
}

// Publish a non-empty directory atomically. Each launcher can only unlink its
// own marker (or that of a dead PID), never a replacement lock won by a peer.
async function withLaunchLock(file, start) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid dashboard cache directory')
  if (dir === path.join(os.homedir(), '.cache', 'theoffice')) try { fs.chmodSync(dir, 0o700) } catch {}
  const lock = `${file}.lock`
  const marker = `${process.pid}-${randomBytes(8).toString('hex')}`
  let claim = `${lock}.${marker}`
  fs.mkdirSync(claim, { mode: 0o700 })
  try {
    fs.writeFileSync(path.join(claim, marker), '', { flag: 'wx', mode: 0o600 })
    const deadline = Date.now() + 12_000
    for (;;) {
      try { fs.renameSync(claim, lock);claim = lock;break } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error
      }
      try {
        if (!fs.lstatSync(lock).isDirectory()) throw new Error('Invalid dashboard launch lock')
        const [owner] = fs.readdirSync(lock)
        const pid = /^(\d+)-[a-f0-9]{16}$/.exec(owner)?.[1]
        if (!owner || (pid && !alive(Number(pid)))) {
          if (owner) fs.unlinkSync(path.join(lock, owner))
          fs.rmdirSync(lock)
          continue
        }
      } catch (error) {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error
      }
      if (Date.now() >= deadline) throw new Error('Timed out waiting for the Office dashboard to start')
      await delay(50)
      if (await existingDashboard()) return
    }
    if (!await existingDashboard()) await start()
  } finally {
    try { fs.unlinkSync(path.join(claim, marker)) } catch {}
    try { fs.rmdirSync(claim) } catch {}
  }
}

// Requests in the same MCP host can also share a single pending child launch.
const launching = new Map()

/** Verify an optional sibling helper under plugin/bin is a trusted, non-symlink executable. */
export function trustedNativeBinary(name, binDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin')) {
  if (!process.getuid || !/^[a-z0-9-]+$/.test(name)) return null
  try {
    const uid = process.getuid()
    const trusted = st => st && (st.uid === uid || st.uid === 0) && !(st.mode & 0o022)
    const dir = fs.lstatSync(binDir, { throwIfNoEntry: false })
    if (!trusted(dir) || !dir.isDirectory()) return null
    const file = path.join(binDir, name)
    const bin = fs.lstatSync(file, { throwIfNoEntry: false })
    return trusted(bin) && bin.isFile() && (bin.mode & 0o100) ? file : null
  } catch { return null }
}

async function launchNativeDaemon(bin, port, idleMs, timeoutMs = 5_000) {
  const { spawn } = await import('node:child_process')
  const args = ['--port', String(port), '--shared', '--idle', String(Math.round(idleMs / 60_000)), '--print-ready']
  const child = spawn(bin, args, {
    detached: true, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
    env: { ...process.env, THEOFFICE_NODE: process.execPath },
  })
  return new Promise((resolve, reject) => {
    let out = ''
    const timer = setTimeout(() => { child.stdout?.destroy(); reject(new Error('Native daemon timed out')) }, timeoutMs)
    const finish = (error) => {
      clearTimeout(timer)
      child.stdout?.removeAllListeners()
      child.removeAllListeners()
      child.unref()
      error ? reject(error) : resolve()
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      out += chunk
      if (out.includes('\n')) { child.stdout.destroy(); finish(null) }
      else if (out.length > 4096) finish(new Error('Invalid native daemon output'))
    })
    child.once('error', finish)
    child.once('exit', () => finish(new Error('Native daemon exited before ready')))
  })
}

/** The listener holds the cross-process lock, even if its original client exits. */
export async function sharedDashboard({ port = 0, idleMs = 30 * 60_000, start } = {}) {
  const running = await existingDashboard()
  if (running) return running
  const file = readyFile()
  if (start) await withLaunchLock(file, start)
  else if (launching.has(file)) await launching.get(file)
  else {
    const task = (async () => {
      const preferNative = process.platform === 'darwin'
        ? process.env.THEOFFICE_NATIVE_DAEMON !== '0' && process.env.THEOFFICE_JS_DAEMON !== '1'
        : process.env.THEOFFICE_NATIVE_DAEMON === '1' && process.env.THEOFFICE_JS_DAEMON !== '1'
      if (preferNative) {
        const daemon = trustedNativeBinary('office-daemon')
        if (daemon) {
          try {
            await withLaunchLock(file, () => launchNativeDaemon(daemon, port, idleMs))
            if (readReady(file)) return
          } catch { /* Fall back to the JS dashboard launcher. */ }
        }
      }
      const { detachDashboard } = await import('../scripts/dashboard.mjs')
      await detachDashboard(port, null, { reuse: true, idleMs, timeoutMs: 15_000 })
    })()
    launching.set(file, task)
    try { await task } finally { launching.delete(file) }
  }
  const ready = readReady(file)
  if (!ready) throw new Error('The Office dashboard did not publish a private address')
  return ready
}
