// PURE: the Agent Recap's cards after the cover (lib/recap-scenes.mjs), one set each on the shared stage: the headliners on
// their towers, the projects a floor each, the band, a prompt down the whole building, the long night's work, the year as
// twelve towers, the credits. `state.track` holds the card's words, `state.data` the year's numbers. The cards with a file
// of their own (lib/recap-arcade.mjs, lib/recap-busiest.mjs) join them here.
import { evenTo, fitTo, widthOf } from './recap-type.mjs'
import { H, W, arcade, clamp, ease, ink, lerp, mix, pixels, rampAt, rnd, span } from './recap-stage.mjs'
import {
  BEAT, DUSK, INKS, NIGHT, PROJECT, S, TOWER, act, agentColor, answer, burst, buzz, clouds, crown, desk, falling, fallingStar, hint, inside, kept, leap, lightWindow, micro,
  mini, note, person, plate, pop, portrait, pulse, roofSign, rooftop, shaft, skyAt, skyline, stars, street, talk, tower, tune,
} from './recap-set.mjs'
import { genres } from './recap-arcade.mjs'
import { busiest } from './recap-busiest.mjs'
import { heading, neonWords, shades } from './recap-titles.mjs'
import { held, over, since, slid, spot } from './recap-touch.mjs'

const CONFETTI = ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0', '#a983f2', '#ff9d4a']

// ---- the headliners: a skyline of its own, a tower an agent as tall as its share, each on its roof

const agents = {
  done: 3.4,
  paint(g, t, state) {
    const { data, track, crew } = state
    const list = data.agents.slice(0, 6), ground = 262
    g.sky(DUSK, 0, 252, 22)
    stars(g, t, { n: 34, h: 70 })
    g.put2(S['sun-low'], 38, 216)
    g.glow(38, 216, 46, '#ffb35c', 0.35, 1, 4)
    clouds(g, t, 'dusk', { y: 84, n: 5, h: 70, speed: 2.4 })
    skyline(g, ground - 8, t, { dusk: true })
    // the lights come up from behind the towers, the widest on the winner
    const show = span(t, 0.8, 1.6)
    // the busiest stands in the middle, the next on its right, then its left…
    const order = []
    list.forEach((_, i) => (i % 2 ? order.push(i) : order.unshift(i)))
    const n = list.length, gap = n > 4 ? 5 : 8, wide = Math.min(48, Math.floor((228 - gap * (n - 1)) / n))
    const left = Math.round(120 - (n * wide + (n - 1) * gap) / 2)
    const most = Math.max(...list.map((a) => a.percent), 1)
    const place = order.map((i, at) => ({ a: list[i], i, x: left + at * (wide + gap) }))
    const top = place.find((p) => p.i === 0)
    for (const [x, s] of [[14, 1], [226, -1], [74, 1], [166, -1]]) {
      g.beam(x, ground, Math.PI - s * (0.2 + 0.26 * Math.sin(t * 0.8 + x)), 340, x % 4 ? '#ff8fc8' : '#8fd8ff', 0.24 * show, 0.07)
    }
    const tops = []
    for (const { a, i, x } of place) {
      const k = ease.out(span(t, 0.35 + i * 0.14, 1.5 + i * 0.14))
      const full = Math.max(4, Math.round(a.percent / most * 130)), h = Math.round(full * k)
      const y = ground - h, c = agentColor(a.agent), hit = since(state, t, `agents/${i}`)
      spire(g, x, y, wide, h, c, t, i, hit)
      tops.push([x, y, a, i, full])
      if (h > 30) figure(g, Math.max(a.minutes ? 1 : 0, Math.round(a.percent * k)), x + wide / 2, y + 9, wide - 3, c)
      spot(state, `agents/${i}`, x - 2, y - 24, wide + 4, ground - y + 36)
    }
    g.rect(0, ground, W, H - ground, '#171126')
    g.rect(0, ground, W, 1, '#6d4a86')
    g.rect(0, ground + 1, W, 2, '#38264e')
    for (const [x, y, a, i, full] of tops) {
      const cx = Math.round(x + wide / 2), up = leap(state, t, `agents/${i}`, 22)
      const win = i === 0
      const p = t < 1.5 + i * 0.14 ? act.stand(t, i) : up ? { arms: ['raise', 'raise'], shut: true, legs: Math.floor(t * 12) % 3, dy: -up } : win ? act.cheer(t, 1) : act.dance(t, i * 5 + 2)
      if (win) g.glow(cx, y - 8, 27, '#fff0b8', 0.26 * show, 1, 5)
      person(g, a.agent, cx - 12, y - 15, p, { ground: true, flip: i % 2 === 0 && !win })
      pop(g, since(state, t, `agents/${i}`), cx, y - 10, [agentColor(a.agent), mix(agentColor(a.agent), '#ffffff', 0.5), '#ffcf2e'], { seed: i })
      if (win) {
        const drop = ease.bounce(span(t, 1.9, 2.7))
        if (t > 1.9) crown(g, cx - 6, y - 22 - (1 - drop) * 90 + (p.dy ?? 0) * (drop >= 1 ? 1 : 0), t)
      }
      const told = span(t, 1.1 + i * 0.1, 1.5 + i * 0.1)
      if (full <= 30) g.say(a.percent < 1 && a.minutes ? '<1%' : `${a.percent}%`, cx, y - 32 - up, { face: 'bold', align: 'center', c: '#ffffff', edge: '#1a1030', a: told })
      g.say(track.rows[i][0], cx, ground + 8, { face: widthOf('strong', track.rows[i][0]) < wide + gap ? 'strong' : 'text', align: 'center', c: mix(agentColor(a.agent), '#ffffff', 0.35), a: told, max: wide + gap - 1 })
      const hours = track.rows[i][2]
      g.say(widthOf('text', hours) < wide + gap ? hours : hours.split(' ')[0], cx, ground + 20, { align: 'center', c: INKS.dim, a: told, max: wide + gap })
    }
    // fans at the foot of the towers
    for (let i = 0; i < 26; i++) {
      const x = 2 + i * 9 + Math.round(rnd(i, 3) * 4), hop = Math.max(0, Math.sin((t * BEAT + rnd(i, 8)) * Math.PI * 2))
      micro(g, crew[i % crew.length], x, ground - 4 - Math.round(hop * 3 * show), { tint: '#120a20', by: 0.45 })
    }
    if (t > 1.9) falling(g, t, { n: 46, y: -6, h: ground + 6, colors: CONFETTI, speed: 34, sway: 7, size: 2, flutter: true, seed: 4, a: Math.min(1, (t - 1.9) * 2) })
    heading(g, t, track, { glass: INKS.cyan, fill: shades(agentColor(top.a.agent)), size: 2 })
    // the winner has something to say, then whoever is next
    const mouth = (i) => { const [x, y, , n] = tops.find((o) => o[3] === i); return [Math.round(x + wide / 2), y - (n ? 17 : 24)] }
    list.forEach((_, i) => answer(g, t, state, `agents/${i}`, ...mouth(i), { join: true }))
    hint(g, t, state, 3.7, `agents/${Math.min(1, n - 1)}`, 'Tap a star')
    talk(g, t, state, state.hint ? 6.9 : 4, (n) => mouth(n % 3 === 1 && list.length > 1 ? 1 : 0))
  },
}
// a share in big figures, its sign small beside them: as big as the tower is wide
function figure(g, n, cx, y, room, c) {
  const o = { fill: ['#ffffff', '#fff6dc', '#ffe9b0'], edge: mix(c, '#0a0618', 0.8), side: mix(c, '#0a0618', 0.6) }
  const sign = arcade('%', { ...o, size: 1 }), of = (size) => arcade(String(n), { ...o, size })
  const face = of(2).wide + sign.wide + 3 <= room ? of(2) : of(1), left = Math.round(cx - (face.wide + sign.wide + 3) / 2)
  g.put2(face, left, y); g.put2(sign, left + face.wide + 3, y)
}
// a tower in an agent's color: lit from the left, its windows on and off with the night
function spire(g, x, y, w, h, c, t, seed, hit = Infinity) {
  if (h <= 0) return
  const dark = mix(c, '#0d0820', 0.5), body = mix(c, '#1a1040', 0.24)
  g.rect(x, y, w, h, body)
  g.rect(x, y, 2, h, mix(c, '#ffffff', 0.25)); g.rect(x + w - 4, y, 4, h, dark)
  g.inside(x, y, w, h, () => {
    for (let wy = 34; wy < h; wy += 9) for (let wx = 5; wx < w - 7; wx += 8) {
      // tapped, a wave of light goes up it
      const on = hit < 1.6 ? (wy / 9 + Math.floor(hit * 14)) % 4 < 2 : rnd(wx + seed * 31, wy + Math.floor(t * 0.5 + rnd(wx, wy) * 3)) < 0.6
      g.rect(x + wx, y + wy, 5, 5, on ? '#ffe9a0' : dark)
      if (on) { g.rect(x + wx, y + wy + 3, 5, 2, '#ffc35c'); g.shine(x + wx - 1, y + wy - 1, 7, 7, '#ffd36b', 0.16) }
    }
  })
  g.rect(x - 2, y, w + 4, 1, mix(c, '#ffffff', 0.6)); g.rect(x - 2, y + 1, w + 4, 2, c); g.rect(x - 1, y + 3, w + 2, 1, dark)
  if (hit < 0.3) g.shine(x, y, w, h, '#ffffff', 0.5 * (1 - hit / 0.3))
}

// ---- on heavy rotation: the tower cut open, a floor a project, papered and lit as far as its share

