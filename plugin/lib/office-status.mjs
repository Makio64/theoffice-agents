// Aggregate only the current desks. No dashboard, history, drawing or transcript
// data is needed by the MCP transport or by a server answering /status.
import { agentId } from './cast.mjs'
import { deskClass, deskCounts } from './model.mjs'

const objects = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []

export async function headcount(collectFacts) {
  const facts = await collectFacts({ view: 'live', firstLight: true })
  if (facts?.error || !Array.isArray(facts?.live?.desks) || facts.notes?.includes('other agents unreadable')) throw new Error('Unavailable')
  const time = Date.parse(facts.now?.iso ?? '')
  const now = Number.isFinite(time) ? time : Date.now()
  const summarize = desks => {
    const n = deskCounts(desks, desk => deskClass(desk, now))
    const counts = {
      desks: desks.length, working: n.working, waiting: n.waiting, asking: n.asking, stopped: n.stopped, errors: n.errors,
      onBreak: n.onBreak, done: n.done, interns: n.interns, meetings: n.meetings, meetingAgents: n.mtgAgents,
    }
    if (!Object.values(counts).every(Number.isSafeInteger)) throw new Error('Invalid headcount')
    return counts
  }
  // deskCounts expects lists even on a partial desk. As in the live floor,
  // absent meeting telemetry contributes zero running agents.
  const groups = Map.groupBy(objects(facts.live.desks), desk => agentId(desk.agent))
  const counts = summarize([])
  const agents = {}
  for (const [id, desks] of groups) {
    const group = summarize(desks.map(desk => ({
      ...desk, interns: objects(desk.interns),
      meetings: objects(desk.meetings).map(m => ({ agents_running: m.agents_running ?? 0 })),
    })))
    agents[id] = group
    for (const key of Object.keys(counts)) counts[key] += group[key]
  }
  if (!Number.isSafeInteger(counts.meetingAgents)) throw new Error('Invalid headcount')
  const count = (value, noun) => `${value} ${noun}${value === 1 ? '' : 's'}`
  const describe = c => `${count(c.desks, 'desk')}, ${c.working} working, ${c.asking} asking you, ${c.waiting} waiting on agents, ${count(c.errors, 'error')}, ${count(c.interns, 'intern')}.`
  const text = [describe(counts), ...Object.entries(agents).map(([id, c]) => `${id} — ${describe(c)}`)].join('\n')
  return { structuredContent: { counts, agents }, content: [{ type: 'text', text }] }
}
