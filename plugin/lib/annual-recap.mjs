// Server side only. A whole year can mean gigabytes of old rollouts. Read them
// off the dashboard thread, on demand, using the same books as the live office.
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { collect, KINDS, localDay } from './collect.mjs'
import { defaultCacheDir, tzSignature } from './cache.mjs'
import { topCwd } from './buckets.mjs'
import { clip, redact } from './format.mjs'

const minutes = (ms) => Math.round(ms / 60_000)
const share = (part, total) => total ? Math.round(1000 * part / total) / 10 : 0
const projectName = (p) => clip(redact(p.name.split(/[\\/]/).at(-1)), 60) || '(unknown)'
const latest = (now) => new Date(now).getFullYear()
const LIMIT = 40
const DESKS = 160
const INDEX_LIMIT = 32 << 20
const hash = (value) => createHash('sha256').update(value).digest('base64url')

// One small side index for old files. Cache keys include the local time zone
// and the file version. Values are daily numbers, never text, file names, paths,
// IDs or titles. A directory hash can only be resolved using a project already
// known to the collector. Otherwise the original file is read again.
function history({ cacheDir = defaultCacheDir(), persist }) {
  const file = persist && cacheDir && path.join(cacheDir, 'recap-counts-v1.json')
  const zone = tzSignature()
  const known = new Map()
  const rooms = new Map()
  const parents = new Map()
  const restored = new WeakSet()
  const walks = {}
  let index = Object.create(null)
  let dirty = false
  let cache = null
  if (file) try {
    const st = fs.lstatSync(file)
    if (st.isFile() && st.size <= INDEX_LIMIT) {
      const value = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (value && typeof value === 'object' && !Array.isArray(value)) index = value
    }
  } catch {}

  function room(cwd) {
    if (!cwd) return ''
    if (!known.has(cwd)) {
      const id = hash(cwd)
      known.set(cwd, id)
      rooms.set(id, cwd)
    }
    return known.get(cwd)
  }
  const key = (f) => hash(JSON.stringify([zone, f.abs, f.st.ino, f.st.mtimeMs, f.st.size]))
  const numeric = (n) => Number.isSafeInteger(n) && n >= 0
  function restore(f, e) {
    if (!file) return null
    const data = index[key(f)]
    if (!Array.isArray(data)) return null
    const [roomKey, sub, rows, parentKey] = data
    if (!Array.isArray(rows) || (!e && roomKey && !rooms.has(roomKey))) return null
    if (!e && parentKey && !parents.has(parentKey)) return null
    const days = {}
    for (const row of rows) {
      if (!Array.isArray(row)) return null
      const [date, a, p, pn, pl, t, h, k, edits] = row
      if (!/^\d{8}$/.test(date) || ![date, p, pn, pl, t].every(numeric) || pn > p || !(a >= 0 && Number.isFinite(a)) ||
          ![k, edits].every((list) => Array.isArray(list) && list.every(numeric)) || !Array.isArray(h) || h.length % 2) return null
      const d = String(date)
      const b = { a, p, pn, pl, t, h: {}, k: {}, e: edits, i: 0, o: 0 }
      for (let i = 0; i < h.length; i += 2) {
        if (!numeric(h[i]) || h[i] > 23 || !Number.isFinite(h[i + 1]) || h[i + 1] < 0) return null
        b.h[h[i]] = h[i + 1]
      }
      KINDS.forEach((kind, i) => { if (k[i]) b.k[kind] = k[i] })
      days[d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6)] = b
    }
    const entry = e ? { ...e, days } : {
      sid: f.sid, kind: sub ? 'sub' : 'main', par: parents.get(parentKey) ?? f.par, dt: -1, type: 'general-purpose',
      ino: f.st.ino, mtime: f.st.mtimeMs, size: f.st.size, off: f.st.size,
      cwds: roomKey ? { [rooms.get(roomKey)]: 1 } : {}, models: {}, days,
    }
    restored.add(entry)
    return entry
  }
  function record(f, e) {
    if (!file || !e || restored.has(e) || e.partial != null || e.size !== f.st.size || e.wt) return
    const rows = []
    for (const [day, b] of Object.entries(e.days)) {
      if (b.p && b.pn == null) return
      rows.push([Number(day.replaceAll('-', '')), b.a, b.p, b.pn ?? 0, b.pl ?? 0, b.t,
        Object.entries(b.h).flatMap(([n, ms]) => [+n, ms]), KINDS.map(k => b.k[k] ?? 0), b.e])
    }
    index[key(f)] = [room(topCwd(e)), Number(e.kind === 'sub'), rows, e.par && e.par !== f.par ? hash(e.par) : '']
    dirty = true
  }
  function save() {
    if (!file || !dirty) return
    const tmp = file + '.' + randomUUID() + '.tmp'
    try {
      fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
      if (!fs.lstatSync(cacheDir).isDirectory()) return
      let raw = JSON.stringify(index)
      if (raw.length > INDEX_LIMIT) {
        index = Object.fromEntries(Object.entries(index).slice(-Math.floor(Object.keys(index).length / 2)))
        raw = JSON.stringify(index)
        if (raw.length > INDEX_LIMIT) return
      }
      fs.writeFileSync(tmp, raw, { mode: 0o600, flag: 'wx' })
      fs.renameSync(tmp, file)
      dirty = false
    } catch { try { fs.unlinkSync(tmp) } catch {} }
  }
  return {
    prepare(c) {
      if (!cache && file) for (const e of Object.values(c.files)) room(topCwd(e))
      cache = c
    },
    register(sid) { if (file && sid) parents.set(hash(sid), sid) },
    get cache() { return cache }, record, restore, restored, save, walks,
  }
}

