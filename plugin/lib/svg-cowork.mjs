// The furnishings and the short scenes on a live floor. Keep everything in the
// drawing, in art pixels, so a room can also play in a standalone SVG.
import { aO, castPose, defineSprites, paint, sprite, use } from './svg-kit.mjs'
import { fnv1a } from './model.mjs'

function skyline(c, west = false) {
  const hour = Number(c.f.now?.hour)
  const dusk = hour >= 16 && hour <= 20
  const sky = dusk ? ['#544e88', '#8169a3', '#c17598', '#eb967e', '#524875', '#343350']
    : c.night ? ['#212249', '#343568', '#554985', '#82618b', '#383963', '#232743']
      : ['#72a8ca', '#88b9d3', '#a0cddb', '#e3d3ae', '#7294ae', '#516c86']
  const warm = dusk || c.night
  // The plain export keeps the same silhouette and light, with a single
  // skyline and a mullion between the panes instead of layers of buildings.
  if (!c.surface && !c.fine) {
    return '<path fill="#432" d="M1 0h34v23H1z"/>' +
      `<path fill="${sky[1]}" d="M3 2h30v6H3zM3 9h30v12H3z"/>` +
      `<path fill="${sky[5]}" d="M3 21v-6h3v-3h5v5h4v-2h2V2h2v14h2v-6h4v6h4v-3h4v8z"/>` +
      `<path fill="${warm ? '#fc7' : '#ca8'}" d="M0 21h36v1H0zM7 14h1v1H7zM22 12h1v1h-1z"/>`
  }
  const base = [[0, 1, 36, 23, '#101823/.5'], [1, 0, 34, 23, '#422f31'], [1, 0, 34, 1, '#8e6249'],
    ...sky.slice(0, 4).map((f, i) => [3, 2 + i * 4, 30, i < 3 ? 4 : 6, f]),
    [5, 6, 7, 1, '#fff/.22'], [7, 5, 4, 1, '#fff/.22'], [20, 9, 5, 1, '#fff/.22'],
    ...[3, 5, 2, 4, 6, 3, 5, 4].map((h, i) => [3 + 4 * i, 10 + h, i === 7 ? 2 : 4, 11 - h, sky[4]]),
    [5, 15, 5, 6, sky[5]], [12, 17, 5, 4, sky[5]], [20, 12, 5, 9, sky[5]], [21, 10, 1, 3, sky[5]], [26, 16, 6, 5, sky[5]],
    ...[[6, 16], [8, 18], [13, 18], [21, 13], [21, 18], [23, 15], [27, 17], [30, 19]].map(([x, y]) => [x, y, 1, 1, warm ? '#f3bd79' : '#a9c6d4']),
    [17, 2, 2, 19, '#382d35'], [3, 8, 30, 1, '#382d35'], [3, 2, 30, 1, '#151126/.25'],
    [0, 21, 36, 2, '#754733'], [0, 21, 36, 1, '#c28b56'], [3, 23, 30, 1, '#231d29/.5']]
  const view = west
    ? paint([[3, 12, 4, 9, sky[5]], [4, 10, 2, 2, sky[5]], [25, 14, 7, 7, sky[5]],
      [28, 12, 2, 3, sky[5]], [5, 13, 1, 2, '#ffc597'], [26, 16, 1, 1, '#ffc597'], [30, 16, 1, 1, '#ffc597']]) +
      sprite(warm ? ['.ww..', 'ww...', 'ww...', '.ww.w', '..ww.'] : ['.ww.', 'wwww', 'wwww', '.ww.'], { w: '#fff1be' }, 10, 3)
    : warm
      ? paint([[12, 4, 1, 3, '#ffe9c1'], [11, 5, 3, 1, '#ffe9c1'], [6, 4, 1, 1, '#fff'], [23, 5, 1, 1, '#ffe9c1']])
      : paint([[23, 5, 7, 1, '#f1e9d6'], [25, 4, 3, 1, '#f1e9d6']])
  return paint(base) + view + c.floors.festive.festiveWindow(c)
}

