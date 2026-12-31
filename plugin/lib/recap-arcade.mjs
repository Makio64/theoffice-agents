// PURE: the Agent Recap's top genres. Each kind of work is a genre of game (lib/recap-facts.mjs, GENRES), and the office has
// one arcade machine that plays them all: its marquee and its screen are the game's, its scores the year's own calls, and
// the board it stands on ranks the genres, each with a bar to scale. Left alone it shows every game by turns; a tap on a
// genre puts its game on, and one on the screen plays it.
import { widthOf } from './recap-type.mjs'
import { H, W, arcade, clamp, ease, lerp, mix, rampAt, rnd, span } from './recap-stage.mjs'
import { NIGHT, S, act, code, crown, hint, kept, micro, mini, person, pop, stars, tune } from './recap-set.mjs'
import { over, since, spot, tapOn } from './recap-touch.mjs'
import { genreOf } from './recap-facts.mjs'
import { heading } from './recap-titles.mjs'

const X = 40, Y = 97, SW = 160, SH = 88 // the machine's screen
const mod = (v, n) => ((v % n) + n) % n
const swing = (v) => Math.abs(mod(v, 2) - 1) // 1, 0 and back to 1, every 2
const arc = (d, half, high) => (Math.abs(d) < half ? high * (1 - (d / half) ** 2) : 0)

// ---------------------------------------------------------------- what the games share

// rounded land across the screen, `off` along it, its crest lit
function hills(g, base, off, c, light, tall, tight) {
  for (let x = 0; x < SW; x++) {
    const v = (x + off) * tight, h = Math.round(tall * (0.56 + 0.3 * Math.sin(v) + 0.14 * Math.sin(v * 2.7 + 1)))
    g.rect(x, base - h, 1, h, c); g.rect(x, base - h, 1, 2, light)
  }
}
// every pixel of the screen again, by its brightness: a one-color monitor, or a drawing nobody has painted yet
function regrade(g, f) {
  for (let y = 0; y < SH; y++) {
    const from = (y + g.oy) * g.w + g.ox
    for (let x = 0; x < SW; x++) { const p = g.px[from + x], to = f(((p & 255) * 77 + (p >> 8 & 255) * 151 + (p >> 16 & 255) * 28) >> 8, x, y); if (to !== null) g.px[from + x] = to }
  }
}
const ramp = (stops) => Array.from({ length: 256 }, (_, v) => rampAt(stops, v / 255))
const PHOSPHOR = ramp([[0, '#02120a'], [0.3, '#0d5230'], [0.62, '#37c46a'], [1, '#dcffd2']]), PENCIL = ramp([[0, '#9a919c'], [0.5, '#cfc8c6'], [1, '#f6f1e8']])
// a window for words, as old games have them
function panel(g, x, y, w, h, c = '#17205a') {
  g.rect(x + 1, y, w - 2, h, '#f4f1ff'); g.rect(x, y + 1, w, h - 2, '#f4f1ff'); g.rect(x + 1, y + 1, w - 2, h - 2, '#0c0a24')
  for (let j = 2; j < h - 2; j++) g.rect(x + 2, y + j, w - 4, 1, mix(mix(c, '#ffffff', 0.16), c, j / h))
}
const typed = (words, s, speed = 30) => words.slice(0, Math.max(0, Math.floor(s * speed)))

// ---------------------------------------------------------------- the games, each a screen of 160 × 88 at its second `t`

const BUG = ['...kkkkk...', '..krrkrrk..', '.krwrkrwrk.', '.krrrkrrrk.', 'kkrkrkrkrkk', '.kkkkkkkkk.'], BUG_INK = { k: '#2a1430', r: '#e8503c', w: '#ffffff' }
const LAP = 240, HOPS = [[48, 33, 23], [104, 22, 21], [134, 13, 9], [186, 15, 8]] // the ground comes round again; where it takes a jump
const COINS = [[26, 0], [40, 0], [56, 0], [70, 0], [150, 1], [161, 1], [214, 1], [225, 1]]
function platformer(g, t, { id, hit }) {
  const run = t * 62, me = run + 56, ahead = (at) => mod(at - me + LAP / 2, LAP) - LAP / 2, jump = (at) => Math.max(...HOPS.map(([x, half, high]) => arc(mod(at - x + LAP / 2, LAP) - LAP / 2, half, high)))
  const up = Math.round(Math.max(jump(me), hit < 0.62 ? 112 * (hit / 0.62) * (1 - hit / 0.62) : 0))
  g.sky([[0, '#2a6fd6'], [0.5, '#6cb8f0'], [1, '#e9f5dc']], 0, 78, 8, 0, SW)
  g.put2(S['sun-high'], 136, 22)
  for (let i = 0; i < 3; i++) g.put2(S[i % 2 ? 'puffS-day' : 'puff-day'], mod(i * 78 + 30 - run * 0.07, 220) - 40, 15 + i * 9)
  hills(g, 74, run * 0.14, '#a4d6e4', '#c8eef0', 32, 0.045); hills(g, 74, run * 0.34, '#4fae8c', '#8fe0ac', 18, 0.075)
  g.rect(0, 78, SW, 10, '#2c86d8'); g.rect(0, 82, SW, 6, '#2268b8'); for (let x = 0; x < SW; x += 6) g.rect(x + (t * 9) % 6, 78 + (x / 6) % 2, 4, 1, '#a8e4ff')
  for (let i = -1; i < 15; i++) {
    const at = Math.floor(run / 12) * 12 + i * 12, x = at - run
    if (mod(at, LAP) === 36 || mod(at, LAP) === 48) continue
    g.rect(x, 74, 12, 14, '#b9713f'); g.rect(x, 77, 12, 1, '#7a4428'); g.rect(x + 11, 78, 1, 10, '#8f5230'); g.rect(x, 83, 12, 1, '#8f5230'); g.rect(x, 78, 1, 5, '#d99a5e'); g.rect(x, 84, 1, 4, '#d99a5e')
    g.rect(x, 73, 12, 4, '#3fae52'); g.rect(x, 73, 12, 1, '#b8f28c'); g.rect(x + 2, 77, 3, 1, '#3fae52'); g.rect(x + 8, 77, 2, 1, '#3fae52')
  }
  // the braces it is after, and the blocks that hold more of them
  for (const [at, flat] of COINS) {
    const d = ahead(at), x = 56 + d, y = 74 - 11 - (flat ? 0 : jump(at)) + Math.round(Math.sin(t * 5 + at))
    if (d > 2) { if (x < SW + 8) { g.rows(BRACES, { o: '#7a4a12' }, x - 4, y - 2); g.rows(BRACES, { o: '#ffd83a' }, x - 4, y - 3) } } else if (d > -16) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) g.rect(x + 4 + dx * -d * 0.6, y + dy * -d * 0.6, 2, 2, '#fff6b0', 1 + d / 16)
  }
  const knock = ahead(186), bump = Math.abs(knock) < 9 ? 3 : 0
  for (const at of [174, 186]) {
    const x = 56 + ahead(at + 6) - 6, y = 38 - bump
    if (x < -12 || x > SW) continue
    g.rect(x, y, 12, 12, '#6a3a10'); g.rect(x + 1, y + 1, 10, 10, '#f0a830'); g.rect(x + 1, y + 1, 10, 1, '#ffe08a'); g.rect(x + 1, y + 1, 1, 10, '#ffe08a'); g.rect(x + 2, y + 10, 9, 1, '#b8701c'); g.rows(BRACES, { o: '#7a3f10' }, x + 2, y + 4)
  }
  if (knock <= 9 && knock > -34) code(g, 52 + knock, 34 - arc(knock + 12, 21, 22), 0)
  const bug = ahead(122), bx = 56 + bug
  if (bug > 0) g.rows(BUG, BUG_INK, bx - 5, 67 - (Math.floor(t * 9) % 2)); else if (bug > -46) { g.rect(bx - 6, 71, 13, 2, '#2a1430'); g.rect(bx - 5, 71, 11, 1, '#e8503c'); pop(g, -bug / 62, bx, 70, ['#ffffff', '#ffd83a'], { n: 6, far: 40 }) }
  g.rect(50, 73, 15, 1, '#1c5a34', 0.7)
  person(g, id, 44, 59 - up, up > 1 ? { arms: ['raise', 'raise'], legs: 1, eyes: [2, up > 12 ? -1 : 1] } : act.walk(t, 3, 13))
  tune(g, hit, 57, 52, 3, 7, code)
}
const BRACES = ['.oo..oo.', '.o....o.', 'oo....oo', '.o....o.', '.oo..oo.']