// Local midnights, including leap days and DST. The final bucket in an open
// year is today. For a past year the following January 1 is exclusive.
function calendar(year, now) {
  const back = latest(now) - year
  const start = new Date(year, 0, 1)
  const end = back ? new Date(year + 1, 0, 1) : new Date(now)
  const days = []
  for (let n = 1; ; n++) {
    const day = new Date(year, 0, n)
    if (day > end || day.getFullYear() !== year) break
    days.push(localDay(day))
  }
  return { kind: 'year', back, from: start.toISOString(), to: end.toISOString(), days, label: String(year) }
}

// Who was in on one day, from its sessions and helpers: how much and how many
// by local clock hour, by agent and by project, and a desk for each main
// session with the hours it worked. Someone who only dropped by is counted,
// but has no desk.
function attendance(list) {
  const blank = () => ({ ms: 0, sessions: 0, subagents: 0 })
  const hours = Array.from({ length: 24 }, blank)
  const agents = new Map()
  const projects = new Map()
  const desks = []
  const all = blank()
  const book = (row, ms, main) => { row.ms += ms; row[main ? 'sessions' : 'subagents']++ }
  const of = (map, key) => { if (!map.has(key)) map.set(key, blank()); return map.get(key) }
  for (const { p, agent, main, b } of list) {
    for (const row of [all, of(agents, agent), of(projects, p)]) book(row, b.a, main)
    const worked = Object.entries(b.h).filter(([, ms]) => ms > 0)
    for (const [h, ms] of worked) book(hours[h], ms, main)
    if (main && worked.length) desks.push({ agent, project: projectName(p), ms: b.a, hours: worked.map(([h]) => +h) })
  }
  const longest = (a, b) => b.ms - a.ms
  const said = ({ ms, ...row }) => ({ ...row, minutes: minutes(ms) })
  return {
    sessions: all.sessions, subagents: all.subagents, hours: hours.map(said),
    agents: [...agents].map(([agent, row]) => ({ agent, ...row })).sort(longest).map(said),
    projects: [...projects].map(([p, row]) => ({ name: projectName(p), ...row })).sort(longest).slice(0, LIMIT).map(said),
    desks: desks.sort(longest).slice(0, DESKS).map(said),
  }
}

