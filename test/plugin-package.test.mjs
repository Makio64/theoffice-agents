import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { copyHistoryReader, packagePlugin } from '../scripts/package-plugin.mjs'
import { stopDashboard } from './helpers/stop-dashboard.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

function checkReader(bundle, source) {
  const bin = path.join(bundle, 'bin')
  const names = ['office-history', 'office-mcp', 'office-daemon']
  const present = names.filter((n) => fs.existsSync(path.join(source, 'plugin/bin', n)))
  if (!present.length) return assert.equal(fs.existsSync(bin), false)
  const expected = [...present, ...(present.includes('office-history') ? ['ZSTD-LICENSE.txt'] : [])].sort()
  assert.deepEqual(fs.readdirSync(bin).sort(), expected)
  for (const name of present) {
    const file = path.join(source, 'plugin/bin', name)
    assert.deepEqual(fs.readFileSync(path.join(bin, name)), fs.readFileSync(file))
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(bin, name)).mode & 0o777, 0o755)
  }
  if (present.includes('office-history')) {
    const lic = path.join(source, 'native/history-reader/ZSTD-LICENSE.txt')
    assert.deepEqual(fs.readFileSync(path.join(bin, 'ZSTD-LICENSE.txt')), fs.readFileSync(lic))
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(bin, 'ZSTD-LICENSE.txt')).mode & 0o777, 0o644)
  }
  if (process.platform !== 'win32') assert.equal(fs.statSync(bin).mode & 0o777, 0o755)
}