const LEG = 7 // seconds from one find to the next
const SCROLL = ['pppppppppppp', 'pwwwwwwwwwwp', '.wkkkwkkkkw.', '.wwwwwwwwww.', '.wkkkkkwkkw.', '.wwwwwwwwww.', '.wkkwkkkkww.', 'pwwwwwwwwwwp', 'pppppppppppp'], SCROLL_INK = { p: '#d8a45a', w: '#fff6dc', k: '#a58a6a' }
function adventure(g, t, { id, hit }) {
  const n = Math.floor(t / LEG), p = t % LEG, walk = Math.min(p, 4.3), run = (n * 4.3 + walk) * 31, found = p - 4.4, high = hit < 1 ? 1 : 0
  g.rect(0, 0, SW, 24, '#2c2036')
  for (let i = -1; i < 4; i++) { const x = i * 54 - run % 54; g.rect(x, 0, 6, 24, '#4a3550'); g.rect(x, 0, 1, 24, '#6b4f6c'); g.shape([[x + 6, 24], [x + 6, 12], [x + 30, 4], [x + 54, 12], [x + 54, 24]], '#1c1428') }
  g.tile(S['wk-shelves'], 0, 24, SW, 33, {}, run)
  g.rect(0, 57, SW, 31, '#5a4358'); g.rect(0, 57, SW, 1, '#8f6d7c')
  for (const [y, h, wide, by] of [[58, 5, 30, 1], [63, 9, 38, 1.14], [72, 16, 48, 1.34]]) { g.rect(0, y + h - 1, SW, 1, '#402e44'); for (let i = 0; i < 6; i++) g.rect(i * wide - (run * by + y * 7) % wide, y, 1, h, '#402e44') }
  // at the end of every leg, on its stone, what it came for
  const x = 104 + (4.3 - walk) * 31
  g.rect(x - 8, 66, 17, 8, '#8a7a8e'); g.rect(x - 8, 66, 17, 1, '#c8b8c8'); g.rect(x - 6, 68, 13, 6, '#6f6076'); g.rect(x - 10, 74, 21, 2, '#5c4e64')
  const y = 52 + Math.round(Math.sin(t * 3)) - Math.round(8 * ease.out(clamp(found * 2)))
  if (found > 0) for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2 + t * 0.7; g.shape([[x, y + 4], [x + Math.cos(a) * 60, y + 4 + Math.sin(a) * 60], [x + Math.cos(a + 0.36) * 60, y + 4 + Math.sin(a + 0.36) * 60]], '#ffe39a', 0.2 * clamp(found * 3), 1) }
  g.rows(SCROLL, SCROLL_INK, x - 6, y)
  person(g, id, 50, 59, found > 0 ? { ...act.cheer(t, 2), arms: ['raise', 'point'] } : { ...act.walk(t, 3, 8), arms: ['out', high ? 'high' : 'point'], eyes: [2, Math.floor(t) % 3 ? 0 : -1] }, { ground: true })
  const lx = 76, ly = high ? 50 : 64
  g.rect(lx - 2, ly - 2, 5, 1, '#d8a45a'); g.rect(lx - 2, ly - 1, 5, 6, '#7a4a1c'); g.rect(lx - 1, ly, 3, 4, Math.floor(t * 9) % 3 ? '#fff2b0' : '#ffd36b'); g.rect(lx - 2, ly + 5, 5, 1, '#d8a45a')
  // no further than its lantern reaches
  const far = (high ? 26 : 0) + (found > 0 ? 34 * ease.out(clamp(found * 2)) : 0) + Math.sin(t * 7)
  g.disc(lx, ly, 34 + far, '#ffb04a', 0.16, 1)
  for (const [r, a] of [[30, 0.3], [44, 0.46], [62, 0.6]]) for (let j = 0; j < SH; j++) {
    const w = Math.sqrt(Math.max(0, (r + far) ** 2 - (j - ly) ** 2)), l = Math.max(0, Math.round(lx - w)), e = Math.min(SW, Math.round(lx + w))
    if (w <= 0) { g.rect(0, j, SW, 1, '#0a0618', a); continue }
    g.rect(0, j, l, 1, '#0a0618', a); g.rect(e, j, SW - e, 1, '#0a0618', a)
  }
  // others live here
  for (let i = 0; i < 4; i++) { const at = mod(i * 67 + 140 - run * 1.05, 260) - 40, dy = 20 + (i * 17) % 40; if (Math.hypot(at - lx, dy - ly) > 50 + far && (t + i) % 2.6 > 0.2) { g.rect(at, dy, 2, 2, '#ffd36b'); g.rect(at + 5, dy, 2, 2, '#ffd36b') } }
  if (found > 0.2) { panel(g, 8, 72, 144, 14); g.say(found < 1.5 ? 'You found the readme!' : 'It says: TODO', 80, 76, { align: 'center', c: '#fffaf0' }) }
}

const INVADER = [['#..#.#..#', '.#.###.#.', '..#o#o#..', '#########', '..#####..', '.#.###.#.', '#.......#'], ['...#.#...', '#..###..#', '.##o#o##.', '..#####..', '#########', '..#.#.#..', '.#.....#.']]
const HUES = ['#ff5f8a', '#ffb03a', '#a983f2'], COLUMN = [2, 4, 1, 5, 0, 3], EACH = 0.38, FLY = 0.2
function shooter(g, t, { id, hit }) {
  const wave = 1 + 18 * EACH + 2, s = t % wave, left = (v) => 8 + 58 * swing(v / 3.2), row = (k) => 2 - Math.floor(k / 6)
  // where it has to stand for a shot to land, and when each one lands
  const lands = (k) => 1 + k * EACH + FLY, aim = (k) => left(lands(k)) + COLUMN[k % 6] * 17 + 4, k = clamp(Math.floor((s - 1) / EACH), -1, 17)
  g.sky([[0, '#05040f'], [0.6, '#120c34'], [1, '#2a1658']], 0, SH, 8, 0, SW)
  for (let i = 0; i < 40; i++) g.dot(rnd(i, 3) * SW, mod(rnd(i, 4) * SH + t * (4 + rnd(i, 5) * 22), SH), i % 5 ? '#8f8ad0' : '#ffffff', 0.4 + rnd(i, 6) * 0.6)
  // the world they want
  g.disc(140, 92, 31, '#8fd0ff', 0.2); g.disc(140, 92, 28, '#2f7fd0'); g.disc(136, 88, 21, '#4fa4ec'); g.inside(108, 60, 52, 28, () => { g.disc(130, 74, 7, '#5fc46a', 1, 0, 0.7); g.disc(150, 80, 9, '#5fc46a', 1, 0, 0.6); g.disc(134, 88, 6, '#4aa858') })
  g.say('prod', 140, 78, { face: 'tiny', align: 'center', c: '#ffffff', shadow: '#1a3a6a' })
  const top = 15
  for (let i = 0; i < 18; i++) {
    const dead = s - lands(i), x = left(s) + COLUMN[i % 6] * 17, y = top + row(i) * 11, c = HUES[row(i)]
    if (dead < 0) g.rows(INVADER[Math.floor(t * 3) % 2], { '#': c, o: '#1a0f2c' }, x, y - Math.round(40 * (1 - ease.out(clamp(s * 1.6)))))
    else if (dead < 0.4) { const at = left(lands(i)) + COLUMN[i % 6] * 17 + 4; for (let j = 0; j < 10; j++) { const a = j / 10 * Math.PI * 2, r = 2 + dead * 34; g.rect(at + Math.cos(a) * r, y + 3 + Math.sin(a) * r, 2, 2, j % 2 ? c : '#ffffff', 1 - dead * 2.5) } }
  }
  const x = k < 0 ? lerp(66, aim(0), ease.both(clamp(s))) : k > 16 ? aim(17) : lerp(aim(k), aim(k + 1), ease.both(clamp((s - 1 - k * EACH) / EACH))), won = s > lands(17) + 0.3
  const beam = (bx, y) => { g.rect(bx - 1, y, 2, 7, '#d8ffe8'); g.rect(bx - 2, y + 2, 4, 5, '#74ecb0', 0.5) }
  const shot = s - 1 - k * EACH
  if (k >= 0 && shot < FLY) beam(aim(k), lerp(66, top + row(k) * 11 + 5, shot / FLY))
  if (hit < 0.5) for (const d of [-0.5, 0, 0.5]) beam(x + d * hit * 90, 66 - hit * 150)
  g.rect(0, 87, SW, 1, '#4a3a8c')
  person(g, id, x - 12, 72 + (shot > 0 && shot < 0.08 ? 1 : 0), won ? act.cheer(t, 1) : { arms: ['up', 'up'], eyes: [0, -1], legs: Math.floor(t * 9) % 2 + 1 })
  if (won) g.say('ALL GREEN!', 80, 34, { face: 'bold', align: 'center', c: '#74ecb0', edge: '#0a1c1a' })
}

