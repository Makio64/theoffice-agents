// PURE: the Agent Recap told as a game show: before a card shows what it counts, the house asks for a guess. A set of
// velvet and bulbs: the question hung on the cinema's board, its answers on four plates, a host, and the crew at their
// desks, who guess too. The questions are the year's own (lib/recap-facts.mjs, `ask`); the player hands over which was
// picked and when (`state.picked`, `state.at`), so a frame is still only its second and its state.
import { evenTo, letters, widthOf } from './recap-type.mjs'
import { H, W, clamp, ease, lerp, mix, rnd, span } from './recap-stage.mjs'
import { BEAT, act, agentColor, bubble, falling, person, pop } from './recap-set.mjs'
import { INK_ON_WHITE, MARQUEE, marquee, rods, rolling } from './recap-titles.mjs'
import { over, spot } from './recap-touch.mjs'

/** Seconds from a pick to its answer, and to the end of the round. */
export const DRUMS = 1.05, ROUND = 3.1
const BOARD = 12 + MARQUEE // the row the question's board ends on, and the curtain begins
const PLATES = ['#ff6fae', '#ffcf2e', '#4fd8f5', '#74ecb0']
const CONFETTI = ['#ff5fa8', '#ffcf2e', '#4fe3ff', '#74ecb0', '#fff4dc']

// ---------------------------------------------------------------- velvet

const CLOTH = ['#3d0914', '#64111d', '#8c1c27', '#b02b31', '#cf4640']
const FOLD = [1, 2, 3, 4, 4, 3, 3, 2, 2, 1, 1, 0]
/** A curtain of `n` folds between x and x + w, from `y` down: the narrower it is drawn, the tighter they stand. */
function velvet(g, x, y, w, h, n, t) {
  for (let i = 0; i < w; i++) {
    const v = (i + 0.5 + Math.sin(t * 1.1 + i * 0.06) * 0.9) / w * n, fold = Math.floor(v), c = FOLD[clamp(Math.floor((v - fold) * 12), 0, 11)]
    g.rect(x + i, y, 1, h, CLOTH[clamp(c - (rnd(fold, 7) < 0.3 ? 1 : 0), 0, 4)])
  }
  if (h > 8) { g.rect(x, y + h - 7, w, 2, '#c9a24a'); g.rect(x, y + h - 7, w, 1, '#f3dc8e'); for (let i = 0; i < w; i += 2) g.rect(x + i, y + h - 5, 1, 4 - (i / 2) % 2, '#c9a24a') }
}
// the swags it hangs behind
function pelmet(g, y) {
  for (let i = 0; i < W; i++) {
    const k = (i % 40 + 0.5) / 40, arc = Math.sin(k * Math.PI), d = 7 + Math.round(6 * arc)
    g.rect(i, y, 1, d, CLOTH[3])
    for (const [far, c] of [[0.3, 4], [0.46, 2], [0.7, 4], [0.86, 2]]) g.rect(i, y + Math.round(d * far * (0.5 + 0.5 * arc)), 1, 1, CLOTH[c])
    g.rect(i, y + d, 1, 1, '#f3dc8e'); g.rect(i, y + d + 1, 1, 1 + (i % 2), '#c9a24a')
  }
  for (let i = 0; i <= W; i += 40) { g.rect(i - 2, y, 4, 8, '#c9a24a'); g.rect(i - 2, y, 1, 8, '#f3dc8e'); g.rect(i - 1, y + 8, 2, 5, '#f3dc8e'); g.rect(i + 1, y + 8, 1, 4, '#a07a2a') }
}
/** The house's curtain across the frame under the board, `open` from 0 (shut) to 1 (out of sight). */
function drapes(g, open, t) {
  if (open >= 1) return
  const w = Math.round(122 * (1 - open)), up = Math.round(26 * open)
  g.inside(0, BOARD, W, H - BOARD, () => {
    velvet(g, 0, BOARD, w, H - BOARD, 7, t); velvet(g, W - w, BOARD, w, H - BOARD, 7, t + 9)
    g.rect(w, BOARD, 3, H, '#000', 0.4); g.rect(W - w - 3, BOARD, 3, H, '#000', 0.4)
    pelmet(g, BOARD - up)
  })
}
/** Over a card that comes after its question: the curtain it stands behind opens. */
export function unveil(g, t, state) { if (state.from === 'curtain' && !state.still && t < 0.85) drapes(g, ease.both(span(t, 0.08, 0.85)), t) }