// Session callbacks run after duplicate Claude transcripts are merged and
// worktrees have been assigned to the same project as in the rest of the app.
function ledger({ year, now, project, preview, previewMs }, history, deadline) {
  const range = calendar(year, now)
  let skipped = 0
  const days = new Set(range.days)
  const filter = String(project ?? '').toLowerCase()
  const byAgent = new Map()
  const attended = new Map()
  let promptsMeasured = 0
  let longestPrompt = null
  let longestSession = null
  let longestMs = 0
  let indexed = 0

  function session(p, agent, main, buckets, keys) {
    if (!byAgent.has(agent)) byAgent.set(agent, { agent, ms: 0, sessions: 0, subagents: 0 })
    const a = byAgent.get(agent)
    if (main) a.sessions++
    else a.subagents++
    if (!keys.length) indexed++
    let ms = 0
    for (const day of keys) {
      const b = buckets[day]
      ms += b.a
      if (!attended.has(day)) attended.set(day, [])
      attended.get(day).push({ p, agent, main, b })
      if (!main || !Number.isSafeInteger(b.pn) || b.pn <= 0 || b.pn > b.p || !Number.isSafeInteger(b.pl) || b.pl <= 0) continue
      promptsMeasured += b.pn
      if (b.pl > (longestPrompt?.chars ?? 0)) longestPrompt = { agent, chars: b.pl, day }
    }
    a.ms += ms
    if (main && ms > longestMs) {
      longestMs = ms
      longestSession = { project: projectName(p), agent, minutes: minutes(ms), day: keys[0] }
    }
  }

  function finish(all, commits, warnings) {
    const totals = {
      agent_minutes: 0, desk_minutes: 0, sessions: 0, subagents: 0, workflows: 0,
      prompts: 0, tool_calls: 0, files_edited: 0, commits, projects: all.size, teams: 0, active_days: 0,
    }
    const edits = new Set()
    const perDay = new Map()
    const hours = Array(24).fill(0)
    const monthly = Array(12).fill(0)
    const calls = new Map()
    let agentMs = 0
    let deskMs = 0
    for (const p of all.values()) {
      agentMs += p.agentMs
      deskMs += p.deskMs
      totals.sessions += p.sessions.size
      totals.subagents += p.subagents
      totals.workflows += p.workflows.size
      totals.prompts += p.prompts
      totals.tool_calls += p.tools
      for (const file of p.edits) edits.add(file)
      for (const [k, n] of Object.entries(p.activity)) if (n) calls.set(k, (calls.get(k) ?? 0) + n)
      for (const [day, d] of Object.entries(p.days)) {
        if (d.ms || d.sessions || d.subagents || d.workflows) perDay.set(day, (perDay.get(day) ?? 0) + d.ms)
      }
      p.hours.forEach((ms, hour) => { hours[hour] += ms })
    }
    totals.agent_minutes = minutes(agentMs)
    totals.desk_minutes = minutes(deskMs)
    totals.files_edited = edits.size
    totals.active_days = perDay.size
    const agents = [...byAgent.values()].sort((a, b) => b.ms - a.ms || b.sessions - a.sessions || a.agent.localeCompare(b.agent))
      .map(({ agent, ms, sessions, subagents }) => ({ agent, minutes: minutes(ms), percent: share(ms, agentMs), sessions, subagents }))
    const activities = [...calls].sort((a, b) => b[1] - a[1]).map(([kind, n]) => ({ kind, calls: n, percent: share(n, totals.tool_calls) }))
    const projects = []
    const teams = []
    // Shared days describe co-presence on the same calendar date. They do
    // not establish simultaneous work, messages, or a successful handoff.
    for (const p of [...all.values()].sort((a, b) => b.agentMs - a.agentMs || b.sessions.size - a.sessions.size || a.name.localeCompare(b.name))) {
      const crew = Object.keys(p.byAgent).sort((a, b) => p.byAgent[b] - p.byAgent[a])
      const team = p.path !== '(unknown)' && (crew.length > 1 || p.subagents > 0)
      if (team) totals.teams++
      if (projects.length === LIMIT && (!team || teams.length === LIMIT)) continue
      const common = { name: projectName(p), minutes: minutes(p.agentMs), agents: crew, subagents: p.subagents }
      if (projects.length < LIMIT) projects.push({ ...common, sessions: p.sessions.size, percent: share(p.agentMs, agentMs) })
      if (team && teams.length < LIMIT) {
        const overlap_days = Object.values(p.days).filter((d) => d.sessions + d.subagents > 1).length
        teams.push({ ...common, overlap_days })
      }
    }
    let streak = 0
    let longestStreak = 0
    let peak = null
    for (const day of days) {
      if (!perDay.has(day)) { streak = 0; continue }
      longestStreak = Math.max(longestStreak, ++streak)
      const ms = perDay.get(day)
      monthly[Number(day.slice(5, 7)) - 1] += ms
      if (ms > (peak?.ms ?? 0)) peak = { day, ms }
    }
    const maxHour = Math.max(...hours)
    const notes = []
    if (skipped) notes.push(`${skipped} local ${skipped === 1 ? 'file remains' : 'files remain'} to be counted.`)
    // Never forward raw collector notes. Some of those name local directories.
    if (warnings.some((s) => s.includes('unreadable'))) notes.push('Some local history could not be read.')
    if (warnings.includes('git partial') || warnings.includes('git capped')) notes.push('Commit counts cover only a subset of repositories.')
    if (indexed) notes.push('Some older sessions have dates but no recorded time.')
    if (promptsMeasured < totals.prompts) notes.push('Some prompt lengths are unavailable.')
    if (byAgent.has('cursor')) notes.push('Cursor activity times are estimated.')
    return {
      year, sample: false, partial: !!skipped, remaining: skipped, totals, agents, projects, teams, activities, monthly: monthly.map(minutes),
      longest_session: longestSession, longest_prompt: longestPrompt, prompts_measured: promptsMeasured,
      busiest_day: peak && { day: peak.day, minutes: minutes(peak.ms), ...attendance(attended.get(peak.day) ?? []) },
      busiest_hour: maxHour ? { hour: hours.indexOf(maxHour), minutes: minutes(maxHour) } : null,
      // agent-minutes by local clock hour, and by day from January 1: null, a day nobody came in
      hours: hours.map(minutes), daily: range.days.map((day) => (perDay.has(day) ? minutes(perDay.get(day)) : null)),
      longest_streak: longestStreak, notes,
    }
  }
  const stale = (e) => e.kind === 'main' && Object.entries(e.days).some(([d, b]) => days.has(d) && b.p && b.pn == null)
  const refresh = new WeakSet()
  const first = preview && !history.cache
  const cost = (f) => f.st.size * (f.zst ? 10 : 1)
  let small = 0
  return {
    range, session, finish, cache: history.cache, prepare: history.prepare, register: history.register, record: history.record, partial: () => skipped > 0,
    walks: history.walks,
    order: (a, b) => first ? b.st.mtimeMs - a.st.mtimeMs : cost(a) - cost(b),
    matches: (name) => !filter || name.toLowerCase().includes(filter),
    read(f, files) {
      const e = files[f.key]
      const current = e && e.ino === f.st.ino && e.size === f.st.size && e.mtime === f.st.mtimeMs && !(e.partial >= Date.parse(range.from))
      if (current && !stale(e)) return true
      const stored = history.restore(f, current ? e : null)
      if (stored) { files[f.key] = stored; return true }
      // A file walk can use the entire preview budget on a busy machine.
      // Still measure some small known sessions, saving larger reads for later.
      const quick = first && previewMs > 0 && small < (current ? 200 : 50) && cost(f) < 512 << 10
      if (quick || ((!first || cost(f) < 2 << 20) && performance.now() < deadline)) {
        if (quick) small++
        if (e && (stale(e) || history.restored.has(e))) refresh.add(e)
        return true
      }
      skipped++
      // Old caches lack lengths but still have all the other statistics.
      return current
    },
    stale: (e) => refresh.has(e),
  }
}