const projects = {
  done: 3.6,
  paint(g, t, state) {
    const { data, track, crew } = state
    const list = data.projects.slice(0, 6), n = list.length
    const roof = 83, foot = H - 12
    const floor = Math.min(46, Math.floor((foot - roof) / n)), top = foot - floor * n
    g.sky(NIGHT, 0, 300, 18)
    stars(g, t, { n: 50, h: 90, seed: 8 })
    clouds(g, t, 'night', { y: 60, n: 2, h: 20 })
    skyline(g, 290, t, { x: 10 })
    const x = 8, w = 224, wall = 5
    g.rect(x, top, w, foot - top, '#120d16')
    const most = Math.max(...list.map((p) => p.minutes), 1), room = w - 2 * wall, reach = room - 9
    const shares = Math.max(...list.map((_, i) => widthOf('strong', track.rows[i][2]))) + 7
    list.forEach((p, i) => {
      const y = top + i * floor, c = PROJECT[i % PROJECT.length], h = floor - 11
      const k = ease.both(span(t, 0.5 + i * 0.16, 1.9 + i * 0.16))
      const far = Math.max(3, Math.round(p.minutes / most * reach)), lit = Math.round(far * k), stand = y + 11 + h - 2
      const hit = since(state, t, `projects/${i}`), disco = hit < 3
      storey(g, x + wall, y + 11, room, h, c, lit, t, i)
      spot(state, `projects/${i}`, x, y, w, floor)
      // its agents at their desks, as many as the lit part holds, and its busiest painting it as far as it goes
      const seats = Math.floor((far - 40) / 50), who = p.agents?.length ? p.agents : crew
      for (let d = 0; d < seats; d++) {
        if (lit < d * 50 + 46) continue
        desk(g, x + wall + 2 + d * 50, stand - 34, who[(d + 1) % who.length], t, i * 10 + d, ['coding', 'terminal', 'reading', 'testing', 'web', 'design'][(i + d) % 6], h > 33)
      }
      const at = x + wall + lit
      g.inside(x + wall, y + 11, room, h, () => {
        const up = Math.min(h - 17, leap(state, t, `projects/${i}`, 12))
        if (far > 34) person(g, who[0], at - 32, stand - 15 - up, k < 1 ? { ...act.walk(t, i, 10), arms: ['out', 'point'] } : up ? { arms: ['raise', 'raise'], shut: true } : act.dance(t, i * 3 + 2))
        else mini(g, who[0], far > 16 ? at - 14 : at + 5, stand - 6 - (Math.floor(t * (k < 1 ? 9 : 3) + i) % 2) - up)
        // tapped, the floor is a dance floor for a while
        if (disco && k >= 1) party(g, x + wall, y + 11, lit, h, t, hit)
      })
      g.inside(x + wall, y + 11, room, h, () => roller(g, at, y + 13, stand, c, k < 1 ? lit : null))
      // the slab over it, with the project's name, its hours and share
      g.rect(x, y, w, 11, '#2a2028'); g.rect(x, y, w, 1, '#5c4c3b'); g.rect(x, y + 10, w, 1, '#0c0812')
      const told = span(t, 0.7 + i * 0.16, 1 + i * 0.16)
      if (told > 0) {
        const share = track.rows[i][2], hours = track.rows[i][1]
        g.say(share, x + w - wall - 3, y + 2, { face: 'strong', align: 'right', c: '#ffe27a', a: told })
        const long = g.say(hours, x + w - wall - 3 - shares, y + 2, { align: 'right', c: '#cdbfa2', a: told })
        g.rect(x + wall + 2, y + 2, 3, 7, c, told)
        const room = w - 2 * wall - 17 - shares - long
        g.say(p.name, x + wall + 8, y + 2, { face: widthOf('strong', p.name) <= room ? 'strong' : 'text', c: mix(c, '#ffffff', 0.55), a: told, max: room })
      }
    })
    shaft(g, x, top, w, foot - top, wall)
    g.rect(0, foot, W, H - foot, INKS.walkLo); g.rect(0, foot, W, 1, '#7a7064')
    for (let i = 10; i < W; i += 26) g.rect(i, foot + 1, 1, H - foot, '#2f2925')
    rooftop(g, top - 5, top - roof, t, crew)
    heading(g, t, track, { glass: '#ff9d4a' })
    // told from the pavement, under the names of every floor, beside what the lowest has lit
    const last = n - 1, y = foot + 9, far = x + wall + Math.max(3, Math.round(list[last].minutes / most * reach)), mx = clamp(far + 74, 40, 196)
    if (t > 2.4) mini(g, crew.at(-1), mx - 5, y - 6 - (Math.floor(t * 2.2) % 2))
    list.forEach((p, i) => answer(g, t, state, `projects/${i}`, x + wall + Math.max(12, Math.round(p.minutes / most * reach) - 20), top + i * floor + 22, { join: true, below: i === 0 }))
    hint(g, t, state, 3.9, `projects/${Math.min(1, last)}`, 'Tap a floor')
    talk(g, t, state, state.hint ? 7.1 : 4.2, () => [mx, y - 7, { max: 186 }])
  },
}
// The painter's roller at the edge of what is done, `x`: up and down the wall as it goes along (`far`), then stood by its tin.
function roller(g, x, top, foot, c, far) {
  const wet = mix(c, '#ffffff', 0.3), dark = mix(c, '#1a1030', 0.45), y = far === null ? foot - 21 : lerp(top, foot - 12, 0.5 + 0.5 * Math.sin(far * 0.22))
  if (far === null) {
    g.rect(x + 1, y + 9, 1, foot - y - 9, '#d9b27a'); g.rect(x + 2, y + 9, 1, foot - y - 9, '#8a5a34')
    g.rect(x + 6, foot - 6, 8, 6, '#6b6478'); g.rect(x + 6, foot - 6, 1, 6, '#a89fc0'); g.rect(x + 5, foot - 7, 10, 2, wet); g.rect(x + 11, foot - 5, 1, 3, wet)
  } else { g.line(x - 6, foot - 7, x + 1, y + 9, '#d9b27a'); g.line(x - 6, foot - 6, x + 1, y + 10, '#8a5a34') }
  g.rect(x - 1, y - 1, 5, 11, '#120d1c'); g.rect(x, y, 3, 9, c); g.rect(x, y, 1, 9, wet); g.rect(x + 2, y, 1, 9, dark)
}
const DISCO = ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0', '#a983f2']
// a floor with the music up: a ball under the ceiling, squares of light on the walls and the boards
function party(g, x, y, w, h, t, s) {
  const a = clamp(s * 6) * clamp((3 - s) * 3), n = Math.floor(t * BEAT * 2)
  for (let i = 0; i * 13 < w; i++) g.shine(x + i * 13, y, 13, h, DISCO[(i + n) % 5], 0.24 * a)
  for (let i = 0; i < 22; i++) { const px = (rnd(i, 5) * w + t * (i % 2 ? 26 : -26)) % w; g.shine(x + (px < 0 ? px + w : px), y + rnd(i, 6) * h, 3, 2, '#ffffff', 0.55 * a) }
  if (w > 40) { const cx = x + w / 2; g.rect(cx, y, 1, 4, '#cfc8e6', a); g.disc(cx + 0.5, y + 7.5, 4, '#cfc8e6', a); for (let i = 0; i < 6; i++) g.dot(cx - 2 + (i + n) % 5, y + 5 + (i * 2 + n) % 5, i % 2 ? '#ffffff' : '#8a83a6', a) }
}
// one floor cut open: papered and lit in its color up to `lit`, the rest dark and packed away
function storey(g, x, y, w, h, c, lit, t, seed) {
  g.rect(x, y, w, h, '#17121d')
  // past the light: the moon at its windows, the year's boxes along the wall
  for (let i = 0; i < 5; i++) {
    const bx = x + w - 30 - i * 44
    if (bx < x + lit + 12) break
    g.rect(bx, y + 4, 17, 15, '#0d0a13'); g.rect(bx + 1, y + 5, 15, 13, '#1c2552'); g.rect(bx + 1, y + 13, 15, 5, '#2b2a60')
    g.inside(bx + 1, y + 5, 15, 13, () => { for (let j = 0; j < 4; j++) g.rect(bx + 1 + j * 4, y + 12 + Math.floor(rnd(j + i * 7, seed) * 4), 4, 6, '#141636') })
    g.dot(bx + 3 + Math.floor(rnd(i, seed + 3) * 11), y + 7, '#cfdcff', 0.8)
    g.rect(bx + 8, y + 5, 1, 13, '#0d0a13')
    g.shape([[bx + 1, y + h - 6], [bx + 14, y + h - 6], [bx + 9, y + h], [bx - 6, y + h]], '#6f86d8', 0.13, 1)
    if (rnd(i, seed + 9) < 0.6) { g.put2(S.crate, bx + 20, y + h - 8, { tint: '#120d1c', by: 0.5 }); if (rnd(i, seed + 7) < 0.4) g.put2(S.crate, bx + 22, y + h - 16, { tint: '#120d1c', by: 0.5 }) }
  }
  g.rect(x, y + h - 1, w, 1, '#2a2028')
  if (lit <= 0) return
  g.inside(x, y, lit, h, () => {
    const wallpaper = mix(c, '#241a3a', 0.56)
    g.rect(x, y, w, h, wallpaper)
    g.tile(S[['rm-damask', 'rm-regency', 'rm-dots', 'rm-lattice', 'rm-tiles', 'rm-weave'][seed % 6]], x, y, w, h)
    g.rect(x, y + h - 9, w, 9, mix(c, '#1a1030', 0.72)); g.rect(x, y + h - 9, w, 1, mix(c, '#241a3a', 0.25))
    g.rect(x, y + h - 2, w, 2, '#9a7b4f'); g.rect(x, y + h - 1, w, 1, '#6f5636')
    for (let l = 28; l < w; l += 50) {
      g.shape([[x + l - 4, y + 5], [x + l + 4, y + 5], [x + l + 22, y + h], [x + l - 22, y + h]], '#ffe2a0', 0.12, 1)
      g.shape([[x + l - 3, y + 5], [x + l + 3, y + 5], [x + l + 13, y + h], [x + l - 13, y + h]], '#ffe2a0', 0.12, 1)
      g.rect(x + l, y, 1, 3, '#1a1220'); g.rect(x + l - 4, y + 3, 9, 2, '#d48042'); g.rect(x + l - 3, y + 5, 7, 1, '#fff1b4')
    }
  })
  g.glow(x + lit, y + h - 9, 15, c, 0.35)
}
// ---- the group acts: the crew that spent the most time together on stage, its helpers dancing, the rest on the bill

const GUITAR = ['...............hh', '..............hhh', '............nnn..', '..rr......nnn....', '.rrrr..nnnn......', 'rrRrrrwnn........', 'rrrwwwrrr........', '.rrwwrrr.........', '..rr..rr.........']
const guitar = (c) => ({ r: c, R: '#ffffff', w: '#fff4dc', n: '#8a5a34', h: '#d9b27a' })
const GUITARS = ['#ffcf2e', '#ff5f7a', '#4fe3ff', '#74ecb0'].map(guitar)
const KEYS = ['kkkkkkkkkkkkkkkkkkkkkkkkkk', 'kRkGkYkkkkkkkkkkkkkkkkkkkk', 'kwkwkwwkwkwkwwkwkwwkwkwkwk', 'kwwwwwwwwwwwwwwwwwwwwwwwwk', 'kkkkkkkkkkkkkkkkkkkkkkkkkk', '...k..................k...', '....k................k....', '.....kk............kk.....', '....k..............k......', '...k................kk....']
const KEYS_INK = { k: '#17121f', w: '#f4efe4', R: '#ff5f7a', G: '#74ecb0', Y: '#ffcf2e' }
// an amplifier's cones breathe on the beat
function speaker(g, x, y, t, w = 20, h = 34) {
  const k = pulse(t)
  g.rect(x, y, w, h, '#0d0a13'); g.rect(x + 1, y + 1, w - 2, h - 2, '#231c2e'); g.rect(x + 1, y + 1, w - 2, 1, '#4a3f5c')
  for (const [cy, r] of [[y + 8, 5], [y + h - 12, 8]]) {
    g.disc(x + w / 2, cy, r, '#0b0810'); g.disc(x + w / 2, cy, r - 1, '#3b3248')
    g.disc(x + w / 2, cy, r - 2 - (k > 0.6 ? 0 : 1), '#191322'); g.disc(x + w / 2, cy, k > 0.6 ? 2 : 1.2, '#7a6d92')
  }
}
function drums(g, x, y, t, c) {
  const hit = Math.floor(t * BEAT * 2) % 2
  for (const [cx, s] of [[x + 3, 0], [x + 35, 1]]) { g.rect(cx, y + 2, 1, 16, '#6b6478'); g.rect(cx - 4, y + 1 + (hit === s ? 1 : 0), 9, 1, '#ffd84a'); g.rect(cx - 3, y + (hit === s ? 1 : 0), 7, 1, '#fff0a8') }
  for (const cx of [x + 10, x + 21]) { g.rect(cx, y + 2, 9, 6, c); g.rect(cx, y + 2, 9, 1, '#fff6e6'); g.rect(cx, y + 7, 9, 1, mix(c, '#000000', 0.4)) }
  const r = 8 + (pulse(t) > 0.75 ? 0.6 : 0)
  g.disc(x + 19.5, y + 10, r, '#0d0a13'); g.disc(x + 19.5, y + 10, r - 1, '#fff4dc'); g.disc(x + 19.5, y + 10, r - 2.4, mix(c, '#fff4dc', 0.72))
  g.rect(x + 16, y + 8, 7, 4, c); g.dot(x + 17, y + 9, '#141414'); g.dot(x + 21, y + 9, '#141414')
}
const mic = (g, x, y) => { g.rect(x, y + 3, 1, 15, '#8a83a6'); g.rect(x - 3, y + 17, 7, 1, '#5d5674'); g.rect(x - 1, y, 3, 3, '#cfc8e6'); g.dot(x - 1, y, '#ffffff'); g.rect(x - 1, y + 3, 3, 1, '#3b3248') }