// The light under a lamp, 33 rows of it: a flight of even steps, `out` pixels wider on both sides every `rows` of
// them, so its edge is pixels too and not a smooth diagonal.
function cone(rows, out = 1) {
  const n = Math.ceil(33 / rows) - 1, last = 33 - n * rows
  return `M-5 9h10${`v${rows}h${out}`.repeat(n)}v${last}h-${10 + 2 * n * out}v-${last}${`h${out}v-${rows}`.repeat(n)}z`
}

defineSprites({
  'co-window': skyline,
  'co-west': c => skyline(c, true),
  'co-vine': () => sprite(['..s...', '..sgg.', 'ggshg.', 'hgs...', '..sgg.', '..sgh.', '.gs...', 'hgs...', 'g.sgg.', '..shg.', '.gs...', 'hgg...', '.g....'],
    { s: '#47714b', g: '#63944a', h: '#9ab65d' }),
  'co-pendant': c => {
    // One fitting with its own pool of light saves a second use per seat.
    if (!c.surface && !c.fine) {
      return `<path fill="#fd8" opacity="${c.night ? '.12' : '.06'}" d="${cone(5, 2)}"/>` +
        '<path fill="#323" d="M-1 0h2v7h-2z"/><path fill="#c74" d="M-2 5h4v2h3v2H-5V7h3z"/>' +
        '<path fill="#fea" d="M-5 9H5v1H-5z"/>'
    }
    return paint([[-1, 0, 2, 6, '#292429'], [-2, 4, 4, 2, '#865634'], [-4, 6, 8, 1, '#bd7043'],
      [-5, 7, 10, 1, '#d48042'], [-6, 8, 12, 1, '#714233'], [-5, 9, 10, 1, c.night ? '#fff1b4' : '#ffd78a'],
      [-3, 10, 6, 1, '#ffc569'], [-2, 7, 2, 1, '#ffc569']])
  },
  'co-spill': c => {
    // the brightest, in the middle, where there is no budget to mind
    const opacity = (c.night ? ['.07', '.06', '.055'] : ['.04', '.035', '.03']).slice(0, c.surface ? 3 : 2)
    return opacity.map((a, i) => `<path fill="#ffda89" fill-opacity="${a}" d="${cone([3, 5, 11][i])}"/>`).join('')
  },
  // an envelope, its flap down to a wax seal: the body, the folds, the flap over them, the seal
  'co-note': () => paint([[0, 0, 9, 7, '#f8e6c0'], [0, 1, 9, 1, '#b98a5c'], [1, 2, 7, 1, '#b98a5c'], [2, 3, 5, 1, '#b98a5c'], [0, 6, 9, 1, '#b98a5c'],
    [0, 0, 9, 1, '#fffaea'], [1, 1, 7, 1, '#fffaea'], [2, 2, 5, 1, '#fffaea'], [3, 3, 3, 2, '#d8453c']]),
  'co-spark': () => paint([[4, 0, 1, 7, '#ffdd77'], [2, 3, 5, 1, '#ffdd77'], ...[[1, 1], [7, 1], [1, 5], [7, 5]].map(([x, y]) => [x, y, 1, 1, '#ffdd77']),
    [4, 2, 1, 3, '#fffce8'], [3, 3, 3, 1, '#fffce8']]),
  'co-heart': () => sprite(['.pp.pp.', 'pwppppp', 'ppppppp', '.ppppp.', '..ppp..', '...p...'], { p: '#ff8989', w: '#ffdbb6' }),
  // the step's tick, on a card of its own
  'co-card': () => paint([[0, 0, 9, 8, '#3c6b38'], [0, 0, 8, 7, '#a5d58a'], [1, 1, 7, 6, '#5b9a4d'],
    ...[[7, 1, 1, 2], [6, 2, 1, 2], [5, 3, 1, 2], [4, 4, 1, 2], [3, 5, 1, 2], [2, 4, 1, 2], [1, 3, 1, 2]].map(r => [...r, '#fff9d8'])]),
  // the green pen that drew it, its cap on
  'co-marker': () => paint([[0, 0, 9, 2, '#fffaea'], [0, 0, 3, 2, '#8fca72'], [8, 0, 1, 2, '#8fca72'], [0, 2, 9, 1, '#3c6b38']]),
  'co-mug': c => sprite(['.hhhhh.', 'hccccc.', 'h.cccc.', 'hccccc.', '..cccc.'], { h: '#fff3bc', c: 'cur' }) + use(c, 'steam', 4, -1),
  'co-nap': () => sprite(['.........f...f','.........fffff','..ffaffaffffff','.ffffffffefefe','fffffffffffhfh','..hhhhhhhhhhh.'],
    { f: '#f5be67', a: '#bd6d3b', h: '#ffe3a0', e: '#402122' }),
  'co-trot': c => {
    if (!c.surface) return use(c, 'cat') + paint([[3, 5, 2, 1, '#ffc972'], [9, 5, 2, 1, '#ffc972']])
    const fur = { f: '#ffbf60', a: '#c77d3e', h: '#ffe5a8', e: '#452539' }
    const step = (rows, offset) => `<g>${sprite(rows, fur, 0, 5)}${aO(c, '1;0', .5, offset)}</g>`
    return sprite(['h........f...f','f........fffff','.f.ffaffaffefe','..ffffffffffhh','..fhhhhhhhhhf.'], fur) +
      step(['..f..a...a..f.', '.hh........hh.'], 0) + step(['...af.....fa..', '....hh...hh...'], -.25)
  },
})

