// PURE: the Agent Recap's busiest day. Everybody who worked that day is in one office, however many they were: the main
// sessions in front, the busiest of them first, each at a desk in its project's color, and the helpers behind them, smaller
// row by row to the windows at the far end. The day goes by from its first hour to its last: they come in at their own hour,
// those at work in it are lit, and at the end they all are. A pointer on the hours below goes back to any of them, and a tap
// on somebody says who it is and starts a wave.
import { widthOf } from './recap-type.mjs'
import { W, clamp, ease, lerp, mix, rampAt, rnd, span } from './recap-stage.mjs'
import { INKS, PROJECT, S, act, answer, code, falling, hint, micro, mini, person, skyAt, skyline, stars, talk } from './recap-set.mjs'
import { spot } from './recap-touch.mjs'
import { heading, worn } from './recap-titles.mjs'

const FAR = 119, NEAR = 250 // the floor, from under the windows to the edge of the picture
const RUN = [0.7, 4.6] // when the day goes by
const X0 = 12, PITCH = 9, BASE = 286, HIGH = 17 // the hours, a bar each

// ---------------------------------------------------------------- who sits where

// The sizes the cast comes in with the distance: full, small, tiny, a speck. For each row of a size, from the front, how
// tall it is and how many sit in it.
const SIZES = [
  { tall: [31, 28, 25], seats: [5, 6, 7] },
  { tall: [15, 14, 13, 12], seats: [13, 14, 16, 18] },
  { tall: [10, 9, 9, 8, 8, 8, 7], seats: [21, 22, 24, 25, 26, 28] },
  { tall: [5], seats: [34, 36, 38, 40] },
]
// how many rows of the first three, the closest look first; specks take what is left. The first with room for all is used.
const PLANS = [[3, 3, 9], [2, 4, 9], [1, 4, 9], [1, 2, 5], [1, 1, 3], [0, 2, 3], [0, 1, 2]]
function rowsFor(n) {
  let rows
  for (const plan of PLANS) {
    rows = []
    let y = NEAR
    const put = (size, i) => {
      const { tall, seats } = SIZES[size], h = tall[Math.min(i, tall.length - 1)]
      if (y - h < FAR) return false
      rows.push({ size, y, h, seats: seats[Math.min(i, seats.length - 1)] }); y -= h
      return true
    }
    plan.forEach((many, size) => { for (let i = 0; i < many && put(size, i); i++); })
    for (let i = 0; put(3, i); i++);
    if (rows.reduce((all, row) => all + row.seats, 0) >= n) break
  }
  return rows
}
// several of each, so mixed that no kind sits together
const weave = (pairs) => pairs.flatMap(([id, n]) => Array.from({ length: Math.max(0, n) }, (_, j) => [(j + 0.5) / n, id])).sort((a, b) => a[0] - b[0]).map(([, id]) => id)