const LEDS = ['#ff5fa8', '#4fe3ff', '#ffcf2e', '#a983f2', '#74ecb0', '#ff9d4a']
// the wall of lights behind the band: a picture in big square pixels, another every eight beats
function screens(g, x, y, w, h, t, on, c) {
  g.rect(x - 2, y - 2, w + 4, h + 4, '#0a0712'); g.rect(x - 2, y - 2, w + 4, 1, '#4a3f5c')
  const nx = Math.floor(w / 5), ny = Math.floor(h / 5), show = Math.floor(t * BEAT / 8) % 3, hit = pulse(t)
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const u = Math.abs(i - (nx - 1) / 2), v = ny - 1 - j
    let k, at = i
    if (show === 0) { const top = ny * (0.25 + 0.75 * Math.abs(Math.sin(u * 0.62 + Math.floor(t * BEAT * 2) * 1.7))) * (0.55 + 0.45 * hit); k = v < top ? 0.5 + 0.5 * v / ny : 0; at = v }
    else if (show === 1) { const d = Math.hypot(u, (j - ny / 2) * 1.3); k = Math.sin(d * 0.75 - t * 7) > 0.25 ? 1 - d / nx * 1.1 : 0; at = Math.floor(d / 4) }
    else { k = (i + j + Math.floor(t * 8)) % 6 < 3 ? 0.4 + 0.45 * (j / ny) : 0; at = Math.floor((i + j) / 6) }
    const lit = c ?? LEDS[(at + Math.floor(t * BEAT / 8)) % 6]
    g.rect(x + i * 5, y + j * 5, 4, 4, k > 0 ? mix('#1a1226', lit, 0.62 * k * on) : '#1a1226')
  }
}
const teams = {
  done: 3.4,
  paint(g, t, state) {
    const { data, track, crew } = state
    // the fewer crews on the bill, the taller the hall
    const [first, ...rest] = data.teams, rows = Math.min(4, data.teams.length), high = rows > 3 ? 21 : 27, floor = H - 27 - rows * high
    const truss = 77, name0 = truss + 7, who = first.agents.slice(0, 6), n = who.length
    // whoever was tapped last plays alone for a while
    const lead = who.reduce((best, _, i) => { const s = since(state, t, `band/${i}`); return s < 3.4 && (best < 0 || s < since(state, t, `band/${best}`)) ? i : best }, -1), quiet = lead < 0 ? 0 : clamp(since(state, t, `band/${lead}`) * 6)
    g.rect(0, 0, W, H, '#0d0716')
    // the hall: a curtain in folds, the lights on it
    for (let x = 0; x < W; x += 1) {
      const fold = Math.sin(x * 0.42) * 0.5 + Math.sin(x * 0.17 + 1) * 0.3
      g.rect(x, 0, 1, floor - 12, mix('#3a0f3a', '#7a1f52', clamp(0.45 + fold * 0.5)))
    }
    for (let i = 0; i < 6; i++) g.rect(0, i * 14, W, 14, '#0a0514', 0.66 - i * 0.12)
    const on = span(t, 0.5, 1.2)
    screens(g, 35, name0 + 31, 170, floor - 16 - name0 - 31, t, on * (1 - 0.6 * quiet), lead < 0 ? null : agentColor(who[lead]))
    // the truss, and hung from it the crew's name in lights
    g.rect(0, truss, W, 1, '#6b6286'); g.rect(0, truss + 5, W, 1, '#2f2940')
    for (let x = -4; x < W; x += 8) { g.line(x, truss + 4, x + 4, truss + 1, '#4a4160'); g.line(x + 4, truss + 1, x + 8, truss + 4, '#4a4160') }
    const name = fitTo('tube', first.name, 176), wide = Math.max(40, widthOf('tube', name))
    g.rect(120 - wide / 2 - 14, name0, wide + 28, 25, '#0d0a13'); g.rect(120 - wide / 2 - 13, name0 + 1, wide + 26, 23, '#1b1226')
    for (let i = 0, m = Math.floor((wide + 26) / 6); i <= m; i++) for (const y of [name0 + 2, name0 + 22]) {
      const lit = on >= 1 && (Math.floor(t * 7) + i) % 3 !== 0
      g.dot(120 - wide / 2 - 12 + i * 6, y, lit ? '#fff2b0' : '#5b4524')
      if (lit) g.glow(120 - wide / 2 - 11.5 + i * 6, y + 0.5, 2.4, '#ffcf6b', 0.4)
    }
    neonWords(g, name, 120, name0 + 7, t - 0.5, { glass: '#74ecb0' })
    // the stage
    g.rect(0, floor - 12, W, 16, '#5a3a4c'); g.rect(0, floor - 12, W, 1, '#8a5a6c')
    for (let y = 0; y < 12; y += 3) g.rect(0, floor - 9 + y, W, 1, '#4a2e40')
    for (let i = 0; i < 5; i++) {
      const x = 24 + i * 48, c = LEDS[(i + Math.floor(t * BEAT / 4)) % 6]
      g.beam(x, truss + 9, 0.5 * Math.sin(t * 0.9 + i * 1.4), floor - truss - 2, c, 0.34 * on * (0.7 + 0.3 * pulse(t, 2)) * (1 - quiet), 0.15)
      g.rect(x - 3, truss + 5, 6, 5, '#17121f'); g.rect(x - 2, truss + 9, 4, 1, mix(c, '#ffffff', 0.5 * on))
    }
    // the band: the drums at the back, its helpers small on the steps, then the others across the front, a pool of light under each
    speaker(g, 6, floor - 42, t); speaker(g, 214, floor - 42, t)
    speaker(g, 9, floor - 58, t, 14, 16); speaker(g, 217, floor - 58, t, 14, 16)
    const helpers = Math.min(10, first.subagents ?? 0)
    if (helpers) for (const x of [28, 148]) { g.rect(x, floor - 17, 64, 7, '#24172c'); g.rect(x, floor - 17, 64, 1, '#573c60') }
    for (let i = 0; i < helpers; i++) mini(g, who[(i * 2 + (i >> 1)) % n], 31 + (i >> 1) * 12 + (i % 2) * 119, floor - 23 - (Math.floor(t * BEAT * 2 + i) % 2) * 2, { a: on })
    const heads = [], up = (i) => leap(state, t, `band/${i}`, 14)
    if (n > 1) {
      g.rect(94, floor - 22, 52, 12, '#2b1c33'); g.rect(94, floor - 22, 52, 1, '#6a4a72')
      const mad = lead === 1, k = Math.floor(t * BEAT * (mad ? 6 : 2)) % 2
      person(g, who[1], 107, floor - 43 - up(1), { arms: k ? ['up', 'out'] : ['out', 'up'], legs: null, shut: mad || Math.floor(t * BEAT) % 4 === 3, dy: k ? -1 : 0 })
      drums(g, 100, floor - 38, mad ? t * 3 : t, agentColor(who[1]))
      heads[1] = [120, floor - 45]; spot(state, 'band/1', 94, floor - 46, 52, 30)
    }
    const line = who.map((id, i) => ({ id, i })).filter((_, i) => i !== 1)
    const spread = line.length > 1 ? Math.min(70, 150 / (line.length - 1)) : 0
    line.forEach(({ id, i: at }, i) => {
      const cx = Math.round(120 + (i - (line.length - 1) / 2) * (line.length === 2 ? 104 : spread)), y = floor - 15
      g.disc(cx, y + 15, 20, LEDS[i], 0.2 * on, 1, 0.26)
      const mad = lead === at, b = Math.floor(t * BEAT * (mad ? 5 : 2)) % 2, sing = i === 0, lift = up(at)
      person(g, id, cx - 12, y - lift, { arms: ['out', b ? 'out' : 'mouse'], legs: [1, 0, 2, 0][Math.floor(t * BEAT * 2 + i) % 4], dy: b ? -1 : 0, shut: mad || Math.floor(t * BEAT / 2 + i) % 3 === 0, eyes: [sing ? -1 : 2, 0] }, { ground: !lift })
      if (i % 3 === 1) g.put2(pixels(KEYS, KEYS_INK), cx - 13, y + 7)
      else g.put2(pixels(GUITAR, GUITARS[i % 4]), cx - 6, y + 4 - (b ? 1 : 0) - lift)
      if (sing) mic(g, cx - 14, y - 2)
      heads[at] = [cx, y - 3]; spot(state, `band/${at}`, cx - 15, y - 6, 30, 26)
    })
    if (lead >= 0) {
      const [hx, hy] = heads[lead], from = [hx < 120 ? 72 : 168, truss + 9], far = Math.hypot(hx - from[0], hy + 14 - from[1])
      g.rect(0, name0 + 26, W, floor - name0 - 22, '#07040f', 0.34 * quiet)
      g.beam(from[0], from[1], Math.atan2(hx - from[0], hy + 14 - from[1]), far + 6, '#fff6d8', 0.4 * quiet, 0.15, 4)
      for (let i = 0; i < 5; i++) { const v = (t * 0.9 + i / 5) % 1; note(g, hx + (i % 2 ? 12 : -16) + Math.sin(v * 9 + i) * 5, hy - v * 34, i, Math.min(1, v * 6, (1 - v) * 3) * quiet) }
    }
    // the house, in the dark at the edge of the stage: heads the lights catch, and hands up on the beat
    const wave = since(state, t, 'house')
    spot(state, 'house', 0, floor + 4, W, 14)
    for (let row = 0; row < 2; row++) for (let i = 0; i < 17; i++) {
      const x = i * 15 - 6 + row * 7, ola = wave < 2.4 ? Math.max(0, 1 - Math.abs(wave * 150 - 40 - x) / 34) : 0
      const hop = Math.round(2 * Math.max(0, Math.sin((t * BEAT + rnd(i, row)) * Math.PI)) + ola * 9)
      const y = floor + 7 + row * 7 - hop, c = row ? '#130c1e' : '#241732', edge = row ? '#33234a' : mix('#4a3362', LEDS[(i + Math.floor(t * BEAT / 4)) % 6], 0.3)
      g.rect(x, y, 11, 14, c); g.rect(x - 1, y + 4, 13, 10, c); g.rect(x + 1, y, 9, 1, edge)
      if (rnd(i, row + 5) < 0.34 || ola > 0.2) for (const ax of [x - 1, x + 10]) { g.rect(ax, y - 4, 2, 9, c); g.rect(ax, y - 4, 2, 1, edge) }
      if (!row && rnd(i, 9) < 0.16) { g.rect(x + 10, y - 6, 2, 3, '#dff3ff'); g.glow(x + 11, y - 5, 4, '#bfe6ff', 0.4) }
    }
    bill(g, t, track, [first, ...rest].slice(0, 4), floor + 21, high)
    heading(g, t, track, { glass: '#74ecb0' })
    heads.forEach(([x, y], i) => answer(g, t, state, `band/${i}`, x, y))
    hint(g, t, state, 3.7, `band/${n > 1 ? 1 : 0}`, 'Give a solo')
    talk(g, t, state, state.hint ? 6.9 : 4, (k) => heads[k % 2 && n > 1 ? 0 : n > 1 ? 1 : 0])
  },
}
// the bill under the stage: every crew by its hours, who is in it, its helpers and the days it shared
function bill(g, t, track, all, y0, h) {
  g.rect(0, y0 - 4, W, H, '#0a0612')
  g.rect(0, y0 - 4, W, 1, '#4a2e40')
  all.forEach((p, i) => {
    const row = track.rows[i], y = y0 + i * h, k = ease.out(span(t, 1 + i * 0.16, 1.5 + i * 0.16)), x = Math.round((1 - k) * 60)
    if (k <= 0) return
    const c = PROJECT[i % PROJECT.length]
    if (i) g.rect(8, y - 2, 224, 1, '#241a30', k)
    g.rect(8 + x, y + 1, 3, h - 6, c, k)
    const cast = p.agents.slice(0, 6), end = Math.min(190, 227 - widthOf('strong', row[1])), long = Math.min(116, end - cast.length * 13 - 19)
    g.say(p.name, 15 + x, y, { face: widthOf('strong', p.name) <= long ? 'strong' : 'text', c: mix(c, '#ffffff', 0.55), a: k, max: long })
    g.say(row[1], 232, y, { face: 'strong', align: 'right', c: '#ffe27a', a: k })
    const line = [p.subagents ? `${p.subagents.toLocaleString('en-US')} ${p.subagents === 1 ? 'helper' : 'helpers'}` : '', p.overlap_days ? `${p.overlap_days} shared ${p.overlap_days === 1 ? 'day' : 'days'}` : ''].filter(Boolean).join(' · ')
    g.say(line, 15 + x, y + 11, { c: '#a89a86', a: k, max: 150 })
    cast.forEach((id, j) => mini(g, id, end + x - (j + 1) * 13, y + ((Math.floor(t * BEAT * 2) + j + i) % 2), { a: k }))
  })
}

