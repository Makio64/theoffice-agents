// The check runner supplies its own staged bundle, never a real user login.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { configureLogin } from './login.mjs'

const root = process.argv[2]
assert.ok(path.basename(root).startsWith('.theoffice.'))
const home = path.join(root, 'fake home & account')
const apps = path.join(home, 'Applications')
const label = 'io.makio.theoffice.menubar'
const plist = path.join(home, 'Library', 'LaunchAgents', label + '.plist')
const target = path.join(apps, 'The Office.app')
const bundle = path.join(apps, '.theoffice.test', 'The Office.app')
const stage = () => fs.cpSync(path.join(root, 'The Office.app'), bundle, { recursive: true })
const calls = []
let loaded = false
function execute(cmd, args) {
  calls.push([cmd, ...args])
  if (cmd === '/usr/bin/open') return
  assert.equal(cmd, '/bin/launchctl')
  if (args[0] === 'print') {
    if (!loaded) throw Object.assign(Error('No service'), { status: 113 })
    return '\n\tpath = ' + plist + '\n'
  }
  if (args[0] === 'bootstrap') loaded = true
  else if (args[0] === 'bootout') loaded = false
  else assert.fail('Unexpected job command')
}
const install = (alerts = false) => configureLogin({ home, bundle, execute, alerts })
const remove = () => configureLogin({ home, execute })
stage()
fs.mkdirSync(target)
assert.throws(() => install(), /Unrelated app/)
fs.rmdirSync(target)
assert.equal(install(true), target)
assert.deepEqual(calls.slice(-2).map(call => call.at(-1)), ['--enable-notifications', plist])
const agent = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist]))
assert.deepEqual(agent, { Label: label, ProgramArguments: ['/usr/bin/open', '-g', target, '--args', '--menu-only'], RunAtLoad: true, LimitLoadToSessionType: 'Aqua' })
assert.ok(fs.existsSync(path.join(target, 'Contents/Resources/scripts/dashboard.mjs')))
const installed = JSON.parse(fs.readFileSync(path.join(target, 'Contents/Resources/plugin.json'), 'utf8'))
assert.equal(installed.version, JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version)
stage()
install()
assert.deepEqual(calls.at(-1), agent.ProgramArguments)
remove()
assert.ok(!loaded && !fs.existsSync(plist) && fs.existsSync(target))
remove()
stage()
assert.throws(() => configureLogin({ home, bundle, execute(cmd, args) {
  if (args[0] === 'bootstrap') throw Error('Bootstrap failed')
  return execute(cmd, args)
} }), /Bootstrap failed/)
assert.ok(fs.existsSync(bundle) && fs.existsSync(target) && !fs.existsSync(plist))
fs.writeFileSync(plist, '{"Label":"unrelated"}')
assert.throws(remove, /Unrelated login item/)
assert.throws(() => install(), /Unrelated login item/)
assert.ok(fs.existsSync(plist))
console.log('Menu-only login, one-time permission flag, reinstall, rollback and removal checks passed')
