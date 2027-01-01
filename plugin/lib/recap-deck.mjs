// PURE: a year ready to be told away from the browser's recap (lib/recap-player.mjs): in the pane (hooks/recap.tsx) and
// where a film is made for it (lib/recap-shoot.mjs). No DOM, no clock: who draws it says the second.
import { recapFacts } from './recap-facts.mjs'
import { lookOf } from './recap-poster.mjs'
import { SCENES, frame } from './recap-scenes.mjs'
import { NAMED, framed, unnamed } from './recap-share.mjs'
import { Sheet } from './recap-stage.mjs'
import { untouched } from './recap-touch.mjs'
import { recapTracks } from './recap-tracks.mjs'

/** What is left to say of a year's cards when only their words are needed: each one's id and title, and whether it names a project. */
export const cardsOf = (data, kit) => recapTracks(data, kit).map(({ id, title }) => ({ id, title, named: NAMED.has(id) }))

/**
 * A year (annualRecap()'s) with its cards, its facts and its crew: `state(n)` is what card `n`'s scene is drawn with.
 * `named` false leaves its projects' names out, as a shared picture does unless its reader says otherwise.
 */
export function deckOf(year, kit, { named = true } = {}) {
  const data = named ? year : unnamed(year), tracks = recapTracks(data, kit), facts = tracks.length ? recapFacts(data, kit) : null
  const crew = data.agents?.length ? data.agents.map((a) => a.agent).slice(0, 6) : ['claude']
  const marks = [data.sample ? 'SAMPLE' : '', data.partial === true ? 'PARTIAL' : '', data.year].filter(Boolean).join(' · ')
  return {
    data, tracks, facts, crew, marks,
    state: (n) => ({
      data, tracks, facts, crew, index: n, track: tracks[n], year: data.year, look: lookOf(tracks[n].id, facts), marks,
      play: { ...untouched(), at: null }, spots: [], still: false,
    }),
  }
}

/** One card's film as it is shared: `at(t)` paints its picture at second `t` in the office's window frame, or the card as it ends (null). */
export function cardFilm(deck, id) {
  const n = Math.max(0, deck.tracks.findIndex((track) => track.id === id)), track = deck.tracks[n], state = deck.state(n), art = new Sheet()
  return { index: n, id: track.id, at(t) { frame(art, track.id, t ?? SCENES[track.id].done, state); return framed(art, deck.crew) } }
}
