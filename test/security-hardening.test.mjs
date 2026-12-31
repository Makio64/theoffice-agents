import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { startDashboard } from '../plugin/lib/dashboard.mjs'
import { redact } from '../plugin/lib/format.mjs'
import { filterFacts } from '../plugin/lib/model.mjs'
import { monthStats, statsCsv } from '../plugin/lib/month-stats.mjs'
import { validateManifestUrl } from '../plugin/lib/update.mjs'
import { officeAppHtml } from '../integrations/mcp/mcp-server.mjs'
import { SAMPLE, clone, monthFacts } from './helpers/facts.mjs'

const binDir = fileURLToPath(new URL('../plugin/bin/', import.meta.url))
const daemonBin = path.join(binDir, 'office-daemon')
const hasDaemon = { skip: !fs.existsSync(daemonBin) && 'build native binaries first' }

function rawHttpRequest(url, { host, origin, method = 'GET', headers = {}, body } = {}) {
  const target = new URL(url)
  return new Promise((resolve, reject) => {
    const req = http.request(target, {
      method,
      path: `${target.pathname}${target.search}`,
      headers: {
        ...(host ? { Host: host } : {}),
        ...(origin ? { Origin: origin } : {}),
        ...headers,
      },
    }, (res) => {
      let data = ''
      res.setEncoding('utf8')
      res.on('data', (c) => { data += c })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }))
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

function rawTcpSend(port, rawBytes) {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(rawBytes)
    })
    let out = ''
    sock.setEncoding('utf8')
    sock.on('data', (c) => { out += c })
    sock.on('end', () => resolve(out))
    sock.on('close', () => resolve(out))
    sock.on('error', () => resolve(out))
  })
}

test('Object.prototype property names never collide or throw in filterFacts', () => {
  const f = clone(SAMPLE)
  f.projects = [
    ...f.projects.slice(0, 2),
    { ...f.projects[0], name: 'toString', agents: { claude: 12 } },
    { ...f.projects[0], name: 'constructor', agents: { codex: 8 } },
    { ...f.projects[0], name: '__proto__', agents: { gemini: 5 } },
  ]
  f.live.desks = [
    ...f.live.desks.slice(0, 2),
    { ...f.live.desks[0], id: 'p1', project: 'toString', account: 'constructor' },
    { ...f.live.desks[0], id: 'p2', project: '__proto__', account: 'toString' },
  ]
  const filtered = filterFacts(f, { agent: 'claude' })
  assert.ok(Array.isArray(filtered.projects))
  assert.ok(Array.isArray(filtered.live.desks))
  assert.equal(({}).polluted, undefined)
})

test('redact scrubs Stripe, AWS STS, GitLab, HuggingFace, npm, and PyPI tokens', () => {
  const samples = [
    `key=${['sk', 'live', '0'.repeat(25)].join('_')}`,
    `key=${['rk', 'live', '0'.repeat(25)].join('_')}`,
    `aws=${'AS' + 'IA' + 'X'.repeat(16)}`,
    `gl=${'gl' + 'pat-' + '0'.repeat(20)}`,
    `hf=${'hf' + '_' + 'a'.repeat(36)}`,
    `npm=${'npm' + '_' + '0'.repeat(36)}`,
    `pypi=${'py' + 'pi-' + '0'.repeat(40)}`,
  ]
  for (const s of samples) {
    const out = redact(s)
    assert.notEqual(out, s, `expected redaction for ${s}`)
    assert.match(out, /…/)
  }
})