// A lit bay above each keyboard. Store the fittings and their light separately
// so neither the wall art nor the window cuts through a light cone.
export function windows(c, xs, floor) {
  if (c.caps.art === 2 || !c.caps.dress) return ''
  return xs.map((x, i) => {
    if (!c.surface) return use(c, 'co-window', x + 1, floor - 50)
    const west = i === xs.length - 1 && !c.moonWindow
    if (west) c.moonWindow = true
    const bay = west ? 'co-west' : 'co-window'
    // Turn every second view around so the city continues across the row.
    const glass = i % 2
      ? `<g transform="translate(${x + 37} ${floor - 50}) scale(-1 1)">${use(c, bay)}</g>`
      : use(c, bay, x + 1, floor - 50)
    const sill = i % 3 === 1 ? 'lv-books' : 'lv-succ'
    return glass + (i % 3 !== 2 ? use(c, sill, x + 5, floor - 53) : '') +
      (i % 3 === 0 ? use(c, 'co-vine', x - 2, floor - 51) : '')
  }).join('')
}

export function pendants(c, list) {
  if (c.caps.art) return ''
  return list.map(([x, y]) => (c.surface || c.fine ? use(c, 'co-spill', x, y) : '') + use(c, 'co-pendant', x, y)).join('')
}

// The drawer pedestals remain under their own seats. Tie the entire row
// together with one uninterrupted edge, stopping before the next project.
export function sharedTop(c, xs, floor, P) {
  if (xs.length < 2 || c.caps.art === 2) return ''
  const x = xs[0], w = xs.at(-1) + 48 - x
  const wood = !c.surface && !c.fine
    ? [[x, floor - 12, w, 2, P.deskHi], [x, floor - 10, w, 1, P.deskEdge]]
    : [[x, floor - 12, w, 1, P.deskHi], [x, floor - 11, w, 1, P.desk],
      [x + 1, floor - 10, w - 2, 1, P.deskEdge], ...xs.slice(1).map(right => [right - 5, floor - 11, 4, 1, '#fff/.2'])]
  return c.surface ? `<g class="co-table">${paint(wood)}</g>` : paint(wood)
}

