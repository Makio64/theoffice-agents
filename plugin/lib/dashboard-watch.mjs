// Tells the dashboard when the office may have changed, without running the collector: it looks at what the Claude pane's
// watcher looks at (hooks/register.tsx `signature`), with node:fs, and the dashboard then pushes a nudge to its open
// pages (lib/dashboard.mjs /events), which ask for their drawing again. Read only: stats, a directory listing, and the
// small session records Claude Code writes (`<claude dir>/sessions/<pid>.json`), never a transcript's contents.
//
// What moves, and how soon it is told:
// - `state`: a session starting, ending or changing status (its record), an intern starting or a meeting ending (the
//   session's `subagents` and `workflows` folders). Told at once: a hand going up is the thing worth seeing.
// - `activity`: a live session's transcript growing, with every turn and tool call. Told at most every ACTIVITY_GAP_MS.
// - `others`: another agent's session files, as the facts name them (`sources.watch`). Told at most every OTHERS_GAP_MS.
// - a beat every BEAT_MS whatever moved: commits, visitors, anything that is in no file looked at here.
// Looks never overlap; a look that stalls (a blocked folder) only delays the next one.
import fs from 'node:fs/promises'
import { statSync, watch } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const LOOK_MS = 1_500
export const ACTIVITY_GAP_MS = 15_000
export const OTHERS_GAP_MS = 5_000
export const BEAT_MS = 60_000

const SESSION_RE = /^\d+\.json$/
const SESSION_ID_RE = /^[A-Za-z0-9-]{1,80}$/
const WIN_ABS_RE = /^[A-Za-z]:[\\/]/
const UP_RE = /[\\/]\.\.(?:[\\/]|$)/
const MAX_SESSIONS = 64
const MAX_OTHERS = 32
const MAX_RECORD = 64 * 1024

// A visible dashboard can ask for several ranges in a row. Keep only the
// filesystem metadata shared by those reads. Never use event paths for I/O.
// A missed event costs at most one walk interval, just like other agents.
export function createHistoryWatch(open = process.platform === 'darwin' ? watch : null) {
  if (!open) return null
  const roots = new Map()
  function close(dir) {
    roots.get(dir)?.handle.close()
    roots.delete(dir)
  }
  return {
    forRoot(dir, now) {
      let state = roots.get(dir)
      // The native handle can outlive a renamed/replaced projects root.
      // Never reuse its descendants for a different directory at this path.
      let stamp
      try {
        const st = statSync(dir, { throwIfNoEntry: false })
        if (st) stamp = `${st.dev}:${st.ino}`
      } catch {
        if (state) close(dir)
        return null
      }
      if (state && state.stamp === stamp && now >= state.at && now - state.at < 60_000) return state
      if (state) close(dir)
      if (roots.size >= 8) return null
      const entries = new Map()
      try {
        const handle = open(dir, { recursive: true, persistent: false }, (event, file) => {
          if (typeof file !== 'string' || !file || file === '.' || path.isAbsolute(file) || UP_RE.test(file)) return entries.clear()
          // Directory replacements can change every descendant.
          if (!file.includes(path.sep) || (event === 'rename' && !file.endsWith('.jsonl') && !file.endsWith('.json'))) return entries.clear()
          let rel = file
          while (rel !== '.') {
            entries.delete(rel)
            rel = path.dirname(rel)
          }
        })
        handle.on('error', () => { if (roots.get(dir)?.handle === handle) close(dir) })
        state = { handle, at: now, entries, stamp }
        roots.set(dir, state)
        return state
      } catch { return null }
    },
    clear() { for (const dir of roots.keys()) close(dir) },
  }
}