const QUEST = [['You are in a dark repo.', 0], ['A pipe leads north.', 0], ['> go through pipe', 0], ['It is full of logs.', 1], ['> take tail', 1], ['You have the last 10 lines.', 2], ['> open door', 2], ['Permission denied.', 2], ['> sudo open door', 2], ['Okay.', 3]]
const WHEN = QUEST.reduce((all, [words], i) => [...all, i ? all[i - 1] + (QUEST[i - 1][0].startsWith('>') ? QUEST[i - 1][0].length / 15 + 0.35 : QUEST[i - 1][0].length / 48 + 0.45) : 0.2], [])
function quest(g, t, { id, hit, hud }) {
  const s = t % (WHEN.at(-1) + 3), at = WHEN.findLastIndex((when) => s >= when), step = at < 0 ? 0 : QUEST[at][1], open = step > 2 ? ease.both(clamp((s - WHEN.at(-1)) * 1.6)) : 0
  g.rect(0, 0, SW, SH, '#0c1410')
  // where it has got to, drawn in lines
  g.inside(6, 3, 148, 41, () => {
    g.rect(6, 3, 148, 41, '#141c18')
    for (const [x, y] of [[6, 3], [153, 3], [6, 43], [153, 43]]) g.line(x, y, x < 80 ? 50 : 110, y < 20 ? 12 : 34, '#9ab0a0')
    for (const y of [9, 16, 23, 30, 37]) { g.line(6, y, 50, 12 + (y - 3) * 0.55, '#3a4a40'); g.line(153, y, 110, 12 + (y - 3) * 0.55, '#3a4a40') }
    g.rect(50, 12, 60, 22, '#26302a'); g.rect(50, 12, 60, 1, '#9ab0a0'); g.rect(50, 34, 60, 1, '#9ab0a0'); g.rect(50, 12, 1, 22, '#9ab0a0'); g.rect(109, 12, 1, 22, '#9ab0a0')
    if (step < 2) {
      g.disc(80, 23, 9, '#9ab0a0'); g.disc(80, 23, 7, '#0a0e0c')
      if (step) for (let i = 0; i < 5; i++) g.rect(76 + (i * 3) % 6, 18 + i * 2.4, 5, 1, '#cfe0d4')
    } else {
      g.rect(68, 14, 24, 20, '#e0f4e4'); g.shape([[68, 34], [92, 34], [92 + 26 * open, 44], [68 - 26 * open, 44]], '#e0f4e4', 0.5 * open)
      const w = Math.round(12 * (1 - open))
      g.rect(68, 14, w, 20, '#58685c'); g.rect(92 - w, 14, w, 20, '#58685c'); if (w > 2) { g.rect(68 + w - 1, 14, 1, 20, '#1a221c'); g.rect(68 + w - 3, 24, 1, 2, '#ffffff') }
      g.rect(67, 13, 26, 1, '#ffffff'); g.rect(67, 13, 1, 21, '#ffffff'); g.rect(92, 13, 1, 21, '#ffffff')
    }
    person(g, id, 14 + (step > 2 ? 54 * open : 0), 27, hit < 0.6 ? act.cheer(t, 1) : step > 2 && open < 1 ? act.walk(t, 1, 9) : { ...act.stand(t, 2), eyes: [2, -1] })
  })
  g.rect(6, 45, 148, 1, '#9ab0a0')
  QUEST.slice(Math.max(0, at - 3), at + 1).forEach(([words], i, list) => {
    const last = i === list.length - 1, said = last ? typed(words, s - WHEN[at], words.startsWith('>') ? 15 : 48) : words, y = 49 + i * 10
    const w = said ? g.say(said, 7, y, { c: words.startsWith('>') ? '#ffffff' : '#b8c8bc' }) : 0
    if (last && Math.floor(t * 4) % 2) g.rect(9 + w, y - 1, 5, 8, '#ffffff')
  })
  hud()
  regrade(g, (v) => PHOSPHOR[v])
  g.rect(0, (t * 34) % (SH + 20) - 20, SW, 14, '#8dff9a', 0.05)
}

const BEDS = [['mo-leafy', 12, 0], ['mo-tulipbed', 30, 9], ['mo-bloom', 50, -4], ['mo-sunflower', 65, 7], ['mo-shade', 92, -5], ['mo-leafy', 118, 1], ['mo-tulipbed', 124, 12], ['mo-sunflower', 146, 4]]
function cozy(g, t, { id, hit }) {
  const n = Math.floor(t / 8), s = t % 8, k = span(s, 0.3, 5.6), x = lerp(-14, SW + 4, k), done = s > 5.7
  g.sky(n % 2 ? [[0, '#5a4aa8'], [0.5, '#f08a9a'], [1, '#ffe0a0']] : [[0, '#4f9ae8'], [0.6, '#a8dcf4'], [1, '#fff0d0']], 0, 58, 8, 0, SW)
  g.put2(S[n % 2 ? 'sun-low' : 'sun-high'], 128, 20); g.put2(S[n % 2 ? 'puff-dusk' : 'puff-day'], 20 + t * 1.6 % 30, 14); g.put2(S[n % 2 ? 'puffS-dusk' : 'puffS-day'], 82 - t * 1.2 % 20, 24)
  hills(g, 62, 30 + n * 60, '#8cc8a0', '#bce8b8', 22, 0.05)
  g.rect(0, 58, SW, 30, '#6cbf62'); g.rect(0, 58, SW, 1, '#b8f09c')
  for (let i = 0; i < 46; i++) g.rect(rnd(i, 8) * SW, 61 + rnd(i, 9) * 26, 1, 2, i % 3 ? '#8fdc7c' : '#4a9c4c')
  g.shape([[72, 58], [84, 58], [70, 72], [96, 88], [52, 88], [54, 72]], '#f0dcae'); g.shape([[72, 58], [75, 58], [59, 72], [62, 88], [52, 88], [54, 72]], '#d8bc88')
  // a cottage at the end of the path
  g.rect(66, 38, 26, 21, '#fff0d4'); g.rect(66, 38, 3, 21, '#e0c49c'); g.shape([[61, 40], [79, 24], [97, 40]], '#e0604a'); g.shape([[61, 40], [79, 24], [82, 26], [66, 40]], '#f58a6a'); g.rect(86, 24, 5, 9, '#a8584a')
  g.rect(75, 47, 8, 12, '#8a5232'); g.rect(75, 47, 8, 1, '#b87a4c'); g.dot(81, 53, '#ffcf2e'); g.rect(69, 45, 5, 5, '#7fd6e8'); g.rect(85, 45, 5, 5, '#7fd6e8'); g.rect(71, 45, 1, 5, '#fff0d4'); g.rect(87, 45, 1, 5, '#fff0d4')
  for (let i = 0; i < 3; i++) { const v = (t * 0.35 + i / 3) % 1; g.disc(89 + Math.sin(v * 5) * 3, 21 - v * 16, 1.5 + v * 2.4, '#ffffff', 0.7 * (1 - v)) }
  for (const [name, bx, by] of BEDS) if (S[name]) { const h = S[name].h; g.rect(bx - 1, 60 + by + h - 1, S[name].w + 2, 1, '#3f8a44'); g.put2(S[name], bx, 60 + by, {}) }
  // still a drawing where its brush has not been; wet along the edge
  const edge = (y) => x + 14 + Math.round(2.4 * Math.sin(y * 0.55) + 1.6 * Math.sin(y * 0.21 + t))
  if (!done) { regrade(g, (v, px, y) => (px > edge(y) ? PENCIL[v] : null)); for (let y = 0; y < SH; y++) g.rect(edge(y) - 1, y, 2, 1, '#ffffff', 0.75) }
  if (!done) { const by = 40 + Math.round(30 * Math.sin(t * 7)); g.line(x + 6, 66, x + 13, by, '#8a5a34'); g.line(x + 7, 66, x + 14, by, '#c08a56'); g.rect(x + 10, by - 6, 8, 5, '#d9d4e6'); g.rect(x + 10, by - 9, 8, 4, ['#ff7ab8', '#ffcf2e', '#4fb8f0'][Math.floor(t * 2) % 3]) }
  person(g, id, done ? 104 : x - 14, 66, done ? act.wave(t, 1) : { ...act.walk(t, 1, 9), arms: ['out', Math.sin(t * 7) < 0 ? 'high' : 'point'] }, { ground: true })
  if (done) for (let i = 0; i < 12; i++) { const v = (s - 5.7) * 0.5 + rnd(i, 2) * 0.6; g.put2(S['co-heart'], rnd(i, 12) * 150, 80 - v * 70, { a: clamp(3 - v * 3) * (i % 2) }); g.rect((rnd(i, 13) * 170 + t * 12) % SW, mod(rnd(i, 14) * SH + t * 14, SH), 2, 2, '#ffd0e4') }
  pop(g, hit, 80, 60, ['#ff7ab8', '#ffcf2e', '#4fb8f0', '#74ecb0'], { n: 26, far: 90 })
}

