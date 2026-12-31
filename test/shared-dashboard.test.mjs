import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { ACTIONS_VERSION, existingDashboard, readyFile, sharedDashboard, trustedNativeBinary } from '../plugin/lib/shared-dashboard.mjs'
import { dashboardArgs } from '../plugin/scripts/dashboard.mjs'
import { permits } from './helpers/permits.mjs'

const script = fileURLToPath(new URL('../plugin/scripts/dashboard.mjs', import.meta.url))
const run = promisify(execFile)

function isolate(t, { launches = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-shared-'))
  const original = process.env
  process.env = { ...original, THEOFFICE_CACHE_DIR: dir, THEOFFICE_HOME: dir, HOME: dir, THEOFFICE_NO_OPEN: '1' }
  t.after(() => {
    if (launches) {
      try { process.kill(JSON.parse(fs.readFileSync(readyFile(dir), 'utf8')).pid, 'SIGTERM') } catch {}
    }
    process.env = original
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

test('normal local launches share by default and explicit ports and frames stay independent', () => {
  for (const args of [[], ['--detach'], ['--open'], ['--view', 'week']]) {
    assert.equal(dashboardArgs(args).reuse, true)
  }
  for (const args of [['--port', '0'], ['--port', '3376'], ['--frame', '--local']]) {
    assert.equal(dashboardArgs(args).reuse, false)
  }
})

test('discovery rejects unsafe files and endpoints, never redirects and reuses a busy listener', async t => {
  const dir = isolate(t)
  const file = readyFile()
  assert.equal(await existingDashboard(), null)
  assert.equal(fs.readdirSync(dir).length, 0)
  const seen = []
  let slow = false
  const server = http.createServer((req, res) => {
    seen.push(req.url)
    if (!slow) res.writeHead(302, { Location: '/other' }).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections();server.close() })
  const owner = 'o'.repeat(32)
  const panelToken = 'p'.repeat(32)
  const url = `http://127.0.0.1:${server.address().port}/?token=${owner}`
  const record = { url, panelToken, version: ACTIONS_VERSION, pid: process.pid }
  const write = (data) => fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 })
  for (const bad of [{ url: url.replace('127.0.0.1', 'localhost') }, { url: url + '&view=week' }, { panelToken: owner }, { pid: -1 }, { version: 'old' }]) {
    write({ ...record, ...bad })
    assert.equal(await existingDashboard(), null)
  }
  write(record)
  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o644)
    assert.equal(await existingDashboard(), null)
    fs.chmodSync(file, 0o600)
    fs.renameSync(file, file + '.real')
    fs.symlinkSync(file + '.real', file)
    assert.equal(await existingDashboard(), null)
    fs.renameSync(file + '.real', file)
  }
  assert.equal(seen.length, 0)
  assert.equal(await existingDashboard(), null)
  assert.deepEqual(seen, ['/?token=' + panelToken])
  slow = true
  const ready = await existingDashboard({ timeoutMs: 100 })
  assert.equal(ready?.url, url)
  assert.equal(ready?.panelUrl, url.replace(owner, panelToken))
  assert.equal(seen.length, 2)
})

test('simultaneous cold launches and a restart after a crash share a single private dashboard', async t => {
  isolate(t, { launches: true })
  const file = readyFile()
  const record = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  const launch = async (...args) => {
    const { stdout, stderr } = await run(process.execPath, [script, '--detach', ...args], { timeout: 20_000 })
    assert.equal(stderr.length, 0)
    return new URL(stdout.trim())
  }
  // A killed launcher may leave its claim behind. No live lock may be broken.
  const lock = file + '.lock'
  fs.mkdirSync(lock)
  fs.writeFileSync(path.join(lock, '2147483647-aaaaaaaaaaaaaaaa'), '')
  const views = ['today', 'week', 'month', 'work']
  const first = await Promise.all(views.map(view => launch('--view', view)))
  const { pid, url, panelToken } = record()
  assert.equal(permits(file, 0o600), 0o600)
  assert.equal(fs.existsSync(lock), false)
  assert.equal(new Set(first.map(entry => entry.origin)).size, 1)
  assert.deepEqual(first.map(entry => entry.searchParams.get('view')), views)
  assert.ok(first.every(entry => entry.searchParams.get('token') === new URL(url).searchParams.get('token')))
  const endpoints = await sharedDashboard({ start: () => assert.fail('warm launch started a second server') })
  assert.ok(endpoints.url === url && endpoints.panelUrl !== url)
  assert.ok(new URL(endpoints.panelUrl).searchParams.get('token') === panelToken)
  const next = await launch('--open', '--reuse')
  assert.ok(next.href === url)
  assert.equal(record().pid, pid)
  process.kill(pid, 'SIGKILL')
  for (let i = 0; i < 100 && await existingDashboard(); i++) await delay(20)
  assert.equal(await existingDashboard(), null)
  const [one, two] = await Promise.all([sharedDashboard(), sharedDashboard()])
  assert.ok(one.url !== url && one.url === record().url && one.url === two.url)
  assert.ok((await launch()).href === one.url)
  assert.ok((await existingDashboard())?.url === one.url)
})