// On macOS recursive watches use native FSEvents. Other platforms can need
// one watcher per directory, so keep the existing timed discovery there.
// Only monitor session roots, never agent homes. Event names are hints for
// whether to repeat a normal walk, never paths to open.
const TRAY_SAFETY_MS = 15_000
const TRAY_UUID_RE = /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})(?:\/\.system_generated(?:\/logs(?:\/transcript\.jsonl)?)?)?$/i
const TRAY_CODEX_RE = /^\d{4}\/\d\d\/\d\d\/rollout-.+\.jsonl$/
const TRAY_ROOTS = {
  claude: ['sessions', 'projects'],
  codex: ['sessions'],
  gemini: ['antigravity/brain', 'antigravity-cli/brain', 'antigravity-ide/brain', 'tmp'],
  cursor: ['projects'],
  kimi: ['sessions'],
  grok: ['sessions'],
}
function markDirty(state, hint = null) {
  if (hint && state.dirtyIds && state.dirtyIds.size < 64) state.dirtyIds.add(hint)
  else state.dirtyIds = null
  state.dirty = true
}
function trayEvent(state, rel, event, file, notify) {
  if (state.dirty && !state.dirtyIds) return
  if (!file || path.isAbsolute(file) || UP_RE.test(file)) {
    if (!state.claude) markDirty(state)
    notify()
    return
  }
  // Match event names with slash-based patterns, but keep cache keys in native path format.
  if (path.sep === '\\') file = file.replaceAll('\\', '/')
  if (state.claude) {
    // Status changes live in sessions. Only the main transcript can carry
    // a busy Claude session's question. Helpers are observed by visible pages.
    if (rel === 'sessions' && SESSION_RE.test(file)) notify()
    else if (rel === 'projects' && /^[^/]+\/[a-zA-Z0-9-]+\.jsonl$/.test(file)) notify(null, true)
    return
  }
  // FSEvents can label an ordinary append as a rename. A known transcript
  // needs only a stamp check, even when the operation is ambiguous.
  // Antigravity can create entire build trees under a conversation, so
  // only a transcript or one of its parent directories can invalidate it.
  if (rel.endsWith('/brain')) {
    const full = path.join(rel, file)
    if (state.known.has(full)) return notify(path.join(state.dir, full))
    const match = TRAY_UUID_RE.exec(file)
    if (match && (event === 'rename' || file.endsWith('/transcript.jsonl'))) {
      markDirty(state, match[1].toLowerCase())
      notify()
      return
    }
    if (event === 'rename' && /^[a-f0-9-]{36}(?:\/\.system_generated(?:\/logs)?)?$/i.test(file)) {
      markDirty(state)
      notify()
      return
    }
    if (/^[^/]+\/\.system_generated\/logs\/transcript\.jsonl$/.test(file)) {
      markDirty(state)
      notify()
    }
    return
  }
  if (state.known.has(path.join(rel, file))) return notify(path.join(state.dir, rel, file))
  if (event === 'rename' && !path.extname(file)) markDirty(state)
  else if (rel === 'projects') { if (/\/agent-transcripts\/(?:[^/]+\/)?[^/]+\.jsonl$/.test(file)) markDirty(state) }
  else if (rel === 'tmp') { if (/\/chats\/session-.+\.jsonl?$/.test(file)) markDirty(state) }
  else if (rel === 'sessions' && TRAY_CODEX_RE.test(file)) markDirty(state, path.normalize(file))
  else if (file.endsWith('.jsonl') && (!file.includes('/agents/') || file.endsWith('/agents/main/wire.jsonl'))) markDirty(state)
  if (state.dirty) notify()
}

export function createTrayWatch(open = watch, notify = () => {}) {
  let covered = false
  const states = new Map()
  const close = state => { for (const handle of state.handles) handle.close() }
  return {
    get covered() { return covered },
    get pending() {
      for (const state of states.values()) if (state.dirty) return true
      return false
    },
    sync(homes) {
      const wanted = homes.filter(h => TRAY_ROOTS[h.agent]).slice(0, 8)
      covered = wanted.length > 0 && wanted.length === homes.length
      for (const [dir, state] of states) {
        if (wanted.some(h => h.dir === dir)) continue
        close(state)
        states.delete(dir)
      }
      for (const { agent, dir } of wanted) {
        const old = states.get(dir)
        const roots = []
        let state
        try {
          for (const rel of TRAY_ROOTS[agent]) {
            const st = statSync(path.join(dir, rel), { throwIfNoEntry: false })
            if (st?.isDirectory()) roots.push({ rel, ino: st.ino })
          }
          if (!roots.length || (agent === 'claude' && roots.length !== 2)) covered = false
          const key = roots.map(r => r.rel + ':' + r.ino).join(',')
          if (old && old.key === key && !old.failed) continue
          if (key) {
            const current = state = { key, dir, handles: [], claude: agent === 'claude', dirty: agent !== 'claude', dirtyIds: agent === 'gemini' || agent === 'codex' ? new Set() : null, known: new Set() }
            for (const { rel } of roots) {
              const handle = open(path.join(dir, rel), { recursive: true, persistent: false },
                (event, file) => { if (states.get(dir) === current) trayEvent(current, rel, event, file, notify) })
              handle.on('error', () => {
                if (states.get(dir) !== current) return
                current.dirty = current.failed = true
                current.dirtyIds = null
                covered = false
                notify()
              })
              current.handles.push(handle)
            }
          }
        } catch {
          // Partial coverage cannot extend the walk lifetime.
          covered = false
          if (state) close(state)
          state = null
        }
        if (old) close(old)
        if (state) states.set(dir, state)
        else states.delete(dir)
      }
      return states
    },
    clear() {
      covered = false
      for (const state of states.values()) close(state)
      states.clear()
    },
  }
}