test('the portable bundle is self-contained, excludes host adapters, and validates with the native loader when available', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-plugin-test-'))
  try {
    const output = path.join(temp, 'Plugin with spaces')
    const build = spawnSync(process.execPath, [path.join(root, 'scripts/package-plugin.mjs'), output], { encoding: 'utf8', timeout: 15_000 })
    assert.equal(build.status, 0, build.stderr)
    assert.equal(build.stdout.trim(), fs.realpathSync(output))
    const version = readJson(path.join(root, 'package.json')).version
    assert.equal(readJson(path.join(output, 'plugin.json')).version, version)
    assert.equal(readJson(path.join(output, '.agents/plugins/marketplace.json')).plugins[0].name, 'theoffice')
    for (const file of ['skills/office/SKILL.md', 'skills/theoffice/SKILL.md', '.cursor-plugin/plugin.json', 'integrations/cursor/mcp.json', 'mcp.json', 'scripts/mcp.mjs', 'mcp_config.json', 'scripts/mcp-server.mjs', 'lib/collect.mjs', 'lib/dashboard.mjs', 'scripts/office.mjs', 'scripts/dashboard.mjs', 'README.md', 'LICENSE']) {
      assert.ok(fs.statSync(path.join(output, file)).isFile(), `${file} is bundled`)
    }
    for (const file of ['.claude-plugin', '.antigravity-plugin', 'sidecars', 'hooks', 'types', 'site', 'promo', '.git', 'node_modules', 'scripts/package-plugin.mjs', 'lib/ascii.d.mts']) {
      assert.equal(fs.existsSync(path.join(output, file)), false, `${file} stays outside the portable bundle`)
    }

    const { type, ...transport } = readJson(path.join(output, 'mcp.json')).mcpServers.theoffice
    assert.equal(type, 'stdio')
    assert.deepEqual(readJson(path.join(output, 'mcp_config.json')), { mcpServers: { theoffice: transport } })
    const legacy = packagePlugin(path.join(temp, 'legacy'), { sidecar: true })
    checkReader(output, root)
    checkReader(legacy, root)
    assert.equal(readJson(path.join(legacy, '.antigravity-plugin/plugin.json')).version, version)
    for (const name of ['.antigravity-plugin/plugin.json', 'sidecars/office/sidecar.json', 'integrations/antigravity/sidecar.mjs', 'integrations/antigravity/configure.mjs']) {
      assert.ok(fs.statSync(path.join(legacy, name)).isFile(), name)
    }
    for (const name of ['plugin.json', 'mcp.json', 'mcp_config.json', 'scripts/mcp.mjs', '.agents', '.cursor-plugin']) {
      assert.equal(fs.existsSync(path.join(legacy, name)), false, name)
    }
    assert.equal(packagePlugin(legacy, { sidecar: true }), legacy)

    // the short skill, kept out of Claude's skills/ (integrations/skills), sits beside the skill it leads to
    const short = path.join(output, 'skills/theoffice/SKILL.md')
    assert.equal(fs.readFileSync(short, 'utf8'), fs.readFileSync(path.join(root, 'integrations/skills/theoffice/SKILL.md'), 'utf8'))
    assert.ok(fs.statSync(path.resolve(path.dirname(short), '../office/SKILL.md')).isFile())
    assert.deepEqual(fs.readdirSync(path.join(output, 'skills')).sort(), ['office', 'theoffice'])

    const skill = path.join(output, 'skills/office/SKILL.md')
    assert.match(fs.readFileSync(skill, 'utf8'), /\.\.\/\.\.\/scripts\/office\.mjs/)
    const command = path.resolve(path.dirname(skill), '../../scripts/office.mjs')
    const run = spawnSync(process.execPath, [command, 'live', '--json', '--no-cache', '--no-git', '--no-novi', '--agents', 'cursor'], {
      cwd: temp, encoding: 'utf8', timeout: 15_000,
      env: { ...process.env, THEOFFICE_HOME: path.join(temp, 'empty-home'), THEOFFICE_CACHE_DIR: path.join(temp, 'cache') },
    })
    assert.equal(run.status, 0, run.stderr)
    const facts = JSON.parse(run.stdout)
    assert.equal(facts.spec, 'theoffice/1')
    assert.equal(facts.error, undefined)
    assert.deepEqual(facts.live.desks, [])
    const dashboard = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(process.argv[1])', pathToFileURL(path.join(output, 'lib/dashboard.mjs')).href], {
      cwd: temp, encoding: 'utf8', timeout: 15_000,
    })
    assert.equal(dashboard.status, 0, dashboard.stderr)

    const validation = spawnSync('agy', ['plugin', 'validate', '--strict', '--json', output], { encoding: 'utf8', timeout: 45_000 })
    if (validation.error?.code === 'ENOENT') t.diagnostic('agy is unavailable; bundle runtime and manifest checks passed')
    else {
      assert.ifError(validation.error)
      assert.equal(validation.status, 0, validation.stdout + validation.stderr)
      const report = JSON.parse(validation.stdout)
      assert.equal(report.components.skills, 2)
      assert.equal(report.components.sidecars, 0)
      assert.equal(report.components.mcpServers, 1, 'Antigravity discovers the same MCP App as Codex')
      assert.equal(report.components.hooks, 0, 'the Claude UI module is never loaded')
      const sidecar = spawnSync('agy', ['plugin', 'validate', '--strict', '--json', legacy], { encoding: 'utf8', timeout: 45_000 })
      assert.ifError(sidecar.error)
      assert.equal(sidecar.status, 0, sidecar.stdout + sidecar.stderr)
      const { components } = JSON.parse(sidecar.stdout)
      assert.equal(components.sidecars, 1)
      assert.equal(components.mcpServers, 0)
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('native packaging is optional, keeps only the helper and license, and refuses linked sources', t => {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-plugin-reader-')))
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
  const stage = path.join(temp, 'With spaces')
  const bin = path.join(temp, 'plugin/bin')
  const native = path.join(temp, 'native/history-reader')
  const file = path.join(bin, 'office-history')
  fs.mkdirSync(stage)
  copyHistoryReader(stage, temp)
  checkReader(stage, temp)
  fs.mkdirSync(native, { recursive: true })
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(native, 'ZSTD-LICENSE.txt'), 'license')
  fs.writeFileSync(path.join(bin, 'other-tool'), 'unused')
  fs.writeFileSync(file, 'reader', { mode: 0o600 })
  copyHistoryReader(stage, temp)
  checkReader(stage, temp)
  fs.renameSync(bin, path.join(temp, 'elsewhere'))
  fs.symlinkSync(path.join(temp, 'elsewhere'), bin, 'dir')
  const linked = path.join(temp, 'linked')
  fs.mkdirSync(linked)
  assert.throws(() => copyHistoryReader(linked, temp), /symbolic link/)
})

