// PURE: Your Agent Recap as the pane draws it (hooks/recap.tsx): the browser recap's own scenes painted pixel by pixel
// (lib/recap-scenes.mjs), with the lift between two cards, in the window frame a shared picture goes out in; while the
// pane asks how to share, the film that would go out. The pane has no canvas: each picture goes in an SVG as a PNG
// (lib/png.mjs). No DOM, no clock: who draws it says what time it is.
import { base64, png } from './png.mjs'
import { cardFilm, deckOf } from './recap-deck.mjs'
import { SCENES, carried, frame, ride } from './recap-scenes.mjs'
import { dress } from './recap-set.mjs'
import { PICTURE, framed, unnamed } from './recap-share.mjs'
import { Sheet } from './recap-stage.mjs'
import { press, settle, spotAt, untouched } from './recap-touch.mjs'
import { yearFilm } from './recap-year.mjs'

const MOVERS = ['codex', 'claude', 'gemini', 'cursor', 'kimi', 'grok']
const LIFT = 0.95, CARD_FILM = 8
const ARROW = 44 // the room an arrow has beside the picture
const REST = 75_000 // untouched this long, a recap stands still
const SLACK = 1.05 // the app may draw a pane's picture a shade narrower than asked, and as much shorter
const BACK = '#17120f'

/** How large the picture is drawn in a region `width` CSS px wide: by half pixels, the arrows beside it. */
export function recapScale(width) {
  return [2, 1.5, 1.25, 1].find((k) => (PICTURE.w * k + ARROW * 2) * 1.03 <= width) ?? 1
}
/** The region's height for its width, in CSS px. */
export const recapHeight = (width) => Math.ceil((PICTURE.h * recapScale(width) + 16) * SLACK)

/**
 * A painted picture as the SVG the app draws. It has no viewBox: the app makes the image as wide as the pane, a shade
 * under `width`, and what is placed from its middle then keeps its size to the pixel instead of being stretched.
 */