/** A path's mtime (and size, for a file), or '-' when it is not there. */
async function stamp(file, withSize) {
  try {
    const stat = await fs.stat(file)
    return withSize ? `${stat.mtimeMs}:${stat.size}` : `${stat.mtimeMs}`
  } catch {
    return '-'
  }
}

/** Cache the safe transcript path and state while the small session record is unchanged. */
async function sessionOf(file, root, stat) {
  if (!stat?.isFile() || stat.size > MAX_RECORD) return null
  try {
    const record = JSON.parse(await fs.readFile(file, 'utf8'))
    const sessionId = typeof record?.sessionId === 'string' && SESSION_ID_RE.test(record.sessionId) ? record.sessionId : null
    const cwd = typeof record?.cwd === 'string' && (record.cwd.startsWith('/') || WIN_ABS_RE.test(record.cwd)) ? record.cwd : null
    if (!sessionId || !cwd) return null
    return { base: path.join(root, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), sessionId), idle: record.status === 'idle' }
  } catch {
    return null
  }
}

/**
 * The files another agent writes as it works, as the facts name them: absolute paths under `home`, no `..` step, at most
 * MAX_OTHERS. Anything else is ignored.
 */
export function othersOf(facts, home = os.homedir()) {
  const list = facts?.sources?.watch
  if (!Array.isArray(list) || !home) return []
  const isUnder = (p) => (p.startsWith(`${home}/`) || p.startsWith(`${home}\\`)) && !UP_RE.test(p)
  return list.filter((p) => typeof p === 'string' && isUnder(p)).slice(0, MAX_OTHERS)
}

// A new task has no file in the previous snapshot. Watch only the directories
// where the desktop apps create sessions, including today's rollover at midnight.
export function sessionDirsOf(facts, date = new Date()) {
  const dirs = []
  for (const { agent, dir } of facts?.sources?.homes ?? []) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir) || UP_RE.test(dir)) continue
    if (agent === 'codex') {
      const two = n => String(n).padStart(2, '0')
      dirs.push(path.join(dir, 'sessions', String(date.getFullYear()), two(date.getMonth() + 1), two(date.getDate())))
    } else if (agent === 'gemini') dirs.push(path.join(dir, 'antigravity', 'brain'))
  }
  return dirs.slice(0, 16)
}

/** The Claude config folders the facts read (one per account), else the default one. */
export function claudeDirsOf(facts, home = os.homedir()) {
  const dirs = Array.isArray(facts?.sources?.homes)
    ? facts.sources.homes.filter((h) => h?.agent === 'claude' && typeof h.dir === 'string' && path.isAbsolute(h.dir) && !UP_RE.test(h.dir)).map((h) => h.dir)
    : []
  if (!dirs.length && home) dirs.push(path.join(home, '.claude'))
  return [...new Set(dirs)].slice(0, 8)
}