test('trustedNativeBinary rejects symlinks, writable binaries and bad names', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-bin-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.chmodSync(dir, 0o755)
  const file = path.join(dir, 'office-daemon')
  fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 })
  assert.equal(trustedNativeBinary('office-daemon', dir), process.getuid ? file : null)
  assert.equal(trustedNativeBinary('../evil', dir), null)
  if (process.getuid) {
    fs.chmodSync(file, 0o775)
    assert.equal(trustedNativeBinary('office-daemon', dir), null)
    fs.chmodSync(file, 0o755)
    fs.renameSync(file, file + '.real')
    fs.symlinkSync(file + '.real', file)
    assert.equal(trustedNativeBinary('office-daemon', dir), null)
  }
})

test('THEOFFICE_NATIVE_DAEMON=1 launches native office-daemon via sharedDashboard when built', { skip: !trustedNativeBinary('office-daemon') }, async t => {
  const dir = isolate(t, { launches: true })
  process.env.THEOFFICE_NATIVE_DAEMON = '1'
  const ready = await sharedDashboard()
  assert.ok(ready.url && ready.panelUrl)
  const record = JSON.parse(fs.readFileSync(readyFile(dir), 'utf8'))
  assert.equal(record.version, ACTIONS_VERSION)
  const res = await fetch(ready.panelUrl.replace('/?', '/status?'))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-office-native'), '1')
  const json = await res.json()
  assert.equal(typeof json.structuredContent.counts.desks, 'number')
  process.kill(record.pid, 'SIGTERM')
})

test('sharedDashboard + sidecar + mcp.mjs share one native office-daemon and THEOFFICE_JS_DAEMON=1 forces JS', { skip: !trustedNativeBinary('office-daemon') || !trustedNativeBinary('office-mcp') }, async t => {
  const dir = isolate(t, { launches: true })
  process.env.THEOFFICE_NATIVE_DAEMON = '1'
  const ready = await sharedDashboard()
  const { pid } = JSON.parse(fs.readFileSync(readyFile(dir), 'utf8'))
  // 1. MCP (execve into office-mcp) reuses the exact same native daemon PID.
  const openedLine = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../integrations/mcp/mcp.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stderr.on('data', d => err += d)
    child.stdout.on('data', d => { out += d; if (out.includes('\n')) child.stdin.end() })
    child.once('error', reject)
    child.once('exit', code => code === 0 && out.includes('\n') ? resolve(out.trim()) : reject(new Error(`mcp failed (${code}): ${err}`)))
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_office', arguments: { view: 'live' } } }) + '\n')
  })
  const opened = JSON.parse(openedLine)
  assert.equal(new URL(opened.result.structuredContent.url).origin, new URL(ready.panelUrl).origin)
  assert.equal(JSON.parse(fs.readFileSync(readyFile(dir), 'utf8')).pid, pid)
  // 2. Native daemon serves /facts + /lib/svg-canvas.mjs + /conversations with ACTIONS_VERSION=6.
  const panelToken = new URL(ready.panelUrl).searchParams.get('token')
  const origin = new URL(ready.panelUrl).origin
  const factsRes = await fetch(`${origin}/facts?view=live&token=${panelToken}`)
  assert.equal(factsRes.status, 200)
  assert.equal(factsRes.headers.get('x-office-facts'), 'theoffice/1')
  assert.equal((await factsRes.json()).spec, 'theoffice/1')
  assert.equal((await fetch(`${origin}/lib/svg-canvas.mjs`)).status, 200)
  assert.equal((await fetch(`${origin}/conversations?token=${panelToken}`)).status, 200)
  process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 100 && await existingDashboard(); i++) await delay(20)
  // 3. THEOFFICE_JS_DAEMON=1 forces the JS dashboard even when THEOFFICE_NATIVE_DAEMON=1 is set.
  process.env.THEOFFICE_JS_DAEMON = '1'
  const jsReady = await sharedDashboard()
  const jsRecord = JSON.parse(fs.readFileSync(readyFile(dir), 'utf8'))
  assert.notEqual(jsRecord.pid, pid)
  const jsRes = await fetch(jsReady.panelUrl.replace('/?', '/status?'))
  assert.equal(jsRes.status, 200)
  assert.equal(jsRes.headers.get('x-office-native'), null)
  process.kill(jsRecord.pid, 'SIGTERM')
})
