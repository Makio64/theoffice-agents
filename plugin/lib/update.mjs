// Zero-telemetry update checker for The Office: reads the newest version number and compares it here.
// Only `theoffice update` and the Claude Code pane's look of the day (self-update.mjs) use it.
import crypto from 'node:crypto'
import fs from 'node:fs'
import https from 'node:https'
import { fileURLToPath } from 'node:url'

export const DEFAULT_MANIFEST_URL = 'https://theoffice.makio.io/releases.json'
export const ALLOWED_HOSTS = new Set(['theoffice.makio.io', 'github.com', 'objects.githubusercontent.com'])
export const RELEASE_SCHEMA = 'theoffice-releases/1'
export const DOMAIN_PREFIX = 'theoffice-release-v1\n'
export const MAX_MANIFEST_BYTES = 64 * 1024
export const FETCH_TIMEOUT_MS = 5_000
const MAX_REDIRECTS = 3

export const UPDATE_COMMANDS = Object.freeze({
  claude: 'claude plugin marketplace update makio64 && claude plugin update theoffice@makio64',
  codex: 'Refresh the local marketplace folder with the latest plugin, then run codex plugin add theoffice@makio64',
  antigravity: 'From the updated checkout, run npm run package:plugin && agy plugin install ./dist/theoffice-plugin',
  cursor: 'Replace ~/.cursor/plugins/local/theoffice/ with the latest plugin contents and reload Cursor',
  'macos-tray': 'From the updated checkout, run npm run tray or reinstall your login copy with npm run tray -- --install-login',
  ultra: 'From the updated checkout, run integrations/ultra/build.sh desktop',
})

const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const DIGITS_RE = /^(?:0|[1-9]\d*)$/
const SHA256_RE = /^[0-9a-f]{64}$/i

export function parseSemver(value) {
  if (typeof value !== 'string') return null
  const m = SEMVER_RE.exec(value.trim())
  if (!m) return null
  const major = Number(m[1]), minor = Number(m[2]), patch = Number(m[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null
  const pre = m[4] ? m[4].split('.') : []
  for (const id of pre) {
    if (/^\d+$/.test(id) && !DIGITS_RE.test(id)) return null
  }
  return { major, minor, patch, pre }
}

export function compareSemver(a, b) {
  const pa = parseSemver(a), pb = parseSemver(b)
  if (!pa || !pb) throw new Error(`Invalid semver comparison: ${String(a)} vs ${String(b)}`)
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1
  }
  if (!pa.pre.length && !pb.pre.length) return 0
  if (!pa.pre.length) return 1
  if (!pb.pre.length) return -1
  const len = Math.max(pa.pre.length, pb.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= pa.pre.length) return -1
    if (i >= pb.pre.length) return 1
    const ia = pa.pre[i], ib = pb.pre[i]
    if (ia === ib) continue
    const na = DIGITS_RE.test(ia), nb = DIGITS_RE.test(ib)
    if (na && nb) return Number(ia) > Number(ib) ? 1 : -1
    if (na !== nb) return na ? -1 : 1
    return ia > ib ? 1 : -1
  }
  return 0
}

export function isNewerVersion(latest, current) {
  return compareSemver(latest, current) > 0
}

export function validateManifestUrl(rawUrl, { allowedHosts = ALLOWED_HOSTS } = {}) {
  const s = String(rawUrl)
  if (/[\x00-\x1f\x7f-\x9f]/.test(s)) throw new Error('Update manifest URL contains control characters')
  const url = new URL(s)
  if (url.protocol !== 'https:') throw new Error('Update manifest URL must use https:')
  if (url.username || url.password) throw new Error('Update manifest URL must not include credentials')
  if (url.port && url.port !== '443') throw new Error('Update manifest URL must use the default HTTPS port')
  const host = url.hostname.toLowerCase()
  if (!allowedHosts.has(host)) throw new Error(`Update manifest host is not allowlisted: ${host}`)
  if (host === 'github.com' && !/^\/makio64\/theoffice-agents\//i.test(url.pathname)) {
    throw new Error('GitHub update URL must belong to Makio64/theoffice-agents')
  }
  return url
}

export function verifySha256(bytes, expectedHex) {
  if (typeof expectedHex !== 'string' || !SHA256_RE.test(expectedHex)) return false
  const actual = crypto.createHash('sha256').update(bytes).digest()
  const expected = Buffer.from(expectedHex.toLowerCase(), 'hex')
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
}

export function signManifest(manifestBytes, privateKeyPem) {
  const payload = Buffer.concat([Buffer.from(DOMAIN_PREFIX, 'utf8'), Buffer.from(manifestBytes)])
  return crypto.sign(null, payload, privateKeyPem)
}