function drawing(sheet, width, arrows, side) {
  const k = recapScale(width), w = PICTURE.w * k, h = PICTURE.h * k
  const keys = arrows.map((dir) => {
    const bars = [0, 1, 2, 3, 4].map((i) => `<rect x="${dir * (i * 3 - 6) - 2}" y="${-14 + i * 3}" width="4" height="${28 - i * 6}"/>`).join('')
    return `<svg x="50%" y="50%" overflow="visible"><g transform="translate(${dir * (w / 2 + ARROW / 2)} 0)" fill="${side === dir ? '#ffcf2e' : '#8d7f6c'}">${bars}</g></svg>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${recapHeight(width)}"><rect width="100%" height="100%" rx="10" fill="${BACK}"/>${keys}` +
    `<svg x="50%" y="50%" overflow="visible"><image x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" style="image-rendering:pixelated" href="data:image/png;base64,${base64(png(sheet.px, sheet.w, sheet.h))}"/></svg></svg>`
}

/**
 * A recap in a pane. `follow(props, now)` tells it what is asked, `tick(now)` paints its next picture when one is due (and
 * says whether it did), `point(...)` what the pointer does. `top` is the picture to draw, `under` the one before it, which
 * `settle()` brings up to it once it has been seen. The props, as the hooks module sends them:
 *   year, index (the card), share ('what' | 'card' | 'year' | null), isNamed, isOver, width,
 *   art ({ atlas, kit } or null), data (the year as read, or null), rev (counts each time it lands), trouble, isEmpty
 */
export function recapPane() {
  const stage = new Sheet(), before = new Sheet(), after = new Sheet()
  let on = { name: 'loading', clock: 0, state: { crew: MOVERS, play: untouched(), spots: [] } }
  let lift = null, deck = null, film = null, asked = null, dressed = false, told = '', due = true, last = 0, touched = 0, idle = 0, side = 0

  const arrows = () => (deck && asked && !asked.share ? [...(on.state.index > 0 ? [-1] : []), ...(on.state.index < deck.tracks.length - 1 ? [1] : [])] : [])

  // no year to tell yet: its boxes are carried in, or the lights are out, or nobody came to work that year
  function wait({ year, trouble, isEmpty }) {
    const name = trouble ? 'outage' : isEmpty ? 'closed' : 'loading', from = on
    const say = name === 'outage' ? trouble : name === 'closed' ? `No local agent activity found for ${year}. Try another year.`
      : [`Reading ${year} on this computer…`, 'Nothing leaves the building.', 'Unpacking the year, box by box…', 'Counting the late nights…', 'Warming up the neon…']
    film = lift = null
    if (on.name === name && on.state.year === year) { on.state = { ...on.state, say }; return }
    const lit = from.name === 'loading' && name !== 'loading' && { movers: MOVERS, clock: from.clock, lit: carried(from.clock), left: from.state }
    on = { name, clock: 0, state: { crew: MOVERS, play: untouched(), spots: [], year, say, who: name === 'closed' ? { id: 'robot', name: 'Night watch' } : null, ...lit } }
  }

  function follow(props, now) {
    if (asked === props) return
    const was = asked
    asked = props
    due = true
    touched = now
    if (props.art && !dressed) { dress(props.art.atlas); dressed = true }
    const key = props.data && props.art ? `${props.year}/${props.rev}` : '', another = was && was.year !== props.year
    if (key !== told || another) { deck = key ? deckOf(props.data, props.art.kit) : null; told = key; film = null }
    if (!deck?.tracks.length) { deck = null; wait(props); return }
    const n = Math.max(0, Math.min(props.index, deck.tracks.length - 1)), { id } = deck.tracks[n], state = { ...deck.state(n), hint: true }
    if (on.name !== id || another) {
      const from = on, dir = typeof from.state.index === 'number' && !another ? Math.sign(n - from.state.index) : 0
      if (dir) before.px.set(stage.px)
      // from the loader's own street, as it stands, the camera goes up to the cover
      const street = id === 'cover' && from.name === 'loading' && { from: 'street', lit: carried(from.clock), clock: from.clock, movers: from.state.crew, left: from.state }
      on = { name: id, clock: 0, state: { ...state, ...street } }
      lift = null
      if (dir) { frame(after, id, 0, on.state); lift = { k: 0, dir: dir < 0 ? 1 : -1, words: `Floor ${n + 1}` } }
    } else if (on.state.data !== deck.data) on.state = { ...state, play: on.state.play, was: on.state.data?.totals, turn: on.clock }
    const wants = props.share === 'year' ? `year/${props.isNamed}` : props.share === 'card' ? `${id}/${props.isNamed}` : null
    if (wants === (film?.wants ?? null)) return
    film = wants === null ? null : props.share === 'year'
      ? { wants, clock: 0, ...yearFilm(props.isNamed ? props.data : unnamed(props.data), props.art.kit, { over: props.isOver }) }
      : { wants, clock: 0, seconds: CARD_FILM, at: cardFilm(deckOf(props.data, props.art.kit, { named: props.isNamed }), id).at }
  }

  function paint() {
    if (film) return film.at(film.clock)
    if (lift) ride(stage, lift.k, before, after, lift.dir, lift.words)
    else frame(stage, on.name, on.clock, on.state)
    return framed(stage, deck?.crew ?? ['claude', 'codex'])
  }
  function advance(dt) {
    if (film) film.clock = (film.clock + dt) % film.seconds
    else if (lift) { if ((lift.k += dt / LIFT) >= 1) lift = null } else { on.clock += dt; settle(on.state.play, on.state.spots, dt) }
  }

  const pane = {
    top: '', under: '', follow,
    /** The next picture, if one is due at `now`: at every call while something is told, every other one while a card lives on, none at rest. */
    tick(now) {
      const busy = film || lift || on.clock < SCENES[on.name].done || now - touched < 2500
      if (!due && (now - touched > REST || (!busy && ++idle % 2))) return false
      advance(last ? Math.min(0.15, Math.max(0, now - last) / 1000) : 0)
      last = now
      due = false
      pane.top = drawing(paint(), asked.width, arrows(), side)
      pane.under ||= pane.top
      return true
    },
    settle() {
      if (pane.under === pane.top) return false
      pane.under = pane.top
      return true
    },
    /**
     * The pointer at `x`, `y`: shares of the region from its middle (-0.5 to 0.5), or nowhere (null). `wide` is the region's
     * width as the app drew it. A press plays with what is under it; on an arrow it hands back the step it asks for, else 0.
     */
    point(at, wide, now, pressed = false) {
      touched = now
      const play = on.state.play
      if (!at) { side = 0; play.over = null; return 0 }
      const k = recapScale(asked.width), x = at[0] * wide / k, y = at[1] * recapHeight(asked.width) * (wide / asked.width) / k, out = Math.abs(x) > PICTURE.w / 2 ? Math.sign(x) : 0
      side = arrows().includes(out) ? out : 0
      if (side && pressed) return side
      if (film || lift || !deck || out) return 0
      const on240 = [x + PICTURE.w / 2 - PICTURE.x, y + PICTURE.h / 2 - PICTURE.y], spot = spotAt(on.state.spots, ...on240)
      play.at = on240
      play.over = spot?.id ?? null
      if (pressed && spot && !spot.slide) press(play, spot, Math.round(on240[0]), Math.round(on240[1]), on.clock)
      return 0
    },
    /** What the picture says, for a reader that cannot see it. */
    alt() {
      const { year, trouble, isEmpty, share } = asked
      if (!deck) return `Your Agent Recap of ${year}: ${trouble ?? (isEmpty ? 'no local agent activity found' : 'reading the year')}`
      if (film) return share === 'year' ? `The film of ${year}, as it is shared` : 'The film of this card, as it is shared'
      const { title, lead, caption, rows } = on.state.track
      return [`Your Agent Recap of ${year}, card ${on.state.index + 1} of ${deck.tracks.length}`, title, lead, caption, ...rows.slice(0, 5).map((row) => row.filter(Boolean).join(' '))].filter(Boolean).join('. ')
    },
  }
  return pane
}