// everybody, in the order of their seats; `from` the hour they came in, `at` whether they were at work in one
function everybody(day) {
  const { hours, desks = [], agents } = day
  const seated = (id) => desks.filter((d) => d.agent === id).length
  // The day says how many helpers an hour had, not which: they come one after another, and those of the hour before stay on
  // as long as the hours count more of them than there were.
  let spare = hours.reduce((all, h) => all + h.subagents, 0) - day.subagents, came = 0, before = 0
  const shift = hours.map(({ subagents: n }) => { const stay = clamp(spare, 0, Math.min(before, n)); spare -= stay; came = Math.min(day.subagents, came + n - stay); before = n; return [came - n, came] })
  const open = Math.max(0, hours.findIndex((h) => h.minutes || h.sessions || h.subagents))
  return [
    ...desks.map((d, i) => ({ id: d.agent, desk: i, from: d.hours?.[0] ?? open, at: (h) => d.hours?.includes(h) ?? true })),
    ...weave(agents.map((a) => [a.agent, a.sessions - seated(a.agent)])).map((id) => ({ id, from: open, at: () => true })),
    ...weave(agents.map((a) => [a.agent, a.subagents])).map((id, i) => ({ id, helper: true, from: Math.max(open, shift.findIndex(([, to]) => i < to)), at: (h) => i >= shift[h][0] && i < shift[h][1] })),
  ]
}
let last = null
// the whole room, worked out once a day: its rows with their seats from the middle out, who has each, and the day's hours
function room(day, projects) {
  if (last?.day === day) return last
  const all = everybody(day), rows = rowsFor(all.length)
  let next = 0
  for (const row of rows) {
    const n = Math.min(row.seats, all.length - next), first = Math.floor((row.seats - n) / 2), pitch = W / row.seats
    const order = Array.from({ length: n }, (_, i) => first + i).sort((a, b) => Math.abs(a - (row.seats - 1) / 2) - Math.abs(b - (row.seats - 1) / 2))
    row.pitch = pitch
    row.who = Array(row.seats).fill(null)
    for (const i of order) row.who[i] = { ...all[next], n: next++, x: Math.round((i + 0.5) * pitch), y: row.y }
  }
  const busy = day.hours.map((h) => h.minutes > 0 || h.sessions > 0 || h.subagents > 0), open = Math.max(0, busy.indexOf(true)), shut = busy.lastIndexOf(true) + 1 || 24
  // hours nobody worked go by quickly
  const pace = busy.map((on, h) => (h < open || h >= shut ? 0 : on ? 1 : 0.2)), whole = pace.reduce((a, b) => a + b, 0)
  const clock = (k) => { let left = k * whole, h = open; while (h < shut - 1 && left > pace[h]) left -= pace[h++]; return h + clamp(left / (pace[h] || 1)) }
  const color = (name) => { const i = projects.findIndex((p) => p.name === name); return PROJECT[(i < 0 ? day.projects.findIndex((p) => p.name === name) + 5 : i) % PROJECT.length] }
  last = { day, rows, open, shut, clock, more: all.length - next, colors: (day.desks ?? []).map((d) => color(d.project)), most: Math.max(1, ...day.hours.map((h) => h.minutes)) }
  last.peak = day.hours.findIndex((h) => h.minutes === last.most)
  return last
}

// ---------------------------------------------------------------- the seats

