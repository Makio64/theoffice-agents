// The sky's show: pixel rockets on a canvas of the page's own art pixels (2 CSS px), behind the city. Every third shell opens
// as one of the cast. By day, only the confetti falls.
import { CAST } from './data.js'

const INKS = [['#fff8dc', '#ffce62', '#c4762f'], ['#ffffff', '#ff8c9f', '#a13b6b'], ['#ffffff', '#90dcff', '#3a66b8'], ['#fff0ff', '#d690ff', '#6b3fa8'], ['#f4fff0', '#88dedc', '#2f7f86']]
const PAPER = ['#ffce62', '#e395fa', '#88dedc', '#ff8c9f']
const rng = (s) => () => ((s = Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5 | 0) >>> 0) / 4294967296

export function mountFireworks(sky) {
  const canvas = document.createElement('canvas'), c = canvas.getContext('2d'), rand = rng(2027)
  canvas.className = 'fireworks'
  canvas.setAttribute('aria-hidden', 'true')
  sky.after(canvas) // a layer of its own: the sky draws itself again when its scenery arrives
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  let W, H, shells = [], paper = [], n = 0, wait = 0.2, grand = 0, last = 0

  function size() {
    W = canvas.width = Math.ceil(innerWidth / 2); H = canvas.height = Math.ceil(innerHeight / 2)
    paper = Array.from({ length: Math.min(70, Math.round(W / 9)) }, () => ({ x: rand() * W, y: rand() * H, v: 7 + rand() * 9, s: rand() * 6, ink: PAPER[Math.floor(rand() * 4)] }))
    if (still.matches) picture()
  }
  // where a shell may open: beside the building where there is room, else over it
  function spot() {
    const half = Math.min(544, innerWidth / 2 - 16) / 2, side = W / 2 - half, left = n % 2 === 0
    // over the roof while it is in sight: the whole sky is free
    if (scrollY < 160) { const x = (left ? 0.04 : 0.6) * W + rand() * W * 0.36; return [x, 30 + rand() * (W > 560 ? 86 : 60)] }
    if (side > 60) return [left ? 20 + rand() * (side - 30) : W - 20 - rand() * (side - 30), 34 + rand() * H * 0.4]
    return [rand() * W, 26 + rand() * Math.min(110, H * 0.3)]
  }
  function shell([x, y] = spot(), t = 0) {
    const cast = n++ % 3 === 1 ? CAST[Math.floor(n / 3) % CAST.length] : null, inks = INKS[Math.floor(rand() * INKS.length)], bits = []
    if (cast) {
      const k = 3
      cast.sprite.forEach((row, j) => [...row].forEach((ch, i) => {
        const eye = cast.eyes.includes(ch), ink = eye ? '#ffffff' : cast.legend[ch]
        if (ink) bits.push({ dx: (i - row.length / 2) * k, dy: (j - cast.sprite.length / 2) * k, ink, d: rand() })
      }))
    } else {
      const rays = 22, big = 30 + rand() * 24
      for (let ring = 1; ring <= 3; ring++) for (let i = 0; i < rays; i++) { const a = (i + (ring % 2) / 2) / rays * Math.PI * 2, r = big * ring / 3; bits.push({ dx: Math.cos(a) * r, dy: Math.sin(a) * r, ring, d: rand() }) }
    }
    shells.push({ x: Math.round(x), y: Math.round(y), t, inks, cast, bits, rise: 0.9, sway: rand() * 6 - 3 })
  }
  const dot = (x, y, ink, a = 1, s = 1) => { c.globalAlpha = a; c.fillStyle = ink; c.fillRect(Math.round(x), Math.round(y), s, s) }
  function paint(s) {
    const t = s.t - s.rise
    if (t < 0) {
      const k = 1 - (-t / s.rise) ** 2, y = H * 0.92 + (s.y - H * 0.92) * k
      for (let i = 0; i < 9; i++) dot(s.x + Math.sin((k * 9 + i) * 0.7) * (i > 2 ? 1 : 0), y + i * 3, i < 2 ? '#fff8dc' : i < 5 ? '#ffce62' : '#a35a2f', 1 - i / 10, i < 2 ? 2 : 1)
      return
    }
    const life = s.cast ? 3.4 : 2.4, open = 1 - (1 - Math.min(1, t / 0.55)) ** 3, age = t / life
    if (t < 0.12) { const r = 7; c.globalAlpha = 0.9; c.fillStyle = '#fffbe8'; c.fillRect(s.x - r, s.y - 2, r * 2, 4); c.fillRect(s.x - 2, s.y - r, 4, r * 2); c.fillRect(s.x - 5, s.y - 5, 10, 10) }
    for (const b of s.bits) {
      const hold = s.cast ? 1.9 : 0.9, fall = Math.max(0, t - hold), gone = (t - hold - b.d * 0.7) / (life - hold - 0.5)
      if (gone > 1) continue
      const x = s.x + b.dx * open, y = s.y + b.dy * open + fall * fall * (s.cast ? 14 : 11)
      const blink = gone > 0 && Math.floor(t * 12 + b.d * 9) % 3 === 0
      if (blink) continue
      if (s.cast) { dot(x, y, b.ink, gone > 0 ? 1 - gone * 0.7 : 1, 2) }
      else {
        const ink = s.inks[Math.min(2, Math.floor(age * 2.6 + (3 - b.ring) * 0.35))]
        dot(x, y, ink, gone > 0 ? 1 - gone * 0.6 : 1, b.ring === 3 && age < 0.5 ? 2 : 1)
        if (b.ring === 3 && t < 1.1) { dot(s.x + b.dx * open * 0.9, s.y + b.dy * open * 0.9 + fall * fall * 11, s.inks[1], 0.6); dot(s.x + b.dx * open * 0.8, s.y + b.dy * open * 0.8, s.inks[2], 0.5) }
      }
    }
  }
  function draw() {
    c.clearRect(0, 0, W, H)
    const night = document.documentElement.dataset.sky !== 'day'
    if (night) shells.forEach(paint)
    for (const p of paper) { const side = Math.floor(p.s * 2) % 2; dot(p.x + Math.round(Math.sin(p.s) * 3), p.y, p.ink, 0.85); if (side) dot(p.x + Math.round(Math.sin(p.s) * 3) + 1, p.y, p.ink, 0.85) }
    c.globalAlpha = 1
  }
  // with no motion: one picture, four shells at their height
  function picture() {
    shells = []; n = 0
    const w = W > 560
    for (const [x, y] of w ? [[W * 0.11, 64], [W * 0.92, 84], [W * 0.28, 48], [W * 0.71, 60]] : [[W * 0.16, 40], [W * 0.84, 58]]) shell([x, y], 1.9)
    draw()
  }
  let frameId = 0
  function tick(now) {
    frameId = requestAnimationFrame(tick)
    if (still.matches || document.hidden || now - last < 40) return
    const dt = Math.min(0.1, (now - last) / 1000 || 0)
    last = now
    wait -= dt; grand = Math.max(0, grand - dt)
    if (wait <= 0 && document.documentElement.dataset.sky !== 'day') { shell(); if (grand) { shell(); shell() } wait = grand ? 0.16 : 0.5 + rand() * 0.7 }
    for (const s of shells) s.t += dt
    shells = shells.filter((s) => s.t - s.rise < (s.cast ? 3.4 : 2.4))
    for (const p of paper) { p.y += p.v * dt * (grand ? 2.4 : 1); p.s += dt * 2; if (p.y > H) { p.y = -3; p.x = rand() * W } }
    draw()
  }
  addEventListener('resize', size, { passive: true })
  still.addEventListener('change', size)
  size()
  // open on a sky already lit
  if (!still.matches) { const wide = W > 560; for (const [x, y, t] of wide ? [[W * 0.13, 70, 1.5], [W * 0.9, 96, 1.7], [W * 0.29, 48, 1.75], [W * 0.7, 60, 1.35]] : [[W * 0.18, 40, 1.7], [W * 0.82, 62, 1.9]]) shell([x, y], t) }
  frameId = requestAnimationFrame(tick)
  return {
    finale() { grand = 6; wait = 0; if (still.matches) picture() },
    destroy() { cancelAnimationFrame(frameId); removeEventListener('resize', size); still.removeEventListener('change', size); canvas.remove() },
  }
}
