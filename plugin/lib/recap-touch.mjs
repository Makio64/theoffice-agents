// PURE: a card under a reader's hand. As a scene paints, it notes which of its parts can be touched (`state.spots`), and the
// player (lib/recap-player.mjs) looks a pointer up in them; what has been done to it since stands in `state.play`, so a
// frame is still only its second and its state, and paints the same in a browser and in a test.

/** What a card starts from: nobody near, nothing touched (`used`, once anything has been). */
export const untouched = () => ({ at: null, over: null, held: null, taps: [], slid: {}, used: false })

/**
 * A part that can be touched, painted last on top: its name and its box. `drag`: it follows a pointer that keeps it down,
 * its way added up in `slid` within `min` and `max` ([x, y]), and goes `home` when let go; `slide`: a pointer reads it as
 * it passes over, down or not.
 */
export function spot(state, id, x, y, w, h, o = null) { state.spots?.push({ id, x, y, w, h, ...o }) }
/** The part at a point, or null. */
export const spotAt = (spots, x, y) => spots.findLast((s) => x >= s.x && y >= s.y && x < s.x + s.w && y < s.y + s.h) ?? null

/** The last tap on a part, `{ id, x, y, t, n }`, `n` how many it has had. */
export const tapOn = (state, id) => state.play?.taps.findLast((tap) => tap.id === id) ?? null
/** Seconds since a part was last tapped; Infinity: never, or so long ago that a picture which keeps still shows none of it. */
export const since = (state, t, id) => { const tap = state.still ? null : tapOn(state, id); return tap ? Math.max(0, t - tap.t) : Infinity }
/** Whether a part was tapped an odd number of times: a switch. */
export const flipped = (state, id) => (tapOn(state, id)?.n ?? 0) % 2 === 1
export const over = (state, id) => state.play?.over === id
export const held = (state, id) => state.play?.held === id
const NOWHERE = { x: 0, y: 0 }
/** How far a part has been dragged. */
export const slid = (state, id) => state.play?.slid[id] ?? NOWHERE

/** A tap on a part, at second `t` of its scene. A part keeps its last tap, which counts them, and those still to be seen. */
export function press(play, { id }, x, y, t) {
  const n = (play.taps.findLast((tap) => tap.id === id)?.n ?? 0) + 1
  play.taps = [...play.taps.filter((tap) => tap.id !== id || t - tap.t < 2.5), { id, x, y, t, n }]
  play.used = true
}
/** What was pulled aside goes back to its place, `dt` seconds of the way; true while something still moves. */
export function settle(play, spots, dt) {
  let moving = false
  for (const id of Object.keys(play.slid)) {
    if (play.held === id || !spots.find((s) => s.id === id)?.home) continue
    const at = play.slid[id], k = Math.exp(-dt * 5), x = at.x * k, y = at.y * k
    if (Math.abs(x) + Math.abs(y) < 0.4) delete play.slid[id]
    else { play.slid[id] = { x, y }; moving = true }
  }
  return moving
}
