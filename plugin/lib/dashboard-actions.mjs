// A local desk is identified by its reader, home and full session id. Neither the
// shortened display id nor anything supplied by the browser can name a new target.
import { randomBytes } from 'node:crypto'
import { DESK_SOURCE, refreshDesk } from './agents.mjs'
import { refreshClaudeDesk } from './collect.mjs'
import { openConversation } from './conversation-opener.mjs'

const HANDLE = Symbol('conversation handle')
export const sessionKey = (source, id = source.id) => JSON.stringify([source.home, source.agent, source.app, id])
const WORK_RUN = new WeakMap()
const statusOf = d => d.state === 'asking' ? 'waiting' : d.state === 'idle' ? 'idle' : 'busy'

// The dashboard already holds tool-only changes for one minute. When the
// watcher proves this directly, avoid even painting the comparison SVG.
export function sameWork(previous, facts) {
  const run = WORK_RUN.get(facts)
  return run !== undefined && run === WORK_RUN.get(previous)
}

// A watcher already knows which transcripts grew. Between full reads we can
// update their live state without listing history or launching git. Never change
// a previous drawing's facts, which are retained for comparison and exports.
export function refreshActivity(facts, files, nowMs = Date.now()) {
  if (!files?.length || !facts?.live?.desks) return null
  const date = new Date(nowMs)
  const iso = date.toISOString()
  const before = Date.parse(facts.now?.iso)
  if (!Number.isFinite(before) || date.getHours() !== facts.now.hour || Math.abs(nowMs - before) > 60_000) return null
  const changes = new Set(files)
  const desks = facts.live.desks.slice()
  const counts = { ...facts.live.counts }
  let projects = facts.projects
  // Live art rounds the time down to ten minutes (svg.mjs).
  let onlyWork = Math.floor(before / 600_000) === Math.floor(nowMs / 600_000)
  for (const [i, desk] of desks.entries()) {
    if (!changes.delete(desk[DESK_SOURCE]?.file)) continue
    const next = desk.agent === 'claude' ? refreshClaudeDesk(desk, nowMs) : refreshDesk(desk, nowMs)
    if (!next) return null
    desks[i] = next
    if (next !== desk && (next.state !== 'working' || desk.state !== 'working' ||
        next.title !== desk.title || next.branch !== desk.branch || next.model !== desk.model)) onlyWork = false
    const from = statusOf(desk), to = statusOf(next)
    if (from === to) continue
    counts[from]--
    counts[to]++
    const j = desk[DESK_SOURCE].projectIndex ?? projects.findIndex(p => p.path === desk.project_path)
    if (j < 0) continue
    if (projects === facts.projects) projects = projects.slice()
    const { live } = projects[j]
    projects[j] = { ...projects[j], live: { ...live, [from]: live[from] - 1, [to]: live[to] + 1 } }
  }
  if (changes.size) return null
  const now = { ...facts.now, iso, local_time: facts.now.local_time.slice(0, 3) + String(date.getMinutes()).padStart(2, '0') }
  const updated = { ...facts, now, generated_at: iso, live: { ...facts.live, desks, counts }, projects }
  if (onlyWork) {
    const run = WORK_RUN.get(facts) ?? Symbol()
    WORK_RUN.set(facts, run)
    WORK_RUN.set(updated, run)
  }
  return updated
}

export function deskActions(opener = process.platform === 'darwin' ? openConversation : null) {
  let sessions = new Map()
  let targets = new Map()
  let opening = false

  function update(facts) {
    const active = new Map(), destinations = new Map(), waiting = []
    function register(desk) {
      const source = desk[DESK_SOURCE]
      if (!source) return
      const agent = source.app === 'antigravity' ? 'antigravity' : source.agent
      const openable = Boolean(opener && (agent === 'codex' || agent === 'antigravity'))
      if (!openable && desk.state !== 'asking') return
      const identity = sessionKey(source)
      const key = sessions.get(identity) ?? randomBytes(16).toString('base64url')
      active.set(identity, key)
      if (openable) {
        desk[HANDLE] = { key, agent }
        destinations.set(key, { agent, id: source.id })
      }
      if (desk.state === 'asking') waiting.push({ key, agent, openable })
    }
    for (const desk of facts.live.desks) {
      register(desk)
      if (desk.agent === 'codex' && desk.interns) for (const intern of desk.interns) register(intern)
    }
    sessions = active
    targets = destinations
    return waiting
  }

  async function open(key) {
    const target = targets.get(key)
    if (!target) return 410
    if (opening) return 429
    opening = true
    try {
      const result = await opener(target)
      if (result === 'accessibility') return 403
      if (result === 'unavailable') return 409
      return result === 'opened' ? 204 : 502
    } catch { return 502 }
    finally { opening = false }
  }
  return { update, open, conversation: desk => desk[HANDLE] }
}