const SITES = [[118, 26, 'mine'], [126, 66, 'wood'], [66, 70, 'site']]
function strategy(g, t, { id, crew, hit }) {
  g.rect(0, 0, SW, SH, '#7cb85a')
  for (let y = 0; y < SH; y += 11) for (let x = (y / 11) % 2 * 11; x < SW; x += 22) g.rect(x, y, 11, 11, '#74b054')
  for (let i = 0; i < 30; i++) g.rect(rnd(i, 21) * SW, rnd(i, 22) * SH, 2, 1, i % 2 ? '#9cd474' : '#5f9a48')
  // what the squads have walked bare, and a river over it
  for (const [x, y] of SITES) for (let i = 4; i < 22; i++) { const k = i / 22; g.disc(lerp(28, x, k), lerp(52, y, k), 2.6, '#c8b078', 0.75) }
  for (let y = 0; y < SH; y++) { const x = 86 + Math.round(9 * Math.sin(y * 0.07) + y * 0.1); g.rect(x - 1, y, 15, 1, '#d8c48a'); g.rect(x, y, 13, 1, '#3f94d8'); if ((y + Math.floor(t * 9)) % 13 < 2) g.rect(x + 3 + y % 5, y, 4, 1, '#9ad8ff') }
  g.rect(86, 30, 24, 7, '#a8743c'); for (let i = 0; i < 24; i += 3) g.rect(86 + i, 30, 1, 7, '#7a4e26'); g.rect(86, 30, 24, 1, '#d8a45a'); g.rect(90, 63, 24, 7, '#a8743c'); for (let i = 0; i < 24; i += 3) g.rect(90 + i, 63, 1, 7, '#7a4e26'); g.rect(90, 63, 24, 1, '#d8a45a')
  for (const [x, y] of [[136, 60], [146, 66], [138, 72], [150, 56], [60, 6], [70, 10], [6, 74], [14, 78]]) { g.rect(x, y + 10, 9, 1, '#4f8a3c'); g.put2(S['mo-fir'], x, y) }
  // the mine; and what they are putting up, a course at a time
  g.shape([[106, 32], [114, 12], [126, 8], [140, 16], [148, 32]], '#8f8698'); g.shape([[106, 32], [114, 12], [118, 11], [114, 32]], '#b8b0c4'); g.rect(119, 20, 13, 12, '#1c1428'); g.rect(118, 19, 15, 2, '#a8743c'); for (const [x, y] of [[112, 22], [138, 24], [128, 13]]) g.rect(x, y, 2, 2, '#ffd83a')
  const built = Math.floor((t % 14) / 1.1)
  for (let j = 0; j < Math.min(9, built); j++) { g.rect(54, 76 - j * 3, 18, 3, j % 2 ? '#d8cbb8' : '#c4b49c'); g.rect(54, 78 - j * 3, 18, 1, '#8f7f6c'); g.rect(54 + (j % 2 ? 5 : 9), 76 - j * 3, 1, 3, '#8f7f6c') }
  if (built > 8) { g.shape([[51, 50], [63, 40], [75, 50]], '#4f7fe0'); g.rect(62, 32, 1, 9, '#5a3a1c'); g.shape([[63, 32], [72, 35 + Math.round(Math.sin(t * 6))], [63, 38]], '#ff5f7a') } else { g.rect(51, 52, 1, 27, '#a8743c'); g.rect(74, 52, 1, 27, '#a8743c'); g.rect(51, 79 - built * 3 - 4, 24, 1, '#d8a45a') }
  // the castle, and who runs the place
  g.rect(4, 44, 48, 26, '#c8bccc'); g.rect(4, 44, 48, 2, '#eee6f0'); g.rect(4, 68, 48, 2, '#8a7c94'); for (let i = 0; i < 6; i++) g.rect(5 + i * 8, 41, 5, 3, '#c8bccc')
  for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) g.rect(8 + i * 8 + (j % 2) * 4, 49 + j * 5, 3, 1, '#a89cb0')
  g.rect(20, 54, 14, 16, '#3a2438'); g.rect(22, 52, 10, 2, '#3a2438'); for (let i = 0; i < 4; i++) g.rect(21 + i * 4, 54, 1, 16, '#8a7c94')
  for (const x of [0, 45]) { g.rect(x, 34, 11, 37, '#b4a6bc'); g.rect(x, 34, 2, 37, '#e4dae8'); g.rect(x + 9, 34, 2, 37, '#8f8098'); g.rect(x - 1, 31, 13, 4, '#d8ccdc'); g.rect(x + 4, 42, 3, 5, '#3a2438'); g.rect(x + 5, 20, 1, 11, '#5a3a1c'); g.shape([[x + 6, 20], [x + 14, 22 + Math.round(Math.sin(t * 5 + x))], [x + 6, 25]], '#4f7fe0') }
  person(g, id, 15, 30, hit < 1 ? act.cheer(t, 1) : { arms: ['out', Math.floor(t / 1.6) % 3 ? 'point' : 'high'], eyes: [2, Math.floor(t / 1.6) % 3 - 1], shut: act.stand(t, 1).shut }); crown(g, 21, 24 + (hit < 1 ? act.cheer(t, 1).dy : 0), t)
  // out with nothing, back with something
  SITES.forEach(([x, y, what], n) => {
    const trip = (t * 0.17 + n * 0.37) % 1, back = trip > 0.5, k = clamp((back ? 1 - trip : trip) * 2.3 - 0.08), px = lerp(30, x - 6, k), py = lerp(66, y, k)
    for (let i = 0; i < 4; i++) {
      const mx = px + (i % 2) * 12 - 9, my = py + Math.floor(i / 2) * 7 - 4 - (Math.floor(t * 7 + i) % 2) - (hit < 0.5 ? 6 : 0)
      g.rect(mx + 1, my + 6, 9, 1, '#4f7a38'); mini(g, crew[(i + n) % crew.length], mx, my)
      if (back !== (what === 'site')) g.rect(mx + 3, my - 4, 5, 4, what === 'mine' ? '#ffd83a' : '#a8743c')
    }
    if (Math.floor(t / 2.4) % 3 === n) for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const bx = px + 2 + sx * 15, by = py + 3 + sy * 10; g.rect(bx - (sx > 0 ? 4 : 0), by, 5, 1, '#eaffd0'); g.rect(bx, by - (sy > 0 ? 4 : 0), 1, 5, '#eaffd0') }
  })
}

function surf(g, t, { id, hit }) {
  const line = 47, wave = (x) => 34 * Math.exp(-(((x - 122 - 5 * Math.sin(t * 0.8)) / 44) ** 2)) + 1.6 * Math.sin(x * 0.12 + t * 3)
  g.sky([[0, '#1c0f4c'], [0.35, '#6a2a8c'], [0.66, '#f0507a'], [1, '#ffb45a']], 0, line, 10, 0, SW)
  stars(g, t, { n: 18, w: SW, h: 22, seed: 9 })
  // a sun of its time: cut in bars as it sinks
  g.inside(0, 0, SW, line, () => { g.glow(46, 40, 40, '#ffb45a', 0.34, 1, 4); g.disc(46, 40, 24, '#ffd83a'); g.inside(0, 34, SW, 14, () => g.disc(46, 40, 24, '#ff8a4a')); for (let i = 0; i < 6; i++) g.rect(20, 25 + i * 4 + (i > 2 ? 1 : 0), 52, 1 + (i > 1 ? 1 : 0) + (i > 4 ? 1 : 0), rampAt([[0, '#6a2a8c'], [0.5, '#f0507a'], [1, '#ffb45a']], (25 + i * 4) / line)) })
  g.rect(0, line, SW, SH - line, '#2a1a6c')
  for (let j = 0; j < 9; j++) { const y = line + j * j * 0.62 + mod(t * 5, 1) * (j * 1.2 + 0.6); g.rect(0, y, SW, 1, j < 3 ? '#ff7ab0' : '#5a4ae0', 0.75) }
  for (let j = 0; j < 14; j++) g.rect(46 - (12 - j * 0.7) + Math.sin(t * 5 + j * 1.7) * 4, line + 1 + j * 2, (12 - j * 0.7) * 2, 1, '#ffd08a', 0.75 - j * 0.045)
  // the wave it is on, its foam and what it throws
  for (let x = 0; x < SW; x++) {
    const h = wave(x), y = Math.round(66 - h)
    g.rect(x, y, 1, SH - y, '#1f8fc8'); g.rect(x, y + 5 + h * 0.2, 1, SH, '#1a6cb0'); g.rect(x, y + 14 + h * 0.4, 1, SH, '#1c4a98'); g.rect(x, y, 1, 3, '#7fe8f0')
    if (h > 14) g.rect(x, y - 1 - rnd(x, Math.floor(t * 9)) * 3 * (h - 14) / 20, 1, 3 + rnd(x, Math.floor(t * 9) + 1) * 4 * (h - 14) / 20, '#ffffff')
  }
  for (let i = 0; i < 10; i++) { const y = 62 + i * 3; for (let j = 0; j < 4; j++) { const x = mod(i * 29 + j * 46 - t * (26 + i * 3), SW + 16) - 12; g.rect(x, y - wave(x + 5) * 0.55, 9 - i % 4, 1, '#a8f0ff', 0.55) } }
  // other people's tabs
  const tab = (at, words) => { const x = mod(at - t * 38, 300) - 40, y = 60 - wave(x + 11) + Math.sin(t * 3 + at) * 1.5; g.rect(x, y, 24, 15, '#1a1030'); g.rect(x + 1, y + 1, 22, 13, '#f4f1ff'); g.rect(x + 1, y + 1, 22, 4, '#c8c0e0'); for (let i = 0; i < 3; i++) g.dot(x + 3 + i * 2, y + 2, ['#ff5f5a', '#ffbd2e', '#28c840'][i]); g.say(words, x + 12.5, y + 7, { face: 'tiny', align: 'center', c: '#5a4a8c' }) }
  tab(160, 'www'); tab(300, '404')
  // it takes off over each of them, and whenever it is asked
  const s = Math.min(hit, ...[1.11, 4.79].map((at) => mod(t - at, 300 / 38))) / 0.95, trick = s < 1, x = 60 + Math.sin(t * 0.9) * 6, up = trick ? 4 * 20 * s * (1 - s) : 0, y = 66 - wave(x + 12) - 17 - up + (trick ? 0 : Math.round(Math.sin(t * 4)))
  const spin = trick && Math.floor(s * 8) % 2 === 1
  for (let i = 0; i < 14; i++) { const v = (t * 2.2 + i / 14) % 1; if (!trick) g.rect(x + 2 - v * 26, y + 18 - Math.sin(v * Math.PI) * (6 + i % 5 * 2), 2, 2, '#ffffff', 1 - v) }
  g.rect(x - 3, y + 15, 31, 3, '#1a1030'); g.rect(x - 2, y + 15, 29, 2, '#ffd83a'); g.rect(x + 4, y + 15, 3, 2, '#ff5f8a'); g.rect(x + 18, y + 15, 3, 2, '#ff5f8a'); g.rect(x + 27, y + 14, 3, 2, '#1a1030')
  person(g, id, x, y, trick ? { arms: ['raise', 'raise'], shut: s > 0.5, sink: s < 0.2 || s > 0.8 ? 2 : 0 } : { arms: Math.floor(t * 2) % 2 ? ['up', 'out'] : ['out', 'up'], eyes: [2, 0], sink: 1 }, { flip: spin })
  if (trick && s > 0.35) g.say('RAD!', x + 13, Math.max(3, y - 11), { face: 'strong', align: 'center', c: '#ffd83a', edge: '#1a1030' })
}

