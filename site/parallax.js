// Scroll depth for the scenery: one ladder from the farthest layer to the tower, which scrolls at 1 (the page itself).
// The sky's layers drift up a little as you go down the building, the farther the slower. The city stands on the
// street and climbs into the window from its foot, the sky's horizon: the far skyline slowest, from the first scroll,
// the neighbours faster in front of it, all landing on the street as it enters the window. A street layer moving at s of
// the page is (1 - s) of the way to the street above its place, so its foot never rises over the window's foot before
// the street does and no sky shows under it. All movement is on the pixel grid, without scroll easing that would make
// the artwork lag behind the page.
const SKY = { stars: 0.05, orb: 0.08, cloud: 0.15, nearCloud: 0.3 }
const SKYLINE = 0.15
const NEIGHBOURS = 0.7
// The city keeps to the street where the tower leaves it no room either side (the neighbours are not drawn there).
const ROOM = 18

export function startParallax() {
  const main = document.querySelector('main')
  const tower = document.querySelector('.tower')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const layers = [
    ...[...document.querySelectorAll('.stars')].map((el) => ({ el, speed: SKY.stars })),
    ...[...document.querySelectorAll('.moon, .sun')].map((el) => ({ el, speed: SKY.orb })),
    ...[...document.querySelectorAll('.cloud')].map((el) => ({ el, speed: el.classList.contains('near') ? SKY.nearCloud : SKY.cloud })),
  ]
  const neighbours = [...document.querySelectorAll('.nb')]
  const far = document.querySelector('.far')
  // Let the compositor sample the native scroll position. In particular, the
  // skyline must move in the same frame as the street it stands on.
  const timeline = typeof ScrollTimeline === 'function'
    ? new ScrollTimeline({ source: document.scrollingElement, axis: 'block' }) : null
  const animations = []
  let tracks = []
  let frame = 0

  // The fallback draws from the same endpoints, without measuring the page.
  function draw() {
    frame = 0
    const y = Math.max(0, scrollY)
    for (const track of tracks) {
      const { el, from, to, end } = track
      const offset = pixels(from + (to - from) * Math.min(1, y / end))
      if (offset === track.offset) continue
      track.offset = offset
      el.style.translate = `0 ${offset}px`
    }
  }

  function requestDraw() {
    if (!frame && tracks.length) frame = requestAnimationFrame(draw)
  }

  function clear() {
    cancelAnimationFrame(frame)
    frame = 0
    for (const animation of animations) animation.cancel()
    animations.length = 0
    for (const { el } of tracks) el.style.translate = ''
    tracks = []
  }

  const pixels = n => Math.round(n / 2) * 2

  function layout() {
    if (motion.matches) return clear()
    const maxScroll = document.documentElement.scrollHeight - innerHeight
    if (maxScroll <= 0) return clear()
    const streetAt = Math.max(0, main.getBoundingClientRect().bottom + scrollY - innerHeight)
    const strength = innerWidth < 760 ? 0.65 : 1
    const room = !tower || tower.getBoundingClientRect().left >= ROOM
    const travel = (speed, height) => !room || !height ? 0 :
      Math.max(0, Math.min(streetAt * (1 - speed), streetAt - height))
    const neighbourTravel = travel(NEIGHBOURS, Math.max(0, ...neighbours.map(el => el.offsetHeight)))
    const sticky = far?.parentElement && getComputedStyle(far.parentElement).position === 'sticky'
    const skylineTravel = sticky ? -Math.min(48, streetAt * 0.07) : travel(SKYLINE, far?.offsetHeight)

    clear()
    function track(el, from, to, end) {
      if (!el || !end) return
      from = pixels(from)
      to = pixels(to)
      if (from === to) return
      if (!timeline) {
        tracks.push({ el, from, to, end })
        return
      }
      // Keep the original two-pixel grid. The street layers stop travelling
      // when they meet the sidewalk, even if the footer keeps scrolling.
      const keyframes = [
        { translate: `0 ${from}px`, offset: 0, easing: `steps(${Math.abs(to - from) / 2})` },
        { translate: `0 ${to}px`, offset: Math.min(1, end / maxScroll) },
      ]
      if (end < maxScroll) keyframes.push({ translate: `0 ${to}px`, offset: 1 })
      animations.push(el.animate(keyframes, { timeline, fill: 'both' }))
    }

    for (const { el, speed } of layers) track(el, 0, -maxScroll * speed * strength, maxScroll)
    for (const el of neighbours) track(el, -neighbourTravel, 0, streetAt)
    track(far, -skylineTravel, 0, streetAt)
    if (!timeline) draw()
  }

  if (!timeline) addEventListener('scroll', requestDraw, { passive: true })
  addEventListener('resize', layout, { passive: true })
  motion.addEventListener('change', layout)
  const observer = new ResizeObserver(layout)
  for (const el of [main, document.body, ...neighbours]) observer.observe(el)
  layout()
  return () => {
    clear()
    observer.disconnect()
    removeEventListener('resize', layout)
    removeEventListener('scroll', requestDraw)
    motion.removeEventListener('change', layout)
  }
}