// ---- the extended cut: a prompt so long it runs down the whole building, on the paper of an old line printer

const ROLL = 36 // the paper's width
const PAGE = 56 // from one of its marks to the next
// the characters from one mark to the next: a round number that leaves no more than twelve marks
const stride = (n) => {
  const e = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, n / 12))))
  return [1, 2, 5, 10, 20].map((m) => m * e).find((m) => n / m <= 12)
}
// a stretch of the paper `h` rows long, counted from the prompt's first character: `at` the row at its foot, going up
function printout(s, h, at, every) {
  const { w } = s
  for (let y = 0; y < h; y++) {
    const p = Math.floor(at + h - 1 - y)
    const band = Math.floor(p / 7), green = band % 2, row = p % 7
    s.rect(0, y, w, 1, green ? '#cfeed2' : '#fffdf0')
    s.dot(0, y, '#d8cfb8'); s.dot(w - 1, y, '#b9ae98')
    if (p % 4 === 1) { s.dot(2, y, '#8f8778'); s.dot(w - 3, y, '#8f8778') }
    s.dot(4, y, green ? '#a8d4b0' : '#dcd6c4'); s.dot(w - 5, y, green ? '#a8d4b0' : '#dcd6c4')
    if (row === 1 || row === 4) for (let x = 7, i = 0; x < w - 8; i++) {
      const n = 2 + Math.floor(rnd(i + band * 9, row + 5) * 6)
      if (x + n > w - 7) break
      s.rect(x, y, n, 1, green ? '#4d7a64' : '#6a6f86')
      x += n + 2
    }
  }
  // its marks: how many characters so far
  for (let n = Math.max(1, Math.floor((at - 10) / PAGE)); n * PAGE - 6 < at + h; n++) {
    const y = Math.round(at + h - 1 - n * PAGE)
    s.rect(1, y - 4, w - 2, 9, '#e0563f'); s.rect(1, y - 4, w - 2, 1, '#ff8d72'); s.rect(1, y + 4, w - 2, 1, '#a83a2a')
    const chars = n * every
    s.say(chars < 1e6 ? chars.toLocaleString('en-US') : `${chars / 1e6}M`, w / 2 + 0.5, y - 2, { face: 'tiny', align: 'center', c: '#fff8e4', max: w - 4 })
  }
}
const prompt = {
  done: 3.9,
  paint(g, t, state) {
    const { data, track, crew, still } = state
    const { chars, agent } = data.longest_prompt
    const ground = 265, floors = 5, roof = ground - TOWER.crown - floors * TOWER.floor - TOWER.front
    const k = ease.both(span(t, 0.7, 3.1)), every = stride(chars)
    g.sky(NIGHT, 0, 262, 20)
    stars(g, t, { n: 60, h: 120, seed: 31 })
    g.put2(S.moon, 218, 92); g.glow(218, 92, 26, '#c8d2ff', 0.24, 1, 4)
    fallingStar(g, t, 5.5, 60)
    clouds(g, t, 'night', { y: 70, n: 3, h: 40, seed: 12 })
    skyline(g, 256, t, { x: 40 })
    const top = roof + TOWER.crown + 19, drop = ground - 12 - top
    // a hand on the paper winds it back up, and pulls it out again
    const long = Math.max(drop + 30, chars / every * PAGE), wound = long / 7, fed = clamp(long * k + slid(state, 'paper').y * 7, 0, long)
    spot(state, 'paper', 120 - ROLL / 2 - 8, top - 18, ROLL + 16, ground - top + 14, { drag: true, home: true, min: [0, -wound], max: [0, 0] })
    const base = tower(g, roof, floors, {
      windows: (s, i, f, y) => {
        if (i === 3 || i === 4) { if (f) lightWindow(s, i, y, '#ffc25c', { what: 0 }); return }
        const n = f * 8 + i, on = rnd(n, 4) < 0.78, watching = rnd(n, 6) < 0.42
        if (!on) return
        const passed = span(fed, (f - 0.4) * TOWER.floor, (f + 0.6) * TOWER.floor)
        lightWindow(s, i, y, ['#ffd36b', '#ffc25c', '#ffdf8a', '#8fe3ff'][Math.floor(rnd(n, 8) * 4)], { k: 0.55 + 0.45 * passed, who: watching && passed > 0 ? crew[n % crew.length] : null, bob: Math.floor(t * 3 + n) % 2, what: inside(i, f) })
      },
    })
    g.put2(S['rf-garden'], 34, roof - 13); g.put2(S['rf-hut'], 184, roof - 17)
    street(g, base, t, { foot: H })

    // the wide window it comes out of, and who it was sent to
    const wx = 98, wy = roof + TOWER.crown + 2
    g.rect(wx - 2, wy - 2, 48, 21, INKS.stoneLo); g.rect(wx - 2, wy - 2, 48, 1, INKS.stoneHi)
    g.rect(wx, wy, 44, 18, '#ffe6a6'); g.rect(wx, wy + 9, 44, 9, '#ffcf7a'); g.rect(wx, wy, 44, 1, '#8a5a34')
    g.glow(120, wy + 9, 40, '#ffcf7a', 0.3, 0.8, 4)
    for (const x of [wx + 1, wx + 40]) { g.rect(x, wy + 1, 3, 17, '#b8544a'); g.rect(x, wy + 1, 1, 17, '#d8776a') }
    const hauling = held(state, 'paper'), pull = (k > 0 && k < 1) || hauling ? Math.floor(t * 12) % 2 : 0
    person(g, agent, 108, wy + 4, k >= 1 && !hauling ? act.wave(t, 2) : { arms: pull ? ['up', 'mouse'] : ['mouse', 'up'], legs: null, eyes: [0, 1] })
    // the paper: over the sill, down the wall, a little loose in the wind
    const x = 120 - ROLL / 2, hang = Math.min(drop, Math.ceil(fed))
    if (hang > 0) {
      const paper = kept('roll', ROLL, drop, () => {})
      printout(paper, hang, fed - hang, every)
      const loose = (j) => Math.sin(j * 0.05 - t * 2.1) * 1.5 * clamp(j / 70) * (hang < drop ? 1.6 : clamp((drop - j) / 30))
      for (let j = 0; j < hang; j++) g.rect(x + 3 + Math.round(loose(j)), top + 2 + j, ROLL, 1, '#0a0614', 0.32)
      g.inside(0, top, W, hang, () => g.sway(paper, x, top, loose, (j) => 0.1 * Math.cos(j * 0.05 - t * 2.1) - (j < 5 ? 0.16 - j * 0.03 : 0)))
      if (hang < drop) g.rect(x + Math.round(loose(hang)), top + hang - 1, ROLL, 1, '#b9ae98')
    }
    g.rect(wx - 3, top - 2, 50, 3, INKS.stone); g.rect(wx - 3, top - 2, 50, 1, INKS.stoneHi); g.rect(wx - 3, top + 1, 50, 1, '#000', 0.35)
    if (hang > 0) { g.rect(x, top - 3, ROLL, 4, '#fffdf0'); g.rect(x, top + 1, ROLL, 1, '#d8cfb8') }

    // in the street it folds up, page on page
    const laid = fed - drop, folds = laid > 0 ? Math.min(7, 1 + Math.floor(laid / 34)) : 0
    const heap = folds * 3
    for (let i = 0; i < folds; i++) {
      const y = base - 3 * (i + 1) + 3, side = i % 2 ? 4 : -4, wide = 60 - (i % 3) * 4, l = 120 - wide / 2 + side
      g.rect(l + 2, y + 2, wide, 1, '#000', 0.3)
      g.rect(l, y, wide, 2, i % 2 ? '#cfeed2' : '#fffdf0'); g.rect(l, y, wide, 1, '#ffffff'); g.rect(l, y + 2, wide, 1, '#a49a84')
      for (let j = l + 4; j < l + wide - 4; j += 5) g.rect(j, y + 1, 3, 1, i % 2 ? '#6f9c84' : '#a9a6b0')
    }
    // the helpers take it as a slide
    if (hang >= drop) for (let i = 0; i < 3; i++) {
      const ride = (t * 0.55 + i / 3 + 0.12) % 1
      let y = lerp(top + 2, base - heap - 6, ride * ride)
      if (still) {
        // a picture that stands still leaves the paper's numbers to be read: they keep off its marks
        const off = (((top + fed - 4 - y) % PAGE) + PAGE) % PAGE, below = off < PAGE / 2 ? off : off - PAGE
        if (Math.abs(below) < 9) y += below < 0 ? 9 + below : below - 9
      }
      const id = crew[(i + 1) % crew.length]
      mini(g, id, 120 - 5 + Math.sin(ride * 9 + i * 2) * 8, y, { a: Math.min(1, ride * 8, (1 - ride) * 8) })
    }
    if (folds > 3) g.put2(S['co-nap'], 140, base - heap - 3 - (Math.floor(t * 0.9) % 2 ? 0 : 0))
    // and everyone comes to read it
    const spots = [[66, 0], [150, 1], [36, 0], [180, 1], [8, 0], [207, 1]]
    crew.filter((id, i) => id !== agent || crew.length === 1).slice(0, 6).forEach((id, i) => {
      const [px, flip] = spots[i], come = ease.out(span(t, 1.4 + i * 0.2, 2.6 + i * 0.2))
      if (come <= 0) return
      const from = flip ? W + 30 : -40
      const pose = come < 1 ? act.walk(t, i, 9) : i % 2 ? act.cheer(t, i) : { arms: ['out', 'point'], eyes: [2, -1], shut: act.stand(t, i).shut }
      person(g, id, lerp(from, px, come), base - 10 + (i > 1 ? 2 : 0), pose, { flip: Boolean(flip), ground: true })
    })
    for (let i = 0; i < 7; i++) {
      const life = (t * 0.12 + rnd(i, 61)) % 1, px = (i % 2 ? 196 : 20) + Math.sin(t * 1.1 + i * 2) * 12 + rnd(i, 62) * 20 - 10
      if (t > 1.2 + i * 0.1) { const thin = Math.floor(t * 3 + i) % 3; g.rect(px, 80 + life * 180, thin ? 5 : 6, thin ? 6 : 3, i % 2 ? '#cfeed2' : '#fffdf0', 0.95); if (thin) g.rect(px + 1, 82 + life * 180, 3, 1, '#8f8aa0') }
    }
    foot(g, t, track.rows, 275)
    // with the paper wound part of the way back, the number is what is still out
    const part = fed / long
    heading(g, t, k < 1 || part > 0.999 ? track : { ...track, lead: Math.round(chars * part).toLocaleString('en-US'), caption: 'Characters so far' }, { glass: '#a6ff5c' })
    answer(g, t, state, 'paper', 120, top + 26, { join: true, below: true })
    hint(g, t, state, 4.2, 'paper', 'Wind the paper')
    talk(g, t, state, state.hint ? 7.4 : 4.4, (n) => (n % 2 ? [163, base - 12, { side: 24 }] : [78, base - 12, { side: -26 }]))
  },
}
// the foot of a card: its rows, the first in full, what is left smaller under it
function foot(g, t, rows, y, at = 1.2) {
  const k = span(t, at, at + 0.4)
  g.rect(0, y, W, H - y, '#0a0612', 0.9); g.rect(0, y, W, 1, '#6a5a78'); g.rect(0, y + 1, W, 1, '#1d1530')
  if (k <= 0) return
  g.say(rows[0][0], 10, y + 5, { face: 'strong', c: INKS.cream, a: k, max: 150 })
  g.say(rows[0][1], W - 10, y + 5, { face: 'strong', align: 'right', c: '#ffe27a', a: k })
  if (rows[1]) g.say(rows[1].filter(Boolean).join(': '), 10, y + 15, { c: '#a89a86', a: k, max: W - 20 })
}

