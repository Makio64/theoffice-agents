// Your Agent Recap in the pane, as a surface module: the desktop app draws it in a `Client` region under its row of keys
// (hooks/register.tsx), from the year the hooks module hands it. What it shows is lib/recap-pane.mjs's; here are its
// clock, its pointer, its keys and its two pictures. The app puts a new image element in for each new source, which may
// show nothing until it is read. So two lie one on the other and take turns: one is seen while the next is read out of
// sight, and a tick only brings that one up. A tick is then a picture, and never an empty one. The pointer plays with a
// card as in the browser; the arrows beside it, the lamps under it and the arrow keys turn the cards: that is posted
// (`{ step }`, `{ card }`), and the hooks module counts. No `$` here.
import type { ClientModule, ClientPointerEvent, RenderElement } from 'claude-code'

import type { RecapPaneProps } from '../lib/recap-pane.mjs'
import { recapHeight, recapPane } from '../lib/recap-pane.mjs'

const TICK_MS = 16 // the app's shortest: 60 pictures a second
const CELL_PX = 8.75 // a cell of the desktop's, about
// What a module draws is 100,000 characters at most. Two rich pictures stay well under it; if they ever do not, one is drawn
const MOST = 96_000
const BARE = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'

/** How many pictures it has been asked to put up; the recap itself is kept beside it, one on screen at a time. */
type Shown = { n: number }
let recap: ReturnType<typeof recapPane> | null = null
let deafen: (() => void) | null = null
let isDrawn = false // the last picture asked for has been drawn: a busy app may tick twice before it draws

const Recap: ClientModule<RecapPaneProps, Shown> = (props, surface) => {
  const { Box } = surface.elements
  const isFirst = surface.state === undefined
  if (isFirst || !recap) recap = recapPane()
  const shown = recap
  shown.follow(props, Date.now())
  const redraw = () => surface.setState({ n: (surface.state?.n ?? 0) + 1 })

  // A press on the recap gives it the keyboard, and the app then hands it every key: those it has no use for are posted
  // (`{ key }`) for the pane's hotkeys to go on working. One held with Ctrl or Cmd is the app's: it stops listening, so
  // that the next goes there, until the pointer comes back.
  const listen = () => {
    deafen ??= surface.onKey((e) => {
      if (e.ctrl || e.meta) { deafen?.(); deafen = null; return redraw() }
      const asked = shown.key(e.key, Date.now())
      if (asked) surface.post(asked)
    })
  }
  if (isFirst) {
    deafen = null
    listen()
    shown.tick(Date.now())
    surface.setState({ n: 0 })
    // pictures are painted on the clock alone, never by a redraw, so they take turns whatever redraws
    surface.every(TICK_MS, () => { if (isDrawn && shown.tick(Date.now())) { isDrawn = false; redraw() } })
  }
  isDrawn = true

  // where the pointer is in the region, as shares of it from its middle (the cells it is told in, as hooks/period.tsx)
  const at = (e: ClientPointerEvent): [number, number] => [
    (e.fine ? e.fine.x / Math.max(1, surface.columns) : (e.x + 0.5) / (surface.columns + 0.5)) - 0.5,
    (e.fine ? e.fine.y / Math.max(1, surface.rows) : (e.y + 0.5) / (surface.rows + 0.5)) - 0.5,
  ]
  surface.onPointer(e => {
    if (!deafen) { listen(); redraw() }
    if (e.type === 'up') shown.release()
    const wide = Math.min(props.width, surface.columns * CELL_PX)
    const asked = shown.point(e.type === 'leave' ? null : at(e), wide, Date.now(), e.type === 'down' && e.button === 'left')
    if (asked) surface.post(asked)
  })

  // the surface's own Svg, which its element table for a module does not list: the desktop draws it all the same. A
  // picture's words stay with its source, for the app keeps an image only while both are the same
  const size = { width: props.width, height: recapHeight(props.width, props.room) }
  const [one, other] = shown.pictures
  const isOver = shown.shown === 1, isBoth = one.source.length + other.source.length <= MOST
  return (
    <Box position="relative" flexDirection="column">
      {h('Svg', { key: 'one', source: isBoth || !isOver ? one.source : BARE, alt: one.alt, ...size }) as RenderElement}
      <Box key="over" position="absolute" top={0} left={0} width="100%" display={isOver ? 'flex' : 'none'}>
        {h('Svg', { key: 'other', source: isBoth || isOver ? other.source : BARE, alt: '', ...size }) as RenderElement}
      </Box>
    </Box>
  )
}

export default Recap