// Stable local keys let the host carry a gesture across an SVG replacement.
// No session name, prompt, path or conversation identifier goes into an attribute.
const stamp = (...parts) => fnv1a(JSON.stringify(parts)).toString(36)
const who = d => [d.agent, d.account, d.project, d.id, d.started_at]
const live = c => c.animate && !c.caps.art && (c.surface || c.caps.dress && c.roof === 0)
export const busy = d => ['working', 'thinking', 'waiting'].includes(d.cls)
const r2 = n => Math.round(n * 100) / 100
const cue = (c, key, lag = 0) => {
  const begin = c.surface === 'browser' ? 'indefinite' : Math.round(lag * 100 + (key === 'cat' ? 600 : 35)) / 100 + 's'
  return `begin="${begin}"` + (c.surface ? ` data-cue="${key}" data-lag="${r2(lag)}"` : '')
}
// A gesture moves as the rest of the art does, from one whole pixel to another: a list of places, a tick each, never a
// glide along a curve. They count from where the thing rests, which is where it is once the list is over. A drawing with
// a budget (the desktop pane's, whose walkers step on a slower beat still) takes every other one.
const TICKS = 15
const held = (place, n) => Array.from({ length: n }, () => place)
/** `n` places from `a` (left out) to `b`, straight or thrown: `lob` pixels over the middle of the straight way. */
const way = (a, b, n, lob = 0) => Array.from({ length: n }, (_, i) => {
  const t = (i + 1) / n
  return [0, 1].map(k => Math.round(a[k] + (b[k] - a[k]) * t - k * 4 * lob * t * (1 - t)))
})
const REST = [0, 0]
const move = (c, key, places, lag = 0, slow = 0) => {
  const list = c.surface || slow ? places : places.filter((_, i) => i % 2 || i === places.length - 1)
  const seconds = slow || list.length * (c.surface ? 1 : 2) / TICKS
  return `<animateMotion ${cue(c, key, lag)} dur="${r2(seconds)}s" calcMode="discrete" values="${list.map(p => p.join(' ')).join(';')}"/>`
}
const show = (c, key, seconds, lag = 0, value = 1) =>
  `<set attributeName="opacity" to="${value}" ${cue(c, key, lag)} dur="${seconds}s"/>`
/** A thing seen for `seconds`, resting at (x, y); `places` on its way there, or spread over all of its time (`slow`). */
const prop = (c, key, name, x, y, seconds, lag, places = [], slow = false) =>
  use(c, name, x, y, ' opacity="0"', show(c, key, r2(seconds), lag) + (places.length ? move(c, key, places, lag, slow ? seconds : 0) : ''))

// What a browser has played, its own page remembers. A pane has no script to: its frame starts over with every new
// drawing, so there the envelope is for a helper who came in no longer than this before the drawing. Its room is kept
// in any case (clockSlack): a helper coming in never costs an office near its budget some of its art.
const JUST_IN = 45_000
const isNew = (c, intern) => Boolean(c.surface) || c.shownAt == null || c.shownAt - Date.parse(intern.started_at) <= JUST_IN

// The desk's agent holds an envelope up, tosses it over its shoulder, and the helper on the bench catches it on its head
// and hops: the two lists of places run on the same ticks.
const HELD = 6
const FLIGHT = 10
const CATCH = [[0, 1], [0, 1], [0, -2], [0, -3], [0, -3], [0, -2], [0, -1], REST]
export function delivery(c, desk, interns, shown) {
  if (!live(c) || !busy(desk) || !shown) return null
  const token = i => stamp(who(desk), i.id, i.type, i.started_at)
  const index = interns.slice(0, shown).reduce((k, i, j) => String(i.started_at || '') >= String(interns[k].started_at || '') ? j : k, 0)
  const key = 'handoff-' + token(interns[index])
  const lag = .15
  const caught = lag + (HELD + FLIGHT) / TICKS
  // from over the raised hand down onto the helper's head
  const x = 2 + index * 12
  const hand = [18 - x, -17]
  const places = [...held([hand[0], hand[1] + 2], 2), ...held(hand, HELD - 2), ...way(hand, REST, FLIGHT, 12), ...CATCH]
  const art = prop(c, key, 'co-note', x, 20, 2, lag, places) +
    prop(c, key, 'co-spark', x, 19, .5, lag + 2, [REST, [0, -1], [0, -2]], true)
  // Remember even the helpers behind the newest one, so a departure never
  // masquerades as a delegation to the helper still on the bench.
  const roster = c.surface ? ` data-helpers="${interns.slice(0, shown).map(token).join(' ')}"` : ''
  // the eyes follow it down where there is room for one more pose
  const actor = (agent, original) => reaction(c, agent, original, key, [['toss', 'upL', HELD / TICKS], ...(c.surface ? [['rest', 'kb', 1.5]] : [])], lag)
  const scene = { index, key, actor, art: `<g${roster}>${art}</g>`, catch: move(c, key, CATCH, caught) }
  if (isNew(c, interns[index])) return scene
  c.clockSlack.chars += (scene.art + scene.catch + actor(desk.agent, '')).length
  return null
}