// ---- the long solo: one of the cast at the desk by the window, the hours going by outside, a mug for each

// the sky from hour to hour
const MUGS = ['#e07a61', '#55c5b1', '#eec96f', '#6f91dc', '#c58fd8', '#f4efe4']
const mug = (g, x, y, c) => { g.rect(x, y, 4, 4, c); g.rect(x, y, 4, 1, mix(c, '#ffffff', 0.5)); g.rect(x + 3, y + 1, 1, 3, mix(c, '#20102a', 0.3)); g.dot(x + 4, y + 1, c); g.dot(x + 4, y + 2, mix(c, '#20102a', 0.2)) }

const solo = {
  done: 4,
  paint(g, t, state) {
    const { data, track } = state
    const s = data.longest_session, hours = s.minutes / 60
    // the hours race by and end at eleven at night, whenever it was; a session of days keeps to three of them
    // a hand along the window (or the bar under it) goes back through the night
    const REACH = 176, k = clamp(ease.both(span(t, 0.6, 3.4)) + slid(state, 'night').x / REACH), seen = Math.min(hours, 60)
    const drag = { drag: true, home: true, min: [-REACH, 0], max: [0, 0] }
    spot(state, 'night', 30, 78, 180, 116, drag); spot(state, 'night', 5, 256, 230, 40, drag)
    const h = (((23 - seen * (1 - k)) % 24) + 24) % 24
    const late = clamp(h < 12 ? (7.6 - h) / 2.4 : (h - 17.6) / 2.4), light = 1 - late
    const wallpaper = mix('#3a2a4c', '#9a7fa2', light)
    g.rect(0, 0, W, H, wallpaper)
    g.tile(S['rm-damask'], 0, 0, W, 214, { a: 0.55 })
    for (let i = 0; i < 6; i++) g.rect(0, i * 13, W, 13, '#120a22', (0.66 - i * 0.1) * (0.75 + 0.25 * late))

    // the window, wide as the room
    const wx = 36, wy = 86, ww = 168, wh = 104
    g.rect(wx - 5, wy - 5, ww + 10, wh + 12, '#2a1a22'); g.rect(wx - 4, wy - 4, ww + 8, wh + 10, mix('#6a4636', '#b07a56', light)); g.rect(wx - 4, wy - 4, ww + 8, 1, mix('#8a5f48', '#d8a27a', light)); g.rect(wx - 1, wy - 1, ww + 2, wh + 2, '#2a1a22')
    g.inside(wx, wy, ww, wh, () => {
      g.sky(skyAt(h), wy, wy + wh, 14, wx, ww)
      if (late > 0.2) { stars(g, t, { n: 50, x: wx, y: wy, w: ww, h: 80, seed: 41, a: late }); fallingStar(g, t, 4.5, wy + 6) }
      // sun and moon each cross once in twelve hours
      const arc = (from) => { const v = (((h - from) % 24) + 24) % 24 / 12; return v < 1.06 ? [wx - 8 + v * (ww + 10), wy + 74 - Math.sin(clamp(v) * Math.PI) * 47] : null }
      const sun = arc(6.4), moon = arc(17.4)
      if (sun) { g.glow(sun[0], sun[1], 34, '#fff0b0', 0.5, 1, 4); g.put2(S[sun[1] > wy + 40 ? 'sun-low' : 'sun-high'], sun[0], sun[1]) }
      if (moon && late > 0.1) { g.glow(moon[0], moon[1], 24, '#c8d2ff', 0.26 * late, 1, 4); g.put2(S.moon, moon[0], moon[1], { a: late }) }
      const tint = late > 0.6 ? 'night' : h < 9 && h > 4 ? 'dawn' : h > 16.5 ? 'dusk' : 'day'
      clouds(g, t + seen * k * 5, tint, { y: wy + 12, n: 4, h: 40, seed: 9, speed: 4 })
      skyline(g, wy + wh, t, { x: 24, dusk: late < 0.75, tint: rampAt(skyAt(h), 0.72), by: 0.62 * light })
      // the pane catches a slant of light
      g.shape([[wx + 26, wy], [wx + 44, wy], [wx + 4, wy + wh], [wx - 14, wy + wh]], '#dff0ff', 0.05, 1)
      g.shape([[wx + 128, wy], [wx + 136, wy], [wx + 96, wy + wh], [wx + 88, wy + wh]], '#dff0ff', 0.05, 1)
    })
    for (const x of [wx + 55, wx + 111]) { g.rect(x, wy, 3, wh, '#2a1a22'); g.rect(x + 1, wy, 1, wh, mix('#6a4636', '#b07a56', light)) }
    g.rect(wx, wy + 26, ww, 3, '#2a1a22'); g.rect(wx, wy + 27, ww, 1, mix('#6a4636', '#b07a56', light))
    // curtains, a string of lights, ivy
    for (const [x, dir] of [[wx - 6, 1], [wx + ww + 6, -1]]) for (let i = 0; i < 17; i++) {
      const c = mix(i % 4 === 0 ? '#7a2f3c' : i % 4 === 2 ? '#c25a58' : '#a04450', '#1c0f26', late * 0.36)
      const sway = Math.round(Math.sin(t * 0.9 + i * 0.5) * 1)
      g.rect(x + dir * i - (dir < 0 ? 1 : 0), wy - 6, 1, wh + 6 - Math.round(i * 0.4) + (i > 11 ? sway : 0), c)
    }
    g.rect(wx - 12, wy - 8, ww + 24, 2, '#c9a24a'); g.rect(wx - 12, wy - 7, ww + 24, 1, '#7a5d22'); for (const x of [wx - 14, wx + ww + 11]) g.rect(x, wy - 9, 3, 4, '#f3dc8e')
    for (let i = 0; i <= 14; i++) {
      const x = wx + 10 + i * 10.6, y = wy - 3 + Math.sin(i / 14 * Math.PI * 3) ** 2 * 8, c = ['#ffcf2e', '#ff5fa8', '#4fe3ff', '#74ecb0'][i % 4]
      if (i) g.line(x - 10.6, wy - 4 + Math.sin((i - 1) / 14 * Math.PI * 3) ** 2 * 8, x, y - 1, '#1c1220')
      const lit = (Math.floor(t * BEAT) + i) % 3 ? 1 : 0.4
      g.rect(x, y, 2, 3, mix(c, '#2a1a30', 1 - lit)); if (late > 0.3) g.glow(x + 1, y + 1.5, 6, c, 0.34 * lit * late)
    }
    const sill = wy + wh + 2
    g.rect(wx - 9, sill, ww + 18, 3, mix('#8a5f48', '#d8a27a', light)); g.rect(wx - 9, sill, ww + 18, 1, mix('#b0805e', '#f0c49a', light)); g.rect(wx - 9, sill + 3, ww + 18, 1, '#1c1020', 0.6)

    // the room's sides: books to the left, the clock and a picture to the right
    g.put2(S['wk-shelves'], 1, 86); g.put2(S['wk-shelves'], 1, 119); g.put2(S['wk-shelves'], 1, 152)
    clock(g, 224, 100, 11, h)
    g.rect(215, 118, 19, 21, '#1c1020'); g.rect(216, 119, 17, 19, '#c9a24a'); g.rect(217, 120, 15, 17, mix(agentColor(s.agent), '#1a1030', 0.72)); g.rows(STAR, { y: '#ffe27a' }, 222, 121); mini(g, s.agent, 219, 128); g.rect(220, 135, 9, 1, '#f3dc8e')
    g.put2(S['rm-art'], 217, 147); g.put2(S['rm-cal'], 220, 168)
    // paneling and floor
    const pine = mix('#4a2f34', '#a8765a', light), boards = mix('#5a3a34', '#b98a5e', light)
    g.rect(0, 200, W, 24, pine); g.rect(0, 200, W, 1, mix(pine, '#ffffff', 0.28)); g.rect(0, 223, W, 1, '#1c1020', 0.7)
    for (let x = 6; x < W; x += 14) { g.rect(x, 203, 1, 19, '#1c1020', 0.35); g.rect(x + 1, 203, 1, 19, '#ffffff', 0.05) }
    g.rect(0, 224, W, H - 224, boards)
    for (let y = 224, i = 0; y < H; y += 6, i++) { g.rect(0, y + 5, W, 1, '#1c1020', 0.3); for (let x = (i * 37) % 52; x < W; x += 52) g.rect(x, y, 1, 5, '#1c1020', 0.26) }
    g.disc(120, 241, 84, mix('#7c3648', '#c86a68', light), 1, 0, 0.13); g.disc(120, 241, 76, mix('#a8505a', '#e8917c', light), 1, 0, 0.13); g.disc(120, 241, 68, mix('#7c3648', '#c86a68', light), 1, 0, 0.13)
    // by day the window lies on the floor in light
    if (light > 0) for (const i of [0, 1, 2]) g.shape([[wx + 6 + i * 56, 200], [wx + 48 + i * 56, 200], [wx + 30 + i * 56 + (h - 12) * 4, 250], [wx - 12 + i * 56 + (h - 12) * 4, 250]], '#fff0c0', 0.2 * light, 1)
    // at night the dark comes in from the corners
    if (late > 0) { for (let i = 0; i < 5; i++) { g.rect(0, 76, 26 - i * 5, 180, '#0c0820', 0.12 * late); g.rect(W - 26 + i * 5, 76, 26, 180, '#0c0820', 0.12 * late) } g.rect(0, 200, W, 56, '#0c0820', 0.32 * late) }

    // the desk, long enough for a night, its lamp's light on the wall behind
    const dx = 96, dy = 184
    if (late > 0.1) g.glow(87, dy + 16, 42, '#ffb35c', 0.36 * late, 0.62, 4)
    g.rect(dx + 27, dy + 31, 16, 3, '#2c2836'); g.rect(dx + 27, dy + 31, 16, 1, '#4c4660'); g.rect(dx + 34, dy + 34, 2, 14, '#5a5470'); g.rect(dx + 27, dy + 48, 16, 2, '#2c2836'); for (const c of [28, 35, 41]) g.rect(dx + c, dy + 50, 2, 2, '#15111c')
    person(g, s.agent, dx + 22, dy + 12, k > 0 && k < 1 ? act.type(t, 5) : Math.floor(t / 3.2) % 3 === 1 ? { arms: ['out', 'up'], legs: null, shut: true, dy: 0 } : act.type(t, 5))
    g.put2(S['rm-mcoding'], dx, dy); g.shine(dx + 5, dy + 10, 16, 10, '#9fe8ff', 0.05 + 0.05 * rnd(Math.floor(t * 9), 2))
    if (late > 0.3) g.glow(dx + 24, dy + 17, 22, '#8fd8ff', 0.2 * late, 0.8)
    const l = 52, wide = 136, y = dy + 24
    g.rect(l, y, wide, 3, '#b5814f'); g.rect(l, y, wide, 1, '#e0b07a'); g.rect(l, y + 3, wide, 1, '#4a2f22')
    for (const bx of [l + 3, l + wide - 27]) { g.rect(bx, y + 4, 24, 26, '#8a5d3a'); g.rect(bx, y + 4, 1, 26, '#a87650'); for (let i = 0; i < 3; i++) { g.rect(bx + 2, y + 6 + i * 8, 20, 7, '#9c6c45'); g.rect(bx + 2, y + 6 + i * 8, 20, 1, '#b88a5e'); g.rect(bx + 10, y + 9 + i * 8, 4, 1, '#f3dc8e') } g.rect(bx - 1, y + 30, 26, 1, '#000', 0.4) }
    g.put2(S['rm-kb'], dx, dy)
    g.at(l - 2, y - 24, () => { g.put2(S['lv-books'], 0, 0); g.put2(S['lv-succ'], 11, 0) })
    g.put2(S['lv-lampN'], 82, dy)
    if (late > 0.1) g.shape([[84, y - 8], [91, y - 8], [100, y], [74, y]], '#ffe6a8', 0.3 * late, 1)
    // a mug an hour (as many as the desk holds), each set down as its hour ends
    const all = Math.min(21, Math.floor(hours)), down = hours >= 1 ? k * all : 0
    let n = 0
    for (let row = 0, across = 7; across > 0 && n < all; row++, across--) for (let i = 0; i < across && n < all; i++, n++) {
      const fall = clamp((down - n) * 1.4)
      if (fall > 0) mug(g, 143 + row * 3 + i * 6, y - 4 * (row + 1) - (1 - ease.bounce(fall)) * 12, MUGS[Math.floor(rnd(n, 3) * MUGS.length)])
    }
    if (all) { const last = Math.min(all, 7) - 1; for (let i = 0; i < 3; i++) { const v = (t * 0.6 + i / 3) % 1; g.dot(144 + Math.max(0, last) * 6 + Math.sin(v * 8 + i) * 1.4, y - 6 - v * 9, '#ffffff', 0.5 * (1 - v)) } }
    const purr = since(state, t, 'cat')
    g.put2(S[purr < 2 ? 'cat' : 'co-nap'], wx + 8, sill - 5); g.put2(S.plant, wx + ww - 22, sill - 11)
    spot(state, 'cat', wx + 4, sill - 10, 24, 14)
    if (purr < 1.6) for (let i = 0; i < 3; i++) { const v = purr - i * 0.22; if (v > 0) g.put2(S['co-heart'], wx + 11 + Math.sin(v * 7 + i * 2) * 5, sill - 12 - v * 20, { a: clamp((1.4 - v) * 3) }) }
    if (late > 0.5 && purr > 2) for (let i = 0; i < 2; i++) { const v = (t * 0.35 + i / 2) % 1; g.say('z', wx + 24 + v * 7, sill - 8 - v * 12, { face: 'tiny', c: '#dfe6ff', a: (1 - v) * late }) }
    const sweep = (t * 9) % 420
    if (sweep < W + 20) g.put2(S.vac, sweep - 14, 247)

    playing(g, t, s, track, k, state)
    // part of the way back, the number is how long it had been then
    const then = Math.round(s.minutes * k), back = slid(state, 'night').x < 0
    heading(g, t, back ? { ...track, lead: then < 60 ? `${then}m` : `${Math.floor(then / 60)}h${then % 60 ? ` ${then % 60}m` : ''}`, caption: 'Into the longest session' } : track, { glass: '#6fb0ff' })
    answer(g, t, state, 'cat', wx + 14, sill - 12)
    hint(g, t, state, 4.3, 'night', 'Drag the night')
    talk(g, t, state, state.hint ? 7.5 : 4.5, () => [dx + 36, dy + 9])
  },
}
const STAR = ['..y..', 'yyyyy', '.yyy.', 'yy.yy']
// a clock on the wall at `h` hours
function clock(g, cx, cy, r, h) {
  g.disc(cx + 0.5, cy + 0.5, r + 1, '#1c1020'); g.disc(cx + 0.5, cy + 0.5, r, '#c9a24a'); g.disc(cx + 0.5, cy + 0.5, r - 1.6, '#fff8e4')
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.dot(Math.round(cx + Math.sin(a) * (r - 3)), Math.round(cy - Math.cos(a) * (r - 3)), i % 3 ? '#b9ae98' : '#4a2f34') }
  const hand = (turn, long, c) => g.line(cx, cy, cx + Math.sin(turn) * long, cy - Math.cos(turn) * long, c)
  hand(h * Math.PI / 6, r - 6, '#1c1020'); hand(h * Math.PI * 2, r - 3.5, '#e0563f'); g.dot(cx, cy, '#1c1020')
}
// what is on: whose night it is, its project and its day, and how far through it is
function playing(g, t, s, track, k, state) {
  const x = 5, y = 256, w = 230, h = 40, c = agentColor(s.agent)
  plate(g, x, y, w, h)
  portrait(g, s.agent, x + 5, y + 5, k < 1 ? { ...act.type(t, 5), legs: 0 } : act.wave(t, 5))
  const [who, day] = track.rows[0], left = x + 43
  g.say(s.project, left, y + 6, { face: widthOf('strong', s.project) <= 144 ? 'strong' : 'text', c: INKS.cream, max: 144 })
  g.say(`${who} · ${day}`, left, y + 18, { c: mix(c, '#ffffff', 0.35), max: 144 })
  for (let i = 0; i < 7; i++) { const b = 2 + Math.round(9 * Math.abs(Math.sin(t * BEAT * Math.PI * (1 + (i % 3) * 0.5) + i * 1.3)) * (0.4 + 0.6 * pulse(t))); g.rect(x + w - 34 + i * 4, y + 18 - b, 3, b, ['#74ecb0', '#ffcf2e', '#ff5fa8'][i % 3]) }
  const total = track.lead, bar = w - 43 - 10, at = Math.round(bar * k)
  const grip = held(state, 'night') || over(state, 'night') ? 4 : 2.5
  g.rect(left, y + 31, bar, 2, '#3b3048'); g.rect(left, y + 31, at, 2, c); g.disc(left + at + 0.5, y + 32, grip, '#ffffff')
  g.say(total, x + w - 8, y + 20, { align: 'right', c: '#cdbfa2' })
}

