// Keeps an installed copy of The Office up to date, for the Claude Code pane: a look at the newest version number once a
// day, kept in the cache so every session of the computer shares it, and the update itself, only when the person asks.
// The update is Claude Code's own (`claude plugin marketplace update`, then `claude plugin update`): this file never
// downloads, unpacks or writes a plugin. A copy Claude Code did not install (a checkout, `--plugin-dir`, another host's
// plugin folder) has nothing it could update, so it never looks.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkForUpdate, isNewerVersion, parseSemver } from './update.mjs'

export const CHECK_EVERY_MS = 24 * 3600e3
export const RETRY_MS = 3600e3 // a look that failed (offline): again after an hour, not at every ask
export const KEPT = 'update-v1.json'
const VERSIONS_KEPT = 8 // sessions still open on an older version share the same look
// each command may clone the marketplace, which Claude Code itself gives two minutes
const COMMAND_MS = 150e3
// The Office's own switch, then Claude Code's: who turned off every update or its background traffic meant ours too. Not
// DISABLE_AUTOUPDATER: the Claude app sets it in all its sessions, as it updates Claude Code itself
const OFF = ['THEOFFICE_NO_UPDATE_CHECK', 'DISABLE_UPDATES', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC']

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function checksOff(env = process.env) {
  return OFF.some(name => env[name] && !/^(?:0|false|no|off)$/i.test(env[name]))
}

/** The copy at `root` as Claude Code names it, from its folder (`…/plugins/cache/<marketplace>/<plugin>/<version>`); null for any other. */
export function installedCopy(root = ROOT) {
  const parts = path.resolve(root).split(/[\\/]/)
  const [plugins, cache, marketplace, plugin] = parts.slice(-5)
  if (plugins !== 'plugins' || cache !== 'cache' || !NAME.test(marketplace) || !NAME.test(plugin)) return null
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin/plugin.json'), 'utf8'))
    return parseSemver(version) ? { id: `${plugin}@${marketplace}`, marketplace, version } : null
  } catch { return null }
}

function readKept(file) {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Number.isFinite(kept.at) ? { at: kept.at, latest: parseSemver(kept.latest) ? kept.latest : null, ok: kept.ok === true, by: Array.isArray(kept.by) ? kept.by : [] } : null
  } catch { return null }
}

function keep(file, kept) {
  const part = `${file}.${process.pid}.tmp`
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(part, JSON.stringify(kept), { mode: 0o600 })
    fs.renameSync(part, file)
  } catch { fs.rmSync(part, { force: true }) } // not kept: the next ask looks again
}

/**
 * Whether a newer version is out: `{ current, latest, available }`, from the look of the last day when there is one. A
 * version looks for itself the first time it runs (`by` has those that did): what was kept before it was installed may
 * name a version that is no longer the newest.
 */
export async function dailyCheck({ root = ROOT, cacheDir, env = process.env, now = Date.now(), check = checkForUpdate } = {}) {
  const copy = installedCopy(root)
  if (!copy || checksOff(env)) return { current: copy?.version ?? null, latest: null, available: false }
  const file = path.join(cacheDir, KEPT)
  let kept = readKept(file)
  const by = [copy.version, ...(kept?.by ?? []).filter(version => version !== copy.version)].slice(0, VERSIONS_KEPT)
  if (!kept?.by.includes(copy.version)) kept = null
  const age = kept ? now - kept.at : -1
  if (age < 0 || age >= (kept.ok ? CHECK_EVERY_MS : RETRY_MS)) {
    try {
      const { latest } = await check({ currentVersion: copy.version })
      kept = { at: now, latest, ok: true, by }
    } catch {
      kept = { at: now, latest: kept?.latest ?? null, ok: false, by }
    }
    keep(file, kept)
  }
  return { current: copy.version, latest: kept.latest, available: !!kept.latest && isNewerVersion(kept.latest, copy.version) }
}

/** The newest folders first: versions by number, the rest by name. */
function newest(dir) {
  try {
    return fs.readdirSync(dir).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(name => path.join(dir, name))
  } catch { return [] }
}

/**
 * The claude program to ask: the one running this session when it says which, the one on the PATH, or the one the Claude
 * app keeps for itself, as a computer with only the app has no `claude` command.
 */
export function findClaude({ env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const exe = platform === 'win32' ? 'claude.exe' : 'claude'
  const inside = platform === 'darwin' ? 'claude.app/Contents/MacOS/claude' : exe
  // on Windows the app moved its data out of Roaming, to a folder for each way it was installed (the Store's, the installer's)
  const data = platform === 'darwin' ? [path.join(home, 'Library/Application Support/Claude')]
    : platform === 'win32' ? [...newest(path.join(env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Claude-Data')),
      path.join(env.APPDATA || path.join(home, 'AppData/Roaming'), 'Claude')]
      : [path.join(home, '.config/Claude')]
  const isProgram = file => {
    try {
      fs.accessSync(file, fs.constants.X_OK)
      return fs.statSync(file).isFile()
    } catch { return false }
  }
  const named = [env.THEOFFICE_CLAUDE, env.CLAUDE_CODE_EXECPATH].filter(file => file && path.isAbsolute(file))
  const onPath = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, exe))
  const known = [path.join(home, '.local/bin', exe), path.join(home, '.claude/local', exe)]
  for (const file of [...named, ...onPath, ...known]) if (isProgram(file)) return file
  for (const version of data.flatMap(folder => newest(path.join(folder, 'claude-code')))) {
    for (const folder of [version, ...newest(version)]) if (isProgram(path.join(folder, inside))) return path.join(folder, inside)
  }
  return null
}

/** Runs one claude command that answers `--json`: its last line, read; `{ outcome: 'error' }` with its words when it has none. */
function ask(claude, args) {
  return new Promise(resolve => {
    execFile(claude, [...args, '--json'], { timeout: COMMAND_MS, maxBuffer: 1 << 20, windowsHide: true }, (error, stdout) => {
      try {
        const said = JSON.parse(String(stdout).trim().split('\n').at(-1))
        if (said && typeof said === 'object') return resolve(said)
      } catch {}
      resolve({ outcome: 'error', message: error?.killed ? 'Claude Code took too long' : 'Claude Code gave no answer' })
    })
  })
}

/**
 * Updates the installed copy with Claude Code's own commands. Answers `{ ok, from, version }`, `version` what is
 * installed now (the same as `from` when nothing newer is out), or `{ ok: false, why }`.
 */
export async function installUpdate({ root = ROOT, env = process.env, claude = findClaude({ env }), run = ask } = {}) {
  const copy = installedCopy(root)
  if (!copy) return { ok: false, why: 'this copy was not installed by Claude Code, so update it where it came from' }
  if (!claude) return { ok: false, why: 'the claude program was not found' }
  for (const args of [['plugin', 'marketplace', 'update', copy.marketplace], ['plugin', 'update', copy.id]]) {
    const said = await run(claude, args)
    if (said.outcome !== 'ok') return { ok: false, why: String(said.message ?? 'Claude Code refused it').trim().split('\n').at(-1).slice(0, 200) }
    if (said.command !== 'update') continue
    if (!parseSemver(said.newVersion)) return { ok: false, why: 'Claude Code did not say which version it installed' }
    return { ok: true, from: copy.version, version: said.newVersion }
  }
  return { ok: false, why: 'Claude Code did not update it' }
}