const DARK = '#140f2c'
const chance = (i, seed) => rnd(i, seed)
// a desk of the front rows, its owner behind it (`who`: null, nobody's), `k` how far that one has come in, `up` off the ground
function big(g, row, x, who, i, { on, k, up, t, ambient, color }) {
  const { y, pitch } = row, wide = Math.round(pitch) - 6, l = Math.round(x - wide / 2), dim = on ? 0 : 0.46
  g.rect(l + 1, y - 1, wide, 2, '#0a0718', 0.45)
  g.rect(x - 8, y - 23, 17, 13, mix('#2c2646', '#14102a', 1 - ambient)); g.rect(x - 7, y - 24, 15, 1, mix('#4a4270', '#1f1a3a', 1 - ambient))
  if (who && k > 0) {
    if (on) g.glow(x, y - 18, 20, '#7fd8ff', 0.24, 0.8, 3)
    const s = 7 + chance(i, 5) * 9, idle = Math.floor((t + chance(i, 6) * 40) / 2.2) % 7
    const pose = up > 0 ? { arms: ['raise', 'raise'], shut: up > 3, eyes: [0, -1] } : on ? { ...act.type(t, i + 3), eyes: idle === 0 ? [2, 0] : idle === 1 ? [-2, 0] : [0, 1], drop: false } : { arms: ['out', 'out'], legs: null, shut: true }
    person(g, who.id, x - 13, y - 27 + Math.round((1 - ease.back(k)) * 16) - up, pose, { tint: DARK, by: dim })
    // a helper wears the cap
    if (who.helper) { const top = y - 28 + Math.round((1 - ease.back(k)) * 16) - up; g.rect(x - 5, top, 9, 3, mix('#ffcf2e', DARK, dim)); g.rect(x - 5, top, 9, 1, mix('#fff0a0', DARK, dim)); g.rect(x + 3, top + 2, 5, 1, mix('#e0a020', DARK, dim)) }
    if (on) g.shine(x - 8, y - 20, 17, 8, '#9fe8ff', 0.09 + 0.04 * chance(Math.floor(t * 8), i))
  }
  const wood = mix('#d09a62', '#4a3350', (1 - ambient) * 0.6 + (on ? 0 : 0.16)), face = mix(who && who.desk !== undefined ? color : '#6f6a8c', '#1c1432', 0.34 + (1 - ambient) * 0.22 + (on ? 0 : 0.12))
  g.rect(l, y - 11, wide, 2, wood); g.rect(l, y - 11, wide, 1, mix(wood, '#ffffff', 0.4)); g.rect(l + 1, y - 9, wide - 2, 9, face); g.rect(l + 1, y - 9, wide - 2, 1, mix(face, '#0a0718', 0.45)); g.rect(l + 1, y - 9, 1, 9, mix(face, '#ffffff', 0.25))
  g.rect(l + 3, y - 6, wide - 6, 1, mix(face, '#ffffff', 0.16)); g.rect(l + 3, y - 3, wide - 6, 1, mix(face, '#0a0718', 0.3))
  // its laptop, back to us, and what else is on it
  const lid = on ? '#8289b4' : '#4f4b6c'
  if (who && k > 0.5) { g.rect(x - 7, y - 16, 15, 6, '#0f0b20'); g.rect(x - 6, y - 15, 13, 4, lid); g.rect(x - 6, y - 16, 13, 1, on ? '#d8f6ff' : '#6a6686'); g.rect(x, y - 14, 1, 2, on ? '#e8fbff' : '#6a6686') } else g.rect(x - 6, y - 12, 13, 1, '#5a5678')
  // now and then what it types gets away
  if (on && up <= 0) { const v = (t * 0.42 + chance(i, 11) * 5) % 5; if (v < 1) code(g, x + 9 + Math.sin(v * 6 + i) * 2, y - 20 - v * 15, i + Math.floor(t / 12), clamp((1 - v) * 3)) }
  const own = ['lv-cactus', 'lv-duck', 'lv-succ', 'lv-books', null, null][Math.floor(chance(i, 8) * 6)], mug = ['#e07a61', '#55c5b1', '#eec96f', '#6f91dc'][i % 4]
  if (own && S[own] && wide > 30) g.put2({ ...S[own], x: 0, y: 0 }, l + 2, y - 11 - S[own].h, { tint: DARK, by: 0.5 * (1 - ambient) + (on ? 0 : 0.2) }); else { g.rect(l + 4, y - 14, 3, 3, mix(mug, DARK, 0.4 * (1 - ambient))); g.rect(l + 4, y - 14, 3, 1, mix(mug, '#ffffff', 0.4)) }
  if (i % 3 === 1) { g.rect(l + wide - 9, y - 12, 6, 1, '#f4efe4', 0.6 + 0.4 * ambient); g.rect(l + wide - 8, y - 13, 5, 1, '#d8d0e6', 0.6 + 0.4 * ambient) }
}
// a bench of the rows behind, and who sits along it
function bench(g, row, seat, ambient, far) {
  const { y, size, who } = row, wood = mix(mix('#c08a5a', '#3a2a48', (1 - ambient) * 0.62), '#4a4578', far * 0.5)
  who.forEach((p, i) => {
    const x = Math.round((i + 0.5) * row.pitch), s = p ? seat(p) : null
    if (!s || s.k <= 0) { if (size === 1) g.rect(x - 4, y - 8, 9, 5, mix('#2c2646', '#17122e', 1 - ambient)); return }
    const up = s.up + (s.k < 1 ? Math.round(3 * Math.sin(s.k * Math.PI)) : 0), o = s.on ? undefined : { tint: DARK, by: 0.55 }
    if (size === 1) { if (s.on) g.shine(x - 7, y - 12, 15, 9, '#7fd8ff', 0.1); mini(g, p.id, x - 5, y - 9 - up, o) } else if (size === 2) micro(g, p.id, x - 3, y - 7 - up, o)
    else { const c = s.on ? s.color : mix(s.color, DARK, 0.6); g.rect(x - 2, y - 5 - up, 5, 3, c); g.dot(x - 1, y - 4 - up, '#1a1030'); g.dot(x + 1, y - 4 - up, '#1a1030') }
  })
  const top = size === 1 ? 4 : size === 2 ? 3 : 2
  g.rect(0, y - top, W, top, mix(wood, '#120c26', 0.42)); g.rect(0, y - top, W, 1, wood)
  // the light of what they have in front of them
  who.forEach((p, i) => {
    const s = p ? seat(p) : null
    if (!s || s.k <= 0) return
    const x = Math.round((i + 0.5) * row.pitch)
    if (size === 1) { g.rect(x - 2, y - 6, 5, 3, '#120c26'); g.rect(x - 2, y - 6, 5, 2, s.on ? '#d9dcf0' : '#5a5678') } else if (size === 2) g.rect(x - 1, y - 4, 3, 1, s.on ? '#a8f0ff' : '#4a4668'); else if (s.on) g.dot(x, y - 2, '#a8f0ff')
  })
}