// ---- a rhythm: the year as twelve towers, each as tall as its month, played like keys

const WINTER = ['#2f4f96', '#6fa3d8', '#dff1fa'], SPRING = ['#6a4aa8', '#e08ac0', '#ffd6e0'], SUMMER = ['#1f6fb8', '#4fc0d8', '#fff0a8'], AUTUMN = ['#8a3a6a', '#e8744a', '#ffc76a']
const YEAR = [[WINTER, WINTER, 0], [WINTER, SPRING, 0.2], [WINTER, SPRING, 0.7], [SPRING, SPRING, 0], [SPRING, SUMMER, 0.35], [SPRING, SUMMER, 0.8], [SUMMER, SUMMER, 0], [SUMMER, AUTUMN, 0.15], [SUMMER, AUTUMN, 0.65], [AUTUMN, AUTUMN, 0], [AUTUMN, WINTER, 0.4], [AUTUMN, WINTER, 0.9]]
const BODY = ['#5f86c8', '#6f86d0', '#a07fd0', '#c878b8', '#d889a8', '#5fb08a', '#3fa8b8', '#48b0a0', '#c89a48', '#d0683f', '#a8566a', '#6a78b8']
const LAWN = ['#dfeaff', '#dfeaff', '#7fb86a', '#8fd07a', '#8fd07a', '#6fc07a', '#4fb088', '#5fae6a', '#a8b04a', '#c89a48', '#b8743c', '#dfeaff']
const ROOFTOP = ['mo-pine', 'mo-pine', 'mo-kite', 'mo-bloom', 'mo-tulipbed', 'mo-leafy', 'mo-shade', 'mo-sunflower', 'mo-turning', 'mo-jack', 'mo-maple', 'mo-fir']

