// PURE: two of the Agent Recap's cards about when the work was done. The lights stayed on: a tower of twelve floors, a
// window a day, as bright as the day was long, the longest run of days strung with lights. Your office type: a badge of the
// office on its cord, a picture of the kind of office it was (lib/recap-facts.mjs) and what gave it away; its other side has
// the day hour by hour.
import { evenTo, widthOf } from './recap-type.mjs'
import { H, Sheet, W, clamp, ease, ink, lerp, mix, rnd, span } from './recap-stage.mjs'
import { BEAT, DAWN, DAY, DUSK, INKS, NIGHT, S, act, answer, falling, hint, kept, leap, mini, person, skyline, stars, talk, bubble } from './recap-set.mjs'
import { heading, shades } from './recap-titles.mjs'
import { dayOf } from './recap-facts.mjs'
import { flipped, since, spot } from './recap-touch.mjs'

// ---------------------------------------------------------------- the lights stayed on

const ROOF = 85, FLOOR = 14, X0 = 19, STEP = 7
// a day's light, from an ember to a blaze: by the square root of its share of the longest, or that one would be alone
const EMBERS = ['#5c3630', '#a85a30', '#ee9a3a', '#ffd873'].map((c) => ink(c)), OUT = '#171b3c'
const level = (m, most) => Math.min(3, Math.floor(Math.sqrt(m / most) * 4))
const places = new Map()
// where each day of a year has its window: [x, y, month]
function windows(year, n) {
  let all = places.get(`${year}|${n}`)
  if (!all) places.set(`${year}|${n}`, all = Array.from({ length: n }, (_, i) => { const d = dayOf(year, i), m = d.getUTCMonth(); return [X0 + (d.getUTCDate() - 1) * STEP, ROOF + 4 + m * FLOOR, m] }))
  return all
}
const days = {
  done: 3.6,
  paint(g, t, state) {
    const { data, track, crew } = state, { daily, year } = data, cal = state.facts?.calendar ?? { streak: { days: 0, from: 0 }, top: -1 }
    const at = windows(year, daily.length), most = Math.max(...daily.map((m) => m ?? 0), 1), foot = ROOF + 12 * FLOOR + 3, walk = 288
    g.sky(NIGHT, 0, 300, 18)
    stars(g, t, { n: 50, h: 84, seed: 71 })
    g.put2(front(foot), 0, ROOF - 5)
    // who lights each month: a helper with a lamp runs along its floor
    const run = (m) => X0 - 14 + span(t, 0.5 + m * 0.09, 2.3 + m * 0.09) * 236
    for (let m = 0; m < 12; m++) {
      const k = span(t, 0.3 + m * 0.05, 0.5 + m * 0.05)
      if (k > 0) g.say('JFMAMJJASOND'[m], 12.5, ROOF + 5 + m * FLOOR, { face: 'strong', align: 'center', c: '#e8d9bc', a: k })
    }
    daily.forEach((m, i) => {
      const [x, y, month] = at[i]
      if (m === null || run(month) < x) { return }
      const l = level(m, most), hum = l === 3 ? 0.06 * Math.sin(t * 3 + i) : 0
      if (l > 1) g.shine(x - 1, y - 1, 7, 10, '#ffb35c', (l - 1) * 0.12 + hum)
      g.rect(x, y, 5, 8, EMBERS[l]); g.rect(x, y, 5, 3, mix(EMBERS[l], '#ffffff', 0.12 + l * 0.12)); g.dot(x + 2, y, '#1a1220', 0.5); g.rect(x, y + 3, 5, 1, '#1a1220', 0.35)
    })
    // the longest run of days, strung with lights from its first window to its last
    const { streak } = cal, strung = Math.round(streak.days * ease.both(span(t, 2.6, 3.5)))
    if (streak.days > 2) for (let i = 0; i < strung; i++) {
      const [x, y, m] = at[streak.from + i], next = at[streak.from + i + 1]
      g.rect(x - (i ? 1 : 0), y - 2, i + 1 < streak.days && next?.[2] === m ? 8 : 6, 1, '#1d1420')
      const on = (Math.floor(t * 4) + i) % 3 !== 0, c = ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0'][i % 4]
      g.rect(x + 1, y - 2, 2, 2, on ? c : mix(c, '#1a1220', 0.55)); if (on) g.glow(x + 2, y - 1, 3, c, 0.4, 1, 2)
    }
    if (cal.top >= 0 && t > 2.8) { const [x, y] = at[cal.top], k = ease.bounce(span(t, 2.8, 3.4)); g.put2({ ...S['mo-crown'], x: 0, y: 0 }, x - 1, y - 5 - (1 - k) * 40) }
    for (let m = 0; m < 12; m++) {
      const x = run(m)
      if (t < 0.5 + m * 0.09 || x > W) continue
      mini(g, crew[m % crew.length], x - 10, ROOF + 6 + m * FLOOR - (Math.floor(t * 12 + m) % 2))
      g.rect(x + 1, ROOF + 6 + m * FLOOR, 2, 3, '#fff2b0'); g.glow(x + 2, ROOF + 7 + m * FLOOR, 8, '#ffcf6b', 0.5)
    }
    // the street, and what a window's light says
    g.rect(0, foot, W, H - foot, '#130f22'); skyStrip(g, foot, walk, t)
    g.rect(0, walk, W, 2, INKS.walk); g.rect(0, walk, W, 1, '#7a7064'); g.rect(0, walk + 2, W, H, '#0c0914')
    for (const x of [30, 210]) { g.rect(x, walk - 24, 1, 24, '#3a3540'); g.rect(x - 1, walk - 27, 3, 4, '#ffe9a0'); g.glow(x + 0.5, walk - 25, 13, '#ffcf6b', 0.4); g.disc(x + 0.5, walk + 1, 16, '#ffcf6b', 0.12, 1, 0.16) }
    const spots = crew.slice(0, 5).map((_, i, all) => Math.round(120 + (i - (all.length - 1) / 2) * 34))
    crew.slice(0, 5).forEach((id, i) => {
      const k = ease.out(span(t, 1.2 + i * 0.12, 2.2 + i * 0.12)), x = lerp(i < 2 ? -30 : W + 10, spots[i] - 12, k)
      person(g, id, x, walk - 15 - leap(state, t, 'days', 10), k < 1 ? act.walk(t, i, 9) : { ...act.stand(t, i), eyes: [i < 2 ? 1 : -1, -2] }, { ground: true, flip: i >= 2 })
    })
    const k = span(t, 2, 2.4), hours = (m) => (m < 60 ? `${m}m` : `${Math.round(m / 60)}h`)
    if (k > 0) {
      const last = `${hours(most)}`, w = widthOf('text', last)
      g.say(last, W - 6, 291, { align: 'right', c: '#cdbfa2', a: k })
      for (let i = 0; i < 5; i++) g.rect(W - 14 - w - (4 - i) * 6, 292, 5, 6, i ? EMBERS[i - 1] : OUT, k)
      g.say('Off', W - 47 - w, 291, { align: 'right', c: '#8f86a8', a: k })
    }
    heading(g, t, track, { glass: '#ffb052' })
    // a pointer over the windows reads them, day by day
    const p = state.play?.at, i = p && t > 2.4 ? at.findIndex(([x, y]) => p[0] >= x - 1 && p[0] < x + 6 && p[1] >= y - 3 && p[1] < y + 11) : -1
    spot(state, 'days', X0 - 2, ROOF, 31 * STEP + 2, 12 * FLOOR, { slide: true })
    if (cal.top >= 0) spot(state, `days/${cal.top}`, at[cal.top][0] - 1, at[cal.top][1] - 3, 7, 14)
    if (i >= 0) {
      const [x, y, m] = at[i]
      g.rect(x - 1, y - 1, 7, 1, '#ffffff'); g.rect(x - 1, y + 8, 7, 1, '#ffffff'); g.rect(x - 1, y, 1, 8, '#ffffff'); g.rect(x + 5, y, 1, 8, '#ffffff')
      bubble(g, state.facts.tell(`days/${i}`), x + 2, m < 3 ? y + 10 : y - 3, 1, { below: m < 3 })
      return
    }
    if (cal.top >= 0) answer(g, t, state, `days/${cal.top}`, at[cal.top][0] + 2, at[cal.top][1] - 6)
    hint(g, t, state, 3.9, 'days', 'Slide over the days')
    talk(g, t, state, state.hint ? 7.1 : 4.1, (n) => [spots[n % spots.length], walk - 15, { max: 200 }])
  },
}
// the tower's face, every window dark
function front(foot) {
  return kept(`days${foot}`, W, foot - ROOF + 5, (s) => {
    const h = foot - ROOF + 5
    s.rect(2, 0, 236, h, '#3a2a33')
    s.tile(S.brick, 2, 0, 236, h, { a: 0.5 })
    s.rect(2, 0, 236, h, '#150f22', 0.5)
    for (let y = 5; y < h; y += 12) for (const [x, w, low, lw] of [[2, 5, 2, 3], [235, 3, 236, 2]]) { s.rect(x, y, w, 6, INKS.stone); s.rect(x, y, w, 1, INKS.stoneHi); s.rect(x, y + 5, w, 1, INKS.stoneLo); s.rect(low, y + 6, lw, 6, INKS.stoneLo) }
    for (let m = 0; m < 12; m++) {
      const y = 5 + m * FLOOR
      s.rect(7, y + 13, 228, 1, '#57444a'); s.rect(7, y + 14, 228, 1, '#0c0812', 0.5)
      const long = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m]
      for (let d = 0; d < long; d++) { s.rect(X0 + d * STEP - 1, y + 3, 7, 10, '#1c1422'); s.rect(X0 + d * STEP, y + 4, 5, 8, OUT); s.dot(X0 + d * STEP + 1, y + 5, '#2c3468'); s.rect(X0 + d * STEP - 1, y + 13, 7, 1, '#7a6660') }
    }
    s.rect(0, 0, W, 1, INKS.stoneHi); s.rect(0, 1, W, 3, INKS.stone); s.rect(1, 4, 238, 1, INKS.stoneLo)
    for (let x = 1; x < W; x += 4) s.rect(x, 3, 2, 2, INKS.stoneLo)
  })
}
const skyStrip = (g, y, to, t) => { g.sky([[0, '#1c1840'], [1, '#5d3565']], y, to, 6); g.inside(0, y, W, to - y, () => skyline(g, to + 6, t, { x: 60 })); g.rect(0, y, W, 2, '#000', 0.5) }

