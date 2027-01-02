import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHECK_EVERY_MS, KEPT, RETRY_MS, checksOff, dailyCheck, findClaude, installUpdate, installedCopy } from '../plugin/lib/self-update.mjs'

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-self-update-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}
/** A copy as Claude Code lays it out: `plugins/cache/<marketplace>/<plugin>/<version>`. */
function installed(dir, version = '2.0.1', marketplace = 'makio64') {
  const root = path.join(dir, 'plugins/cache', marketplace, 'theoffice', version)
  fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true })
  fs.writeFileSync(path.join(root, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'theoffice', version }))
  return root
}
function program(file, body = 'exit 0') {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return file
}

test('only a copy Claude Code installed is one it can update, under the marketplace it came from', t => {
  const dir = scratch(t)
  assert.deepEqual(installedCopy(installed(dir)), { id: 'theoffice@makio64', marketplace: 'makio64', version: '2.0.1' })
  assert.equal(installedCopy(installed(dir, '2.0.1', 'my-team')).id, 'theoffice@my-team')
  assert.equal(installedCopy(new URL('../plugin/', import.meta.url).pathname), null)
  assert.equal(installedCopy(path.join(dir, 'plugins/cache/makio64/theoffice/9.9.9')), null)
})

test('one look a day for the whole computer, an hour after one that failed, and none where it is turned off', async t => {
  const dir = scratch(t), root = installed(dir), cacheDir = path.join(dir, 'cache')
  let looks = 0
  let answer = async () => ({ latest: '2.1.0' })
  const look = (now, more = {}) => dailyCheck({ root, cacheDir, env: {}, now, check: async o => { looks++; return answer(o) }, ...more })
  const start = 1_800_000_000_000
  assert.deepEqual(await look(start), { current: '2.0.1', latest: '2.1.0', available: true })
  assert.deepEqual(await look(start + CHECK_EVERY_MS - 1), { current: '2.0.1', latest: '2.1.0', available: true })
  assert.equal(looks, 1)

  answer = async () => { throw new Error('offline') }
  assert.equal((await look(start + CHECK_EVERY_MS)).available, true, 'the version known before stays known')
  await look(start + CHECK_EVERY_MS + RETRY_MS - 1)
  assert.equal(looks, 2)
  answer = async () => ({ latest: '2.0.1' })
  assert.equal((await look(start + CHECK_EVERY_MS + RETRY_MS)).available, false)
  assert.equal(looks, 3)
  await look(start) // the clock moved back: what is kept is from the future
  assert.equal(looks, 4)

  for (const name of ['THEOFFICE_NO_UPDATE_CHECK', 'DISABLE_UPDATES', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']) {
    assert.equal(checksOff({ [name]: '1' }), true)
    assert.equal(checksOff({ [name]: '0' }), false)
    assert.equal((await look(start + 9 * CHECK_EVERY_MS, { env: { [name]: '1' } })).available, false)
  }
  assert.equal(checksOff({ DISABLE_AUTOUPDATER: '1' }), false, 'the Claude app sets it in every session')
  await look(start + 9 * CHECK_EVERY_MS, { root: new URL('../plugin/', import.meta.url).pathname })
  assert.equal(looks, 4, 'neither a switch nor a checkout reaches the network')
  assert.deepEqual(fs.readdirSync(cacheDir), [KEPT])
  fs.writeFileSync(path.join(cacheDir, KEPT), '{"at":')
  await look(start)
  assert.equal(looks, 5)
})

test('a version just installed looks for itself: what an older copy kept may name a version that is no longer the newest', async t => {
  const dir = scratch(t), cacheDir = path.join(dir, 'cache'), now = 1_800_000_000_000
  const old = installed(dir, '2.1.0'), copy = installed(dir, '2.0.4')
  let looks = 0, answer = async () => ({ latest: '2.0.4' })
  const look = (root, at) => dailyCheck({ root, cacheDir, env: {}, now: at, check: async () => { looks++; return answer() } })
  fs.mkdirSync(cacheDir)
  fs.writeFileSync(path.join(cacheDir, KEPT), JSON.stringify({ at: now, latest: '2.1.0', ok: true })) // as 2.0.4 and older kept it
  assert.deepEqual(await look(copy, now + 1000), { current: '2.0.4', latest: '2.0.4', available: false })
  assert.equal(looks, 1)
  await look(old, now + 2000)
  for (const root of [copy, old, copy, old]) assert.equal((await look(root, now + CHECK_EVERY_MS)).available, false)
  assert.equal(looks, 2, 'sessions of both versions then share one look a day')

  answer = async () => { throw new Error('offline') }
  const next = installed(dir, '2.0.5')
  fs.writeFileSync(path.join(cacheDir, KEPT), JSON.stringify({ at: now, latest: '2.1.0', ok: true, by: ['2.0.4'] }))
  assert.deepEqual(await look(next, now + 1000), { current: '2.0.5', latest: null, available: false }, 'offline, it offers nothing it did not see itself')
  await look(next, now + 1000 + RETRY_MS - 1)
  assert.equal(looks, 3)
  answer = async () => ({ latest: '2.0.9' })
  assert.equal((await look(next, now + 1000 + RETRY_MS)).available, true)
})

test('the claude program: the session\'s own, then the PATH, then the newest the Claude app keeps', { skip: process.platform === 'win32' }, t => {
  const home = scratch(t)
  const find = env => findClaude({ env, home, platform: 'darwin' })
  assert.equal(find({}), null)
  const app = version => path.join(home, 'Library/Application Support/Claude/claude-code', version, 'ab12/claude.app/Contents/MacOS/claude')
  program(app('2.1.99'))
  const newest = program(app('2.1.358'))
  assert.equal(find({ PATH: '/nowhere' }), newest)
  const onPath = program(path.join(home, 'bin/claude'))
  assert.equal(find({ PATH: path.join(home, 'bin') }), onPath)
  const own = program(path.join(home, 'own/claude'))
  assert.equal(find({ PATH: path.join(home, 'bin'), CLAUDE_CODE_EXECPATH: own }), own)
  assert.equal(find({ PATH: path.join(home, 'bin'), CLAUDE_CODE_EXECPATH: path.join(home, 'gone') }), onPath)
})

test('on Windows the Claude app keeps it in its data folder, and in Roaming before that', t => {
  const home = scratch(t)
  const find = (env = {}) => findClaude({ env, home, platform: 'win32' })
  assert.equal(find(), null)
  const before = program(path.join(home, 'AppData/Roaming/Claude/claude-code/2.1.300/claude.exe'))
  assert.equal(find(), before)
  const app = version => path.join(home, 'AppData/Local/Claude-Data/claude_pzs8sxrjxfjjc/claude-code', version, 'b4d854cb6e07/claude.exe')
  program(app('2.1.99'))
  const newest = program(app('2.1.335'))
  fs.writeFileSync(path.join(home, 'AppData/Local/Claude-Data/README.txt'), 'kept by the app')
  assert.equal(find(), newest)
  assert.equal(find({ LOCALAPPDATA: path.join(home, 'AppData/Local'), APPDATA: path.join(home, 'AppData/Roaming') }), newest)
  const installed = program(path.join(home, '.local/bin/claude.exe'))
  assert.equal(find(), installed)
})

test('an update is Claude Code\'s two commands, and says what they answered', { skip: process.platform === 'win32' }, async t => {
  const dir = scratch(t), root = installed(dir), log = path.join(dir, 'log')
  const claude = (market, plugin) => program(path.join(dir, 'claude'), `echo "$@" >> '${log}'\necho noise\ncase "$2" in marketplace) echo '${market}';; *) echo '${plugin}';; esac`)
  const market = '{"command":"marketplace-update","outcome":"ok"}'
  const updated = '{"command":"update","outcome":"ok","updateOutcome":"updated","oldVersion":"2.0.1","newVersion":"2.1.0"}'
  assert.deepEqual(await installUpdate({ root, claude: claude(market, updated) }), { ok: true, from: '2.0.1', version: '2.1.0' })
  assert.deepEqual(fs.readFileSync(log, 'utf8').trim().split('\n'), ['plugin marketplace update makio64 --json', 'plugin update theoffice@makio64 --json'])

  fs.rmSync(log)
  const offline = claude('{"command":"marketplace-update","outcome":"error","message":"Refreshing…\\nCould not reach github.com"}', updated)
  const refused = await installUpdate({ root, claude: offline })
  assert.equal(refused.ok, false)
  assert.equal(fs.readFileSync(log, 'utf8').trim().split('\n').length, 1, 'an old marketplace is never installed from')
  assert.deepEqual(await installUpdate({ root, claude: claude(market, 'oops') }), { ok: false, why: 'Claude Code gave no answer' })
  assert.equal((await installUpdate({ root, claude: null })).why, 'the claude program was not found')
  assert.equal((await installUpdate({ root: dir, claude: 'x' })).ok, false)
})