// eight pieces that make four full rows of eight, in the order they can fall: a color, then their cells [column, row]
const PIECES = [['#4fb8f0', [3, 2], [1, 3], [2, 3], [3, 3]], ['#ff9d4a', [4, 2], [4, 3], [5, 3], [6, 3]], ['#74d858', [1, 1], [0, 2], [1, 2], [0, 3]], ['#ff5f7a', [6, 1], [6, 2], [7, 2], [7, 3]], ['#a983f2', [3, 0], [2, 1], [3, 1], [2, 2]], ['#ffcf2e', [4, 0], [4, 1], [5, 1], [5, 2]], ['#ff8fc8', [0, 0], [1, 0], [2, 0], [0, 1]], ['#4fe3d0', [5, 0], [6, 0], [7, 0], [7, 1]]]
const TODO = ['plan', 'replan', 'do it', 'ship it']
function puzzle(g, t, { id, hit }) {
  const each = 0.72, full = 8 * each, s = t % (full + 2.2), n = Math.floor(s / each), over = s - full, bx = 56, by = 7, cell = 6
  g.rect(0, 0, SW, SH, '#2a2470')
  for (let j = -1; j < 5; j++) for (let i = -1; i < 9; i++) { const x = i * 24 + (t * 7) % 24, y = j * 24 + (t * 7) % 24; g.rect(x, y, 11, 11, '#322c80'); g.rect(x + 12, y + 12, 11, 11, '#322c80') }
  g.rect(bx - 3, by - 3, 54, 84, '#f4f1ff'); g.rect(bx - 2, by - 2, 52, 82, '#120e34')
  for (let i = 0; i < 8; i++) for (let j = 0; j < 13; j++) if ((i + j) % 2) g.rect(bx + i * cell, by + j * cell, cell, cell, '#181440')
  const block = (x, y, c, a = 1) => { g.rect(x, y, cell, cell, mix(c, '#1a1030', 0.45), a); g.rect(x, y, cell - 1, cell - 1, c, a); g.rect(x, y, cell - 1, 1, mix(c, '#ffffff', 0.6), a); g.rect(x, y, 1, cell - 1, mix(c, '#ffffff', 0.35), a) }
  PIECES.forEach(([c, ...cells], i) => {
    if (i > n) return
    // a row at a time, then all at once
    const k = i < n ? 1 : clamp((s / each - n) / 0.78), drop = Math.round(9 * (1 - (k < 0.62 ? k * 0.8 : 0.5 + ease.in((k - 0.62) / 0.38) * 0.5))) * cell
    for (const [x, y] of cells) {
      if (over > 0.7) continue
      if (over > 0 && Math.floor(over * 12) % 2) g.rect(bx + x * cell, by + (y + 9) * cell, cell, cell, '#ffffff'); else block(bx + x * cell, by + (y + 9) * cell - drop, c)
    }
  })
  if (over > 0.7) pop(g, over - 0.7, bx + 24, by + 64, ['#ffffff', ...PIECES.map(([c]) => c)], { n: 30, far: 80 })
  g.say('to do', 8, 14, { face: 'strong', c: '#ffffff' })
  const ticked = over > 0.3 ? 4 : Math.floor(n / 2.67)
  TODO.forEach((words, i) => {
    const y = 28 + i * 13, yes = i < ticked
    g.rect(5, y - 1, 8, 8, '#f4f1ff'); g.rect(6, y, 6, 6, yes ? '#28b060' : '#1c1850')
    if (yes) { g.line(7, y + 3, 8, y + 4, '#ffffff'); g.line(8, y + 4, 11, y + 1, '#ffffff') }
    g.say(words, 16, y, { face: 'tiny', c: yes ? '#8f88d0' : '#e8e4ff', max: 36 })
  })
  g.say('next', 118, 14, { face: 'strong', c: '#ffffff' }); g.rect(116, 25, 34, 24, '#f4f1ff'); g.rect(117, 26, 32, 22, '#120e34')
  const [c, ...cells] = PIECES[(n + 1) % 8], l = Math.min(...cells.map(([x]) => x)), r = Math.max(...cells.map(([x]) => x)), top = Math.min(...cells.map(([, y]) => y)), low = Math.max(...cells.map(([, y]) => y))
  if (over < 0) for (const [x, y] of cells) block(133 - (r - l + 1) * 3 + (x - l) * cell, 37 - (low - top + 1) * 3 + (y - top) * cell, c)
  g.rect(114, 82, 38, 6, '#4a3fae'); g.rect(114, 82, 38, 1, '#8f84f0')
  const jump = arc(hit - 0.3, 0.3, 16)
  person(g, id, 121, 67 - jump, over > 0 ? act.cheer(t, 2) : { ...act.stand(t, 2), arms: Math.floor(t / each) % 2 ? ['point', 'out'] : ['out', 'up'], eyes: [-2, s / each % 1 > 0.7 ? 1 : -1] }, { ground: !jump })
  if (over > 0.5) g.say('SHIPPED!', bx + 24, 40, { face: 'bold', align: 'center', c: '#ffd83a', edge: '#1a1030' })
}