// ---------------------------------------------------------------- the room

function hall(g, t, h, late, ambient) {
  const sky = skyAt(h), air = rampAt(sky, 0.7)
  // the city along the far end
  g.inside(0, 99, W, FAR - 99, () => {
    g.sky(sky, 95, FAR + 4, 9)
    if (late > 0.2) stars(g, t, { n: 26, y: 99, h: 13, seed: 14, a: late })
    const arc = (from) => { const v = (((h - from) % 24) + 24) % 24 / 12; return v < 1.05 ? [lerp(-14, W + 14, v), FAR + 2 - Math.sin(clamp(v) * Math.PI) * 13] : null }, sun = arc(6.4), moon = arc(17.4)
    if (sun) { g.glow(sun[0], sun[1], 26, '#fff0b0', 0.5, 1, 3); g.disc(sun[0], sun[1], 6, '#fff2b8') }
    if (moon && late > 0.2) { g.glow(moon[0], moon[1], 18, '#c8d2ff', 0.3 * late, 1, 3); g.disc(moon[0], moon[1], 5, '#eef0ff', late) }
    skyline(g, FAR + 14, t, { x: 40, dusk: late < 0.75, tint: rampAt(sky, 0.72), by: 0.6 * (1 - late) })
  })
  for (let x = 0; x < W; x += 30) { g.rect(x, 99, 2, FAR - 99, '#15102a'); g.rect(x + 1, 99, 1, FAR - 99, mix('#2c2550', '#6a64a0', ambient)); g.rect(x + 15, 99, 1, FAR - 99, '#15102a', 0.7) }
  g.rect(0, 98, W, 1, '#15102a'); g.rect(0, FAR - 1, W, 2, mix('#2c2550', '#7a74ac', ambient))
  // the ceiling, its lamps in lines that meet far off: dark, and without the nearest of them, where words stand right on it
  const plain = worn() !== 'marquee'
  for (let y = 0; y < 98; y++) g.rect(0, y, W, 1, mix(mix('#0c0820', '#221d44', ambient), mix('#241d44', '#5a5490', ambient), (y / 98) ** (plain ? 4 : 1.6)))
  const at = (x, s) => [120 + x * s, 104 - 46 * s]
  for (const [near, far] of [...(plain ? [] : [[1, 0.8]]), [0.68, 0.56], [0.48, 0.4], [0.34, 0.29], [0.24, 0.21]]) for (const c of [-200, -120, -40, 40, 120, 200]) {
    g.shape([at(c - 24, near), at(c + 24, near), at(c + 24, far), at(c - 24, far)], '#fff3cf'); g.shape([at(c - 24, near), at(c + 24, near), at(c + 22, near * 0.97), at(c - 22, near * 0.97)], '#c9b98a')
  }
  for (const [y, a] of [[plain ? 74 : 64, 0.1], [78, 0.08], [88, 0.06]]) g.rect(0, y, W, 98 - y, '#ffe9b0', a)
  // the floor, lighter toward the windows
  for (let y = FAR + 1; y < NEAR; y++) g.rect(0, y, W, 1, mix(mix(mix('#221b44', '#4a4682', ambient), air, 0.34), mix('#1a1436', '#393568', ambient), (y - FAR) / (NEAR - FAR)))
  for (let i = -9; i <= 9; i++) g.line(120 + i * 9, FAR + 1, 120 + i * 58, NEAR, mix('#120d28', '#2c2856', ambient), 0.2)
}