test('packaging refuses unrelated directories, manifest-only directories, symlinks, and source locations', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-plugin-safety-'))
  try {
    const output = path.join(temp, 'unrelated')
    fs.mkdirSync(output)
    fs.writeFileSync(path.join(output, 'notes.txt'), 'keep these notes')
    assert.throws(() => packagePlugin(output), /Refusing to replace an unrelated output/)
    fs.writeFileSync(path.join(output, 'plugin.json'), JSON.stringify({ name: 'theoffice' }))
    assert.throws(() => packagePlugin(output), /Refusing to replace an unrelated output/)
    assert.equal(fs.readFileSync(path.join(output, 'notes.txt'), 'utf8'), 'keep these notes')

    const bundle = packagePlugin(path.join(temp, 'owned'))
    const link = path.join(temp, 'linked-output')
    fs.symlinkSync(bundle, link, 'dir')
    assert.throws(() => packagePlugin(link), /Refusing to replace an unrelated output/)
    assert.ok(fs.statSync(path.join(bundle, 'plugin.json')).isFile())
    for (const source of [root, path.dirname(root), path.join(root, 'plugin/lib/portable-output'), path.join(root, 'native/history-reader/bundle')]) {
      assert.throws(() => packagePlugin(source), /outside the source files/)
    }
    assert.deepEqual(fs.readdirSync(temp).sort(), ['linked-output', 'owned', 'unrelated'])
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('a JS-only rebuild replaces the entire prior package without leaving stale binaries or staging directories', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-plugin-rebuild-'))
  try {
    const output = packagePlugin(path.join(temp, 'bundle'))
    fs.writeFileSync(path.join(output, 'old-generated-file.txt'), 'old build')
    assert.equal(packagePlugin(output, { includeNative: false }), output)
    assert.equal(fs.existsSync(path.join(output, 'old-generated-file.txt')), false)
    assert.equal(fs.existsSync(path.join(output, 'bin')), false)
    assert.ok(fs.statSync(path.join(output, 'scripts/dashboard.mjs')).isFile())
    const url = pathToFileURL(path.join(output, 'lib/dashboard.mjs')).href
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', 'await import(process.argv[1])', url], {
      cwd: temp, encoding: 'utf8', timeout: 15_000,
    })
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(fs.readdirSync(temp), ['bundle'])
  } finally {
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('packaged plugin and sidecar run standalone from outside the repo root', async (t) => {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-plugin-standalone-')))
  const pluginDir = packagePlugin(path.join(temp, 'plugin'))
  const sidecarDir = packagePlugin(path.join(temp, 'sidecar'), { sidecar: true })
  const cacheDir = path.join(temp, 'cache')
  const dataDir = path.join(temp, 'sidecar-data')
  const claudeDir = path.join(temp, 'claude')
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true })
  fs.mkdirSync(path.join(claudeDir, 'projects'), { recursive: true })
  const env = {
    ...process.env,
    THEOFFICE_CACHE_DIR: cacheDir,
    THEOFFICE_HOME: temp,
    HOME: temp,
    CLAUDE_CONFIG_DIR: claudeDir,
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: dataDir,
    THEOFFICE_NO_OPEN: '1',
    THEOFFICE_NO_NOVI: '1',
  }
  delete env.THEOFFICE_NATIVE_DAEMON
  delete env.THEOFFICE_JS_DAEMON
  const readyPath = path.join(cacheDir, 'dashboard-ready.json')
  let sidecarChild = null
  t.after(async () => {
    try { sidecarChild?.kill('SIGTERM') } catch {}
    try { await stopDashboard(t, readyPath) }
    finally { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }) }
  })

  // 1. Packaged MCP (execve -> office-mcp when present) opens one shared daemon from cwd=temp.
  const openedLine = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(pluginDir, 'scripts/mcp.mjs')], { cwd: temp, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stderr.on('data', (d) => err += d)
    child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) child.stdin.end() })
    child.once('error', reject)
    child.once('exit', (code) => code === 0 && out.includes('\n') ? resolve(out.trim()) : reject(new Error(`mcp failed (${code}): ${err}`)))
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_office', arguments: { view: 'live' } } }) + '\n')
  })
  const mcpUrl = new URL(JSON.parse(openedLine).result.structuredContent.url)
  const record = readJson(readyPath)
  assert.equal(mcpUrl.origin, new URL(record.url).origin)

  // 2. Packaged dashboard.mjs --detach reuses the exact same daemon PID, and statusline.mjs --json reads /status cleanly.
  const dash = spawnSync(process.execPath, [path.join(pluginDir, 'scripts/dashboard.mjs'), '--detach', '--view', 'week'], { cwd: temp, env, encoding: 'utf8', timeout: 15_000 })
  assert.equal(dash.status, 0, dash.stderr)
  assert.equal(new URL(dash.stdout.trim()).origin, mcpUrl.origin)
  assert.equal(readJson(readyPath).pid, record.pid)
  const sl = spawnSync(process.execPath, [path.join(pluginDir, 'scripts/statusline.mjs'), '--json'], { cwd: temp, env, input: '{}', encoding: 'utf8', timeout: 10_000 })
  assert.equal(sl.status, 0, sl.stderr)
  assert.equal(JSON.parse(sl.stdout).stale, false)

  // 3. Packaged office-history runs standalone if bundled.
  const historyBin = path.join(pluginDir, 'bin/office-history')
  if (fs.existsSync(historyBin)) {
    const hist = spawnSync(historyBin, ['--version'], { cwd: temp, env, encoding: 'utf8', timeout: 5_000 })
    assert.ok(hist.status !== null && hist.error === undefined)
  }

  // 4. Packaged sidecar runs standalone from cwd=temp and proxies /facts + /lib/svg-client.mjs + /lib/svg-drawlist.mjs.
  const { readReady, stopReady } = await import(pathToFileURL(path.join(sidecarDir, 'integrations/antigravity/sidecar.mjs')).href)
  sidecarChild = spawn(process.execPath, [path.join(sidecarDir, 'integrations/antigravity/sidecar.mjs')], { cwd: temp, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let sidecarErr = ''
  sidecarChild.stderr.on('data', (d) => sidecarErr += d)
  let sidecarReady = null
  for (let i = 0; i < 200; i++) {
    sidecarReady = readReady(dataDir)
    if (sidecarReady?.url) break
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.ok(sidecarReady?.url, `sidecar failed to start: ${sidecarErr}`)
  const sc = new URL(sidecarReady.url)
  const scTok = sc.searchParams.get('token')
  const scHome = await fetch(`${sc.origin}/?token=${scTok}`)
  assert.equal(scHome.status, 200)
  await scHome.text()
  const [factsRes, clientRes, drawlistRes, histRes] = await Promise.all([
    fetch(`${sc.origin}/facts?view=live&token=${scTok}`),
    fetch(`${sc.origin}/lib/svg-client.mjs`),
    fetch(`${sc.origin}/lib/svg-drawlist.mjs`),
    fetch(`${sc.origin}/history?token=${scTok}`),
  ])
  assert.equal(factsRes.status, 200)
  assert.equal(factsRes.headers.get('x-office-facts'), 'theoffice/1')
  assert.equal(clientRes.status, 200)
  assert.equal(drawlistRes.status, 200)
  assert.equal(histRes.status, 403)
  assert.equal(readJson(readyPath).pid, record.pid)
  assert.equal(await stopReady(dataDir), true)
  await new Promise((resolve) => sidecarChild.once('exit', resolve))
  sidecarChild = null
})