/** One look: what the sessions of each Claude folder and the other agents' files say right now. */
export async function signature({ claudeDirs = [], others = [], sessionDirs = [], records = new Map(), alertsOnly = false, transcripts } = {}) {
  const state = []
  const noise = []
  const seen = new Set()
  for (const root of claudeDirs) {
    const dir = path.join(root, 'sessions')
    let names
    try {
      names = (await fs.readdir(dir)).filter((name) => SESSION_RE.test(name)).sort().slice(0, MAX_SESSIONS)
    } catch {
      state.push(`${root}:none`)
      continue
    }
    const parts = await Promise.all(names.map(async (name) => {
      const file = path.join(dir, name)
      seen.add(file)
      const stat = await fs.stat(file).catch(() => null)
      const own = stat ? `${stat.mtimeMs}:${stat.size}` : '-'
      let record = records.get(file)
      if (record?.stamp !== own) {
        record = { stamp: own, ...(await sessionOf(file, root, stat)) }
        records.set(file, record)
      }
      const { base } = record
      if (!base) return { state: `${name}:${own}`, noise: '' }
      // buildDesk treats an idle record as clear regardless of its helpers or
      // transcript. Only the floor needs workflow changes. Keep its last stamps
      // when hidden so hiding itself doesn't trigger another collection.
      if (alertsOnly) {
        if (!record.idle) record.transcript = await stamp(`${base}.jsonl`, true)
      } else {
        const [transcript, subagents, workflows] = await Promise.all([stamp(`${base}.jsonl`, true), stamp(path.join(base, 'subagents'), false), stamp(path.join(base, 'workflows'), false)])
        const meetings = subagents === '-' ? '' : await stamp(path.join(base, 'subagents', 'workflows'), false)
        record.transcript = transcript
        record.helpers = `>${subagents},${workflows},${meetings}`
      }
      return { state: `${name}:${own}${record.helpers ?? ''}`, noise: `${name}:${record.transcript ?? ''}`, base }
    }))
    for (const part of parts) {
      state.push(part.state)
      noise.push(part.noise)
      transcripts?.push(part.base && `${part.base}.jsonl`)
    }
  }
  for (const file of records.keys()) if (!seen.has(file)) records.delete(file)
  const [stamps, sessions] = await Promise.all([
    Promise.all(others.map(file => stamp(file, true))),
    Promise.all(sessionDirs.map(dir => stamp(dir, false))),
  ])
  return { state: state.join('|'), noise: noise.join('|'), others: stamps.join(','), sessions: sessions.join(',') }
}

// An activity notification also advances the desktop stamps. Include those
// writes in the same refresh, or leave the whole update to the collector.
function activityFiles(seen, current) {
  const { transcripts, files } = current
  if (current.sessions !== seen.sessions || !transcripts?.length || transcripts.length !== seen.transcripts?.length ||
      files.length !== seen.files.length || files.some((file, i) => file !== seen.files[i])) return
  const before = seen.noise.split('|'), after = current.noise.split('|')
  if (before.length !== transcripts.length || after.length !== transcripts.length) return
  const changed = new Set()
  for (const [i, file] of transcripts.entries()) {
    if (file !== seen.transcripts[i]) return
    if (before[i] === after[i]) continue
    if (!file || !path.isAbsolute(file) || after[i].endsWith(':-')) return
    changed.add(file)
  }
  if (current.others !== seen.others) {
    const prev = seen.others.split(','), next = current.others.split(',')
    if (prev.length !== files.length || next.length !== files.length) return
    for (const [i, file] of files.entries()) {
      if (prev[i] === next[i]) continue
      if (!path.isAbsolute(file) || next[i] === '-') return
      changed.add(file)
    }
  }
  return [...changed]
}

/**
 * Checks every `lookMs` (on demand with native tray coverage) and calls `onChange(why, files)` ('state', 'activity', 'sessions', 'others' or 'beat').
 * `sources()` hands the latest facts' folders and files to each look. The first look
 * only notes where things stand. Returns `stop()`.
 */
