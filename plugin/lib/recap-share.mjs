// PURE: a card of the Agent Recap, or its whole year, as it goes out of the building: the words of a post about it, the year without its
// projects' names, and the frame around the picture that says where it comes from. Nothing here sends anything: the player
// (lib/recap-player.mjs) shows the reader all of it first, and each way out is a key they press.
import { H, Sheet, W } from './recap-stage.mjs'
import { INKS, mini, plate } from './recap-set.mjs'
import { widthOf } from './recap-type.mjs'

/** Where a shared card leads. */
export const SITE = 'https://theoffice.makio.io'
/** A shared picture in the art's own pixels, and where its card stands in it. */
export const PICTURE = { w: 264, h: 330, x: 12, y: 10 }
/** The cards with a project's name in the picture. */
export const NAMED = new Set(['projects', 'teams', 'solo'])

/** The year with its projects numbered, the biggest first, wherever one is named. */
export function unnamed(data) {
  const known = new Map(), called = (name) => { if (!known.has(name)) known.set(name, `Project ${known.size + 1}`); return known.get(name) }
  const all = (list) => list?.map((p) => ({ ...p, name: called(p.name) }))
  const { projects, teams, longest_session: session, busiest_day: day } = data
  return {
    ...data, projects: all(projects), teams: all(teams),
    longest_session: session && { ...session, project: called(session.project) },
    busiest_day: day && { ...day, projects: all(day.projects), desks: day.desks?.map((d) => ({ ...d, project: called(d.project) })) },
  }
}

/** A post about a card of recapTracks(), from its own figures and what the cast says beside it (recapFacts()); it names no project. */
export function postOf(item, data, facts) {
  // a sample year is nobody's: its post is about the recap
  if (data.sample) return `The Office turns your coding agents’ year into twelve pixel-art cards.\n\n${SITE}`
  const { year, totals: t, longest_streak: streak } = data, { lead, caption, rows } = item, [fact] = facts.cards[item.id] ?? []
  const num = (n) => n.toLocaleString('en-US')
  const work = [t.prompts && `${num(t.prompts)} prompts`, t.commits && `${num(t.commits)} commits`].filter(Boolean).join(', ')
  const says = {
    cover: () => [t.agent_minutes ? `My coding agents worked ${lead} minutes in ${year}.` : `My coding agents ran ${lead} sessions in ${year}.`, fact],
    agents: () => [`${lead} did ${rows[0][1]} of my agents’ work in ${year}.`, rows[1] && `${rows[1][0]} came second with ${rows[1][1]}.`],
    projects: () => [`My coding agents worked on ${lead} in ${year}.`, rows[1] && `The biggest took ${rows[0][2]} of their time.`],
    teams: () => [`${lead} of coding agents worked on my projects in ${year}.`, t.subagents > 1 && `${num(t.subagents)} helpers pitched in.`],
    genres: () => [`My agents’ top genre of ${year}: ${lead}.`, `${caption}.`],
    prompt: () => [`My longest prompt of ${year}: ${lead} characters.`, fact],
    solo: () => [`My agents’ longest session of ${year}: ${lead}.`, fact],
    // its first fact says the hours again when they are more than a day has
    busiest: () => [`My agents’ busiest day of ${year}: ${lead} of work.`, data.busiest_day.minutes > 1440 ? facts.cards.busiest[1] : fact],
    days: () => [`My coding agents were at work on ${lead} of ${year}.`, streak > 1 && `Longest streak: ${num(streak)} days.`],
    beat: () => [`${lead} was my agents’ busiest month of ${year}.`, fact],
    type: () => [`My office type for ${year}: ${lead}.`, caption],
    credits: () => [`That’s a wrap on ${year}: ${lead} of work by my coding agents.`, work && `${work}.`],
  }
  return `${[...says[item.id](), data.partial === true && 'Still counting.', 'What does your year look like?'].filter(Boolean).join(' ')}\n\n${SITE}`
}

/** A post about the whole year, beside its film (lib/recap-year.mjs): what its cards lead with; it names no project. */
export function postOfYear(data, tracks) {
  if (data.sample) return `The Office turns your coding agents’ year into a pixel-art film.\n\n${SITE}`
  const { year, totals: t } = data, of = (id) => tracks.find((item) => item.id === id), [cover, agents, beat, type] = ['cover', 'agents', 'beat', 'type'].map(of)
  const says = [
    t.agent_minutes ? `My coding agents worked ${cover.lead} minutes in ${year}.` : `My coding agents ran ${cover.lead} sessions in ${year}.`,
    agents?.rows.length > 1 && `${agents.lead} did ${agents.rows[0][1]} of it.`,
    beat && `Busiest month: ${beat.lead}.`, type && `Office type: ${type.lead}.`, data.partial === true && 'Still counting.', 'What does your year look like?',
  ]
  return `${says.filter(Boolean).join(' ')}\n\n${SITE}`
}

/** Where a post can be started, the reader's own words and hand to finish it. */
export const POSTS = {
  X: (words) => `https://x.com/intent/post?text=${encodeURIComponent(words)}`,
  LinkedIn: (words) => `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(words)}`,
}

/**
 * A shared picture, 4:5 as a feed shows it whole: the card in one of the office's own window frames, and on the sill the
 * office's address in lights, two of the year's crew beside it.
 */
export function framed(art, crew = []) {
  const { w, h, x, y } = PICTURE, g = new Sheet(w, h), sill = y + H
  g.rect(0, 0, w, h, '#17120f')
  for (const l of [0, w - x]) for (let j = 0; j < sill; j += 12) {
    g.rect(l, j, x, 6, INKS.stone); g.rect(l, j, x, 1, INKS.stoneHi); g.rect(l, j + 5, x, 1, INKS.stoneLo); g.rect(l, j + 6, x, 6, '#5a4334')
  }
  g.rect(0, 0, w, y, INKS.stone); g.rect(0, 0, w, 1, INKS.stoneHi); g.rect(0, y - 3, w, 1, INKS.stoneLo)
  for (let i = 5; i < w; i += 24) g.rect(i, 1, 1, y - 4, INKS.stoneLo)
  g.rect(x - 1, y - 2, W + 2, H + 2, '#0c0812')
  g.put2(art, x, y)
  g.rect(0, sill, w, h - sill, '#17120f'); g.rect(0, sill, w, 1, INKS.stoneHi); g.rect(0, sill + 1, w, 1, INKS.stoneLo)
  const words = SITE.replace('https://', ''), wide = widthOf('strong', words) + 18, left = Math.round((w - wide) / 2)
  plate(g, left, sill + 3, wide, h - sill - 5)
  g.say(words, w / 2, sill + 7, { face: 'strong', align: 'center', c: '#ffcf2e' })
  mini(g, crew[0], left - 24, h - 9)
  mini(g, crew[1] ?? crew[0], left + wide + 12, h - 9)
  return g
}
