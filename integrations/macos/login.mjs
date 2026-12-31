// Installation only. launchd runs /usr/bin/open once in the user's GUI session.
// Neither this installer nor a shell stays running after login.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const label = 'io.makio.theoffice.menubar'
const domain = 'gui/' + process.getuid()
const service = domain + '/' + label
const launchctl = '/bin/launchctl'
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
const readPlist = file => JSON.parse(run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file]))
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false })

function checkBundle(bundle) {
  const info = path.join(bundle, 'Contents', 'Info.plist')
  const metadata = stat(bundle)?.isDirectory() && stat(info)?.isFile() && readPlist(info)
  if (metadata?.CFBundleIdentifier !== label || metadata.OfficeLoginInstallation !== true) {
    throw Error('Unrelated app at ' + bundle)
  }
  run('/usr/bin/codesign', ['--verify', '--strict', bundle])
}

export function configureLogin({ home, bundle, alerts = false, execute = run }) {
  const target = path.join(home, 'Applications', 'The Office.app')
  const plist = path.join(home, 'Library', 'LaunchAgents', label + '.plist')
  const args = ['-g', target, '--args', '--menu-only']
  const agent = {
    Label: label, ProgramArguments: ['/usr/bin/open', ...args],
    RunAtLoad: true, LimitLoadToSessionType: 'Aqua',
  }
  const prior = stat(plist)
  if (prior && (!prior.isFile() || !isDeepStrictEqual(readPlist(plist), agent))) throw Error('Unrelated login item at ' + plist)
  if (!bundle && !prior) return
  let loaded
  try { loaded = execute(launchctl, ['print', service]) } catch (err) {
    if (!err.status) throw err
  }
  if (loaded && (!prior || !loaded.split('\n').some(line => line.trim() === 'path = ' + plist))) {
    throw Error('Another job uses ' + service)
  }
  if (!bundle) {
    if (loaded) execute(launchctl, ['bootout', service])
    fs.unlinkSync(plist)
    return
  }
  const stage = path.dirname(bundle)
  const previous = path.join(stage, 'previous.app')
  if (path.dirname(stage) !== path.dirname(target) || !path.basename(stage).startsWith('.theoffice.') ||
      !stat(stage)?.isDirectory() || stat(previous)) throw Error('Invalid installation stage')
  checkBundle(bundle)
  if (stat(target)) checkBundle(target)
  const xml = execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: JSON.stringify(agent) })
  fs.mkdirSync(path.dirname(plist), { recursive: true })
  // Keep the previous signed app until the replacement and its login job work.
  if (stat(target)) fs.renameSync(target, previous)
  let moved = false, created = false
  try {
    fs.renameSync(bundle, target)
    moved = true
    if (!prior) {
      fs.writeFileSync(plist, xml, { flag: 'wx', mode: 0o600 })
      created = true
    }
    // A one-time prompt belongs to the explicit install, never to the plist.
    if (alerts) execute('/usr/bin/open', [...args, '--enable-notifications'])
    if (!loaded) execute(launchctl, ['bootstrap', domain, plist])
    else if (!alerts) execute('/usr/bin/open', args)
  } catch (err) {
    if (created) fs.unlinkSync(plist)
    if (moved) fs.renameSync(target, bundle)
    if (stat(previous)) fs.renameSync(previous, target)
    throw err
  }
  if (stat(previous)) fs.rmSync(previous, { recursive: true })
  return target
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , mode, bundle, flag] = process.argv
  if (mode !== 'remove' && !(mode === 'install' && bundle)) throw Error('Use run.sh --install-login or --remove-login')
  const target = configureLogin({ home: process.env.HOME, bundle: mode === 'install' ? bundle : undefined, alerts: flag === '--enable-notifications' })
  console.log(target ? 'Menu-only login enabled for ' + target : 'Menu-only login removed. The app can still be opened manually.')
}
