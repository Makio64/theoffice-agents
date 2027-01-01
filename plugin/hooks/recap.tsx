// Your Agent Recap in the pane, as a surface module: the desktop app draws it in a `Client` region under its row of keys
// (hooks/register.tsx), from the year the hooks module hands it. What it shows is lib/recap-pane.mjs's; here are its
// clock, its pointer and its two pictures. The app puts a new image element in for each new source, which may show
// nothing until it is read, so two lie one on the other and change by turns: the one under is always the last one seen.
// The pointer plays with a card as in the browser, and the arrows beside it turn the cards: that is posted (`{ step }`),
// and the hooks module counts. It listens to no key, so the pane's hotkeys go on working. No `$` here.
import type { ClientModule, ClientPointerEvent, RenderElement } from 'claude-code'

import type { RecapPaneProps } from '../lib/recap-pane.mjs'
import { recapHeight, recapPane } from '../lib/recap-pane.mjs'

const TICK_MS = 33 // a picture every two: one tick puts the last one under, the next draws
const CELL_PX = 8.75 // a cell of the desktop's, about
// What a module draws is 100,000 characters at most. Two rich pictures stay under it; if they ever do not, one is drawn
const MOST = 96_000
const BARE = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'

/** How many pictures it has been asked to put up; the recap itself is kept beside it, one on screen at a time. */
type Shown = { n: number }
let recap: ReturnType<typeof recapPane> | null = null

const Recap: ClientModule<RecapPaneProps, Shown> = (props, surface) => {
  const { Box } = surface.elements
  const isFirst = surface.state === undefined
  if (isFirst || !recap) recap = recapPane()
  const shown = recap
  shown.follow(props, Date.now())
  if (isFirst) {
    let n = 0
    shown.tick(Date.now())
    surface.setState({ n })
    // pictures are painted on the clock alone, never by a redraw, so they change by turns whatever redraws
    surface.every(TICK_MS, () => {
      if (n % 2 ? shown.tick(Date.now()) : shown.settle()) surface.setState({ n: ++n })
      else n++
    })
  }

  // where the pointer is in the region, as shares of it from its middle (the cells it is told in, as hooks/period.tsx)
  const at = (e: ClientPointerEvent): [number, number] => [
    (e.fine ? e.fine.x / Math.max(1, surface.columns) : (e.x + 0.5) / (surface.columns + 0.5)) - 0.5,
    (e.fine ? e.fine.y / Math.max(1, surface.rows) : (e.y + 0.5) / (surface.rows + 0.5)) - 0.5,
  ]
  surface.onPointer(e => {
    const wide = Math.min(props.width, surface.columns * CELL_PX)
    const step = shown.point(e.type === 'leave' ? null : at(e), wide, Date.now(), e.type === 'down' && e.button === 'left')
    if (step) surface.post({ step })
  })

  // the surface's own Svg, which its element table for a module does not list: the desktop draws it all the same
  const size = { width: props.width, height: recapHeight(props.width) }
  return (
    <Box position="relative" flexDirection="column">
      {h('Svg', { key: 'under', source: shown.under.length + shown.top.length > MOST ? BARE : shown.under, alt: '', ...size }) as RenderElement}
      <Box position="absolute" top={0} left={0} width="100%">
        {h('Svg', { key: 'top', source: shown.top, alt: shown.alt(), ...size }) as RenderElement}
      </Box>
    </Box>
  )
}

export default Recap