// ---------------------------------------------------------------- the set

const CHECK = ['......##', '.....##.', '##..##..', '.####...', '..##....'], CROSS = ['##..##', '.####.', '..##..', '.####.', '##..##']
// an answer on its plate: its letter, its words, and one of the cast where it names one
function plaque(g, x, y, w, h, i, { text, agent }, t, { hot = false, picked = false, verdict = 0, s = 0, seed = 0 } = {}) {
  const c = PLATES[i], beat = picked && !verdict && Math.floor(s * 12) % 2
  const [rim, body, high] = verdict > 0 ? ['#b8ffd0', '#1c7a48', '#36b06c'] : verdict < 0 && picked ? ['#ffb0a0', '#8a2430', '#c04a4c'] : picked ? [beat ? '#ffffff' : '#ffcf2e', '#4a3410', '#7a5a1c'] : [hot ? c : mix(c, '#241643', 0.45), hot ? '#352560' : '#22183f', hot ? '#5a4590' : '#3a2b63']
  g.rect(x + 2, y + h, w - 2, 2, '#1c0408', 0.55); g.rect(x + w, y + 3, 2, h - 2, '#1c0408', 0.55)
  g.rect(x + 1, y, w - 2, h, '#120a20'); g.rect(x, y + 1, w, h - 2, '#120a20')
  g.rect(x + 2, y + 1, w - 4, h - 2, rim); g.rect(x + 1, y + 2, w - 2, h - 4, rim)
  g.rect(x + 2, y + 2, w - 4, h - 4, body); g.rect(x + 2, y + 2, w - 4, 1, high); g.rect(x + 2, y + h - 3, w - 4, 1, '#000', 0.25)
  // the letter on a key of its own
  const k = h - 8
  g.rect(x + 5, y + 4, 17, k, mix(c, '#000000', 0.42)); g.rect(x + 5, y + 4, 17, k - 2, c); g.rect(x + 5, y + 4, 17, 1, mix(c, '#ffffff', 0.6))
  g.say('ABCD'[i], x + 13.5, y + 4 + Math.floor((k - 12) / 2), { face: 'bold', align: 'center', c: '#1a1026' })
  const room = w - 30 - (agent ? 34 : 14)
  g.say(text, x + 29, y + Math.round(h / 2) - 4, { face: widthOf('strong', text) <= room ? 'strong' : 'text', c: verdict < 0 && !picked ? '#9a90b4' : '#fffaf0', max: room, shadow: '#0c0618' })
  if (agent) person(g, agent, x + w - 33, y + h - 18, verdict > 0 ? act.cheer(t, seed) : verdict < 0 ? { arms: ['droop', 'droop'], shut: true } : act.stand(t, seed), { ground: true })
  else if (verdict > 0) g.rows(CHECK, { '#': '#d8ffe4' }, x + w - 16, y + (h >> 1) - 3)
  else if (verdict < 0 && picked) g.rows(CROSS, { '#': '#ffd8cc' }, x + w - 14, y + (h >> 1) - 3)
}