const beat = {
  done: 3.4,
  paint(g, t, state) {
    const { data, track, crew } = state
    const ground = 230, pitch = 19, wide = 16, x0 = 7
    // the sky runs through the seasons, a strip at a time
    const month = (i) => { const [a, b, k] = YEAR[clamp(i, 0, 11)]; return a.map((c, j) => mix(c, b[j], k)) }
    for (let x = 0; x < W; x += 5) {
      const at = (x + 2 - x0) / pitch - 0.5, i = Math.floor(at), next = month(i + 1)
      const [p, q, r] = month(i).map((c, j) => mix(c, next[j], at - i))
      g.sky([[0, '#0a0a28'], [0.24, '#171648'], [0.5, p], [0.8, q], [1, r]], 0, ground, 17, x, 5)
    }
    stars(g, t, { n: 50, h: 90, seed: 51 })
    // each season's weather over its months
    const months = (a, n) => ({ x: x0 + a * pitch, w: n * pitch, y: 74, h: ground - 74 })
    falling(g, t, { n: 26, ...months(0, 2), colors: ['#ffffff', '#dfeaff'], speed: 16, sway: 4, seed: 3 })
    falling(g, t, { n: 18, ...months(2, 3), colors: ['#ffc4de', '#ff9fc8', '#ffffff'], speed: 13, sway: 7, size: 2, flutter: true, seed: 5 })
    falling(g, t, { n: 20, ...months(8, 3), colors: ['#ffb03f', '#e8602f', '#ffd86b'], speed: 17, sway: 8, size: 2, flutter: true, seed: 7 })
    falling(g, t, { n: 12, ...months(11, 1), colors: ['#ffffff', '#dfeaff'], speed: 16, sway: 4, seed: 9 })
    g.glow(x0 + 6.6 * pitch, 96, 26, '#ffb84a', 0.3, 1, 3); g.put2(S['sun-high'], x0 + 6.6 * pitch, 96)
    clouds(g, t, 'dusk', { y: 96, n: 3, h: 50, seed: 15, speed: 2 })

    const most = Math.max(...data.monthly, 1), best = data.monthly.indexOf(most)
    const tall = data.monthly.map((m, i) => (m ? Math.max(3, Math.round(m / most * 104)) : 0) * ease.back(span(t, 0.35 + i * 0.09, 0.95 + i * 0.09)))
    // the crew goes over the roofs in a row, a roof a beat, off one end of the year and in at the other
    const line = crew.slice(0, 4), RUN = 15
    const hops = line.map((id, j) => {
      const u = t * BEAT + 6.4 - j * 2.02, n = Math.floor(u), k = clamp((u - n) / 0.62)
      return { id, j, from: ((n % RUN) + RUN) % RUN - 1, k, rest: (u - n - 0.62) / 0.38 }
    })
    const pressed = Array(12).fill(0)
    for (const hop of hops) { const to = hop.from + 1; if (to < 12 && to >= 0 && hop.k >= 1) pressed[to] = Math.max(pressed[to], 1 - clamp(hop.rest)) }
    // a finger presses harder than they do, and the key sings
    data.monthly.forEach((_, i) => { const s = since(state, t, `beat/${i}`); if (s < 0.7) pressed[i] = Math.max(pressed[i], 2.4 * (1 - ease.out(s / 0.7))); spot(state, `beat/${i}`, x0 + i * pitch - 1, 84, pitch, ground - 60) })
    const top = (i) => (i < 0 || i > 11 ? ground + 24 : ground - tall[i] + pressed[i] * 3)
    data.monthly.forEach((m, i) => {
      const x = x0 + i * pitch, y = Math.round(top(i)), h2 = ground - y
      if (!m) {
        // nothing built that month: its garden, on the ground
        const s = S[ROOFTOP[i]], k = span(t, 0.5 + i * 0.09, 0.9 + i * 0.09)
        g.rect(x - 1, ground - 2, wide + 2, 2, LAWN[i], k)
        if (s) g.put2({ ...s, x: 0, y: 0 }, x + (wide - s.w) / 2, ground - 2 - s.h, { a: k })
        return
      }
      if (h2 <= 0) return
      const won = i === best, c = won ? ink('#ffc23c') : ink(BODY[i])
      key(g, x, y, wide, h2, c, t, i, Math.min(1.4, pressed[i]), won)
      if (over(state, `beat/${i}`)) g.shine(x, y, wide, h2, '#ffffff', 0.12)
      const s = S[ROOFTOP[i]]
      if (s && tall[i] > 2) g.put2({ ...s, x: 0, y: 0 }, x + (wide - s.w) / 2, y - s.h)
      if (i < 2 || i === 11) { g.rect(x - 1, y - 1, wide + 2, 2, '#ffffff'); for (let j = 0; j < wide; j += 3) g.rect(x + j, y + 1, 2, 1 + (rnd(i, j) < 0.4 ? 2 : 0), '#e8f2ff') }
    })
    for (const { id, j, from, k } of hops) {
      if (t < 1.3 + j * 0.1) continue
      const at = (i) => (i < 0 ? -26 : i > 11 ? W + 4 : x0 + i * pitch - 5)
      const y0 = top(from), y1 = top(from + 1), up = 15 + Math.max(0, y0 - y1) * 0.35
      const x = lerp(at(from), at(from + 1), k), y = lerp(y0, y1, k) - 4 * up * k * (1 - k)
      person(g, id, x, y - 15, k < 1 ? { arms: ['raise', 'raise'], eyes: [2, k < 0.5 ? -1 : 1], legs: k < 0.5 ? 1 : 2 } : { arms: ['out', 'out'], sink: 1, eyes: [2, 0], shut: true })
      if (k >= 1 && from >= -1 && from < 11) for (const s of [-1, 1]) g.dot(x + 12 + s * (9 + hops[j].rest * 5), y - 1 - hops[j].rest * 3, '#ffffff', 0.8 * (1 - hops[j].rest))
    }
    g.rect(0, ground, W, H - ground, '#150f24'); g.rect(0, ground, W, 1, '#fff4dc', 0.5); g.rect(0, ground + 1, W, 1, '#000', 0.5)
    data.monthly.forEach((m, i) => {
      const x = x0 + i * pitch + wide / 2, k = span(t, 0.6 + i * 0.09, 0.9 + i * 0.09), n = m / 60
      g.say('JFMAMJJASOND'[i], x, ground + 4, { face: 'strong', align: 'center', c: i === best ? '#ffcf2e' : INKS.cream, a: k })
      g.say(!m ? '-' : n < 1 ? '<1' : n < 999.5 ? String(Math.round(n)) : `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k`, x, ground + 14, { align: 'center', c: i === best ? '#ffcf2e' : '#a89cc0', a: k })
    })
    // what else kept time
    const icons = { streak: FLAME, day: SUNNY, hour: ALARM, scale: BARS }, n = track.plates.length, w = Math.floor((W - 8 - 4 * (n - 1)) / Math.max(1, n))
    track.plates.forEach(([icon, value, label], i) => {
      const k = ease.back(span(t, 1.7 + i * 0.16, 2.2 + i * 0.16)), x = 4 + i * (w + 4), y = 256 + Math.round((1 - k) * 50)
      if (k <= 0) return
      plate(g, x, y, w, 40)
      const art = icons[icon]
      g.put2(pixels(art.rows, art.ink), x + 6, y + 6 - (Math.floor(t * BEAT) % 2 && i === 0 ? 1 : 0))
      g.say(value, x + 19, y + 7, { face: widthOf('strong', value) <= w - 23 ? 'strong' : 'text', c: '#ffe27a', max: w - 23 })
      evenTo('text', label, w - 11).slice(0, 2).forEach((line, j) => g.say(line, x + 6, y + 19 + j * 9, { c: '#cdbfa2' }))
    })
    heading(g, t, track, { glass: '#ff7a6b' })
    for (const tap of state.play?.taps ?? []) if (tap.id.startsWith('beat/')) tune(g, t - tap.t, x0 + Number(tap.id.slice(5)) * pitch + 7, top(Number(tap.id.slice(5))) - 4, tap.n + tap.x, 5)
    const mouth = (i) => [x0 + i * pitch + 8, Math.round(top(i)) - 12]
    data.monthly.forEach((_, i) => answer(g, t, state, `beat/${i}`, ...mouth(i)))
    hint(g, t, state, 3.7, 'beat/6', 'Play the year')
    talk(g, t, state, state.hint ? 6.9 : 4, () => mouth(best))
  },
}
const FLAME = { rows: ['....r....', '...rr....', '...rrr...', '..rrorr..', '.rroorr..', '.rooyorr.', '.royyyor.', '.royyyor.', '..royor..', '...rrr...'], ink: { r: '#ff5a3c', o: '#ff9d3c', y: '#ffe27a' } }
const SUNNY = { rows: ['ccccccccc', 'crcrcrcrc', 'wwwwwwwww', 'wwwwgwwww', 'wgwgggwgw', 'wwgggggww', 'wwwgggwww', 'wwgwwwgww', 'wwwwwwwww', '.ddddddd.'], ink: { c: '#e07a61', r: '#ffd8c8', w: '#fff8e4', g: '#f0a028', d: '#8f8778' } }
const BARS = { rows: ['......yyy', '......yyy', '......yyy', '...ooooyy', '...oooyyy', '...oooyyy', 'rrroooyyy', 'rrroooyyy', 'rrroooyyy', 'ddddddddd'], ink: { r: '#ff7a5c', o: '#ff9d3c', y: '#ffe27a', d: '#8f8778' } }
const ALARM = { rows: ['.gg...gg.', 'ggwwwwwgg', '.wwwrwww.', 'wwwwrwwww', 'wwwwrwwww', 'wwwwrrrww', 'wwwwwwwww', '.wwwwwww.', '..wwwww..', '.d.....d.'], ink: { g: '#f0a028', w: '#fff8e4', r: '#3a2a4c', d: '#b9ae98' } }
// a month's tower, one key of the year: its windows light when somebody lands on it
function key(g, x, y, w, h, c, t, seed, hit, won) {
  g.rect(x + 2, y + 2, w, h, '#0a0618', 0.3)
  g.rect(x, y, w, h, c); g.rect(x, y, 2, h, mix(c, '#ffffff', 0.35)); g.rect(x + w - 3, y, 3, h, mix(c, '#1a1040', 0.4))
  g.inside(x, y, w, h, () => {
    for (let wy = 8; wy < h; wy += 8) for (let wx = 3; wx < w - 4; wx += 5) {
      const lit = hit > 0.1 || rnd(wx + seed * 31, wy + Math.floor(t * 0.5 + rnd(wx, wy) * 3)) < 0.55
      g.rect(x + wx, y + wy, 3, 4, lit ? '#fff2b8' : mix(c, '#1a1040', 0.55))
      if (lit) g.rect(x + wx, y + wy + 2, 3, 2, '#ffd36b')
    }
  })
  g.rect(x - 1, y, w + 2, 1, mix(c, '#ffffff', 0.7)); g.rect(x - 1, y + 1, w + 2, 2, mix(c, '#ffffff', 0.2)); g.rect(x, y + 3, w, 1, mix(c, '#1a1040', 0.5))
  if (hit > 0) g.shine(x - 3, y - 4, w + 6, h + 4, '#fff0b0', 0.24 * hit)
  if (won) {
    if (h > 14) { g.rect(x + 3, y + 5, 10, 8, '#7a3f10'); g.put2({ ...S['mo-crown'], x: 0, y: 0 }, x + 4.5, y + 6) }
    const s = Math.floor(t * 4) % 8
    if (s < 4) { const [sx, sy] = [[2, 12], [12, 30], [4, 52], [11, 74]][s]; if (sy < h) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) g.dot(x + sx + a, y + sy + b, '#ffffff', a || b ? 0.6 : 1) }
  }
}