// colored lights along the windows, for the end of a day like this: they come on one after another, `s` seconds since
function party(g, t, s, still) {
  for (let x = 0; x < W; x++) g.dot(x, 99 + Math.round(5 * Math.sin((x % 30) / 30 * Math.PI)), '#0a0718', 0.8)
  for (let i = 0; i < 40; i++) {
    const x = 3 + i * 6, y = 100 + Math.round(5 * Math.sin((x % 30) / 30 * Math.PI)), c = BULBS[i % 4], lit = still || (s > i * 0.03 && Math.floor(t * 2.2 + i) % 4 !== 0)
    if (lit) g.disc(x + 0.5, y + 1, 4, c, 0.24, 1)
    g.rect(x, y, 2, 3, lit ? c : mix(c, '#0a0718', 0.6)); if (lit) g.dot(x, y, '#ffffff', 0.8)
  }
}
const BULBS = ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0']
const PLANE = ['......ww', '..wwwwww', 'wwwwwlw.', '...lll..', '...l....'], PLANE_INK = { w: '#ffffff', l: '#b8b4d8' }
/** The card. */
export const busiest = {
  done: 5.4,
  paint(g, t, state) {
    const { data, track } = state, day = data.busiest_day, { rows, clock, more, colors, most, peak } = room(day, data.projects)
    const p = state.play?.at, i = p && t > RUN[1] && p[1] >= NEAR ? Math.floor((p[0] - X0) / PITCH) : -1, picked = i >= 0 && i < 24 ? i : -1
    const run = clamp(span(t, ...RUN)), end = run >= 1, h = picked >= 0 ? picked + 0.5 : clock(run), hour = Math.min(23, Math.floor(h)), all = end && picked < 0
    const late = clamp(h < 12 ? (7.6 - h) / 2.4 : (h - 17.6) / 2.4), ambient = 1 - 0.72 * late
    hall(g, t, h, late, ambient)

    // a wave goes through the room from wherever somebody was tapped, and from its side every few seconds
    const since = t - RUN[1] - 0.1, round = state.still ? 0 : Math.floor(since / 7), waves = (state.play?.taps ?? []).filter(({ id }) => id === 'crowd' || id.startsWith('desk/')).map(({ x, y, t: at }) => [x, y, t - at])
    if (all && since > 0) waves.push([-24, 190, state.still ? 0.98 : since - round * 7])
    const up = (x, y, high) => Math.round(Math.max(0, ...waves.map(([wx, wy, s]) => { const v = (s - Math.hypot(x - wx, (y - wy) * 1.2) / 200) / 0.44; return v > 0 && v < 1 ? high * 4 * v * (1 - v) : 0 })))
    const seat = (who) => {
      const on = all || who.at(hour), first = who.from + 0.4 * chance(who.n, 2), k = all ? 1 : picked >= 0 ? (who.from <= hour ? 1 : 0) : clamp((h - first) / 0.6)
      return { on: on && k > 0, k, up: up(who.x, who.y, who.y > 200 ? 8 : 5), color: INKOF(who.id) }
    }
    if (all) party(g, t, since, state.still)
    spot(state, 'crowd', 0, FAR, W, NEAR - FAR)
    for (let r = rows.length - 1; r >= 0; r--) {
      const row = rows[r]
      if (row.size) { bench(g, row, seat, ambient, (NEAR - row.y) / (NEAR - FAR)); continue }
      row.who.forEach((who, j) => {
        const x = Math.round((j + 0.5) * row.pitch), s = who ? seat(who) : { on: false, k: 0, up: 0 }
        big(g, row, x, who, r * 9 + j, { ...s, t, ambient, color: colors[who?.desk] })
        if (who?.desk !== undefined) spot(state, `desk/${who.desk}`, Math.round(x - row.pitch / 2), row.y - row.h + 3, Math.round(row.pitch), row.h)
      })
    }
    if (more > 0 && end) { const words = `+${more.toLocaleString('en-US')} more down the hall`, w = widthOf('text', words) + 10; g.rect(120 - w / 2, 103, w, 12, '#15102a'); g.rect(121 - w / 2, 104, w - 2, 10, '#ffcf2e'); g.say(words, 120, 105, { align: 'center', c: '#1a1030' }) }
    if (all && since > 0) {
      falling(g, t, { n: 46, y: 76, h: 172, colors: BULBS, speed: 34, size: 2, seed: 5, a: state.still ? 1 : clamp((7 - since) / 1.5), flutter: true })
      const v = ((t - RUN[1]) % 9) / 3.4
      if (!state.still && v < 1) g.rows(PLANE, PLANE_INK, lerp(-12, W + 8, v), 172 - Math.sin(v * Math.PI) * 44 + Math.sin(v * 11) * 4)
    }

    // the time, on a board that hangs from the ceiling
    const said = all ? 'Record day' : clockWords(hour), w = 74
    g.rect(120 - 26, 70, 1, 11, '#0a0718'); g.rect(120 + 26, 70, 1, 11, '#0a0718')
    g.rect(120 - w / 2, 80, w, 15, '#0a0718'); g.rect(121 - w / 2, 81, w - 2, 1, '#4a4270'); g.rect(122 - w / 2, 83, w - 4, 10, '#1d0c08')
    if (!all || state.still || since > 2.4 || Math.floor(t * 5) % 2) g.say(said, 120, 85, { face: 'strong', align: 'center', c: '#ffb03a' })
    g.glow(120, 88, 44, '#ff9d3a', 0.14, 0.4, 2)

    hours(g, day, { h, hour, all, picked, most, peak })
    heading(g, t, track, { glass: '#ffb052' })
    spot(state, 'clock', X0, NEAR, 24 * PITCH, 50, { slide: true })
    const front = rows[0].who.filter(Boolean)
    for (const row of rows) if (!row.size) for (const who of row.who) if (who?.desk !== undefined) answer(g, t, state, `desk/${who.desk}`, who.x, who.y - 25)
    const asked = state.play?.taps.findLast((tap) => tap.id === 'crowd')
    if (asked) answer(g, t, state, 'crowd', asked.x, asked.y - 6)
    if (picked >= 0) return
    hint(g, t, state, 5.7, 'clock', 'Slide over the hours', [X0 + (Math.min(23, peak) + 0.5) * PITCH, 271])
    if (front.length) talk(g, t, state, state.hint ? 8.9 : 5.9, (n) => { const who = front[(n * 2) % front.length]; return [who.x, rows[0].size ? who.y - 10 : who.y - 25, { max: 128 }] })
  },
}
const clockWords = (h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`
// what a speck is painted with
const INKOF = (id) => S[`${id}-micro`] ? tone(id) : '#d77757'
const tones = new Map()
// the color a figure has most of
function tone(id) {
  if (!tones.has(id)) {
    const many = new Map()
    for (const c of S[`${id}-micro`].px) if (c >>> 24 === 255) many.set(c, (many.get(c) ?? 0) + 1)
    const [c] = [...many].sort((a, b) => b[1] - a[1])[0] ?? [0xff5777d7]
    tones.set(id, `#${[c & 255, c >> 8 & 255, c >> 16 & 255].map((v) => v.toString(16).padStart(2, '0')).join('')}`)
  }
  return tones.get(id)
}