const HAT = ['.kkkkk.', '.kkkkk.', '.rrrrr.', 'kkkkkkk'], HAT_INK = { k: '#17121f', r: '#e0452f' }
// the host: the office's robot in its hat and bow tie, a microphone in its hand
function host(g, x, y, t, { glad = 0, sad = 0 } = {}) {
  const hop = glad ? Math.round(4 * Math.abs(Math.sin(t * 8))) : Math.floor(t * BEAT) % 2, foot = y + 15
  // a circus drum to stand on
  g.rect(x + 1, foot, 23, 2, '#f3dc8e'); g.rect(x + 1, foot + 2, 23, 1, '#a07a2a')
  for (let i = 0; i < 7; i++) { const l = x + 2 + i * 3; g.rect(l, foot + 3, 3, 10, i % 2 ? '#f4e6c8' : '#c8372e'); if (i > 4) g.rect(l, foot + 3, 3, 10, '#1a0810', 0.28) }
  g.rect(x + 1, foot + 12, 23, 2, '#c9a24a')
  g.rect(x + 8, foot, 9, 1, '#7a5a1c')
  person(g, 'robot', x, y, { dy: -hop })
  g.rows(HAT, HAT_INK, x + 9, y - 1 - hop + (sad ? 1 : 0))
  g.rect(x + 10, y + 8 - hop, 2, 3, '#ff5a45'); g.rect(x + 13, y + 8 - hop, 2, 3, '#ff5a45'); g.rect(x + 12, y + 9 - hop, 1, 1, '#ffd0c4')
  g.rect(x + 17, y + 6 - hop, 3, 3, '#cfc8e6'); g.rect(x + 17, y + 6 - hop, 1, 1, '#ffffff'); g.rect(x + 18, y + 9 - hop, 1, 4, '#4a4458')
}
// one of the crew behind a lit desk: `sign` its guess
function contestant(g, id, x, y, t, i, { sign = '?', verdict = 0, lit = 0 } = {}) {
  const c = agentColor(id), dark = mix(c, '#12081c', 0.62)
  person(g, id, x + 1, y - 12, verdict > 0 ? act.cheer(t, i) : verdict < 0 ? { arms: ['droop', 'droop'], shut: true, sink: 1 } : sign === '?' ? act.stand(t, i * 3 + 2) : { arms: ['out', 'up'], eyes: [0, -1] })
  g.rect(x - 1, y, 29, 3, mix(c, '#ffffff', 0.35)); g.rect(x - 1, y + 2, 29, 1, dark)
  g.rect(x, y + 3, 27, 17, mix(c, '#12081c', 0.3)); g.rect(x, y + 3, 2, 17, c); g.rect(x + 25, y + 3, 2, 17, dark)
  const face = verdict > 0 ? '#36c878' : verdict < 0 ? '#5a2a34' : lit ? '#fff2b0' : '#1a1026'
  g.rect(x + 7, y + 5, 13, 12, '#0c0614'); g.rect(x + 8, y + 6, 11, 10, face)
  if (verdict > 0 || lit) g.shine(x + 5, y + 3, 17, 16, verdict > 0 ? '#74ecb0' : '#ffcf6b', 0.14)
  g.say(sign, x + 13.5, y + 7, { face: 'strong', align: 'center', c: verdict > 0 ? '#06220f' : verdict < 0 ? '#c09aa2' : lit ? '#3a2410' : '#8a7ab0' })
}

// a lamp's light, from where it hangs to the pool it throws: one flat shape, and a narrower one in the middle of it
function throwLight(g, x, y, cx, cy, r, c, a) {
  const way = Math.atan2(cy - y, cx - x), sx = Math.sin(way) * 2, sy = -Math.cos(way) * 2
  for (const [k, much] of [[1, 0.6], [0.68, 0.45]]) {
    const pool = Array.from({ length: 13 }, (_, i) => { const v = way + (i / 12 - 0.5) * Math.PI; return [cx + Math.cos(v) * r * k, cy + Math.sin(v) * r * k * 0.8] })
    g.shape([[x + sx * k, y + sy * k], ...pool, [x - sx * k, y - sy * k]], c, a * much, 1)
  }
}