// Swap a pose briefly without restarting the existing typing / reading timeline: `poses`, one after the other, are
// [body, eyes, seconds].
export function reaction(c, agent, original, key, poses, lag) {
  let at = lag
  const shown = poses.map(([body, eyes, seconds]) => {
    const pose = castPose(c, agent, body, eyes, 22, 12) + c.floors.festive.festiveHat(c, 34, 12)
    const g = `<g opacity="0">${pose}${show(c, key, r2(seconds), r2(at))}</g>`
    at += seconds
    return g
  }).join('')
  return `<g>${original}${show(c, key, r2(at - lag), lag, 0)}</g>${shown}`
}

export function huddle(c, desk, meeting, n) {
  const done = Number(meeting.agents_done)
  if (!live(c) || !n || !Number.isInteger(done) || done <= 0) return null
  const key = `huddle-${stamp(who(desk), meeting.id ?? meeting.name, meeting.started_at)}-${done}`
  // The nearest of them tosses the card onto the board, where it sticks; everyone hops, one after the other; then, with
  // no budget to mind, the pen goes over their heads to the next one, or up and back down to the only one there.
  const hand = [16, 5]
  const pen = n > 1 ? -27 : 0
  const art = prop(c, key, 'co-card', 36, 2, 2.75, .15, [...held(hand, 3), ...way(hand, REST, 9, 9), [0, 1], [0, 1], REST]) +
    prop(c, key, 'co-spark', 36, -4, .5, .95, [REST, [0, -1], [0, -2]], true) +
    (c.surface ? prop(c, key, 'co-marker', (n > 1 ? 65 : 78) - pen, 7, 1.5, 1.6, [...held([pen, 0], 4), ...way([pen, 0], REST, 11, n > 1 ? 9 : 12), [0, 1], REST]) : '')
  const bounce = i => move(c, key, [[0, -2], [0, -3], [0, -4], [0, -4], [0, -3], [0, -1]], 1 + i * .16)
  return { art, bounce }
}

// A cup's way: along the counter to the other one, up, a knock against it, back down, and `wait` ticks later a sip.
const toast = (near, up, knock, wait, sip) => [...way(REST, near, 5), ...way(near, up, 6), ...held([up[0] - knock, up[1]], 2), ...held(up, 4), ...way(up, REST, 8),
  ...held(REST, wait), ...way(REST, [sip, -3], 3), ...held([sip, -3], 6), ...way([sip, -3], REST, 3)]

