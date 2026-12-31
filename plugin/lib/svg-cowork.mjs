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
    ...[7, 9, 5, 8, 12, 6, 11, 8].map((h, i) => [3 + 4 * i, 10 + h / 2, i === 7 ? 2 : 4, 11 - h / 2, sky[4]]),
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

defineSprites({
  'co-window': skyline,
  'co-west': c => skyline(c, true),
  'co-vine': () => sprite(['..s...', '..sgg.', 'ggshg.', 'hgs...', '..sgg.', '..sgh.', '.gs...', 'hgs...', 'g.sgg.', '..shg.', '.gs...', 'hgg...', '.g....'],
    { s: '#47714b', g: '#63944a', h: '#9ab65d' }),
  'co-pendant': c => {
    // One fitting with its own pool of light saves a second use per seat.
    if (!c.surface && !c.fine) {
      return `<path fill="#fd8" opacity="${c.night ? '.12' : '.06'}" d="M-5 9h10l13 33h-36z"/>` +
        '<path fill="#323" d="M-1 0h2v7h-2z"/><path fill="#c74" d="M-2 5h4v2h3v2H-5V7h3z"/>' +
        '<path fill="#fea" d="M-5 9H5v1H-5z"/>'
    }
    return paint([[-1, 0, 2, 6, '#292429'], [-2, 4, 4, 2, '#865634'], [-4, 6, 8, 1, '#bd7043'],
      [-5, 7, 10, 1, '#d48042'], [-6, 8, 12, 1, '#714233'], [-5, 9, 10, 1, c.night ? '#fff1b4' : '#ffd78a'],
      [-3, 10, 6, 1, '#ffc569'], [-2, 7, 2, 1, '#ffc569']])
  },
  'co-spill': c => {
    const opacity = c.night ? ['.07', '.06', '.055'] : ['.04', '.035', '.03']
    return opacity.map((a, i) => {
      const w = 18 - i * 5
      return `<path fill="#ffda89" fill-opacity="${a}" d="M-5 9h10L${w} 42h-${2*w}z"/>`
    }).join('')
  },
  'co-note': () => '<path fill="#ffd363" d="M0 0h9v7H0z"/><path fill="#c27634" d="M0 6h9v1H0zM1 2h7L4 6z"/><path fill="#fff4ba" d="M1 1h7L4 5z"/>',
  'co-spark': () => sprite(['..s....','..s...y','sswss..','..s..y.','..s....'], { s: '#ffdd77', w: '#fffce8', y: '#ffe4ac' }),
  'co-heart': () => sprite(['.pp.pp.', 'pwppppp', 'ppppppp', '.ppppp.', '..ppp..', '...p...'], { p: '#ff8989', w: '#ffdbb6' }),
  'co-card': () => '<path fill="#b2e098" d="M0 0h9v8H0z"/><path fill="#54894b" d="M1 1h7v6H1z"/>' +
    '<path fill="#fff9d8" d="M2 4h1v1h1V4h1V3h1V2h1v1H6v1H5v1H4v1H3V5H2z"/>',
  'co-marker': () => paint([[0, 0, 2, 7, '#fff3c8'], [0, 0, 2, 2, '#dc513e'], [0, 6, 2, 1, '#914944']]),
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
  return `<g class="co-table">${paint(wood)}</g>`
}

// Stable local keys let the host carry a gesture across an SVG replacement.
// No session name, prompt, path or conversation identifier goes into an attribute.
const stamp = (...parts) => fnv1a(JSON.stringify(parts)).toString(36)
const who = d => [d.agent, d.account, d.project, d.id, d.started_at]
const live = c => c.animate && !c.caps.art && (c.surface || c.caps.dress && c.roof === 0)
export const busy = d => ['working', 'thinking', 'waiting'].includes(d.cls)
const cue = (c, key, lag = 0) => {
  const begin = c.surface === 'browser' ? 'indefinite' : Math.round(lag * 100 + (key === 'cat' ? 600 : 35)) / 100 + 's'
  return `begin="${begin}"` + (c.surface ? ` data-cue="${key}" data-lag="${lag}"` : '')
}
const move = (c, key, path, seconds, lag = 0) =>
  `<animateMotion ${cue(c, key, lag)} dur="${seconds}s" path="${path}"/>`
const show = (c, key, seconds, lag = 0, value = 1) =>
  `<set attributeName="opacity" to="${value}" ${cue(c, key, lag)} dur="${seconds}s"/>`
const prop = (c, key, name, x, y, seconds, lag, path = '') =>
  `<g opacity="0">${show(c, key, seconds, lag)}${use(c, name, x, y)}${path ? move(c, key, path, seconds, lag) : ''}</g>`

export function delivery(c, desk, interns, shown) {
  if (!live(c) || !busy(desk) || !shown) return null
  const token = i => stamp(who(desk), i.id, i.type, i.started_at)
  const index = interns.slice(0, shown).reduce((k, i, j) => String(i.started_at || '') >= String(interns[k].started_at || '') ? j : k, 0)
  const key = 'handoff-' + token(interns[index])
  const target = 2 + index * 12
  const flight = `M0 0Q${Math.floor((target-22)/2)} -23 ${target-22} 10`
  const art = prop(c, key, 'co-note', 22, 12, 1.07, .32, flight) +
    prop(c, key, 'co-spark', target + 1, 18, .57, 1.36, 'M0 0l0 -6')
  // Remember even the helpers behind the newest one, so a departure never
  // masquerades as a delegation to the helper still on the bench.
  const roster = c.surface ? ` data-helpers="${interns.slice(0, shown).map(token).join(' ')}"` : ''
  return { index, key, art: `<g${roster}>${art}</g>`, catch: move(c, key, 'M0 0l0 -3 0 4 0 -1', .48, 1.17) }
}

// Swap a pose briefly without restarting the existing typing / reading timeline.
export function reaction(c, agent, original, key, body, eyes, lag, duration, moveBy = '') {
  const pose = castPose(c, agent, body, eyes, 22, 12) + c.floors.festive.festiveHat(c, 34, 12)
  return `<g>${original}${show(c, key, duration, lag, 0)}</g><g opacity="0">${pose}${show(c, key, duration, lag)}${moveBy ? move(c, key, moveBy, .48, lag) : ''}</g>`
}

export function huddle(c, desk, meeting, n) {
  const done = Number(meeting.agents_done)
  if (!live(c) || !n || !Number.isInteger(done) || done <= 0) return null
  const key = `huddle-${stamp(who(desk), meeting.id ?? meeting.name, meeting.started_at)}-${done}`
  const art = prop(c, key, 'co-card', 8, 1, .8, .15, 'M0 0Q13 -9 27 4') +
    prop(c, key, 'co-card', 35, 5, 1.4, .95) + prop(c, key, 'co-spark', 39, 1, .7, .94, 'M0 0l3 -4') +
    prop(c, key, 'co-marker', n > 1 ? 57 : 70, 12, 1.1, 1.4, n > 1 ? 'M0 0Q18 -15 26 0' : 'M0 0l-16 -3')
  const bounce = i => move(c, key, 'M0 0l0 -4 0 4', .44, 1 + i * .16)
  return { art, bounce }
}

export function coffeePair(c, desks) {
  if (!live(c) || desks.length < 2) return null
  const key = 'coffee-' + stamp(...desks.slice(0, 2).map(d => [...who(d), d.activity?.since]).sort())
  return {
    lean: i => move(c, key, i ? 'M0 0l-2 0 2 0' : 'M0 0l2 0 -2 0', .85, i ? 1.33 : 1.13),
    cups(x, y) {
      // The spare cup skims the length of the counter. Both rise, then take
      // their sips a beat apart. All offsets are relative to resting hands.
      const cup = (i, steps) => {
        const color = c.color(desks[i].project)
        const glass = use(c, 'co-mug', x + (i ? 34 : 12), y - 5, ` color="${color}"`)
        return `<g>${glass}${steps.map(([p, d, t]) => move(c, key, p, d, t)).join('')}</g>`
      }
      return paint([[x + 3, y, 48, 1, '#ffd183'], [x + 3, y + 1, 48, 2, '#a4653d'], [x + 6, y + 3, 3, 3, '#664432'], [x + 46, y + 3, 3, 3, '#664432']]) +
        cup(0, [['M0 0L8 -9L11 -9', .66, 1.16], ['M11 -9L0 0', .56, 1.82], ['M0 0l-3 -3 3 3', .74, 2.48]]) +
        cup(1, [['M-14 0L0 0', .96, 0], ['M0 0L-5 -9', .44, 1.38], ['M-5 -9L0 0', .55, 1.82], ['M0 0l4 -3 -4 3', .7, 3.06]]) +
        prop(c, key, 'co-heart', x + 26, y - 18, 1.05, 1.8, 'M0 0q-4 -5 0 -10')
    },
  }
}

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
    const art = prop(c, 'cat', 'co-trot', -run, -7, 1.9, 0, `M0 0h${run}`) +
      prop(c, 'cat', 'co-trot', 0, -7, .78, 1.9, 'M0 0q7 -17 13 -12q-1 -23 -13 -15') +
      prop(c, 'cat', 'co-nap', 0, -33, 4.5, 2.68) +
      prop(c, 'cat', 'co-trot', 0, -34, 1.1, 7.18, 'M0 0q15 -5 20 27') +
      prop(c, 'cat', 'co-trot', 20, -7, 1.4, 8.28, 'M0 0h65')
    const room = `<clipPath id="${clip}"><rect x="${left+1}" y="${floor-52}" width="${width-2}" height="53"/></clipPath>`
    const visit = `<g transform="translate(${x} ${floor})${flip}">${art}</g>` +
      prop(c, 'cat', 'zz', x + (fromRight ? 0 : 11), floor - 38, 3.55, 3.1, 'M0 0l1 -3') +
      prop(c, 'cat', 'co-heart', x + 22, floor - 30, 1.1, 3.35, 'M0 0l1 -6')
    return { index, react, art: room + `<g pointer-events="none" clip-path="url(#${clip})"><title>the office cat</title>${visit}</g>` }
  }
  const start = Math.max(xs[0], x - 96)
  const walk = x - start
  const art = prop(c, 'cat', 'co-trot', start, floor - 7, 1.9, 0, `M0 0h${walk}`) +
    prop(c, 'cat', 'co-trot', x, floor - 7, .78, 1.9, 'M0 0q9 -13 13 -12q-2 -20 -13 -15') +
    prop(c, 'cat', 'co-nap', x, floor - 33, 4.5, 2.68) +
    prop(c, 'cat', 'zz', x + 11, floor - 38, 3.55, 3.1, 'M0 0l1 -3') +
    prop(c, 'cat', 'co-trot', x, floor - 33, 1.1, 7.18, 'M0 0q15 -5 20 26')
  return { index, react, art: `<g pointer-events="none"><title>the office cat</title>${art}</g>` }
}

export function clearPerch(c, props) {
  return `<g>${props}${show(c, 'cat', 4.92, 2.42, 0)}</g>`
}
