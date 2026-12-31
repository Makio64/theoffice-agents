// PURE: a year of agent work as the recap tells it, card by card: a title, its lead, what the lead counts and its rows.
// Shared by the cards' art, the accessible caption and the full-text list, so all three say the same. The dashboard page
// loads it as it is.
import { calendar, dayName, genreOf, officeKind } from './recap-facts.mjs'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** The year's cards, in their order; `names` the agents' names by id, `work` what each department's work is called. */
export function recapTracks(data, { names, work }) {
  const { totals: t, agents, projects, teams, activities, longest_prompt: prompt, longest_session: session } = data
  if (!t.sessions && !t.agent_minutes && !t.prompts && !t.tool_calls && !t.subagents && !t.commits) return []
  const num = n => n.toLocaleString('en-US')
  const count = (n, word) => num(n) + ' ' + word + (n === 1 ? '' : 's')
  const duration = m => m < 60 ? m + 'm' : num(Math.floor(m / 60)) + 'h' + (m % 60 ? ' ' + m % 60 + 'm' : '')
  const date = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const hour = h => (h % 12 || 12) + (h < 12 ? ' am' : ' pm')
  const name = id => names[id] || id
  const pct = (value, part) => value < 1 && part > 0 ? '<1%' : value + '%'
  const tracks = []
  const crew = agents.map(a => a.agent)
  function add(id, title, lead, caption, rows = [], people = crew, more = null) {
    tracks.push({ id, title, lead, caption, rows, people, ...more })
  }

  add('cover', 'Your agents on repeat', num(t.agent_minutes || t.sessions),
    (t.agent_minutes ? 'Agent-minutes' : 'Main sessions') + ' across ' + count(t.projects, 'project'))
  if (agents.length && t.agent_minutes) {
    add('agents', 'Your headliners', name(crew[0]), 'Share of all agent time',
      agents.map(a => [name(a.agent), pct(a.percent, a.minutes), duration(a.minutes)]))
  }
  if (projects.length) {
    add('projects', 'On heavy rotation', count(t.projects, 'project'), 'Biggest projects by agent time',
      projects.map(p => [p.name, duration(p.minutes), pct(p.percent, p.minutes)]))
  }
  if (teams.length) {
    add('teams', 'The group acts', count(t.teams ?? teams.length, 'crew'), 'Project teams by total agent time',
      teams.map(p => [p.name, duration(p.minutes), p.agents.map(name).join(' + '), [
        p.subagents ? count(p.subagents, 'helper') : '',
        p.overlap_days ? count(p.overlap_days, 'shared day') : '',
      ].filter(Boolean).join(' · ')]), teams[0].agents)
  }
  if (t.tool_calls && activities.length) {
    // what each kind of work is as a game, and what a caption says of it
    const called = a => work[a.kind] || a.kind, share = a => pct(a.percent, a.calls)
    const captions = activities.map(a => called(a)[0].toUpperCase() + called(a).slice(1) + ': ' + share(a) + ' of ' + count(t.tool_calls, 'tool call'))
    add('genres', 'Your top genres', genreOf(activities[0].kind)[0], captions[0],
      activities.map(a => [genreOf(a.kind)[0], called(a), share(a), count(a.calls, 'call')]), crew, { captions })
  }
  if (prompt) {
    add('prompt', 'The extended cut', num(prompt.chars), 'Characters in your longest prompt', [
      ['Sent to ' + name(prompt.agent), date(prompt.day)],
      ['Prompts measured', num(data.prompts_measured) + ' of ' + num(t.prompts)],
    ], [prompt.agent])
  }
  if (session) {
    add('solo', 'The long solo', duration(session.minutes), 'Most active time in a main session', [
      [name(session.agent), date(session.day)],
      [session.project, ''],
    ], [session.agent])
  }
  const cal = calendar(data), { busiest_day: day, busiest_hour: peak, longest_streak: streak } = data
  // a year read before days were told apart has a busiest one all the same, but not who was in
  if (day?.minutes && day.agents?.length && day.hours) {
    const on = new Date(day.day + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
    const said = who => [who.sessions ? count(who.sessions, 'session') : '', who.subagents ? count(who.subagents, 'helper') : ''].filter(Boolean).join(', ')
    add('busiest', 'Your busiest day', duration(day.minutes), count(day.sessions + day.subagents, 'agent') + ' on ' + on, [
      ...day.agents.map(a => [name(a.agent), duration(a.minutes), said(a)]),
      ...(day.projects ?? []).slice(0, 5).map(p => [p.name, duration(p.minutes), said(p)]),
    ], day.agents.map(a => a.agent))
  }
  const kept = [...(streak ? [['Longest streak', count(streak, 'day')]] : []), ...(day ? [['Busiest day: ' + date(day.day), duration(day.minutes)]] : [])]
  if (cal && t.active_days) {
    if (cal.rest.days > 1) kept.push(['Longest break from ' + dayName(data.year, cal.rest.from), count(cal.rest.days, 'day')])
    add('days', 'The lights stayed on', count(t.active_days, 'day'), 'With at least one agent at work', kept)
  }
  const most = Math.max(...data.monthly), best = data.monthly.indexOf(most), known = data.monthly.filter(Boolean)
  if (most) {
    const rows = [], plates = []
    if (cal) { const share = Math.round(100 * cal.week[cal.best] / cal.all); rows.push(['Busiest weekday', DAYS[cal.best]]); plates.push(['day', DAYS[cal.best].slice(0, 3) + ' ' + share + '%', 'Busiest weekday']) }
    else if (streak) { rows.push(kept[0]); plates.push(['streak', count(streak, 'day'), 'Longest streak in a row']) }
    if (peak) { rows.push([hour(peak.hour) + ' · peak hour', duration(peak.minutes)]); plates.push(['hour', hour(peak.hour), 'Peak hour ' + duration(peak.minutes)]) }
    if (known.length > 1) { const least = data.monthly.indexOf(Math.min(...known)); rows.push(['Quietest month: ' + MONTHS[least], duration(data.monthly[least])]); plates.push(['scale', MONTHS[least].slice(0, 3) + ' ' + duration(data.monthly[least]).split(' ')[0], 'Quietest month']) }
    add('beat', 'You found a rhythm', MONTHS[best], 'Your busiest month: ' + (most < 60 ? count(most, 'minute') : count(Math.round(most / 60), 'hour')), rows, crew, { plates })
  }
  if (cal && t.sessions) {
    const kind = officeKind(data, cal)
    add('type', 'Your office type', kind.name, kind.motto, kind.traits.map(([label, value]) => [label, value]), crew, { kind })
  }
  const rows = [['Main sessions', num(t.sessions)], ['Helpers', num(t.subagents)], ['Prompts', num(t.prompts)]]
  if (t.workflows) rows.push(['Workflows', num(t.workflows)])
  if (t.files_edited) rows.push(['Files edited', num(t.files_edited)])
  if (t.commits != null) rows.push(['Commits', num(t.commits)])
  add('credits', 'Roll the credits', duration(t.agent_minutes), 'Total agent time', rows)
  return tracks
}