export function verifyManifestSignature(manifestBytes, sigBytes, publicKeyPem) {
  try {
    const sig = typeof sigBytes === 'string' ? Buffer.from(sigBytes.trim(), 'base64') : Buffer.from(sigBytes)
    if (sig.length !== 64) return false
    const payload = Buffer.concat([Buffer.from(DOMAIN_PREFIX, 'utf8'), Buffer.from(manifestBytes)])
    return crypto.verify(null, payload, publicKeyPem, sig)
  } catch {
    return false
  }
}

export function updateCommand(host = 'claude') {
  return UPDATE_COMMANDS[host] ?? UPDATE_COMMANDS.claude
}

function readCurrentVersion() {
  for (const rel of ['../plugin.json', '../.claude-plugin/plugin.json', '../.antigravity-plugin/plugin.json', '../../plugin.json', '../../package.json']) {
    try {
      const data = JSON.parse(fs.readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8'))
      if (parseSemver(data?.version)) return data.version
    } catch {}
  }
  return '0.0.0'
}

function httpsGetOnce(url, { timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'theoffice-updater' },
      timeout: timeoutMs,
    }, (res) => {
      const statusCode = res.statusCode ?? 0
      if (statusCode >= 300 && statusCode < 400 && res.headers.location) {
        res.resume()
        return resolve({ statusCode, headers: res.headers, body: Buffer.alloc(0) })
      }
      if (statusCode !== 200) {
        res.resume()
        return reject(new Error(`Update manifest fetch failed with HTTP ${statusCode}`))
      }
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > maxBytes) {
          req.destroy(new Error(`Update manifest exceeds ${maxBytes} bytes`))
          return
        }
        chunks.push(chunk)
      })
      res.once('error', reject)
      res.once('end', () => resolve({ statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
    })
    req.once('timeout', () => req.destroy(new Error(`Update manifest timed out after ${timeoutMs} ms`)))
    req.once('error', reject)
  })
}

export async function fetchManifest(rawUrl = DEFAULT_MANIFEST_URL, {
  allowedHosts = ALLOWED_HOSTS, timeoutMs = FETCH_TIMEOUT_MS, maxBytes = MAX_MANIFEST_BYTES, transport = httpsGetOnce,
} = {}) {
  let current = validateManifestUrl(rawUrl, { allowedHosts })
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await transport(current, { timeoutMs, maxBytes })
    const code = res.statusCode ?? 0
    if (code >= 300 && code < 400 && res.headers?.location) {
      if (hop === MAX_REDIRECTS) throw new Error('Too many redirects fetching update manifest')
      current = validateManifestUrl(new URL(res.headers.location, current).href, { allowedHosts })
      continue
    }
    if (code !== 200) throw new Error(`Update manifest fetch failed with HTTP ${code}`)
    const bytes = Buffer.from(res.body)
    if (bytes.length > maxBytes) throw new Error(`Update manifest exceeds ${maxBytes} bytes`)
    const manifest = JSON.parse(bytes.toString('utf8'))
    return { url: current.href, bytes, manifest }
  }
  throw new Error('Too many redirects fetching update manifest')
}

export async function checkForUpdate({
  currentVersion = readCurrentVersion(),
  manifestUrl = DEFAULT_MANIFEST_URL,
  publicKey = null,
  sigBytes = null,
  allowedHosts = ALLOWED_HOSTS,
  fetchManifestImpl = fetchManifest,
} = {}) {
  if (!parseSemver(currentVersion)) throw new Error(`Invalid current version: ${String(currentVersion)}`)
  const { url, bytes, manifest } = await fetchManifestImpl(manifestUrl, { allowedHosts })
  if (!manifest || typeof manifest !== 'object' || manifest.schema !== RELEASE_SCHEMA || !parseSemver(manifest.version)) {
    throw new Error('Invalid update manifest format')
  }
  let verified = false
  if (publicKey) {
    if (!sigBytes || !verifyManifestSignature(bytes, sigBytes, publicKey)) {
      throw new Error('Update manifest signature verification failed')
    }
    verified = true
  }
  const available = isNewerVersion(manifest.version, currentVersion)
  let releaseUrl = null
  if (typeof manifest.url === 'string') {
    try { releaseUrl = validateManifestUrl(manifest.url, { allowedHosts }).href } catch {}
  }
  return {
    current: currentVersion,
    latest: String(manifest.version).replace(/[\x00-\x1f\x7f-\x9f]/g, ''),
    available,
    verified,
    manifest_url: url,
    release_url: releaseUrl,
    notes: typeof manifest.notes === 'string' ? manifest.notes.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '').slice(0, 4000) : null,
    artifacts: manifest.artifacts && typeof manifest.artifacts === 'object' ? manifest.artifacts : {},
    commands: UPDATE_COMMANDS,
  }
}