export function coffeePair(c, desks) {
  if (!live(c) || desks.length < 2) return null
  const key = 'coffee-' + stamp(...desks.slice(0, 2).map(d => [...who(d), d.activity?.since]).sort())
  return {
    lean: i => move(c, key, [1, 2, 2, 1].map(x => [i ? -x : x, 0]), i ? 1.33 : 1.13, .85),
    cups(x, y) {
      // The two cups slide together along the counter, rise and clink, go back, then each has its sip, a beat apart.
      // All offsets are relative to resting hands.
      const cup = (i, places) => {
        const color = c.color(desks[i].project)
        const glass = use(c, 'co-mug', x + (i ? 34 : 12), y - 5, ` color="${color}"`)
        return `<g>${glass}${move(c, key, places, 1)}</g>`
      }
      return paint([[x + 3, y, 48, 1, '#ffd183'], [x + 3, y + 1, 48, 2, '#a4653d'], [x + 6, y + 3, 3, 3, '#664432'], [x + 46, y + 3, 3, 3, '#664432']]) +
        cup(0, toast([5, 0], [11, -9], 1, 1, -3)) + cup(1, toast([-3, 0], [-5, -9], -1, 9, 4)) +
        prop(c, key, 'co-heart', x + 26, y - 28, 1.2, 1.8, [[0, 10], [-1, 8], [-2, 6], [-2, 4], [-1, 2], REST], true)
    },
  }
}

// The cat's ways: a run up to the desk, a leap onto its edge and from there onto the monitor; and down again, to a spot
// `x` from where it ends up.
const CLIMB = 40 / TICKS
const climb = run => [...way([-run, 27], [0, 27], 28), ...way([0, 27], [13, 15], 6, 6), ...way([13, 15], REST, 6, 5)]
const down = x => [...held([x - 20, -27], 2), ...way([x - 20, -27], [x, 0], 11, 8), ...held([x, 0], 3)]

export function catVisit(c, xs, seats, floor, left, width) {
  if (!live(c) || c.catWalks) return null
  let index = seats.findLastIndex(d => busy(d) && !(d.interns?.length))
  if (index < 0 && c.surface) index = seats.findLastIndex(busy)
  if (index < 0) return null
  const x = xs[index] + 6
  const react = i => Math.abs(i - index) <= 1 && busy(seats[i])
  if (c.surface) {
    // At a solo desk the open floor is on
    // the right, so mirror the approach and jump. Keep every paw in the room.
    const fromRight = x - left < 32
    const far = fromRight ? left + width - x : x - left + 14
    const run = Math.min(98, far)
    const flip = fromRight ? ' scale(-1 1)' : ''
    const clip = c.id + 'co-run'
    const art = prop(c, 'cat', 'co-trot', 0, -34, CLIMB, 0, climb(run)) +
      prop(c, 'cat', 'co-nap', 0, -33, 4.5, 2.68) +
      prop(c, 'cat', 'co-trot', 85, -7, 2.5, 7.18, [...down(-65), ...way([-65, 0], REST, 21)])
    const room = `<clipPath id="${clip}"><rect x="${left+1}" y="${floor-52}" width="${width-2}" height="53"/></clipPath>`
    const visit = `<g transform="translate(${x} ${floor})${flip}">${art}</g>` +
      prop(c, 'cat', 'zz', x + (fromRight ? 0 : 11), floor - 39, 3.55, 3.1) +
      prop(c, 'cat', 'co-heart', x + 23, floor - 36, 1.1, 3.35, [[-1, 6], [-1, 4], [0, 2], REST], true)
    return { index, react, art: room + `<g pointer-events="none" clip-path="url(#${clip})"><title>the office cat</title>${visit}</g>` }
  }
  const start = Math.max(xs[0], x - 96)
  const walk = x - start
  const art = prop(c, 'cat', 'co-trot', x, floor - 34, CLIMB, 0, climb(walk)) +
    prop(c, 'cat', 'co-nap', x, floor - 33, 4.5, 2.68) +
    prop(c, 'cat', 'zz', x + 12, floor - 39, 3.55, 3.1) +
    prop(c, 'cat', 'co-trot', x + 20, floor - 7, 1.1, 7.18, down(0))
  return { index, react, art: `<g pointer-events="none"><title>the office cat</title>${art}</g>` }
}

export function clearPerch(c, props) {
  return `<g>${props}${show(c, 'cat', 4.92, 2.42, 0)}</g>`
}