/** The round: the curtain closes on what was there (`state.behind`), the question goes up, then its answers. */
export const quiz = {
  done: 2.1,
  paint(g, t, state) {
    const { ask, crew, round = 1, of = 1, score = [], picked = -1, still } = state
    const s = picked < 0 ? -1 : still ? DRUMS + 0.9 : t - state.at, told = s >= DRUMS, right = told && picked === ask.right
    if (still) t = Math.max(t, 2.1)
    // the set comes up as the curtain shuts, and is gone again before it opens
    const shut = still || !state.behind ? 1 : ease.both(span(t, 0, 0.42)), gone = still ? 0 : ease.in(span(s, ROUND - 0.45, ROUND - 0.08))
    if (shut < 1) g.put2(state.behind, 0, 0)
    if (shut >= 1) g.rect(0, 0, W, H, '#12060e')
    drapes(g, 1 - shut, t)
    const up = still ? 1 : ease.out(span(t, 0.36, 0.72)), low = Math.round(100 * (1 - up) + 110 * gone)

    const n = ask.options.length, h = n > 3 ? 25 : 28, pitch = n > 3 ? 29 : 35, top = n > 3 ? 92 : 97, w = 200, left = 20

    // the boards, the lamps along their edge, and the round's own lamps
    const floor = 252 + low
    g.rect(0, floor, W, 60, '#6b3a34'); g.rect(0, floor, W, 1, '#b06a50')
    for (let y = 4; y < 24; y += 5) g.rect(0, floor + y, W, 1, '#542a2a')
    for (let i = 0; i < 9; i++) g.rect((i * 53 + 17) % W, floor + 1 + (i % 4) * 5, 1, 4, '#542a2a')
    g.rect(0, floor + 24, W, 40, '#1a0b14'); g.rect(0, floor + 24, W, 1, '#f3dc8e'); g.rect(0, floor + 25, W, 1, '#a07a2a')
    for (let i = 0; i < 8; i++) { const x = 11 + i * 31; g.rect(x, floor + 21, 9, 3, '#2a141c'); g.rect(x + 1, floor + 20, 7, 1, '#ffe9a0'); g.shape([[x, floor + 20], [x + 9, floor + 20], [x + 14, floor + 8], [x - 5, floor + 8]], '#ffcf6b', 0.12, 1) }
    const won = score.filter(Boolean).length + (right ? 1 : 0), step = Math.min(14, Math.floor(168 / of))
    for (let i = 0; i < of; i++) {
      const now = i === round - 1, is = now && told ? right : score[i], x = 10 + i * step, y = floor + 33
      const c = is === true ? '#5fe39a' : is === false ? '#e2574c' : now && Math.floor(t * 3) % 2 ? '#ffcf2e' : '#3a2430'
      g.rect(x + 1, y, 6, 8, '#07040a'); g.rect(x, y + 1, 8, 6, '#07040a'); g.rect(x + 1, y + 1, 6, 6, c); g.rect(x + 2, y + 2, 2, 2, mix(c, '#ffffff', 0.6))
      if (is !== undefined || (now && !told)) g.glow(x + 4, y + 4, 7, c, 0.16, 1, 2)
    }
    g.say(`${won} right`, W - 9, floor + 33, { face: 'strong', align: 'right', c: '#ffe27a' })

    // the crew at their desks: each guesses for itself, and shows it once the reader has
    const cast = crew.slice(0, 4), from = Math.round(146 - (cast.length * 40 - 13) / 2)
    cast.forEach((id, i) => {
      const own = ask.options.findIndex((o) => o.agent === id), guess = own >= 0 ? own : Math.floor(rnd(i + 3, round * 7 + ask.right) * n), shown = s > 0.2 + i * 0.12
      contestant(g, id, from + i * 40, floor - 13, t, i, { sign: shown ? 'ABCD'[guess] : '?', lit: shown && !told, verdict: told ? (guess === ask.right ? 1 : -1) : 0 })
    })
    host(g, 14, floor - 24, t, { glad: right, sad: told && !right })

    // the answers
    ask.options.forEach((o, i) => {
      const in2 = still ? 1 : ease.back(span(t, 1.05 + i * 0.12, 1.5 + i * 0.12)), side = i % 2 ? 1 : -1
      if (in2 <= 0 || gone >= 1) return
      const is = i === ask.right, mine = i === picked, verdict = told ? (is ? 1 : -1) : 0
      const shake = verdict < 0 && mine && s < DRUMS + 0.4 ? Math.round(Math.sin(s * 60) * 2) : 0, lift = verdict > 0 && !still ? Math.round(5 * Math.max(0, Math.sin((s - DRUMS) * 9)) * clamp(1.4 - (s - DRUMS))) : 0
      const x = left + Math.round(side * (1 - in2) * 260) + shake, y = top + i * pitch - lift + Math.round(250 * ease.in(clamp(gone * 1.3 - (n - 1 - i) * 0.08)))
      if (verdict > 0) g.glow(x + w / 2, y + h / 2, 74, '#74ecb0', 0.12, 0.34, 3)
      plaque(g, x, y, w, h, i, o, t, { hot: picked < 0 && (over(state, `option/${i}`) || state.near === i), picked: mine, verdict, s, seed: i + round })
      if (picked < 0 && t > 1.2) spot(state, `option/${i}`, left, y - 2, w, h + 4)
    })

    // two lamps go over the answers, in a hurry while the drums roll, and find the one it was
    if (up > 0 && gone < 1) for (const [i, x] of [9, 231].entries()) {
      const hurry = s >= 0 ? Math.min(s, DRUMS) * 6.5 : 0, roam = Math.min(t, s >= 0 ? state.at : t) * 0.6 + hurry + i * 2.6, found = told ? (still ? 1 : ease.both(clamp((s - DRUMS) * 5))) : 0
      const px = lerp(120 + Math.sin(roam * 1.3) * 74, i ? 158 : 82, found), py = lerp(top + n * pitch / 2 + Math.cos(roam) * n * pitch * 0.46, top + ask.right * pitch + h / 2, found)
      throwLight(g, x, BOARD + 17, px, py, 19, '#ffe9b0', (s >= 0 ? 0.3 : 0.2) * up * (1 - gone))
      g.rect(x - 4, BOARD + 11, 9, 7, '#120810'); g.rect(x - 3, BOARD + 12, 7, 1, '#5a4650'); g.rect(x - 3, BOARD + 16, 7, 2, '#fff2c0', up)
    }

    // the board: the question, then what it was
    const lines = evenTo('bold', ask.ask, 202), y0 = 12 - Math.round((state.behind && state.hung) || still ? 0 : (1 - ease.bounce(span(t, 0.2, 0.7))) * 90)
    rods(g, y0)
    marquee(g, 9, y0, 222, MARQUEE, t, {})
    if (y0 >= 12) {
      const title = !told ? (s >= 0 ? 'Drum roll, please…' : `Question ${round} of ${of}`) : right ? 'That is right!' : 'Not quite. It was'
      g.say(title, 120, y0 + 8, { face: 'strong', align: 'center', c: right ? '#1c7a48' : '#c02a22' })
      if (told) rolling(g, ask.answer, 120, widthOf('bold', ask.answer) * 2 > 200 ? y0 + 29 : y0 + 25, still ? 9 : s - DRUMS, { size: 2, max: 200, paint: INK_ON_WHITE })
      else {
        let shown = still ? Infinity : Math.floor((t - 0.7) * 62)
        const y = y0 + (lines.length > 1 ? 23 : 30)
        lines.slice(0, 2).forEach((line, i) => {
          const list = letters(line), part = list.slice(0, Math.max(0, shown)).join(''), x = 120 - Math.round(widthOf('bold', line) / 2)
          shown -= list.length
          if (part) g.say(part, x, y + i * 14, { face: 'bold', c: '#241a2e', shadow: '#c9a878' })
        })
      }
    }
    if (!still && s >= 0 && gone <= 0) bubble(g, told ? (right ? GLAD[round % GLAD.length] : SAD[round % SAD.length]) : 'Lock it in!', 27, floor - 27, told ? s - DRUMS - 0.15 : s - 0.1, { life: told ? 9 : DRUMS - 0.15, side: 30 })
    if (right && !still) {
      for (const [x, side] of [[8, 1], [232, -1]]) for (let i = 0; i < 3; i++) pop(g, s - DRUMS - i * 0.12, x + side * i * 6, 236, CONFETTI, { n: 14, seed: i + x, far: 150 })
      falling(g, s, { n: 40, y: BOARD, h: H - BOARD, colors: CONFETTI, speed: 60, sway: 6, size: 2, flutter: true, seed: round, a: clamp((s - DRUMS) * 3) * (1 - gone) })
    }
  },
}
const GLAD = ['Spot on!', 'You knew it!', 'Were you there?', 'Too easy!']
const SAD = ['So close!', 'Tricky one.', 'Good guess, though.', 'Nobody saw it coming.']