const LAND = [5, 5, 5, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 5, 5, 6, 6, 6, 5] // how high the ground stands, a column at a time
// a house, block by block: column, row over the ground, what of
const HOUSE = [[4, 0, 'log'], [5, 0, 'plank'], [6, 0, 'plank'], [9, 0, 'plank'], [10, 0, 'log'], [10, 1, 'log'], [9, 1, 'glass'], [6, 1, 'glass'], [5, 1, 'plank'], [4, 1, 'log'], [4, 2, 'log'], [5, 2, 'plank'], [6, 2, 'plank'], [7, 2, 'plank'], [8, 2, 'plank'], [9, 2, 'plank'], [10, 2, 'log'], [11, 3, 'roof'], [10, 3, 'roof'], [9, 3, 'roof'], [8, 3, 'roof'], [7, 3, 'roof'], [6, 3, 'roof'], [5, 3, 'roof'], [4, 3, 'roof'], [3, 3, 'roof'], [5, 4, 'roof'], [6, 4, 'roof'], [7, 4, 'roof'], [8, 4, 'roof'], [9, 4, 'roof'], [7, 5, 'roof']]
const STUFF = { log: ['#7a5232', '#9a6c42', '#5c3a22'], plank: ['#c8945a', '#e4b87c', '#a07040'], glass: ['#9adcf4', '#e8fbff', '#6ab4d8'], roof: ['#c8503c', '#e87a5c', '#98382c'], dirt: ['#94623c', '#a87448', '#7c5030'], stone: ['#7c7a88', '#9896a6', '#646272'], grass: ['#94623c', '#a87448', '#7c5030'] }
function sandbox(g, t, { id, hit }) {
  const s = t % 15, n = Math.floor((s - 0.6) / 0.3), day = mod(t / 15 + 0.12, 1), dark = clamp(Math.sin((day - 0.55) * Math.PI * 2) * 3)
  g.sky([[0, mix('#4f9cf0', '#0a0c2c', dark)], [1, mix('#c8ecff', '#4a2f6c', dark)]], 0, 60, 7, 0, SW)
  if (dark > 0.4) stars(g, t, { n: 26, w: SW, h: 40, seed: 4, a: dark })
  const sky = (at) => [mod(at, 1) * 2 * SW - 14, 12 + 20 * (mod(at, 1) * 4 - 1) ** 2]
  const [sx, sy] = sky(day), [mx, my] = sky(day + 0.45)
  g.rect(sx - 1, sy - 1, 14, 14, '#ffe88a', 0.4); g.rect(sx, sy, 12, 12, '#fff2a8'); g.rect(mx, my, 10, 10, '#e4e8ff'); g.rect(mx + 2, my + 3, 3, 3, '#b8c0e8')
  for (let i = 0; i < 3; i++) { const x = mod(i * 70 + t * 4, 220) - 40; g.rect(x, 16 + i * 8, 24, 4, '#ffffff', 0.75 - dark * 0.55); g.rect(x + 4, 12 + i * 8, 14, 4, '#ffffff', 0.75 - dark * 0.55) }
  const block = (x, y, kind, seed = 0) => {
    const [c, hi, lo] = STUFF[kind]
    g.rect(x, y, 8, 8, c); for (let i = 0; i < 5; i++) g.rect(x + rnd(i, seed) * 7, y + rnd(i, seed + 1) * 7, 2, 1, i % 2 ? hi : lo)
    if (kind === 'plank') { g.rect(x, y + 3, 8, 1, lo); g.rect(x, y + 7, 8, 1, lo); g.rect(x, y, 8, 1, hi) } else if (kind === 'log') { g.rect(x + 1, y, 1, 8, lo); g.rect(x + 5, y, 1, 8, lo) } else if (kind === 'roof') { g.rect(x, y, 8, 1, hi); g.rect(x, y + 7, 8, 1, lo) } else if (kind === 'glass') { g.rect(x, y, 8, 8, dark > 0.4 ? '#ffd36b' : c); g.rect(x, y, 8, 1, '#c8945a'); g.rect(x, y, 1, 8, '#c8945a'); g.line(x + 2, y + 5, x + 5, y + 2, hi) } else if (kind === 'grass') { g.rect(x, y, 8, 3, '#5fb84c'); g.rect(x, y, 8, 1, '#98e070'); g.rect(x + 1 + seed % 4, y + 3, 2, 1, '#5fb84c') }
  }
  LAND.forEach((high, i) => { for (let j = 0; j < high; j++) { const deep = high - 1 - j; block(i * 8, SH - 8 - j * 8, deep ? (deep > 1 + i % 2 ? 'stone' : 'dirt') : 'grass', i * 7 + j) } })
  for (const [x, y, c] of [[17, 74, '#4fe3ff'], [36, 82, '#ffd83a'], [101, 82, '#4fe3ff'], [122, 74, '#ff5f7a'], [140, 66, '#ffd83a'], [68, 74, '#74ecb0']]) { g.rect(x, y, 2, 2, c); g.rect(x + 3, y + 1, 2, 2, c); g.rect(x + 1, y + 4, 2, 1, c); if ((t * 1.3 + x) % 3 < 0.3) g.dot(x, y, '#ffffff') }
  HOUSE.forEach(([c, r, kind], i) => { if (i <= n) block(c * 8, 48 - r * 8 - (i === n ? Math.round(6 * (1 - clamp((s - 0.6) % 0.3 / 0.12))) : 0), kind, i) })
  if (n >= 4) { g.rect(56, 40, 16, 16, dark > 0.4 && n > 20 ? '#ffb84a' : '#4a2f22'); g.rect(56, 40, 8, 16, '#8a5a34'); g.rect(57, 41, 6, 14, '#a8744a'); g.dot(61, 48, '#ffcf2e') }
  if (dark > 0.4 && n > 20) g.inside(0, 0, SW, 56, () => g.glow(64, 46, 40, '#ffb84a', 0.3 * dark, 1, 3))
  const now = HOUSE[clamp(n, 0, HOUSE.length - 1)], built = n >= HOUSE.length, at = built ? 97 : now[0] * 8 > 62 ? now[0] * 8 - 24 : now[0] * 8 + 9, high = built ? 0 : Math.max(0, now[1] - 1) * 8, swingUp = Math.floor(t * 8) % 2
  // it stands on what it has put up under itself
  if (high) for (let y = 56 - high; y < 56; y += 8) { g.rect(at + 6, y, 13, 8, '#c8945a'); g.rect(at + 6, y, 13, 1, '#e4b87c'); g.rect(at + 6, y + 7, 13, 1, '#a07040'); g.line(at + 7, y + 6, at + 17, y + 1, '#a07040') }
  person(g, id, at, 41 - high, built ? act.cheer(t, 1) : { arms: ['out', swingUp ? 'high' : 'point'], eyes: [now[0] * 8 > at ? 2 : -2, 0] }, { flip: !built && now[0] * 8 < at })
  if (!built) { const px = now[0] * 8 > at ? at + 22 : at - 4, py = 41 - high + (swingUp ? -4 : 5); g.rect(px, py, 2, 8, '#a8743c'); g.rect(px - 3, py - 1, 8, 2, '#9adcf4'); g.rect(px - 4, py, 2, 2, '#6ab4d8'); g.rect(px + 4, py, 2, 2, '#6ab4d8') }
  pop(g, hit, 118, 48, ['#94623c', '#5fb84c', '#a87448', '#7c7a88'], { n: 24, far: 76 })
}

const ASKS = [['May I run the tests?', 1], ['May I edit 40 files?', 1], ['One last refactor?', 0]]
const REPLY = ['Yes', 'Yes, don\'t ask again', 'No']
function roleplay(g, t, { id, crew, hit }) {
  const n = Math.floor(t / 5.6), s = t % 5.6, [words, pick] = ASKS[n % ASKS.length], tall = 6 + 2 * Math.sin(t * 9), glad = s > 3.9, won = s - 3.9
  g.sky(NIGHT, 0, 60, 9, 0, SW); stars(g, t, { n: 34, w: SW, h: 36, seed: 12 }); g.put2(S.moon, 104, 17)
  // pines all around, two deep
  for (const [step, wide, low, more, c, light, seed] of [[9, 17, 15, 11, '#2c2358', '#3a2f6c', 4], [12, 21, 9, 12, '#15102f', '#221a48', 7]]) for (let i = -1; i < SW / step + 1; i++) {
    const x = i * step + rnd(i, seed) * 4, h = low + rnd(i, seed + 1) * more
    for (let k = 0; k < 3; k++) { const y = 50 - h * (0.34 + k * 0.33), half = wide / 2 * (1 - k * 0.27); g.shape([[x - half, y + h * 0.36], [x, y - 1], [x + half, y + h * 0.36]], c); g.line(x - half + 1, y + h * 0.36 - 1, x, y, light) }
  }
  g.rect(0, 48, SW, 40, '#2c4a3c'); g.rect(0, 48, SW, 1, '#4f7a58'); for (let i = 0; i < 22; i++) g.rect(rnd(i, 31) * SW, 50 + rnd(i, 32) * 12, 1, 2, '#3f6a4c')
  // the party round its fire
  g.glow(47, 54, 44, '#ff9d3a', 0.4 + 0.05 * Math.sin(t * 8), 0.6, 4)
  g.rect(41, 58, 13, 2, '#5a3820'); g.rect(43, 56, 9, 2, '#7a4e2c')
  g.shape([[42, 58], [44, 51], [47, 57 - tall], [50, 50], [53, 58]], '#ff6a2a'); g.shape([[44, 58], [47, 60 - tall], [51, 58]], '#ffd83a'); g.rect(46, 55, 3, 3, '#fff6c8')
  for (let i = 0; i < 5; i++) { const v = (t * 0.7 + i / 5) % 1; g.dot(47 + Math.sin(v * 6 + i) * 5, 49 - v * 30, '#ffb84a', 1 - v) }
  const dy = glad ? act.cheer(t, 1).dy : s < 1 && Math.floor(t * 8) % 2 ? -1 : 0
  person(g, id, 10, 46 - arc(hit - 0.3, 0.3, 12), { ...(glad ? act.cheer(t, 1) : { arms: ['out', s < 1.4 ? 'up' : 'out'], eyes: [0, s < 1.4 ? 0 : 1] }), dy }, { ground: true })
  const hat = 46 + dy - arc(hit - 0.3, 0.3, 12)
  g.rect(16, hat - 3, 15, 2, '#6a34b0'); g.rect(16, hat - 3, 15, 1, '#a86af0'); g.rect(19, hat - 7, 9, 4, '#8a4ad0'); g.rect(21, hat - 10, 5, 3, '#8a4ad0'); g.rect(24, hat - 12, 3, 2, '#a86af0'); g.rect(19, hat - 4, 9, 1, '#ffd83a')
  mini(g, crew[1 % crew.length], 58, 54 - (glad ? Math.floor(t * 7) % 2 * 3 : 0)); mini(g, crew[2 % crew.length], 30, 58 - (glad ? Math.floor(t * 7 + 1) % 2 * 3 : 0))
  panel(g, 2, 68, 156, 18); g.say(typed(words, s - 0.2), 9, 73)
  if (s > 1.2) {
    const x = 66, y = 32, on = s < 1.9 ? 0 : pick ? 1 : s < 2.5 ? 1 : 0
    panel(g, x, y, 92, 35, '#2a1c5c')
    REPLY.forEach((said, i) => g.say(said, x + 12, y + 5 + i * 10, { face: widthOf('text', said) > 72 ? 'tiny' : 'text', c: i === on ? '#fff2a8' : '#cfc8f0' }))
    if (s < 3.4 || Math.floor(t * 14) % 2 || glad) for (let i = 0; i < 4; i++) g.rect(x + 5 + i, y + 5 + on * 10 + i, 1, 7 - 2 * i, '#ffd83a')
  }
  if (glad && won < 1.6) g.say('Trust +10', 30, 25 - Math.round(won * 6), { face: 'strong', align: 'center', c: '#ffd83a', edge: '#1a1030', a: clamp((1.6 - won) * 4) })
}