// the day below the room: an hour a bar, to scale, over the color its sky had, and in words what the one in view held
function hours(g, day, { h, hour, all, picked, most, peak }) {
  g.rect(0, NEAR, W, 50, '#0d0a1c'); g.rect(0, NEAR, W, 1, '#6a5ab0'); g.rect(0, NEAR + 1, W, 1, '#2a2350')
  const now = day.hours[hour]
  if (all) {
    // who came in, by kind
    const list = day.agents.slice(0, 6), words = list.map((a) => (a.sessions + a.subagents).toLocaleString('en-US')), wide = words.map((s) => 11 + widthOf('strong', s)), gap = Math.min(16, (W - 24 - wide.reduce((a, b) => a + b, 0)) / Math.max(1, list.length - 1))
    let x = Math.round(120 - (wide.reduce((a, b) => a + b, 0) + gap * (list.length - 1)) / 2)
    list.forEach((a, i) => { micro(g, a.agent, x, NEAR + 5); g.say(words[i], x + 11, NEAR + 4, { face: 'strong', c: INKS.cream }); x += wide[i] + gap })
  } else {
    const few = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`
    g.say(clockWords(hour), X0, NEAR + 4, { face: 'strong', c: '#ffcf2e' })
    const parts = [now.minutes ? (now.minutes < 60 ? `${now.minutes}m` : `${Math.floor(now.minutes / 60)}h${now.minutes % 60 ? ` ${now.minutes % 60}m` : ''}`) : '', now.sessions ? few(now.sessions, 'session') : '', now.subagents ? few(now.subagents, 'helper') : ''].filter(Boolean)
    g.say(parts.join(' · ') || 'Nobody in', W - X0, NEAR + 4, { align: 'right', c: parts.length ? '#e8e2ff' : '#8f86b0' })
  }
  day.hours.forEach(({ minutes }, i) => {
    const x = X0 + i * PITCH, k = all || picked >= 0 ? 1 : clamp(h - i), tall = minutes ? Math.max(1, Math.round(HIGH * minutes / most * ease.out(k))) : 0, mine = i === (picked >= 0 ? picked : all ? -1 : hour)
    g.rect(x, BASE, PITCH - 1, 2, rampAt(skyAt(i + 0.5), 0.5))
    if (mine) g.rect(x - 1, BASE - HIGH - 2, PITCH + 1, HIGH + 5, '#ffffff', 0.12)
    if (!tall) return
    const c = mine ? '#fff2b0' : all && i === peak ? '#ffcf2e' : '#e08a3c'
    g.rect(x, BASE - tall, PITCH - 1, tall, c); g.rect(x, BASE - tall, PITCH - 1, 1, mix(c, '#ffffff', 0.5)); g.rect(x + PITCH - 2, BASE - tall, 1, tall, mix(c, '#5a1f1a', 0.3))
  })
  if (all) g.say(clockWords(peak), clamp(X0 + (peak + 0.5) * PITCH, 22, W - 22), BASE - HIGH - 7, { face: 'tiny', align: 'center', c: '#ffcf2e' })
  for (const [i, words] of [[0, '12 am'], [6, '6 am'], [12, 'Noon'], [18, '6 pm']]) g.say(words, X0 + i * PITCH, 291, { c: '#9a90c0' })
  // how far the day has come
  if (!all) { const x = Math.round(X0 + h * PITCH - 0.5); g.rect(x, BASE - HIGH - 2, 1, HIGH + 4, '#ffffff'); g.rect(x - 1, BASE - HIGH - 3, 3, 2, '#ffffff') }
}