// ---------------------------------------------------------------- your office type

// each kind's color, the sky of its picture and what is in it: painted in a box 52 × 48 whose floor is at y
const at = (g, name, x, y, o) => S[name] && g.put2({ ...S[name], x: 0, y: 0 }, x, y - S[name].h, o)
const ART = {
  night: { c: '#4c50c0', sky: NIGHT, paint(g, x, y, t, id) { stars(g, t, { n: 16, x, y: y - 46, w: 52, h: 34, seed: 5 }); g.put2(S.moon, x + 38, y - 33); skyline2(g, x, y - 6, '#120f26', '#f2c46a'); person(g, id, x + 12, y - 15, act.dance(t, 3), { ground: true }) } },
  early: { c: '#f08a3c', sky: DAWN, paint(g, x, y, t, id) { g.put2(S['sun-low'], x + 37, y - 22); g.glow(x + 37, y - 22, 20, '#fff0b0', 0.4); skyline2(g, x, y - 5, '#6a78a4', '#ffe9b0'); person(g, id, x + 8, y - 15, { ...act.stand(t, 3), arms: ['out', 'up'] }, { ground: true }); cup(g, x + 31, y - 12, t) } },
  office: { c: '#4f9ad6', sky: DAY, paint(g, x, y, t, id) { skyline2(g, x, y - 5, '#8fb4d8', '#e8f4ff'); at(g, 'rm-cal', x + 39, y - 22); person(g, id, x + 12, y - 15, act.wave(t, 1), { ground: true }) } },
  weekend: { c: '#2fae98', sky: DAY, paint(g, x, y, t, id) { g.rect(x, y - 6, 52, 6, '#f0d8a0'); g.rect(x, y - 9, 52, 3, '#3fa8c8'); at(g, 'mo-shade', x + 32, y - 1); at(g, 'mo-kite', x + 6, y - 32 + Math.round(Math.sin(t * 2) * 2)); person(g, id, x + 8, y - 17, { ...act.stand(t, 3), shut: true }, { ground: true }) } },
  marathon: { c: '#d8603c', sky: DUSK, paint(g, x, y, t, id) { skyline2(g, x, y - 5, '#2d1d48', '#ffc46a'); person(g, id, x + 12, y - 15, act.walk(t, 2, 11), { ground: true }); for (let i = 0; i < 4; i++) g.rect(x + 2 + ((i * 17 - t * 60) % 52 + 52) % 52, y - 4 - i * 3, 6, 1, '#fff4dc', 0.5) } },
  conductor: { c: '#a9569a', sky: NIGHT, paint(g, x, y, t, id, crew) { person(g, id, x + 13, y - 23, { arms: Math.floor(t * BEAT) % 2 ? ['high', 'out'] : ['out', 'high'], shut: Math.floor(t * BEAT) % 4 === 0 }); g.rect(x + 14, y - 8, 24, 8, '#5a3a4c'); g.rect(x + 14, y - 8, 24, 1, '#8a5a6c'); for (const [i, dx] of [1, 39].entries()) mini(g, crew[(i + 1) % crew.length], x + dx, y - 6 - (Math.floor(t * BEAT * 2 + i) % 2)) } },
  juggler: { c: '#e0604a', sky: DUSK, paint(g, x, y, t, id) { person(g, id, x + 12, y - 15, { arms: ['up', 'up'], eyes: [0, -1] }, { ground: true }); for (let i = 0; i < 4; i++) { const v = (t * 0.7 + i / 4) % 1; g.put2(S.crate, x + 2 + v * 38, y - 20 - Math.sin(v * Math.PI) * 24, { tint: ['#55c5b1', '#ffcf2e', '#c58fd8', '#6f91dc'][i], by: 0.5 }) } } },
  loyal: { c: '#c2456a', sky: DUSK, paint(g, x, y, t, id) { person(g, id, x + 6, y - 15, { arms: ['out', 'point'], shut: true }, { ground: true }); g.put2(S.crate, x + 34, y - 8, { tint: '#ff7a9c', by: 0.5 }); g.rect(x + 38, y - 8, 2, 8, '#fff4dc'); g.put2(S['co-heart'], x + 35, y - 19 + Math.round(Math.sin(t * 2) * 2)); g.put2(S['co-heart'], x + 21, y - 32 - Math.round(Math.sin(t * 2) * 2)) } },
  house: { c: '#6f9a3f', sky: DAY, paint(g, x, y, t, id, crew) { skyline2(g, x, y - 5, '#8fb4d8', '#e8f4ff'); person(g, id, x + 12, y - 15, act.cheer(t, 1), { ground: true }); for (let i = 0; i < 4; i++) mini(g, crew[(i + 1) % crew.length], x + [1, 40, 2, 39][i], y - [6, 6, 15, 15][i] - (Math.floor(t * 4 + i) % 2)) } },
  library: { c: '#9a7440', sky: [[0, '#4a3320'], [1, '#7a5a34']], paint(g, x, y, t, id) { g.inside(x, y - 48, 52, 48, () => { for (const dx of [0, 27]) at(g, 'wk-shelves', x + dx, y - 10) }); person(g, id, x + 12, y - 15, { eyes: [0, 2], drop: true }, { ground: true }); g.rect(x + 17, y - 5, 16, 5, '#c2452f'); g.rect(x + 18, y - 5, 7, 4, '#fff8e4'); g.rect(x + 26, y - 5, 6, 4, '#f4ead0') } },
  lab: { c: '#2f98ae', sky: [[0, '#123a4c'], [1, '#2f7486']], paint(g, x, y, t, id) { person(g, id, x + 4, y - 15, { arms: ['out', 'point'], eyes: [2, 0] }, { ground: true }); g.shape([[x + 33, y - 14], [x + 39, y - 14], [x + 46, y - 1], [x + 27, y - 1]], '#dff3ff', 0.4); g.shape([[x + 31, y - 8], [x + 41, y - 8], [x + 45, y - 1], [x + 28, y - 1]], '#74ecb0'); for (let i = 0; i < 4; i++) { const v = (t * 0.6 + i / 4) % 1; g.rect(x + 35 + Math.sin(v * 8 + i) * 3, y - 10 - v * 26, 2, 2, '#b8ffd8', 1 - v) } } },
  round: { c: '#7a6fd0', sky: NIGHT, paint(g, x, y, t, id) { stars(g, t, { n: 12, x, y: y - 46, w: 52, h: 34, seed: 9 }); person(g, id, x + 12, y - 15, act.dance(t, 3), { ground: true }) } },
}
/** The kinds there are. */
export const SIGHTS = Object.keys(ART)
const art = (kind) => ART[kind] ?? ART.round
/** What a kind of office looks like, 52 × 48 at (x, y), with one of the cast in it. */
export function sight(g, kind, x, y, t, id, crew) {
  g.sky(art(kind).sky, y, y + 48, 8, x, 52)
  g.inside(x, y, 52, 48, () => { g.rect(x, y + 46, 52, 2, '#1a1030', 0.35); art(kind).paint(g, x, y + 47, t, id, crew) })
}
/** The color of its poster. */
export const coatOf = (kind) => mix(art(kind).c, '#ffffff', 0.22)
// a town along the foot of the picture
function skyline2(g, x, y, c, light) {
  for (let i = 0, l = 0; l < 52; i++) { const w = 6 + Math.floor(rnd(i, 3) * 7), h = 5 + Math.floor(rnd(i, 4) * 13); g.rect(x + l, y - h, Math.min(w, 52 - l), h + 6, c); for (let wy = 2; wy < h; wy += 3) if (rnd(i, wy) < 0.5 && l + 3 < 50) g.rect(x + l + 2, y - h + wy, 1, 1, light); l += w }
}
const cup = (g, x, y, t) => { g.rect(x, y, 6, 6, '#fff8e4'); g.rect(x, y + 2, 6, 2, '#e07a61'); g.rect(x + 6, y + 1, 2, 3, '#fff8e4'); for (let i = 0; i < 2; i++) { const v = (t * 0.7 + i / 2) % 1; g.dot(x + 2 + i * 2 + Math.sin(v * 7), y - 1 - v * 8, '#ffffff', 1 - v) } }