export function watchOffice({ onChange, sources = () => ({}), lookMs = LOOK_MS, activityGapMs = ACTIVITY_GAP_MS, othersGapMs = OTHERS_GAP_MS, beatMs = BEAT_MS, traySafetyMs = TRAY_SAFETY_MS, now = Date.now, look = signature, nativeWatch = process.platform === 'darwin' ? watch : null } = {}) {
  const records = new Map()
  // Keep a single timer. While all roots are covered, batch writes to
  // the normal cadence and check only those files. Safety looks bound
  // missed events, folder rollovers, and changes outside the watched set.
  const writes = new Set()
  let inspect = false, checking = false, previousMode
  let lastLook = 0, nextSafety = 0
  const trayWatch = nativeWatch ? createTrayWatch(nativeWatch, (file, activity) => {
    // Busy Claude transcripts can grow many times a second. Wait out the
    // existing activity gap before checking, unless a status record changes.
    if (activity) nextSafety = Math.min(nextSafety, Math.max(activityTold + activityGapMs, lastLook + lookMs, now() + 80))
    else if (file && writes.size < MAX_OTHERS) writes.add(file)
    else inspect = true
    schedule()
  }) : null
  let seen = null
  let told = now()
  let activityTold = told
  let timer = null, deadline = Infinity
  let stopped = false
  function schedule(force = false, retry = false) {
    if (checking || stopped) return
    const time = now()
    let delay = lookMs
    if (!retry && previousMode && trayWatch?.covered) {
      delay = Math.min(traySafetyMs, nextSafety - time, beatMs - (time - told))
      if (inspect || writes.size) delay = Math.min(delay, Math.max(80, lookMs - (time - lastLook)))
    }
    const due = time + Math.max(0, force ? 0 : delay)
    if (timer && deadline <= due) return
    clearTimeout(timer)
    deadline = due
    timer = setTimeout(tick, due - time)
  }
  const tell = (why, current, files) => {
    told = now()
    // A fast desktop append reads just those files. Don't swallow an
    // outstanding Claude question or restart its gap on every parallel tool.
    if (why === 'others') {
      current.noise = seen.noise
      current.transcripts = seen.transcripts
    } else activityTold = told
    seen = current
    try { onChange(why, files) } catch { /* a listener's failure never stops the watch */ }
  }
  const tick = async () => {
    timer = null
    if (stopped) return
    checking = true
    try {
      const { claudeDirs = claudeDirsOf(null), others = [], sessionDirs = [], alertsOnly = false } = sources() ?? {}
      previousMode = alertsOnly
      if (!alertsOnly) trayWatch?.clear()
      lastLook = now()
      const fast = alertsOnly && trayWatch?.covered && !inspect && writes.size && seen &&
        lastLook < nextSafety && others.length === seen.files.length && others.every((f, i) => f === seen.files[i])
      const changed = fast && others.flatMap((file, i) => writes.has(file) ? [i] : [])
      inspect = false
      writes.clear()
      let current
      if (fast) {
        const stamps = seen.others.split(',')
        await Promise.all(changed.map(async i => { stamps[i] = await stamp(others[i], true) }))
        current = { ...seen, others: stamps.join(',') }
      } else {
        nextSafety = lastLook + traySafetyMs
        const transcripts = alertsOnly ? undefined : []
        current = await look({ claudeDirs, others, sessionDirs, records, alertsOnly, transcripts })
        current.transcripts = transcripts
      }
      current.files = others.slice()
      if (stopped) return
      const time = now()
      const since = time - told
      const noise = current.noise
      if (seen === null) seen = current
      else if (alertsOnly && trayWatch?.pending) tell('state', current)
      else if (current.sessions !== seen.sessions && seen.sessions) tell('sessions', current)
      else if (current.state !== seen.state) tell('state', current)
      else if (current.noise !== seen.noise && time - activityTold >= activityGapMs) {
        tell('activity', current, alertsOnly ? undefined : activityFiles(seen, current))
      } else if (current.others !== seen.others && (alertsOnly || since >= othersGapMs)) {
        const before = seen.others.split(','), after = current.others.split(',')
        const files = others.filter((file, i) => file !== seen.files[i] || before[i] !== after[i])
        tell('others', current, files)
      } else if (since >= beatMs) tell('beat', current)
      // A known desktop append can take the short path while a Claude
      // question waits out its activity gap. Keep that deadline intact.
      if (alertsOnly && noise !== seen.noise) nextSafety = Math.min(nextSafety, activityTold + activityGapMs)
      // A stream often connects before the first scan has located any homes.
      // Start watching new sessions immediately, even in an empty office.
      if (!seen.sessions && current.sessions) seen.sessions = current.sessions
    } catch {
      // A failed read at a beat deadline must not spin a zero-delay timer.
      checking = false
      schedule(false, true)
      return
    }
    checking = false
    schedule()
  }
  schedule(true)
  return {
    modeChanged() {
      if (previousMode !== sources()?.alertsOnly) {
        inspect = true
        nextSafety = 0
        schedule(true)
      }
    },
    get trayWatch() { return !stopped && sources()?.alertsOnly ? trayWatch : null },
    stop() {
      stopped = true
      trayWatch?.clear()
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