/** Return only the aggregate fields needed by the annual story. No paths,
 * account labels, titles, prompt text, commit subjects, or tool arguments. */
export async function annualRecap({
  now = process.env.THEOFFICE_NOW || Date.now(), year = latest(now), home, claudeDir, agents, project, cacheDir, git, signal, onPreview, persist = true, previewMs = 1750,
} = {}) {
  if (!Number.isInteger(year) || !Number.isFinite(latest(now)) || year < 2000 || year > latest(now)) throw new RangeError('Invalid recap year')
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { officeAnnual: { year, now, home, claudeDir, agents, project, cacheDir, git, persist, preview: !!onPreview, previewMs } },
      execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 512 },
      // A partial clone must not fetch objects or prompt for credentials.
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    })
    const stop = (error) => {
      void worker.terminate()
      reject(error)
    }
    const cancel = () => stop(signal.reason)
    const timer = setTimeout(() => stop(new Error('The annual recap took too long.')), 240_000)
    signal?.addEventListener('abort', cancel, { once: true })
    const fail = () => reject(new Error('Could not read the annual recap.'))
    let received = false
    worker.on('message', (data) => {
      if (data?.preview) {
        try { onPreview(data.preview) } catch (err) { stop(err); return }
        if (!signal?.aborted) worker.postMessage('continue')
        return
      }
      received = true
      if (data) resolve(data)
      else fail()
    })
    worker.once('error', fail)
    worker.once('exit', () => {
      signal?.removeEventListener('abort', cancel)
      clearTimeout(timer)
      if (!received) fail()
    })
  })
}