test('statsCsv neutralizes formula injection prefixes including pipe and newline', () => {
  const base = monthFacts()
  base.projects = [
    { ...base.projects[0], name: '=CMD|\' /C calc\'!A0' },
    { ...base.projects[0], name: '|/bin/sh' },
    { ...base.projects[0], name: '+SUM(1,2)' },
    { ...base.projects[0], name: '@IMPORTXML()' },
    { ...base.projects[0], name: '\n=1+1' },
  ]
  const csv = statsCsv(monthStats(base))
  assert.match(csv, /'=CMD/)
  assert.match(csv, /'\|\/bin\/sh/)
  assert.match(csv, /'\+SUM\(1,2\)/)
  assert.match(csv, /'@IMPORTXML\(\)/)
  assert.match(csv, /'\n=1\+1/)
})

test('validateManifestUrl scopes github.com to Makio64/theoffice-agents and rejects control chars', () => {
  assert.ok(validateManifestUrl('https://theoffice.makio.io/releases.json'))
  assert.ok(validateManifestUrl('https://github.com/Makio64/theoffice-agents/releases/tag/v2.0.0'))
  assert.throws(() => validateManifestUrl('https://github.com/evil/other-repo/releases/download/v1/releases.json'), /Makio64\/theoffice-agents/)
  assert.throws(() => validateManifestUrl('https://theoffice.makio.io/releases.json\n'), /control characters/)
})

test('MCP officeAppHtml enforces strict SHA-256 CSP, rel="noopener noreferrer", and safe inline JSON', () => {
  const html = officeAppHtml('http://127.0.0.1:43210/?token=0123456789abcdef0123456789abcdef')
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src http:\/\/127\.0\.0\.1:43210; script-src 'sha256-[A-Za-z0-9+/=]+';/)
  assert.match(html, /rel="noopener noreferrer"/)
})

test('dashboard issues per-request CSP nonces, strips private paths from /facts, blocks cross-site /attention, and scopes lanOrigin', async (t) => {
  const sampleWithPaths = clone(SAMPLE)
  sampleWithPaths.live.desks[0].pid = 98765
  sampleWithPaths.live.desks[0].project_path = '/Users/secretuser/private-repo'
  sampleWithPaths.projects[0].path = '/Users/secretuser/private-repo'
  sampleWithPaths.projects[0].worktrees = ['/Users/secretuser/private-repo-wt']
  sampleWithPaths.notes = ['no transcripts found under /Users/secretuser/.claude/projects']

  const app = await startDashboard({
    lan: false,
    renderer: async () => ({
      svg: '<svg/>',
      text: 'ok',
      label: 'Live',
      status: 'ok',
      generatedAt: '2026-11-05T00:00:00Z',
      facts: clone(sampleWithPaths),
    }),
  })
  t.after(() => app.close())

  // Distinct per-request CSP nonces on GET /
  const r1 = await fetch(app.url)
  const r2 = await fetch(app.url)
  const n1 = /nonce-([\w-]+)/.exec(r1.headers.get('content-security-policy'))?.[1]
  const n2 = /nonce-([\w-]+)/.exec(r2.headers.get('content-security-policy'))?.[1]
  assert.ok(n1 && n2 && n1 !== n2, 'CSP nonce must rotate per request')

  // Strict non-HTML CSP & stripped paths on /facts
  const factsUrl = new URL('/facts', app.url)
  factsUrl.searchParams.set('token', new URL(app.url).searchParams.get('token'))
  const fres = await fetch(factsUrl)
  assert.equal(fres.status, 200)
  assert.equal(fres.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'")
  const fbody = await fres.text()
  assert.doesNotMatch(fbody, /secretuser|private-repo|98765/)
  const parsed = JSON.parse(fbody)
  assert.equal(parsed.live.desks[0].pid, undefined)
  assert.equal(parsed.live.desks[0].project_path, undefined)
  assert.equal(parsed.projects[0].path, undefined)
  assert.deepEqual(parsed.projects[0].worktrees, [])
  assert.deepEqual(parsed.notes, ['no transcripts found'])

  // /attention rejects cross-site Sec-Fetch-Site
  const attUrl = new URL('/attention', app.url)
  attUrl.searchParams.set('token', new URL(app.url).searchParams.get('token'))
  const crossAtt = await rawHttpRequest(attUrl, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
  assert.equal(crossAtt.status, 403)

  // lanOrigin restricts LAN frame mode to valid private/link-local IPv4s and .local mDNS
  const lanApp = await startDashboard({
    frame: { lan: true, token: '0123456789abcdef0123456789abcdef' },
    renderer: async () => ({ svg: '<svg/>', text: 'ok', label: 'Live', status: 'ok', generatedAt: '2026-11-05T00:00:00Z' }),
  })
  t.after(() => lanApp.close())
  const lanPort = lanApp.port
  const loopbackFrameUrl = `http://127.0.0.1:${lanPort}${lanApp.framePath}`
  assert.equal((await rawHttpRequest(loopbackFrameUrl, { host: `8.8.8.8:${lanPort}` })).status, 403)
  assert.equal((await rawHttpRequest(loopbackFrameUrl, { host: `999.999.999.999:${lanPort}` })).status, 403)
  assert.equal((await rawHttpRequest(loopbackFrameUrl, { host: `192.168.1.42:${lanPort}` })).status, 200)
  assert.equal((await rawHttpRequest(loopbackFrameUrl, { host: `mybox.local:${lanPort}` })).status, 200)
})

test('native office-daemon survives huge chunked sizes, rejects duplicate Host & TE+CL, blocks symlinked preferences, and scrubs /facts paths', hasDaemon, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-sec-daemon-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const cache = path.join(root, 'cache')
  fs.mkdirSync(cache, { recursive: true, mode: 0o700 })

  // Symlinked preferences file pointing to decoy secret JSON must be ignored
  const secretTarget = path.join(root, 'secret.json')
  fs.writeFileSync(secretTarget, JSON.stringify({ view: 'month', zoom: true }), { mode: 0o600 })
  fs.symlinkSync(secretTarget, path.join(cache, 'dashboard-preferences.json'))

  // Active Claude session with private cwd & pid
  const claudeSess = path.join(root, '.claude', 'sessions')
  fs.mkdirSync(claudeSess, { recursive: true })
  const now = Date.now()
  fs.writeFileSync(path.join(claudeSess, `${process.pid}.json`), JSON.stringify({
    pid: process.pid,
    sessionId: '11111111-1111-1111-1111-111111111111',
    cwd: '/Users/topsecret/classified-repo',
    status: 'working',
    name: '=HYPERLINK("http://evil")',
    startedAt: now - 5_000,
    updatedAt: now,
  }))

  const env = {
    HOME: root,
    PATH: process.env.PATH,
    THEOFFICE_HOME: root,
    THEOFFICE_CACHE_DIR: cache,
    THEOFFICE_NO_OPEN: '1',
    THEOFFICE_NO_GIT: '1',
  }
  const child = spawn(daemonBin, ['--port', '0', '--shared'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM') })
  const url = await new Promise((resolve, reject) => {
    let out = ''
    const timer = setTimeout(() => reject(new Error('daemon startup timeout')), 5000)
    child.stdout.on('data', (c) => {
      out += c
      if (out.includes('\n')) { clearTimeout(timer); resolve(out.split('\n')[0].trim()) }
    })
  })
  const parsedUrl = new URL(url)
  const port = Number(parsedUrl.port)
  const token = parsedUrl.searchParams.get('token')

  // 1. Malformed chunked Transfer-Encoding size near u64::MAX must drop connection cleanly and NOT crash daemon
  const chunkedAttack =
    `POST /conversation?token=${token} HTTP/1.1\r\n` +
    `Host: 127.0.0.1:${port}\r\n` +
    `Origin: http://127.0.0.1:${port}\r\n` +
    `Content-Type: application/json\r\n` +
    `Transfer-Encoding: chunked\r\n\r\n` +
    `FFFFFFFFFFFFFFFF\r\n{}\r\n0\r\n\r\n`
  const chunkReply = await rawTcpSend(port, chunkedAttack)
  assert.doesNotMatch(chunkReply, /^HTTP\/1\.1 2\d\d/)

  // 2. Conflicting Transfer-Encoding + Content-Length (request smuggling vector) dropped/rejected
  const teClAttack =
    `POST /conversation?token=${token} HTTP/1.1\r\n` +
    `Host: 127.0.0.1:${port}\r\n` +
    `Origin: http://127.0.0.1:${port}\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: 2\r\n` +
    `Transfer-Encoding: chunked\r\n\r\n` +
    `2\r\n{}\r\n0\r\n\r\n`
  const teClReply = await rawTcpSend(port, teClAttack)
  assert.doesNotMatch(teClReply, /^HTTP\/1\.1 2\d\d/)

  // 3. Duplicate Host header dropped/rejected
  const dupHost =
    `GET /status?token=${token} HTTP/1.1\r\n` +
    `Host: 127.0.0.1:${port}\r\n` +
    `Host: evil.example\r\n\r\n`
  const dupReply = await rawTcpSend(port, dupHost)
  assert.doesNotMatch(dupReply, /^HTTP\/1\.1 2\d\d/)

  // 4. Daemon is still alive (zero crash/SIGABRT), rotates CSP nonces, ignores symlinked preferences, and scrubs /facts paths
  assert.equal(child.exitCode, null)
  assert.equal(child.signalCode, null)

  const p1 = await fetch(url)
  const p2 = await fetch(url)
  const n1 = /nonce-([\w-]+)/.exec(p1.headers.get('content-security-policy'))?.[1]
  const n2 = /nonce-([\w-]+)/.exec(p2.headers.get('content-security-policy'))?.[1]
  assert.ok(n1 && n2 && n1 !== n2, 'native daemon rotates CSP nonces per request')

  const prefRes = await fetch(new URL(`/preferences?token=${token}`, url))
  assert.equal(prefRes.status, 200)
  assert.equal(await prefRes.json(), null, 'symlinked dashboard-preferences.json must not be read')

  const factsRes = await fetch(new URL(`/facts?view=live&token=${token}`, url))
  assert.equal(factsRes.status, 200)
  const factsText = await factsRes.text()
  assert.doesNotMatch(factsText, /topsecret/)
  const factsObj = JSON.parse(factsText)
  assert.equal(factsObj.live.desks[0].pid, undefined)
  assert.equal(factsObj.live.desks[0].project_path, undefined)
})