const GAMES = {
  coding: { play: platformer, c: '#4fa8ff' }, reading: { play: adventure, c: '#ffb84a' }, testing: { play: shooter, c: '#b88cff' }, terminal: { play: quest, c: '#6be88a', own: true }, design: { play: cozy, c: '#ff8fc8' },
  delegating: { play: strategy, c: '#9ad45c' }, web: { play: surf, c: '#ff7a8a' }, planning: { play: puzzle, c: '#ffd83a' }, tools: { play: sandbox, c: '#ff9d5a' }, talking: { play: roleplay, c: '#8f9bff' },
}
const gameOf = (kind) => GAMES[kind] ?? GAMES.tools

// ---------------------------------------------------------------- the machine

const FIRST = 0.9, STAYS = 8, TURN = 6 // when it comes on, how long the top genre's game has it, and each of the others
// which game is on, for how long, and since when it has been struck; a genre's tap puts its own on, and it stays
function playing(state, t, n) {
  const last = state.play?.taps.findLast(({ id }) => /^(genres|play)\//.test(id)), lap = Math.floor((t - FIRST - STAYS) / TURN)
  const i = last ? Number(last.id.split('/')[1]) : state.still || n < 2 || lap < 0 ? 0 : (lap + 1) % n, row = tapOn(state, `genres/${i}`)
  const came = row ? row.t : i ? FIRST + STAYS + (i - 1) * TURN : FIRST
  return { i, s: state.still ? 3.4 : Math.max(0, t - came), hit: since(state, t, `play/${i}`), turned: row ? t - row.t : last ? 9 : lap < 0 ? t - FIRST : (t - FIRST - STAYS) % TURN, row }
}
function hall(g, t) {
  g.put2(kept('hall', W, H, (s) => {
    s.sky([[0, '#0b0720'], [0.26, '#241046'], [0.62, '#3f1758'], [1, '#1a0c30']], 0, H, 14)
    // what glows on an arcade's walls
    for (let i = 0; i < 12; i++) {
      const x = rnd(i, 41) < 0.5 ? rnd(i, 43) * 22 : 208 + rnd(i, 43) * 26, y = 84 + rnd(i, 42) * 24, c = ['#ff5fa8', '#4fe3ff', '#ffcf2e', '#74ecb0', '#a983f2'][i % 5]
      if (i % 4 === 0) { s.line(x, y, x + 4, y + 5, c, 0.6); s.line(x + 4, y + 5, x + 8, y, c, 0.6); s.line(x + 8, y, x + 12, y + 5, c, 0.6) } else if (i % 4 === 1) { s.line(x, y + 6, x + 4, y, c, 0.6); s.line(x + 4, y, x + 8, y + 6, c, 0.6); s.line(x, y + 6, x + 8, y + 6, c, 0.6) } else if (i % 4 === 2) s.rect(x, y, 3, 3, c, 0.6); else { s.disc(x, y, 3.4, c, 0.6); s.disc(x, y, 2, '#33124c') }
    }
    // the machines beside it
    for (const [x, c] of [[-14, '#2f5fae'], [212, '#a8385c']]) { s.rect(x, 112, 42, 94, '#120b1e'); s.rect(x + 1, 113, 40, 92, mix(c, '#120b1e', 0.55)); s.rect(x + 1, 113, 40, 9, mix(c, '#ffffff', 0.25)); s.rect(x + 5, 126, 32, 27, '#07040d'); s.rect(x + 1, 160, 40, 6, mix(c, '#120b1e', 0.2)); s.rect(x + 1, 166, 40, 1, '#07040d') }
  }), 0, 0)
  for (const [x, c, seed] of [[-9, '#4fe3ff', 3], [217, '#ffcf2e', 8]]) { const n = Math.floor(t * 3); for (let i = 0; i < 9; i++) g.rect(x + 2 + rnd(i, n + seed) * 24, 129 + rnd(i, n + seed + 1) * 19, 4, 3, i % 3 ? c : '#ff5fa8', 0.7); g.glow(x + 16, 140, 26, c, 0.16) }
}
// the machine itself, but for what is lit on it
const body = (g) => g.put2(kept('machine', 200, 134, (s) => {
  s.shape([[10, 0], [190, 0], [186, 18], [190, 112], [198, 128], [198, 134], [2, 134], [2, 128], [10, 112], [14, 18]], '#0a0612')
  s.shape([[11, 1], [189, 1], [185, 18], [189, 112], [11, 112], [15, 18]], '#3a2a6c'); s.shape([[11, 1], [14, 1], [18, 18], [14, 112], [11, 112], [15, 18]], '#5f4aa0'); s.shape([[186, 1], [189, 1], [185, 18], [189, 112], [186, 112], [182, 18]], '#241848')
  s.rect(16, 16, 168, 96, '#0d0916'); s.rect(16, 16, 168, 1, '#2c2140'); s.rect(18, 18, 164, 92, '#050309')
  // the shelf its stick and buttons are on
  s.shape([[11, 112], [189, 112], [197, 127], [3, 127]], '#4a3a86'); s.shape([[11, 112], [189, 112], [189.5, 113], [10.5, 113]], '#8f7ad0'); s.shape([[6, 122], [194, 122], [197, 127], [3, 127]], '#3a2a6c')
  for (let i = 0; i < 12; i++) s.rect(16 + i * 15, 118 + (i % 2) * 4, 6, 1, ['#ff5fa8', '#4fe3ff', '#ffcf2e'][i % 3], 0.5)
}), 20, 78)

const PLACE = ['1st', '2nd', '3rd', '4th', '5th', '6th']
/** The card: `track.rows` are the genres, as the board lists them. */
export const genres = {
  done: 3.2,
  paint(g, t, state) {
    const { data, track, crew } = state, list = data.activities.slice(0, 6), on = playing(state, t, list.length), now = list[on.i], { play, c, own } = gameOf(now.kind), [genre, title] = genreOf(now.kind)
    hall(g, t)
    g.glow(120, 141, 132, c, 0.2 * ease.out(span(on.turned, 0.05, 0.3)), 0.7, 3)
    body(g)
    // the game, a screen of glass over it, coming on line by line
    const lit = ease.out(span(on.turned, 0.05, 0.3)), still = state.still
    g.inside(X, Y, SW, SH, () => {
      g.rect(X, Y, SW, SH, '#050309')
      if (t < FIRST) return
      const hero = crew[on.i % crew.length], hud = () => { g.say(`score ${now.calls.toLocaleString('en-US')}`, 4, 4, { face: 'tiny', c: '#ffffff', edge: '#140c26' }); for (let i = 0; i < 3; i++) micro(g, hero, SW - 12 - i * 9, 4) }
      g.at(X, Y, () => {
        play(g, on.s, { id: hero, crew, hit: on.hit, hud })
        if (!own) hud()
        for (let y = 0; y < SH; y += 2) g.rect(0, y, SW, 1, '#05020c', 0.1)
        g.shape([[128, 0], [160, 0], [160, 14], [116, SH], [92, SH]], '#ffffff', 0.03, 1)
        for (const [x, y] of [[0, 0], [SW - 1, 0], [0, SH - 1], [SW - 1, SH - 1]]) { g.rect(x - 1, y, 3, 1, '#050309'); g.rect(x, y - 1, 1, 3, '#050309') }
        if (lit < 1) { const h = Math.round(SH / 2 * (1 - lit)); g.rect(0, 0, SW, h, '#050309'); g.rect(0, SH - h, SW, h, '#050309'); g.rect(0, h, SW, 1, '#ffffff'); g.rect(0, SH - h - 1, SW, 1, '#ffffff'); g.rect(0, h, SW, SH - 2 * h, '#ffffff', 0.7 * (1 - lit)) }
      })
    })
    // over it, its name in lights
    const glow = t < 0.5 ? 0 : t < 0.9 ? (rnd(Math.floor(t * 20), 6) < 0.6 ? 1 : 0.2) : 1
    g.shape([[33, 80], [207, 80], [204, 93], [36, 93]], mix('#1a1030', c, 0.9 * glow)); g.shape([[33, 80], [207, 80], [206.5, 82], [33.5, 82]], mix('#3a2a5c', '#ffffff', 0.75 * glow)); g.shape([[36, 91], [204, 91], [204, 93], [36, 93]], mix('#1a1030', mix(c, '#1a1030', 0.4), glow))
    for (let i = 0; i < 4; i++) for (const side of [-1, 1]) g.rect(119 + side * (68 + i * 5), 84 + (i + Math.floor(t * 4)) % 2 * 3, 3, 3, mix(c, '#ffffff', 0.7), glow)
    if (glow > 0.5) { const name = arcade(title, { size: 1, fill: ['#ffffff'], edge: '#1a1030', side: '#1a1030', depth: 1 }); g.put2(name, 120 - Math.round(name.wide / 2), 82) }
    g.glow(120, 86, 100, c, 0.12 * glow, 0.16, 3)
    // the stick goes with the game, the buttons with whoever taps
    const lean = Math.round(Math.sin(on.s * 2.3) * 3), struck = on.hit < 0.25
    g.disc(64, 197, 6, '#1a1030', 1, 0, 0.5); g.disc(64, 196, 4, '#6a5ab0', 1, 0, 0.5); g.line(64, 196, 64 + lean, 191, '#cfc8e6'); g.line(65, 196, 65 + lean, 191, '#8a83a6'); g.disc(65 + lean, 189, 3, '#ff4f5e'); g.rect(63 + lean, 187, 2, 1, '#ffc0c0')
    for (let i = 0; i < 6; i++) { const x = 126 + (i % 3) * 17 + (i > 2 ? 5 : 0), y = 192 + (i > 2 ? 6 : 0), down = struck && i < 3 || Math.floor(on.s * 3.1) % 7 === i, hue = ['#ffcf2e', '#4fe3ff', '#74ecb0', '#ff8fc8', '#a983f2', '#ff9d4a'][i]; g.disc(x + 0.5, y + 1.5, 4, '#1a1030', 1, 0, 0.6); g.disc(x + 0.5, y + (down ? 1 : 0), 3.5, down ? mix(hue, '#ffffff', 0.5) : hue, 1, 0, 0.6) }
    // whoever is at it, and whoever waits for a turn
    const friends = crew.length > 1 ? crew.slice(0, 2) : [crew[0]]
    friends.forEach((id, i) => {
      const k = ease.out(span(t, 0.3 + i * 0.25, 1 + i * 0.25)), x = i ? lerp(W + 4, 214, k) : lerp(-30, 1, k), glad = on.hit < 1.1 || (on.row && on.turned < 0.9)
      person(g, id, x, 191, k < 1 ? act.walk(t, i, 10) : glad ? act.cheer(t, i * 3) : i ? { ...act.dance(t, 7), eyes: [-2, -1] } : { arms: ['out', Math.floor(on.s * 5) % 2 ? 'point' : 'out'], eyes: [2, -1], shut: act.stand(t, 1).shut }, { flip: i === 1 && k < 1, ground: true })
    })
    board(g, t, state, list, on)
    heading(g, t, on.row ? { ...track, lead: genre, caption: track.captions[on.i] } : track, { glass: '#c79bff', from: on.row ? on.row.t - 0.5 : 0 })
    spot(state, `play/${on.i}`, X, Y, SW, SH)
    hint(g, t, state, 3.6, `genres/${Math.min(1, list.length - 1)}`, 'Pick a game')
  },
}
// what the machine stands on: a line of lights that tells the facts, and the genres in their order
function board(g, t, state, list, on) {
  const { track } = state, top = 206, first = 221, pitch = 13, most = Math.max(1, ...list.map((a) => a.calls))
  g.rect(0, top, W, H - top, '#07040d'); g.rect(0, top, W, 1, '#6a5ab0')
  // ---- the lights
  g.rect(3, top + 2, W - 6, 10, '#1c0d0a')
  const facts = state.hush ? [] : state.facts?.cards.genres ?? [], line = [...facts, 'Insert prompt'].join('   ·   ') + '   ·   ', wide = widthOf('text', line), off = Math.round((t - 1.4) * 34)
  g.inside(5, top + 2, W - 10, 10, () => {
    if (state.still) { const words = facts.find((f) => widthOf('text', f) < W - 14) ?? 'Insert prompt'; g.say(words, 120, top + 4, { align: 'center', c: '#ffb03a' }) } else if (t > 1.4) for (let x = W - off < 5 ? 5 - mod(off - W + 5, wide) : W - off; x < W; x += wide) g.say(line, x, top + 4, { c: '#ffb03a' })
  })
  // ---- under a short ranking, the machine's own door, its two slots lit
  const from = first + list.length * pitch + 5
  if (H - from > 34) {
    const h = Math.min(60, H - from - 6), y = from + Math.round((H - from - 6 - h) / 2)
    g.rect(76, y, 88, h, '#1a1030'); g.rect(77, y + 1, 86, h - 2, '#2c2350'); g.rect(77, y + 1, 86, 1, '#5f4aa0'); g.rect(77, y + h - 2, 86, 1, '#120b20')
    for (const x of [84, 124]) {
      const lit = state.still || Math.floor(t * 2 + x / 40) % 2 > 0
      g.rect(x, y + 6, 32, h - 12, '#120b20'); g.rect(x + 1, y + 7, 30, h - 14, lit ? '#c8402e' : '#7a2420'); g.rect(x + 1, y + 7, 30, 1, lit ? '#ff9a7a' : '#a84a3a'); g.rect(x + 14, y + 11, 3, Math.max(5, h - 24), '#07040d'); if (lit) g.glow(x + 16, y + h / 2, 22, '#ff5a3a', 0.2, 1, 3)
    }
  }
  // ---- the ranking
  list.forEach((a, i) => {
    const y = first + i * pitch, k = ease.out(span(t, 0.8 + i * 0.13, 1.3 + i * 0.13)), hue = gameOf(a.kind).c, mine = i === on.i && t > FIRST, id = `genres/${i}`, x = Math.round((1 - k) * 70), [genre, work, share] = track.rows[i]
    spot(state, id, 0, y - 2, W, pitch)
    if (k <= 0) return
    if (mine) { g.rect(3, y - 2, W - 6, 12, mix(hue, '#07040d', 0.76)); if (Math.floor(t * 3) % 2 || state.still) for (let j = 0; j < 3; j++) g.rect(5 + j, y + 1 + j, 1, 5 - 2 * j, '#ffffff') } else if (over(state, id)) g.rect(3, y - 2, W - 6, 12, '#ffffff', 0.08)
    g.say(PLACE[i], 11 + x, y + 1, { face: 'tiny', c: i ? '#8f84b0' : '#ffd83a', a: k })
    const end = 30 + x + g.say(genre, 30 + x, y, { face: 'strong', c: mix(hue, '#ffffff', mine ? 0.7 : 0.45), a: k })
    g.say(share, W - 7, y, { face: 'strong', align: 'right', c: '#ffe27a', a: k })
    g.say(work, end + 6, y, { c: mine ? '#cfc4e8' : '#8f84b0', a: k, max: W - 34 - end })
    // to scale, the top genre the whole width
    const full = 196 * a.calls / most, w = Math.max(1, Math.round(full * ease.out(span(t, 1.1 + i * 0.13, 2.1 + i * 0.13))))
    g.rect(30, y + 9, 196, 1, '#2a2140'); g.rect(30, y + 9, w, 2, hue); g.rect(30, y + 9, w, 1, mix(hue, '#ffffff', 0.5))
    if (mine) g.rect(30 + Math.floor((t * 60) % 230), y + 9, Math.min(8, Math.max(0, w - (t * 60) % 230)), 1, '#ffffff')
  })
}