if (parentPort && workerData?.officeAnnual) {
  const opts = workerData.officeAnnual
  try {
    const hardStop = performance.now() + 180_000
    const historyIndex = history(opts)
    let deadline = opts.preview ? Math.min(hardStop, performance.now() + opts.previewMs) : hardStop
    for (;;) {
      const annual = ledger(opts, historyIndex, deadline)
      const result = await collect({ ...opts, annual, novi: false })
      historyIndex.save()
      if (!result.partial || deadline >= hardStop) { parentPort.postMessage(result); break }
      parentPort.postMessage({ preview: result })
      await once(parentPort, 'message')
      deadline = Math.min(hardStop, performance.now() + 30_000)
    }
  } catch { parentPort.postMessage(null) }
}

// The sample's days: `active` of them worked, 38 in a row up to September 16, weekends mostly off, each month adding up
// to its total and September 4 the longest.
function sampleDays(year, monthly, active, longest) {
  const noise = (n) => { const h = Math.imul(n + 71, 374761393) ^ Math.imul(n + 5, 668265263); return ((Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) % 1000) / 1000 }
  const days = []
  for (let n = 1; new Date(Date.UTC(year, 0, n)).getUTCFullYear() === year; n++) {
    const day = new Date(Date.UTC(year, 0, n))
    days.push({ month: day.getUTCMonth(), weekend: day.getUTCDay() % 6 === 0, best: day.toISOString().endsWith('09-04T00:00:00.000Z'), last: day.toISOString().endsWith('09-16T00:00:00.000Z') })
  }
  const end = days.findIndex((d) => d.last), first = end - 37
  const off = new Set(days.map((d, i) => [noise(i) + (d.weekend ? 0.55 : 0) + (i === first - 1 || i === end + 1 ? 9 : i >= first && i <= end ? -9 : 0), i])
    .sort((a, b) => b[0] - a[0]).slice(0, days.length - active).map(([, i]) => i))
  const share = days.map((d, i) => (off.has(i) ? null : d.best ? 0 : 0.3 + noise(i + 500)))
  return days.map((d, i) => {
    if (share[i] === null) return null
    const same = days.map((_, j) => j).filter((j) => days[j].month === d.month && share[j]), all = monthly[d.month] - (days.some((o) => o.best && o.month === d.month) ? longest : 0)
    if (d.best) return longest
    const sum = same.reduce((n, j) => n + share[j], 0), part = (j) => Math.floor(all * share[j] / sum)
    return part(i) + (i === same.at(-1) ? all - same.reduce((n, j) => n + part(j), 0) : 0)
  })
}