const BW = 140, BH = 176
const card = new Sheet(BW, BH)
// the badge's paper: a plate with round corners, its head in the kind's color
function paper(c, year) {
  const g = card
  g.px.fill(0)
  g.rect(1, 0, BW - 2, BH, '#241430'); g.rect(0, 1, BW, BH - 2, '#241430')
  g.rect(2, 1, BW - 4, BH - 2, '#fff6e2'); g.rect(1, 2, BW - 2, BH - 4, '#fff6e2'); g.rect(2, BH - 3, BW - 4, 2, '#dccaa6'); g.rect(BW - 3, 3, 1, BH - 6, '#efe0c0')
  g.rect(1, 2, BW - 2, 20, c); g.rect(2, 1, BW - 4, 1, mix(c, '#ffffff', 0.45)); g.rect(1, 20, BW - 2, 2, mix(c, '#1a1030', 0.4))
  g.rect(BW / 2 - 11, 4, 22, 5, '#1a1030'); g.rect(BW / 2 - 10, 3, 20, 7, '#1a1030'); g.rect(BW / 2 - 10, 5, 20, 3, '#07040d')
  g.say('THE OFFICE', 7, 12, { face: 'tiny', c: '#fff6e2', gap: 1 }); g.say(String(year), BW - 7, 12, { face: 'tiny', align: 'right', c: '#fff6e2', gap: 1 })
  return g
}
function face(t, state, c, k) {
  const { data, crew, track } = state, { kind } = track, dark = '#2a1a3c', g = paper(c, data.year)
  g.rect(7, 28, 56, 52, dark); g.rect(8, 29, 54, 50, '#ffffff'); sight(g, kind.id, 9, 30, t, crew[0], crew)
  evenTo('strong', kind.name, 64).forEach((line, i) => g.say(line, 69, 32 + i * 10, { face: 'strong', c: dark }))
  const n = data.totals.sessions, sessions = (figure) => `${figure} ${n === 1 ? 'session' : 'sessions'}`, whole = sessions(n.toLocaleString('en-US'))
  const no = [widthOf('text', whole) <= 66 ? whole : sessions(`${(n / 1000).toFixed(n < 99_950 ? 1 : 0)}k`), `${crew.length} agent ${crew.length === 1 ? 'type' : 'types'}`]
  no.forEach((line, i) => g.say(line, 69, 58 + i * 11, { c: '#6a5474', max: 66 }))
  g.rect(8, 86, BW - 16, 1, '#dccaa6')
  kind.traits.forEach(([label, value, far], i) => {
    const y = 92 + i * 19, on = ease.out(span(t, 1.5 + i * 0.18, 2.3 + i * 0.18)), room = BW - 16
    g.say(label, 8, y, { c: '#4a365c' }); g.say(value, BW - 8, y, { face: 'strong', align: 'right', c: dark })
    g.rect(8, y + 10, room, 4, '#e6d6b4'); g.rect(8, y + 10, room * far * on, 4, c); g.rect(8, y + 10, room * far * on, 1, mix(c, '#ffffff', 0.4))
  })
  // the stripes a reader at the door would scan: the day's hours, the busier the wider
  const hours = data.hours ?? [], most = Math.max(...hours, 1)
  for (let i = 0; i < 24; i++) g.rect(9 + i * 5, 151, Math.max(1, Math.round((hours[i] ?? 0) / most * 4)), 14, dark)
  g.say('Turn me over', BW / 2, 167, { face: 'tiny', align: 'center', c: '#a08c78', a: k })
  return g
}
function back(t, state, coat) {
  const { data } = state, hours = data.hours ?? Array(24).fill(0), g = paper(coat, data.year), dark = '#2a1a3c', most = Math.max(...hours, 1), top = hours.indexOf(most), y0 = 146, tall = 74
  g.say('Your day, by the hour', BW / 2, 29, { face: 'strong', align: 'center', c: dark, max: BW - 10 })
  g.say(`Rush hour: ${top % 12 || 12} ${top < 12 ? 'am' : 'pm'}`, BW / 2, 41, { align: 'center', c: '#6a5474' })
  for (let i = 1; i < 4; i++) g.rect(10, y0 - i * tall / 3, 120, 1, '#eadbb8')
  hours.forEach((m, i) => {
    const h = m ? Math.max(1, Math.round(m / most * tall)) : 0, dusk = i >= 20 || i < 6, c = i === top ? '#ff8a3c' : dusk ? '#4c50c0' : '#f0b83c'
    g.rect(10 + i * 5, y0 - h, 4, h, c); if (h > 1) g.rect(10 + i * 5, y0 - h, 4, 1, mix(c, '#ffffff', 0.5))
  })
  g.rect(9, y0, 122, 1, dark)
  ;[['12', 0], ['6', 6], ['12', 12], ['6', 18]].forEach(([words, i]) => { g.rect(12 + i * 5, y0 + 1, 1, 2, dark); g.say(words, 12.5 + i * 5, y0 + 5, { align: 'center', c: '#6a5474' }) })
  g.rect(20, 164, 5, 5, '#f0b83c'); g.say('by day', 28, 163, { c: '#6a5474' }); g.rect(72, 164, 5, 5, '#4c50c0'); g.say('after dark', 80, 163, { c: '#6a5474' })
  return g
}
// rays from the badge outward, in two tones, turning: each pixel's place around it, once
let around = null
function rays(g, turn, a, b) {
  if (!around) { around = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) around[y * W + x] = Math.round((Math.atan2(y - 170, x - 120) / (2 * Math.PI) + 1) * 256) & 255 }
  const r = Math.round(turn) & 255, one = ink(a), two = ink(b)
  for (let i = 0; i < around.length; i++) g.px[i] = ((around[i] + r) & 31) < 16 ? one : two
}
const type = {
  done: 3.4,
  paint(g, t, state) {
    const { track, crew } = state, { c } = art(track.kind.id)
    rays(g, t * 5, mix(c, '#1a1038', 0.52), mix(c, '#1a1038', 0.64))
    for (let i = 0; i < 5; i++) g.rect(0, i * 16, W, 16, '#0d0820', 0.62 - i * 0.12)
    g.glow(120, 172, 130, mix(c, '#ffffff', 0.3), 0.2, 1, 4)
    // it drops on its cord, and hangs there, never quite still
    const down = ease.bounce(span(t, 0.35, 1.25)), x = 50, y = 82 - Math.round((1 - down) * 250)
    const s = Math.max(0, t - 0.6), sway = Math.sin(s * 2.3) * (1.6 + 9 * Math.exp(-s * 1.3)), hit = since(state, t, 'badge'), turned = flipped(state, 'badge')
    // a tap turns it over: narrower, edge on, then its other side
    const flip = hit < 0.5 ? hit / 0.5 : 1, side = flip < 0.5 ? !turned : turned, wide = Math.abs(Math.cos(flip * Math.PI))
    const cx = 120 + sway * 0.1
    for (const from of [98, 142]) for (let i = 0; i < 4; i++) g.line(from + i, 0, cx - 2 + i, y + 6, i % 3 ? c : mix(c, '#1a1030', 0.5))
    const badge = side ? back(t, state, c) : face(t, state, c, clamp((t - 2.6) * 2) * (Math.sin(t * 4) > -0.4 ? 1 : 0.4))
    hang(g, badge, x, y, state.still ? () => 0 : (j) => sway * j / BH, Math.max(0.03, state.still ? 1 : wide))
    g.rect(cx - 3, y + 1, 7, 6, '#1a1030'); g.rect(cx - 2, y + 1, 5, 5, '#cfc8e6'); g.rect(cx - 2, y + 1, 5, 1, '#ffffff')
    spot(state, 'badge', x, y, BW, BH)
    // the crew comes to see what it says
    const spots = [22, 218, 48, 192].slice(0, crew.length), floor = H - 6
    g.rect(0, floor, W, 6, mix(c, '#0d0820', 0.8)); g.rect(0, floor, W, 1, mix(c, '#ffffff', 0.2))
    spots.forEach((px, i) => {
      const k = ease.out(span(t, 1.2 + i * 0.14, 2 + i * 0.14))
      if (k > 0) person(g, crew[i], lerp(i % 2 ? W + 20 : -40, px - 12, k), floor - 15, k < 1 ? act.walk(t, i, 9) : i % 2 ? act.dance(t, i + 2) : act.cheer(t, i), { ground: true, flip: i % 2 === 1 })
    })
    if (t > 1.2) falling(g, t, { n: 26, y: 70, h: H - 70, colors: [mix(c, '#ffffff', 0.5), '#ffcf2e', '#fff4dc'], speed: 30, sway: 7, size: 2, flutter: true, seed: 24, a: clamp((t - 1.2) * 2) })
    heading(g, t, track, { glass: mix(c, '#ffffff', 0.35), color: coatOf(track.kind.id), fill: shades(mix(c, '#ffffff', 0.3)) })
    hint(g, t, state, 3.7, 'badge', 'Turn it over', [104, 236])
    talk(g, t, state, state.hint ? 6.9 : 4, (n) => [spots[n % Math.min(2, spots.length)], floor - 17, { max: 200 }])
  },
}
// a sheet hung by its top edge: every row moved by `bend(j)`, and all of it `wide` (0 to 1) of its width, about its middle
function hang(g, s, x, y, bend, wide) {
  const half = s.w / 2, w = Math.max(2, Math.round(s.w * wide))
  for (let j = 0; j < s.h; j++) {
    const row = Math.round(y) + j
    if (row < 0 || row >= H) continue
    const l = Math.round(x + half - w / 2 + bend(j))
    for (let i = 0; i < w; i++) {
      const to = l + i, p = s.px[j * s.w + Math.min(s.w - 1, Math.floor((i + 0.5) / wide))]
      if (to >= 0 && to < W && p >>> 24) g.px[row * W + to] = p
    }
  }
}

/** The two cards by id. */
export const CALENDAR = { days, type }
