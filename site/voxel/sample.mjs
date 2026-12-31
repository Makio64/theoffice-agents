/**
 * The website's sample office, made as the local plugin makes a real one: the plugin's sample facts
 * (test/fixtures/facts-sample.json, the pixel site's own) through the same snapshot and the same drawings
 * (plugin/lib/voxel-dashboard.mjs). Node only: vite.config.js runs it and hands the page the result
 * (`virtual:office-sample/<piece>`), so the page ships no renderer and the sample can never drift from what the plugin
 * draws.
 */
import fs from 'node:fs'
import { normalizeVoxelFacts, voxelDrawing } from '../../plugin/lib/voxel-dashboard.mjs'

const FIXTURE = new URL('../../test/fixtures/facts-sample.json', import.meta.url)
const RANGES = ['yesterday', 'week', 'month']
const DAY = 86_400_000
// the fixture is an office of Claude alone: seat the whole cast at its desks and credit it with the agent-time, as
// the pixel site's sample does (site/build.mjs seat, credit)
const MIX = ['claude', 'codex', 'claude', 'gemini', 'cursor', 'claude', 'kimi', 'grok', 'claude', 'codex']
const SHARES = [['claude', .5], ['codex', .22], ['gemini', .13], ['cursor', .07], ['kimi', .05], ['grok', .03]]
const split = (minutes, turn = 0) => {
  const others = SHARES.slice(1)
  return Object.fromEntries(SHARES.map(([agent, share], i) => [i ? others[(i - 1 + turn) % others.length][0] : agent, Math.round(minutes * share)]))
}
function cast(facts) {
  const f = structuredClone(facts)
  f.live.desks.forEach((desk, i) => { desk.agent = MIX[i % MIX.length] })
  const { agent_minutes: minutes = 0, sessions = 0 } = f.totals
  f.totals.agents = split(minutes)
  f.accounts = SHARES.map(([agent, share]) => ({ agent, sessions: Math.round(sessions * share), minutes: Math.round(minutes * share) }))
  f.projects.forEach((project, i) => { project.agents = split(project.agent_minutes ?? 0, i) })
  return f
}
// a seeded noise, so the replay is the same on every build
const noise = key => { let h = 2166136261; for (const ch of String(key)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0; return h / 4294967296 }
const localDay = ms => new Date(ms).toISOString().slice(0, 10)

/** A replay for the sample: sessions through the working hours of each day of the range, as facts.timeline has them. */
export function sampleTimeline(facts, range) {
  const kind = RANGES.includes(range) ? range : 'week'
  const slotMin = kind === 'yesterday' ? 15 : kind === 'week' ? 60 : 240, perDay = 1440 / slotMin
  const now = Date.parse(`${facts.now.local_date}T${facts.now.local_time}:00Z`), nDays = kind === 'yesterday' ? 1 : kind === 'week' ? 7 : 30
  const last = kind === 'yesterday' ? now - DAY : now
  const days = Array.from({ length: nDays }, (_, i) => localDay(last - (nDays - 1 - i) * DAY))
  const minutesNow = new Date(now).getUTCHours() * 60 + new Date(now).getUTCMinutes()
  const slots = kind === 'yesterday' ? perDay : (nDays - 1) * perDay + Math.floor(minutesNow / slotMin) + 1
  const projects = facts.projects.slice(0, 8).map(p => p.name)
  const desks = [], meetings = [], commits = []
  let serial = 0
  days.forEach((date, day) => {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay(), quiet = weekday === 0 || weekday === 6
    projects.forEach((project, p) => {
      const sessions = quiet ? Math.floor(noise(`${date}:${p}:n`) * 2.2) : 1 + Math.floor(noise(`${date}:${p}:n`) * (p < 3 ? 4 : 2.4))
      for (let s = 0; s < sessions; s++) {
        const startHour = 8 + Math.floor(noise(`${date}:${p}:${s}:h`) * 10), length = 2 + Math.floor(noise(`${date}:${p}:${s}:l`) * 5)
        const from = day * perDay + Math.floor(startHour * 60 / slotMin), to = Math.min(slots, from + Math.max(1, Math.round(length * 60 / slotMin)))
        if (to <= from) continue
        const id = `lapse-${serial++}`
        const third = from + Math.floor((to - from) / 3)
        const interns = noise(`${id}:i`) < .25 ? [[third, 1 + Math.floor(noise(`${id}:k`) * 2)], [Math.max(third + 1, to - 1), 0]] : undefined
        desks.push({ id, project, agent: MIX[(p + s + day) % MIX.length], title: `${project} · session ${s + 1}`, runs: [[from, to]], ...(interns ? { interns } : {}) })
        if (noise(`${id}:c`) < .55) commits.push({ project, slot: Math.max(from, to - 1), n: 1 + Math.floor(noise(`${id}:cn`) * 3) })
        if (noise(`${id}:m`) < .12) meetings.push({ project, name: `${project}-review`, from, to: Math.min(to, from + Math.max(1, Math.round(60 / slotMin))), agents: 2 + Math.floor(noise(`${id}:ma`) * 3) })
      }
    })
  })
  const label = kind === 'yesterday' ? 'yesterday' : `${days[0]} → ${days.at(-1)}`
  return { kind, label, days, slot_min: slotMin, per_day: perDay, start: 0, slots, desks, meetings, commits, more: Math.max(0, facts.projects.length - projects.length) }
}

/**
 * A piece of the sample as the page reads it: `live`, `quiet` (the live building with its names alone) or a replay's
 * range (`yesterday`, `week`, `month`), each a
 * snapshot with its drawing; with no piece, all of them: `{ live, lapse: { yesterday, week, month } }`.
 */
export function buildSample(piece) {
  const facts = cast(JSON.parse(fs.readFileSync(FIXTURE, 'utf8')))
  const snapshot = (f, view, quiet = false) => ({ ...normalizeVoxelFacts(f, { view }), source: 'sample', drawing: voxelDrawing(f, { view, quiet }) })
  const lapse = range => snapshot({ ...facts, timeline: sampleTimeline(facts, range) }, 'timelapse')
  if (piece === 'live') return snapshot(facts, 'live')
  if (piece === 'quiet') return snapshot(facts, 'live', true)
  if (RANGES.includes(piece)) return lapse(piece)
  return { live: snapshot(facts, 'live'), lapse: Object.fromEntries(RANGES.map(range => [range, lapse(range)])) }
}