// ---- the credits: they roll on the big screen over the office's sign, the cast bows, and rockets go up

const STAIRS = [39, 201] // the doors of the roof's two stair huts
const credits = {
  done: 4.4,
  paint(g, t, state) {
    const { track, crew } = state
    const roof = 263
    g.sky(NIGHT, 0, 290, 20)
    stars(g, t, { n: 60, h: 160, seed: 61 })
    skyline(g, 280, t, { x: 50 })
    // rockets: a burst every so often, somewhere new, over the city
    const COLORS = [['#ffcf2e', '#ff9d4a', '#ff5f7a'], ['#4fe3ff', '#a983f2', '#ff5fa8'], ['#74ecb0', '#ffcf2e', '#4fe3ff'], ['#ff5fa8', '#ffcf2e', '#ffffff']]
    if (t > 2.2) for (let i = 0; i < 6; i++) {
      const life = 1.7, u = (t - 2.2) / life + i / 6, n = Math.floor(u), v = u - n
      if (t - 2.2 < (n + 1 - i / 6 - 1) * life) continue
      const seed = n * 6 + i, x = [22, 216, 30, 210, 16, 224][i] + rnd(seed, 1) * 14 - 7, y = 84 + rnd(seed, 2) * 84
      if (v < 0.24) { const up = v / 0.24; for (let j = 0; j < 7; j++) g.dot(x + Math.sin(j) * 0.4, lerp(262, y, ease.out(up)) + j * 2, j ? '#ffb35c' : '#ffffff', 1 - j / 8, 1) }
      else burst(g, x, y, (v - 0.24) / 0.76, COLORS[seed % 4], { r: 38, seed, rays: 26 })
    }
    for (const [x, side] of [[26, 1], [214, -1]]) g.beam(x, roof, Math.PI + side * (0.16 + 0.2 * Math.sin(t * 0.8 + side)), 230, side > 0 ? '#ffd9a0' : '#a8c8ff', 0.2 * span(t, 0.4, 1), 0.09)
    if (t > 2.4) falling(g, t, { n: 34, y: 60, h: H - 60, colors: CONFETTI, speed: 30, sway: 8, size: 2, flutter: true, seed: 14, a: clamp((t - 2.4) * 2) })
    // the screen on its scaffold
    const x = 42, y = 82, w = 156, h = 104
    for (const px of [58, 118, 178]) { g.rect(px, y + h, 3, roof - y - h, '#3b332d'); g.rect(px, y + h, 1, roof - y - h, '#5a4d42') }
    g.glow(120, y + h / 2, 118, '#ffdf9a', 0.12, 0.8, 4)
    g.rect(x - 5, y - 5, w + 10, h + 10, '#0c0812'); g.rect(x - 4, y - 4, w + 8, h + 8, '#4a3a2c'); g.rect(x - 4, y - 4, w + 8, 1, '#8a6a48'); g.rect(x - 1, y - 1, w + 2, h + 2, '#0c0812')
    for (let i = 0; i < 36; i++) { const a = i < 27 ? [x - 3 + i * 6, i % 2 ? y - 3 : y + h + 2] : [i % 2 ? x - 3 : x + w + 2, y + 6 + (i - 27) * 11]; const lit = (Math.floor(t * 7) + i) % 3 === 0; g.dot(a[0], a[1], lit ? '#fff2b0' : '#7a5d2a'); if (lit) g.glow(a[0] + 0.5, a[1] + 0.5, 2.5, '#ffcf6b', 0.35) }
    g.inside(x, y, w, h, () => reel(g, x, y, w, h, t, track))
    roofSign(g, 60, 193, t, { on: (i) => buzz(span(t, 0.3 + i * 0.07, 0.7 + i * 0.07), i), posts: roof - 220 })
    // the cast in a row for its bow, the light on it, the helpers running in at the front
    const cast = crew.slice(0, 6), pitch = Math.min(38, 170 / cast.length), from = 120 - pitch * (cast.length - 1) / 2
    g.shape([[34, roof], [206, roof], [190, roof - 34], [50, roof - 34]], '#ffe2a0', 0.1, 1)
    // all of them come up the stairs: a hut at either end of the roof, whose door they step out of
    g.put2(S['rf-antenna'], 183, roof - 23)
    g.put2(S['rf-hut'], STAIRS[0] - 9, roof - 17); g.put2(S['rf-hut'], STAIRS[1] - 13, roof - 17, { flip: 22 })
    cast.forEach((id, i) => {
      const left = i < cast.length / 2, out = 1 + (left ? cast.length / 2 - i : i - cast.length / 2) * 0.16, k = ease.out(span(t, out, out + 0.8))
      if (!k) return
      const px = lerp(STAIRS[left ? 0 : 1], from + i * pitch, k) - 12, turn = Math.floor((t - 2) / 2.4) % 2
      person(g, id, px, roof - 15, k < 1 ? act.walk(t, i, 9) : turn ? act.cheer(t, 0) : { ...act.bow(t * 1.3), arms: ['out', 'out'] }, { ground: true, flip: !left, a: clamp((t - out) * 6) })
    })
    tower(g, roof, 2, { windows: (s, i, f, wy) => { if (rnd(i, f + 90) < 0.75) lightWindow(s, i, wy, ['#ffd36b', '#ffc25c', '#8fe3ff'][i % 3], { what: inside(i, f) }) } })
    // the helpers run across the front, one after the other, out of a hut and into the other, from either end by turns
    const run = STAIRS[1] - STAIRS[0]
    for (let i = 0; i < 9; i++) {
      const far = (t - 1.6) * 20 - i * run / 9, u = far % run
      if (far > 0) mini(g, crew[i % crew.length], (i % 2 ? STAIRS[1] - u : STAIRS[0] + u) - 5, roof - 6 - (Math.floor(t * 8 + i) % 2), { a: clamp(Math.min(u, run - u) / 5) })
    }
    // a rocket of the reader's own, from wherever the sky was touched
    spot(state, 'sky', 0, 0, W, 262)
    for (const tap of state.play?.taps ?? []) {
      const s = t - tap.t
      if (tap.id !== 'sky' || s < 0 || s > 2) continue
      if (s < 0.3) for (let j = 0; j < 9; j++) g.dot(tap.x + Math.sin(j) * 0.4, lerp(262, tap.y, ease.out(s / 0.3)) + j * 2, j ? '#ffb35c' : '#ffffff', 1 - j / 10, 1)
      else burst(g, tap.x, tap.y, (s - 0.3) / 1.7, COLORS[(tap.n + tap.x) % 4], { r: 44, seed: tap.n * 7 + tap.x, rays: 30 })
    }
    heading(g, t, track, { glass: '#ffc42e' })
    hint(g, t, state, 4.7, 'sky', 'Tap for fireworks', [70, 222])
    talk(g, t, state, state.hint ? 7.9 : 4.9, (n) => [from + (n % cast.length) * pitch, roof - 17, { max: 200 }])
  },
}
// the reel on the screen: the leader counts down, then the rows come up from the foot, like the end of a film
function reel(g, x, y, w, h, t, track) {
  const jump = rnd(Math.floor(t * 12), 5) < 0.06 ? 1 : 0
  const LEAD = 1.35
  if (t < LEAD) {
    const n = 3 - Math.floor(t / LEAD * 3), k = (t / LEAD * 3) % 1, cx = x + w / 2, cy = y + h / 2
    g.rect(x, y, w, h, '#d8c8a4')
    // the hand sweeps the frame dark, once a count
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i += 2) { const a = (Math.atan2(x + i - cx, cy - (y + j)) / (2 * Math.PI) + 1) % 1; if (a < k) g.rect(x + i, y + j, 2, 1, '#a8956c', 0.55) }
    g.rect(cx, y, 1, h, '#4a3a2c', 0.7); g.rect(x, cy, w, 1, '#4a3a2c', 0.7)
    for (const r of [46, 38]) for (let a = 0; a < 200; a++) g.dot(cx + Math.sin(a / 100 * Math.PI) * r, cy + Math.cos(a / 100 * Math.PI) * r, '#4a3a2c')
    const big = arcade(String(n), { size: 3, fill: ['#3a2a20', '#2a1c16'], edge: null, drop: null })
    g.put2(big, cx - big.wide / 2 + 1, cy - 14)
  } else {
    g.rect(x, y, w, h, '#17110f'); g.rect(x, y, w, h, '#ffd89a', 0.05)
    const rows = track.rows, pitch = Math.min(15, Math.floor((h - 18) / rows.length)), top = y + Math.round((h - pitch * rows.length) / 2) + 3
    const roll = (1 - ease.out(span(t, LEAD, 3.3))) * (h + 10)
    rows.forEach(([label, value], i) => {
      const at = top + i * pitch + roll + jump
      const half = Math.round(w * 0.55)
      g.say(label, x + half - 5, at, { align: 'right', c: '#cdbb98', max: half - 13 })
      g.say(value, x + half + 6, at, { face: 'strong', c: '#ffe27a', max: w - half - 14 })
    })
    // the card's rule and corners
    for (const [cx, cy, sx, sy] of [[x + 4, y + 4, 1, 1], [x + w - 5, y + 4, -1, 1], [x + 4, y + h - 5, 1, -1], [x + w - 5, y + h - 5, -1, -1]]) { g.rect(Math.min(cx, cx + sx * 14), cy, 15, 1, '#c9a24a'); g.rect(cx, Math.min(cy, cy + sy * 10), 1, 11, '#c9a24a'); g.rect(cx + sx * 3 - (sx < 0 ? 2 : 0), cy + sy * 3 - (sy < 0 ? 2 : 0), 3, 3, '#f3dc8e') }
    g.rect(x + 22, y + 4, w - 44, 1, '#7a5d22'); g.rect(x + 22, y + h - 5, w - 44, 1, '#7a5d22')
  }
  // dust and scratches
  for (let i = 0; i < 5; i++) if (rnd(Math.floor(t * 14), i) < 0.3) g.dot(x + rnd(Math.floor(t * 14) + 3, i) * w, y + rnd(Math.floor(t * 14) + 7, i) * h, '#fff4dc', 0.5)
  if (rnd(Math.floor(t * 6), 40) < 0.16) g.rect(x + rnd(Math.floor(t * 6), 41) * w, y, 1, h, '#fff4dc', 0.13)
}

/** The cards by id, in no order (the year's own tracks give it). */
export const CARDS = { agents, projects, teams, genres, prompt, solo, busiest, beat, credits }
