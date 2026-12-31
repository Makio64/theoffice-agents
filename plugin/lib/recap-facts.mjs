// PURE: what else a year says. From the numbers the recap already has (lib/annual-recap.mjs) it works out the facts the cast
// tells beside each card, what a tap on a part of a picture answers, the kind of office it was, and the questions asked before
// two of the cards. Every one is arithmetic on the year's own totals: where a total is missing, so is its fact. It imports
// nothing: the dashboard page loads it as it is.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const num = (n) => Math.round(n).toLocaleString('en-US')
// a figure as it is said: 4.6, 37, 1,204
const few = (n) => (n < 9.95 ? String(Math.round(n * 10) / 10) : num(n))
const count = (n, word) => `${num(n)} ${word}${Math.round(n) === 1 ? '' : 's'}`
const sum = (list) => list.reduce((a, b) => a + (b ?? 0), 0)
const pct = (part, all) => (all ? Math.round(100 * part / all) : 0)
const duration = (m) => (m < 60 ? `${Math.round(m)}m` : `${num(Math.floor(m / 60))}h${Math.round(m % 60) ? ` ${Math.round(m % 60)}m` : ''}`)
const hour = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`
/** Day `n` of a year (0: January 1) as a date, whose parts are read in UTC. */
export const dayOf = (year, n) => new Date(Date.UTC(year, 0, 1 + n))
/** 'Fri, Sep 4' */
export const dayName = (year, n) => { const d = dayOf(year, n); return `${DAYS[d.getUTCDay()].slice(0, 3)}, ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCDate()}` }

/**
 * What genre of game each kind of work is, and the game the office's machine has of it (lib/recap-arcade.mjs). A kind the
 * office does not know yet is a sandbox.
 */
const GENRES = {
  coding: ['Platformer', 'Brace Runner'], reading: ['Adventure', 'The Lost Readme'], testing: ['Shooter', 'Bug Invaders'], terminal: ['Text adventure', 'Sudo Quest'], design: ['Cozy game', 'Cozy Canvas'],
  delegating: ['Strategy', 'Age of Agents'], web: ['Extreme sports', 'Tab Surfers'], planning: ['Puzzle', 'To-do Blocks'], tools: ['Sandbox', 'Toolcraft'], talking: ['Role-playing', 'Small Talk'],
}
export const genreOf = (kind) => (Object.hasOwn(GENRES, kind) ? GENRES[kind] : GENRES.tools)

/** What the days and the hours add up to: null for a year that came without them. */
export function calendar(data) {
  const { year, daily, hours } = data
  const all = daily && sum(daily)
  if (!all) return null
  const week = Array(7).fill(0)
  daily.forEach((m, i) => { week[dayOf(year, i).getUTCDay()] += m ?? 0 })
  // runs of days nobody came in, between two that somebody did
  const first = daily.findIndex((m) => m !== null)
  let run = 0, rest = { days: 0, from: 0 }, lit = 0, streak = { days: 0, from: 0 }
  daily.forEach((m, i) => {
    if (m !== null) { if (run > rest.days && i > first && first >= 0) rest = { days: run, from: i - run }; run = 0; if (++lit > streak.days) streak = { days: lit, from: i - lit + 1 } } else { lit = 0; if (i > first && first >= 0) run++ }
  })
  const best = week.indexOf(Math.max(...week)), clock = hours && sum(hours) ? hours : null
  const between = (a, b) => (clock ? pct(sum(clock.filter((_, h) => (a < b ? h >= a && h < b : h >= a || h < b))), sum(clock)) : null)
  return {
    all, week, best, weekend: pct(week[0] + week[6], all), rest, streak, top: daily.indexOf(Math.max(...daily.map((m) => m ?? 0))),
    dark: between(20, 6), early: between(5, 9), office: between(9, 18),
  }
}

// ---------------------------------------------------------------- the kind of office

// each kind: its name, what it says of itself, and the trait it is known by, 1 when it is just enough for it
const KINDS = {
  night: { name: 'Night shift', motto: 'The best work happens after dark.' },
  early: { name: 'Early birds', motto: 'First one in. Coffee is already on.' },
  office: { name: 'Nine to six', motto: 'In at nine, home for dinner.' },
  weekend: { name: 'Weekend crew', motto: 'Saturday is just another Tuesday.' },
  marathon: { name: 'Marathoners', motto: 'Just one more thing before bed.' },
  conductor: { name: 'The conductor', motto: 'Why do it alone? There are helpers.' },
  juggler: { name: 'The jugglers', motto: 'Every project in the air at once.' },
  loyal: { name: 'The loyalists', motto: 'One project. All in.' },
  house: { name: 'Full house', motto: 'Everybody gets a desk.' },
  library: { name: 'The librarians', motto: 'Read first, type later.' },
  lab: { name: 'The lab', motto: 'Trust it, but run the tests.' },
  round: { name: 'All-rounders', motto: 'A bit of everything, done well.' },
}
/** The kind of office a year was: `{ id, name, motto, traits }`, its three strongest traits as [label, figure, 0 to 1]. */
export function officeKind(data, cal = calendar(data)) {
  const { totals: t, agents, projects, activities, longest_session: session } = data
  const part = (kind) => activities.find((a) => a.kind === kind)?.percent ?? 0
  const cast = agents.filter((a) => a.percent >= 5).length
  const list = [
    ['night', 'After dark', cal?.dark != null ? `${cal.dark}%` : '', (cal?.dark ?? 0) / 40],
    ['early', 'Before nine', cal?.early != null ? `${cal.early}%` : '', (cal?.early ?? 0) / 14],
    ['office', 'Nine to six', cal?.office != null ? `${cal.office}%` : '', (cal?.office ?? 0) / 62],
    ['weekend', 'On weekends', cal ? `${cal.weekend}%` : '', (cal?.weekend ?? 0) / 27],
    ['marathon', 'Longest session', session ? duration(session.minutes) : '', (session?.minutes ?? 0) / 720],
    ['conductor', 'Helpers', num(t.subagents), t.sessions ? t.subagents / t.sessions / 0.6 : 0],
    ['juggler', 'Projects', num(t.projects), t.projects / 12 * (projects[0]?.percent > 40 ? 0.5 : 1)],
    ['loyal', 'Top project', projects[0] ? `${Math.round(projects[0].percent)}%` : '', t.projects > 1 ? (projects[0]?.percent ?? 0) / 62 : 0],
    ['house', 'Agent types', num(cast), cast / 4],
    ['library', 'Reading', `${Math.round(part('reading'))}%`, part('reading') / 38],
    ['lab', 'Testing', `${Math.round(part('testing'))}%`, part('testing') / 25],
  ].filter(([, , value]) => value).sort((a, b) => b[3] - a[3])
  const id = list[0]?.[3] >= 1 ? list[0][0] : 'round'
  return { id, ...KINDS[id], traits: list.slice(0, 3).map(([, label, value, k]) => [label, value, Math.min(1, k / 1.4)]) }
}

// ---------------------------------------------------------------- facts

/**
 * The facts of a year. `cards`: a card's id → sentences the cast says beside it; `tell(id)`: what a tap on a part of a
 * picture answers, in a few short lines ('agents/0' the first agent, 'days/246' a day, 'beat/7' a month…); `ask`: a card's
 * id → the question asked before it (`{ ask, options, right, answer }`), where one answer alone is right.
 */
export function recapFacts(data, { names = {}, work = {} } = {}) {
  const { year, totals: t, agents, projects, teams, activities, monthly, longest_prompt: prompt, longest_session: session } = data
  const cal = calendar(data), kind = officeKind(data, cal), name = (id) => names[id] || id
  const hours = t.agent_minutes / 60, top = agents[0], first = projects[0], crew = teams[0]
  const when = (ok, words) => (ok ? [words] : []), called = (a) => (a ? work[a.kind] || a.kind : '')
  const known = monthly.filter(Boolean), high = Math.max(...monthly), low = Math.min(...known), best = monthly.indexOf(high), least = monthly.indexOf(low)
  // the busiest day, for a year read since it tells who was in
  const day = data.busiest_day?.agents?.length && data.busiest_day.hours ? data.busiest_day : null, open = day?.hours.findIndex((h) => h.minutes) ?? -1, shut = day?.hours.findLastIndex((h) => h.minutes) ?? -1
  const rush = day ? day.hours.reduce((a, h, i, all) => (h.minutes > all[a].minutes ? i : a), 0) : 0, usual = t.agent_minutes / Math.max(1, t.active_days)
  const nonstop = (m) => (m >= 2880 ? `${few(m / 1440)} days` : `${few(m / 60)} hours`)

  const cards = {
    cover: [
      ...when(t.agent_minutes >= 2880, `That is ${nonstop(t.agent_minutes)} without a break.`),
      ...when(hours >= 80, `Or ${num(hours / 40)} full-time weeks.`),
      ...when(t.active_days > 1 && t.agent_minutes, `A day at work: ${duration(t.agent_minutes / Math.max(1, t.active_days))} of agent time.`),
    ],
    agents: [
      // with nobody else about, that would be the cover's fact again
      ...when(agents.length > 1 && top?.minutes >= 2880, `${name(top?.agent)} alone: ${nonstop(top?.minutes)} without a break.`),
      ...when(top?.sessions && top.subagents >= 2 * top.sessions, `${name(top?.agent)} brings ${num((top?.subagents ?? 0) / Math.max(1, top?.sessions ?? 0))} helpers to a session.`),
      ...when(agents.length > 2, `${name(top?.agent)} and ${name(agents[1]?.agent)}: ${Math.round((top?.percent ?? 0) + (agents[1]?.percent ?? 0))}% of the year.`),
      ...when(top?.sessions > 1, `${name(top?.agent)} clocked in for ${num(top?.sessions)} sessions.`),
    ],
    projects: [
      ...when(first?.minutes >= 4800, `${first?.name.length > 20 ? 'The top project' : first?.name}: ${num((first?.minutes ?? 0) / 2400)} full-time weeks.`),
      ...when(projects.length > 2, `The top two took ${Math.round((first?.percent ?? 0) + (projects[1]?.percent ?? 0))}% of the time.`),
    ],
    teams: [
      ...when(crew?.overlap_days > 1, `${num(crew?.overlap_days)} days with two or more on it.`),
      ...when(t.subagents > 1, `${num(t.subagents)} helpers pitched in this year.`),
    ],
    genres: [
      ...when(activities.length > 2, `${cap(called(activities[0]))} and ${called(activities[1])}: ${Math.round((activities[0]?.percent ?? 0) + (activities[1]?.percent ?? 0))}% of the calls.`),
      ...when(t.prompts && t.tool_calls >= 1.5 * t.prompts, `You ask once, they act ${few(t.tool_calls / t.prompts)} times.`),
      ...when(t.agent_minutes >= t.tool_calls && t.tool_calls, `One tool call every ${few(t.agent_minutes / t.tool_calls)} minutes.`),
      ...when(t.agent_minutes && t.agent_minutes < t.tool_calls, `${few(t.tool_calls / t.agent_minutes)} tool calls a minute.`),
    ],
    prompt: prompt ? [
      ...when(prompt.chars >= 560, `As long as ${few(prompt.chars / 280)} posts of 280 characters.`),
      ...when(prompt.chars >= 1200, `Typed on one line: ${few(prompt.chars * 0.00254)} meters.`),
      ...when(prompt.chars >= 3600, `About ${num(prompt.chars / 1800)} typed pages.`),
    ] : [],
    solo: session ? [
      ...when(session.minutes >= 240, `That is ${few(session.minutes / 120)} two-hour movies in a row.`),
      ...when(session.minutes >= 600, `${few(session.minutes / 480)} working days in one go.`),
    ] : [],
    busiest: day ? [
      ...when(day.minutes > 1440, `${few(day.minutes / 60)} hours of work in a day of 24.`),
      ...when(t.active_days > 6 && day.minutes >= 1.5 * usual, `${few(day.minutes / usual)} times a usual day.`),
      ...when(day.hours[rush].minutes >= 90, `At ${hour(rush)}, ${duration(day.hours[rush].minutes)} of work fit in one hour.`),
      ...when(open >= 0 && shut - open > 2 && shut - open < 23, `First one in at ${hour(open)}, last one out by ${hour((shut + 1) % 24)}.`),
    ] : [],
    days: cal ? [
      ...when(t.active_days > 6, `${DAYS[cal.best]}s were the busiest: ${pct(cal.week[cal.best], cal.all)}%.`),
      ...when(cal.rest.days > 1, `The longest break: ${cal.rest.days} days, from ${MONTHS[dayOf(year, cal.rest.from).getUTCMonth()]} ${dayOf(year, cal.rest.from).getUTCDate()}.`),
      ...when(t.active_days > 6, cal.weekend ? `Weekends made ${cal.weekend}% of it.` : 'Not one weekend. Well done.'),
    ] : [],
    beat: [
      ...when(known.length > 2 && high > low, `${MONTHS[best]} beat ${MONTHS[least]} ${few(high / low)} to 1.`),
      ...when(data.longest_streak >= 14, `${data.longest_streak} days in a row: ${few(data.longest_streak / 7)} weeks.`),
    ],
    type: [
      ...when(cal?.dark >= 10, `${cal?.dark}% was done from 8 pm to 6 am.`),
      ...when(data.busiest_hour, `Rush hour here is ${hour(data.busiest_hour?.hour ?? 0)}.`),
    ],
    credits: [
      ...when(t.commits > t.active_days && t.active_days, `A day at work: ${few(t.commits / t.active_days)} commits.`),
      ...when(t.files_edited > t.active_days && t.active_days, `A day at work: ${few(t.files_edited / t.active_days)} files edited.`),
      ...when(t.sessions > t.active_days && t.active_days, `A day at work: ${few(t.sessions / t.active_days)} sessions.`),
    ],
  }

  function tell(id) {
    const [card, at] = id.split('/'), i = Number(at)
    if (card === 'agents' && agents[i]) return [name(agents[i].agent), count(agents[i].sessions, 'session'), count(agents[i].subagents, 'helper')]
    if ((card === 'projects' || card === 'teams') && data[card][i]) {
      const p = data[card][i]
      return card === 'projects' ? [p.name, count(p.sessions, 'session'), count(p.subagents, 'helper')] : [p.name, p.agents.map(name).join(' + '), count(p.subagents, 'helper')]
    }
    if (card === 'band' && crew?.agents[i]) return [name(crew.agents[i]), 'on the solo!']
    if (card === 'genres' && activities[i]) return [genreOf(activities[i].kind)[0], `${cap(called(activities[i]))}: ${count(activities[i].calls, 'call')}`]
    if (card === 'desk' && day?.desks?.[i]) return [name(day.desks[i].agent), day.desks[i].project, duration(day.desks[i].minutes)]
    if (card === 'crowd' && day?.subagents) return [count(day.subagents, 'helper'), day.agents.filter((a) => a.subagents).slice(0, 3).map((a) => `${name(a.agent)} ${num(a.subagents)}`).join(' · ')]
    if (card === 'beat' && i in monthly) return [MONTHS[i], monthly[i] ? duration(monthly[i]) : 'Nobody came in', ...(monthly[i] ? [`${pct(monthly[i], sum(monthly))}% of the year`] : [])]
    if (card === 'paper' && prompt) return [count(prompt.chars, 'character'), `sent to ${name(prompt.agent)}`]
    if (card === 'cat') return ['Prrr', 'It stayed all night.']
    if (card === 'days' && data.daily && i in data.daily) return [dayName(year, i), data.daily[i] === null ? 'Lights out' : data.daily[i] ? duration(data.daily[i]) : 'Somebody came in']
    if (card === 'hours' && data.hours && i in data.hours) return [hour(i), duration(data.hours[i])]
    return []
  }

  // ---- questions

  const draw = (seed) => Math.imul(seed, 2654435761) >>> 0
  // Two figures nobody could take for the right one, said as exactly as it is: now either side of it, now both over or
  // both under it, so that neither its zeros nor its place among the three gives it away.
  function decoys(n, seed, step = 0) {
    let grain = step || 1
    if (!step) while (n >= grain * 100 && n % (grain * 10) === 0) grain *= 10
    const near = (pair) => pair.map((k) => Math.max(grain, Math.round(n * k / grain) * grain)), two = near([[0.38, 2.4], [1.7, 3.1], [0.3, 0.62]][draw(seed) % 3])
    return new Set([n, ...two]).size === 3 ? two : near([1.7, 3.1])
  }
  const shuffle = (list, seed) => list.map((v, i) => [draw(seed + i * 7 + 3), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v)
  const figure = (ask, n, say, seed, step) => { const [a, b] = decoys(n, seed, step); const all = shuffle([n, a, b], seed); return { ask, options: all.map((v) => ({ text: say(v) })), right: all.indexOf(n), answer: say(n) } }
  const pick = (ask, options, right) => ({ ask, options, right, answer: options[right].text }), ask = {}
  // Two of them are enough: who did the most of it (which agent or, with one alone, on which project), and how big the
  // biggest day was. A tie, or a day too short to be told from two others, is not asked about.
  if (agents.length > 1 && top.minutes > agents[1].minutes) { const list = shuffle(agents.slice(0, 4), year + 1); ask.agents = pick('Who worked the most?', list.map((a) => ({ text: name(a.agent), agent: a.agent })), list.indexOf(top)) }
  else if (projects.length > 1 && first.minutes > projects[1].minutes) { const list = shuffle(projects.slice(0, 4), year + 2); ask.projects = pick('Which project got the most time?', list.map((p) => ({ text: p.name })), list.indexOf(first)) }
  if (day && day.minutes >= 120) ask.busiest = figure('How much agent time fit in your busiest day?', day.minutes, duration, year + 8)

  return { cards, tell, ask, kind, calendar: cal }
}
function cap(words) { return words.charAt(0).toUpperCase() + words.slice(1) }