// The sample's longest day: a desk a session with the hours it was at work, then helpers, some in the same hour. It is
// booked as a real one is, and adds up to the day's own minutes.
function sampleAttendance() {
  const span = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const sessions = [
    ['codex', 'island-tour-3d', 846, span(8, 22)], ['claude', 'glyph-atlas', 92, [9, 10]], ['gemini', 'md2epub', 64, [14, 15]], ['claude', 'island-tour-3d', 55, [16]],
    ['cursor', 'theoffice-agents', 41, [20]], ['codex', 'glyph-atlas', 38, [11]], ['claude', 'md2epub', 31, [13]], ['gemini', 'island-tour-3d', 26, [21]], ['codex', 'island-tour-3d', 22, [18]],
    ['claude', 'glyph-atlas', 17, [19]], ['codex', 'night-garden', 12, [22]], ['gemini', 'md2epub', 9, [15]], ['cursor', 'theoffice-agents', 6, [21]], ['claude', 'island-tour-3d', 4, [23]],
  ].map((row) => [...row, true])
  const helpers = [[5, 'claude', 'glyph-atlas', 18, 10], [3, 'codex', 'island-tour-3d', 20, 11], [2, 'gemini', 'md2epub', 18, 14], [4, 'claude', 'island-tour-3d', 21, 16], [2, 'codex', 'island-tour-3d', 15, 22]]
    .flatMap(([n, agent, name, m, hour]) => Array.from({ length: n }, () => [agent, name, m, [hour], false]))
  const known = new Map()
  const project = (name) => { if (!known.has(name)) known.set(name, { name }); return known.get(name) }
  return attendance([...sessions, ...helpers].map(([agent, name, m, hours, main]) => ({
    p: project(name), agent, main, b: { a: m * 60_000, h: Object.fromEntries(hours.map((h) => [h, m * 60_000 / hours.length])) },
  })))
}

/** Fixed, clearly labelled sample for demo hosts. Never used as a live fallback. */
export function sampleRecap(year = new Date().getFullYear()) {
  const projects = [
    ['island-tour-3d', 41, 394, 251, ['codex', 'claude', 'gemini'], 103],
    ['glyph-atlas', 26, 301, 153, ['claude', 'codex'], 59],
    ['md2epub', 16, 250, 97, ['gemini', 'claude'], 28],
    ['theoffice-agents', 11, 154, 42, ['codex', 'cursor'], 19],
    ['night-garden', 6, 76, 0, ['codex'], 0],
  ].map(([name, percent, sessions, subagents, agents, overlap_days]) => ({ name, minutes: 1200 * percent, percent, sessions, subagents, agents, overlap_days }))
  const monthly = [5, 6, 9, 8, 5, 7, 11, 9, 12, 11, 10, 7].map((p) => 1200 * p)
  return {
    year, sample: true, partial: false, remaining: 0,
    totals: { agent_minutes: 120000, desk_minutes: 93020, sessions: 1175, subagents: 543, workflows: 59, prompts: 8721, tool_calls: 40000, files_edited: 2418, commits: 984, projects: projects.length, teams: 4, active_days: 245 },
    agents: [['codex', 45, 548, 238], ['claude', 35, 352, 184], ['gemini', 14, 206, 98], ['cursor', 6, 69, 23]]
      .map(([agent, percent, sessions, subagents]) => ({ agent, minutes: 1200 * percent, percent, sessions, subagents })),
    projects, teams: projects.filter((p) => p.subagents),
    activities: [['coding', 34], ['reading', 23], ['testing', 18], ['terminal', 11], ['design', 8], ['delegating', 6]]
      .map(([kind, percent]) => ({ kind, calls: 400 * percent, percent })),
    monthly,
    longest_session: { project: 'island-tour-3d', agent: 'codex', minutes: 846, day: `${year}-09-04` },
    longest_prompt: { agent: 'claude', chars: 10204, day: `${year}-03-15` }, prompts_measured: 8721,
    busiest_day: { day: `${year}-09-04`, minutes: 1563, ...sampleAttendance() }, busiest_hour: { hour: 22, minutes: 12438 },
    hours: [8400, 5100, 2700, 1250, 640, 520, 760, 1480, 2700, 4260, 5520, 5880, 4320, 4380, 5640, 6180, 5940, 5160, 4500, 5220, 7440, 10020, 12438, 9552],
    daily: sampleDays(year, monthly, 245, 1563), longest_streak: 38, notes: [],
  }
}
