// PURE: optional trim for a Live drawing. All dates are the office's local calendar date.
// Use the renderer's own pixels, sprite registry and discrete motion so the same drawing
// works on a still frame, a beat-paced dashboard and in the voxel office.
import { SKY, aO, aT, defineSprites, paint, pixRuns, signBox, sprite, use } from './svg-kit.mjs'

const seasonal = (name) => name === 'christmas' || name === 'nye'
const monthDay = (date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : ''

/** Keep the party through New Year's Day. Explicit styles work year round. */
export function festiveTheme(choice = 'auto', localDate) {
  if (seasonal(choice)) return choice
  if (choice === 'auto') {
    const day = monthDay(localDate)
    if (day >= '12-01' && day <= '12-26') return 'christmas'
    if ((day >= '12-27' && day <= '12-31') || day === '01-01') return 'nye'
  }
  return 'classic'
}

const ICE = '#c6dcf5'
const SNOW = '#fffdf5'
const GOLD = '#ffce62'
const HOT = '#fff1a4'
const RED = '#f0524b'

// A whole row of lights costs one pattern fill. The wire dips in the middle.
// The bulbs have a one-pixel fringe of coloured light on the wall at night.
function strand(c) {
  const xmas = c.theme === 'christmas'
  const wire = xmas ? '#307751' : '#a67c48'
  const bulbs = xmas ? ['#ff6e62', '#93e090', GOLD, '#84d5ff', '#ffa2b8'] : [GOLD, '#cfa3ff', HOT, '#89eeec', GOLD]
  const points = [[2, 1], [8, 2], [14, 3], [20, 2], [26, 1]]
  const glow = c.night ? paint(points.map(([x, y]) => [x - 1, y - 1, 4, 4, xmas ? '#ffd995/.18' : '#f2bbff/.2'])) : ''
  const line = paint([[0, 0, 6, 1, wire], [6, 1, 5, 1, wire], [11, 2, 8, 1, wire], [19, 1, 5, 1, wire], [24, 0, 6, 1, wire]])
  const lights = paint(points.map(([x, y], i) => [x, y, 2, 2, bulbs[i]]))
  return `<pattern id="${c.id}ft-lights" width="30" height="6" patternUnits="userSpaceOnUse">${line}${glow}${lights}</pattern>`
}

/** Six pixels of trim below a room's header. Equally spaced strands end at the same height. */
export function festiveGarland(ctx, x, y, w) {
  if (!seasonal(ctx.theme) || ctx.caps?.art === 2 || w < 30) return ''
  use(ctx, 'ft-wire')
  const length = w - w % 30
  return `<rect transform="translate(${x + Math.floor((w - length) / 2)} ${y})" width="${length}" height="6" fill="url(#${ctx.id}ft-lights)"/>`
}

/** A little to the left, clear of thought bubbles on the right. Anchor at the top centre of the figure. */
export function festiveHat(ctx, cx, y) {
  if (!seasonal(ctx.theme)) return ''
  return use(ctx, ctx.theme === 'christmas' ? 'ft-hat-santa' : 'ft-hat-party', cx - 9, y - 7)
}

/** Just inside a 36 × 24 city window. Never cut the sash, or the view of a monitor. */
export function festiveWindow(ctx) {
  if (!ctx.surface || !seasonal(ctx.theme) || ctx.caps?.art) return ''
  if (ctx.theme === 'christmas') {
    const ledge = paint([[1, 21, 34, 1, ICE], [4, 20, 8, 1, SNOW], [26, 20, 6, 1, SNOW],
      [5, 15, 5, 1, ICE], [20, 12, 5, 1, ICE], [26, 16, 6, 1, ICE]])
    const flakes = [[5, 5], [9, 3], [14, 4], [21, 3], [28, 5], [6, 11], [13, 10], [24, 9], [30, 11]]
    return ledge + `<g>${paint(flakes.map(([x, y]) => [x, y, 1, 1, SNOW]))}${aT(ctx, '0 0;1 1;0 2', 2.25)}</g>`
  }
  const stars = paint([[27, 3, 1, 5, HOT], [25, 5, 5, 1, HOT], [25, 3, 1, 1, RED], [25, 7, 1, 1, RED],
    [29, 3, 1, 1, RED], [29, 7, 1, 1, RED]])
  return `<g>${stars}${aO(ctx, '0;0;0;0;0;0;1;1;.55;.25;0;0', 6, -3.5)}</g>`
}

// Three short tiers, tinsel, baubles, a star with a little pulse, then two parcels
// at the foot. The street's regular planter supplies the trunk and the pot.
function fir(c) {
  const boughs = sprite([
    '.......g.......', '......Ggg......', '.....GGggd.....', '....GGgggdd....', '...GGggggddd...',
    '......ggd......', '.....Ggggd.....', '....GGgggdd....', '...GGggggddd...', '..GGgggggdddd..',
    '....Gggggdd....', '...GGggggddd...', '..GGgggggdddd..', '.GGggggggddddd.', 'GGgggggggdddddd',
    '..ddddddddddd..',
  ], { G: '#55ac69', g: '#257553', d: '#145445' }, 0, 4)
  const lights = paint([[6, 7, 2, 2, RED], [9, 12, 2, 2, GOLD], [4, 13, 2, 2, '#80d9ff'], [7, 16, 2, 2, RED],
    [12, 17, 1, 1, HOT], [2, 17, 1, 1, HOT], [8, 10, 1, 1, HOT], [6, 11, 1, 1, HOT], [5, 15, 1, 1, HOT]])
  const star = sprite(['..Y..', '.YYY.', 'YYWYY', '.YYY.', '.Y.Y.'], { Y: GOLD, W: SNOW }, 5, 0)
  const halo = `<g>${paint([[4, 0, 7, 5, '#ffe985/.2'], [5, 1, 5, 3, '#fffad7/.3']])}${aO(c, '1;.3;.6;1', 3.5)}</g>`
  const parcels = sprite(['..y.y.......', '.rrrrr....w.w', '.rryrr...bbbbb', '.rryrr...bbwbb', '.rryrr...bbwbb'],
    { r: RED, y: GOLD, b: '#9164cc', w: SNOW }, 0, 20)
  return boughs + lights + halo + star + parcels
}

// A 30 × 42 fir. Each tier grows two pixels at a time, with light from the
// left and a shadow cast by the tier above. The topper stays lit between pulses.
function pine(c) {
  const violet = c.theme === 'nye'
  const needles = []
  for (const [y, width, steps] of [[5, 2, 6], [14, 5, 6], [23, 7, 6]]) {
    for (let i = 0; i < steps; i++) {
      const r = width + i + (i > 3 ? 1 : 0)
      const top = y + i * 2
      needles.push([15 - r, top, r * 2, 2, '#135044'], [15 - r, top, r * 2 - 2, 2, '#22805b'],
        [15 - r, top, Math.min(4, r), 2, '#50b671'])
    }
    needles.push([15 - width - 6, y + 11, width * 2 + 12, 1, '#0c4038'])
  }
  const star = sprite(['....y....', '...yyy...', 'yyyyyyyyy', '.yywwwyy.', '..yywyy..', '..yyyyy..', '.yy...yy.'],
    { y: GOLD, w: SNOW }, 10, 0)
  const glow = paint([[9, 0, 13, 8, '#ffd75d/.18'], [11, 0, 9, 8, '#ffda66/.32'], [7, 3, 2, 1, HOT], [22, 3, 2, 1, HOT]])
  const tinsel = paint([[10, 13, 3, 1, GOLD], [13, 12, 4, 1, GOLD], [17, 11, 2, 1, GOLD],
    [8, 19, 3, 1, GOLD], [11, 20, 4, 1, GOLD], [15, 21, 4, 1, GOLD], [19, 22, 5, 1, GOLD],
    [4, 31, 5, 1, GOLD], [9, 30, 5, 1, GOLD], [14, 29, 4, 1, GOLD], [18, 28, 4, 1, GOLD], [22, 27, 3, 1, GOLD]])
  const baubles = [[13, 9], [17, 14], [10, 16], [19, 18], [12, 22], [7, 25], [16, 25], [23, 30], [13, 31]]
  const jewels = paint(baubles.flatMap(([x, y], i) => [[x, y, 3, 3, i % 3 === 2 ? '#6bdfff' : violet ? '#d690ff' : '#f34546'],
    [x, y, 1, 1, SNOW]]))
  const bulbs = [[9, 14], [17, 9], [7, 22], [14, 16], [22, 21], [11, 26], [20, 24], [3, 32], [18, 31], [25, 28]]
  const lights = [0, 1].map(i => {
    const lit = bulbs.filter((_, n) => n % 2 === i).flatMap(([x, y]) => [[x - 1, y - 1, 4, 4, '#ffed75/.28'], [x, y, 2, 2, HOT]])
    return `<g>${paint(lit)}${aO(c, '1;1;.65;.25;.65;1', 3, -i * 1.5)}</g>`
  }).join('')
  const packages = sprite([
    '....y.y..............w.w.....', '.....y..............ppwppp...', '.rrrryrrr...........ppwppp...',
    '.rrrryrrr..w.w......ppwppp...', '.yyyyyyyy...w.......wwwwww...', '.rrrryrrr.bbwbb...yyyyyppp...',
    '.rrrryrrr.bbwbb...yyryyppp...', '.rrrryrrr.wwwww...rrrrrppp...', '.dddddddd.bbwbb...yyryyPPP...',
  ], { r: RED, d: '#ac3744', y: GOLD, w: SNOW, b: '#319cbb', p: '#ae6cc9', P: '#70487c' }, 0, 33)
  return paint([[2, 40, 26, 2, '#311a24/.45'], [13, 32, 4, 9, '#794533']]) + paint(needles) + tinsel + jewels + lights +
    `<g>${glow}${aO(c, '.3;.6;1;.6', 2)}</g>` + star + packages
}

// The snowman's twig hand waves twice while the elbow stays in place.
function snowman(c) {
  const coal = '#24243c'
  const scarf = c.theme === 'nye' ? '#a457cb' : '#dd3544'
  const body = sprite([
    '.....kkkkkkkk....', '.....kKkkkkkk....', '.....kKkkkkkk....', '.....kKkkkkggg...',
    '.....rrrrrrggR...', '...kkkkkkkkkkkk..', '....iiiiiiiiii...', '...wwwwwwwwwwii..',
    '...wwwwwwwwwwii..', '..wwwwwwwwwwwiii.', '..wwwwwwwwwwwiii.', '..wwwwwwwwwwwiii.',
    '..wppwwwwwwppiii.', '...wwwwwwwwwiii..', '....wwwwwwwiii...', '....iiiiiiiiii...',
    '..rrrrrrrrrrrrr..', '..rrryrrrrrrrrr..', '...rryrrrrrrrr...',
    '..wwwryrwwwwwwii.', '.wwwwrrrwwwwwwiii', '.wwwwryrwwwwwwiii', 'wwwwwrrrwwwwwwiii',
    'wwwwwrrrwwwwwwiii', 'wwwwwwwwwwwwwwiii', 'wwwwwwwwwwwwwiiii', '.wwwwwwwwwwwiiii.',
    '.wwwwwwwwwiiiiii.', '..iiiiiiiiiiiii..', '....iiiiiiiii....',
  ], { k: coal, K: '#555572', r: scarf, y: GOLD, w: SNOW, i: ICE, p: '#ffb5a1', g: '#4ca75a', R: RED }, 5, 1)
  const face = paint([[9, 10, 2, 2, coal], [15, 10, 2, 2, coal], [12, 12, 2, 2, '#f68027'], [10, 12, 2, 1, '#ffab39'],
    [11, 15, 4, 1, coal], [10, 14, 1, 1, coal], [15, 14, 1, 1, coal], [14, 21, 2, 2, coal], [14, 25, 2, 2, coal]])
  const arm = sprite(['t.t..', 'ttt..', '.t...', '..t..', '...tt', '....t'], { t: '#783e2e' }, 0, 15)
  const wave = sprite(['..t.t', '..ttt', '..tt.', '..t..', '.tt..', 'tt...'], { t: '#783e2e' }, 21, 12)
  return paint([[3, 30, 21, 2, ICE], [5, 30, 14, 1, SNOW], [4, 20, 3, 2, '#783e2e'], [19, 17, 4, 3, '#783e2e']]) +
    arm + `<g>${wave}${aT(c, '0 0;0 0;0 0;0 0;0 0;0 0;0 0;0 -1;-1 -1;0 0;0 -1;-1 -1', 4.5)}</g>` + body + face
}

function hearth(c) {
  const bricks = paint([[1, 23, 28, 17, '#903e34'], [0, 20, 30, 3, '#73352a'], [0, 19, 30, 2, '#e69652'],
    ...[26, 30, 34, 38].map(y => [1, y, 28, 1, '#c06844']), [6, 25, 18, 15, '#502730'],
    [8, 26, 14, 13, '#271d2a'], [0, 39, 30, 3, '#c26a43'], [0, 40, 30, 1, '#ee995a']])
  const wreath = sprite([
    '....ggggg....', '..ggGgggrgg..', '.gggGggggGGg.', '.grg.....ggg.', 'ggg.......ggg',
    'gGG.......grg', 'grg.......ggg', '.ggg.....gGg.', '.gGgrr.rrggg.', '..ggrryrrgg..', '...grrrrrg...', '....r...r....',
  ], { g: '#147253', G: '#6cba6b', r: RED, y: GOLD }, 8, 4)
  const socks = [2, 24].map(x => sprite(['wwwww', 'wwwww', 'rrrr.', 'rryr.', 'rrrr.', 'rrrrr', 'rrrrw', '.rrr.'],
    { r: RED, y: GOLD, w: SNOW }, x, 21)).join('')
  const fire = sprite(['.....r...', '..r..ry..', '..ry.ry..', '.rryryyr.', 'rryyyhyrr', 'ryyhhyhyr', 'ryhhhhhyy'],
    { r: '#f65924', y: '#ffaf26', h: HOT }, 10, 31)
  return bricks + wreath + socks + `<g>${fire}${aT(c, '0 0;0 -1;1 0;0 -2;0 0;1 -1', 1.5)}</g>` +
    `<g>${paint([[5, 27, 20, 13, '#ff9d31/.18'], [9, 31, 12, 8, '#fff882/.2']])}${aO(c, '.55;1;.75;1;.55;.7', 1.5)}</g>` +
    paint([[8, 37, 14, 2, '#763b2a'], [9, 37, 4, 1, '#ffc252'], [16, 37, 4, 1, '#ef6834']])
}

// Embedded drawings can drop the larger sprites with the other fine detail
// to meet their size limit. Local dashboards keep them at every art level.
const decorated = ctx => seasonal(ctx.theme) && (ctx.surface || ctx.fine)

// Allocate space only where the floor has slack. The drawing's own defs tell
// the next room which pieces have already found a home.
export function festiveCorners(ctx, x, w, spare, floor) {
  if (!decorated(ctx) || ctx.caps.art === 2) return null
  const left = spare >= 34 && !ctx.defs.has('ft-pine') ? 34 : 0
  const right = spare - left >= 28 && !ctx.defs.has('ft-snowman') ? 28 : 0
  if (!left && !right) return null
  const tree = left ? use(ctx, 'ft-pine', x + 2, floor - 42) : ''
  const snow = right ? use(ctx, 'ft-snowman', x + w - 27, floor - 32) : ''
  return { left, right, art: tree + snow }
}

// When every seat is taken, the lobby's two tall display windows give both
// pieces a home without changing the height of the building or hiding a desk.
export function festiveLobby(ctx, cx, floor, left, right) {
  if (!decorated(ctx)) return ''
  const tree = ctx.defs.has('ft-pine')
  const snow = ctx.defs.has('ft-snowman')
  const pane = (x, name) => use(ctx, 'ft-bay', x, floor - 54) +
    use(ctx, name, x + (name === 'ft-snowman' ? 5 : 3), floor - (name === 'ft-snowman' ? 42 : 52))
  return pane(left ?? cx - 80, tree ? 'ft-hearth' : 'ft-pine') +
    pane(right ?? cx + 44, snow ? (tree ? 'ft-pine' : 'ft-hearth') : 'ft-snowman')
}

// Paired broad strokes with a staggered second ring, flared by the same clock.
// Draw one set of pixels per ring regardless of the number of points in it.
function burst(ctx, x, y, ink, begin) {
  const inner = sprite(['#...#...#', '.#..#..#.', '..#...#..', '', '##.....##', '', '..#...#..', '.#..#..#.', '#...#...#'], { '#': ink }, x - 4, y - 4)
  const sparks = []
  for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
    sparks.push([x + dx * 7, y + dy * 7, 1, 1, HOT], [x + dx * 3, y + dy * 8, 1, 2, ink], [x + dx * 8, y + dy * 3, 2, 1, ink])
  }
  if (!ctx.animate) return inner + paint(sparks)
  return `<g>${inner}${aO(ctx, '1;1;.55;.25;0;0;0;0;0;0;0;0', 6, begin)}</g>` +
    `<g>${paint(sparks)}${aO(ctx, '0;1;1;.55;.25;0;0;0;0;0;0;0', 6, begin)}</g>`
}

// One group of flakes per side of the sign, with room to drift without ever
// crossing its lettering. NYE trades snow for gold, violet and teal confetti.
function drift(ctx, left, y, width, side) {
  const xmas = ctx.theme === 'christmas'
  const colors = xmas ? [SNOW, ICE] : [GOLD, '#e395fa', '#88dedc']
  const n = Math.min(28, Math.ceil(width / (xmas ? 3 : 6)))
  const dots = []
  for (let i = 0; i < n; i++) {
    const x = left + 2 + Math.floor(((i * 37 + side * 53) % 97) * (width - 6) / 97)
    const top = y + 1 + (i * 13 + 9 * side) % 37
    if (xmas && i % 10 === 4) dots.push([x - 1, top, 3, 1, SNOW], [x, top - 1, 1, 3, SNOW])
    else dots.push([x, top, xmas || i % 2 ? 1 : 2, xmas || !(i % 2) ? 1 : 2, colors[i % colors.length]])
  }
  const slide = aT(ctx, '0 0;1 1;1 2;2 3;2 4;1 5;0 6;-1 7;-1 8;0 9', xmas ? 5 : 3, -2 * side)
  const fade = aO(ctx, '.35;.8;1;1;1;1;1;1;.7;.3', xmas ? 5 : 3, -2 * side)
  return `<g>${paint(dots)}${slide}${fade}</g>`
}

// Use the gap between the sign and the parapet for the year. At midnight it
// stays the same, even for an office west of UTC. No date means no year claim.
function yearSign(date, x, top) {
  const md = monthDay(date)
  if (!md) return ''
  const year = Number(date.slice(0, 4)) + (md === '01-01' ? 0 : 1)
  if (year < 1000 || year > 9999) return ''
  return paint([[x - 12, top, 25, 9, '#472755'], [x - 11, top + 1, 23, 7, '#221931'],
    [x - 10, top + 4, 1, 1, '#eb9deb'], [x + 10, top + 4, 1, 1, '#eb9deb'], ...pixRuns(year, x - 7, top + 2, HOT)])
}

/** Over the live header, clear of the neon and its two lines of activity. */
export function festiveRoof(ctx, y0) {
  if (!seasonal(ctx.theme)) return ''
  const W = ctx.W
  const box = signBox(W)
  const right = box.x + box.w
  const roof = y0 + SKY
  let s = ''
  if (ctx.theme === 'christmas') {
    s = paint([[box.x, y0 + 1, box.w, 2, ICE], [box.x + 1, y0 + 1, box.w - 2, 1, SNOW],
      [box.x + 4, y0, 18, 1, SNOW], [right - 34, y0, 28, 1, SNOW], [box.x + 2, y0 + 3, 5, 1, ICE], [right - 6, y0 + 3, 2, 2, ICE],
      [3, roof - 5, W - 6, 2, ICE], [4, roof - 5, W - 8, 1, SNOW]])
  } else {
    s = yearSign(ctx.f?.now?.local_date, Math.floor(W / 2), roof - 14)
    if (ctx.roof !== 2) {
      // Keep the inner sky free for the arc of the moon and the sun.
      const inset = Math.max(10, Math.floor(box.x * 0.3))
      s += burst(ctx, inset, y0 + 13, '#ff8c9f', -0.5)
      s += burst(ctx, W - 1 - inset, y0 + 12, '#90dcff', -3.5)
    }
  }
  if (!ctx.roof && (ctx.surface || ctx.sky)) s += drift(ctx, 0, y0, box.x, 0) + drift(ctx, right, y0, W - right, 1)
  return s + festiveGarland(ctx, 4, roof - 2, W - 8)
}

/** The canopy starts 51 px above the sidewalk. The door itself stays clear. */
export function festiveStreet(ctx, cx, groundY) {
  if (!seasonal(ctx.theme) || ctx.roof === 2 || (!ctx.surface && !ctx.sky)) return ''
  if (ctx.theme === 'christmas') {
    return paint([[cx - 30, groundY - 52, 60, 2, ICE], [cx - 29, groundY - 52, 58, 1, SNOW],
      [cx - 26, groundY - 53, 11, 1, SNOW], [cx + 10, groundY - 53, 16, 1, SNOW]]) +
      use(ctx, 'fr-tree-fir', cx - 36, groundY - 25) + use(ctx, 'fr-tree-fir', cx + 22, groundY - 25)
  }
  return use(ctx, 'fr-box-party', cx - 35, groundY - 33) + use(ctx, 'fr-box-party', cx + 23, groundY - 33)
}

defineSprites({
  'ft-pine': pine,
  'ft-snowman': snowman,
  'ft-hearth': hearth,
  'ft-bay': () => paint([[0, 0, 36, 46, '#653938'], [1, 1, 34, 43, '#e8ad68'], [2, 2, 32, 42, '#432937'],
    [3, 3, 30, 40, '#633444'], [3, 15, 30, 28, '#884438'], [3, 30, 30, 14, '#aa593b'],
    [0, 44, 36, 2, '#f0b16e'], [1, 0, 34, 1, SNOW], [4, 1, 9, 1, ICE], [26, 1, 5, 1, ICE],
    [6, 6, 1, 5, HOT], [4, 8, 5, 1, HOT], [28, 11, 1, 5, HOT], [26, 13, 5, 1, HOT]]),
  'ft-wire': strand,
  'ft-hat-santa': () => sprite([
    '...rrrr', '..rrRRrr', '.rr.RRRrr', 'ww.RRRRRrr', 'ww.RRRRRRrr', '..RRRRRRRrrr', '.wwwwwwwwwwww', '.wwwwwwwwwwww',
  ], { R: RED, r: '#bd343f', w: SNOW }),
  'ft-hat-party': () => sprite([
    '.....y', '....yyy', '.....p', '....ppp', '....yyy', '...ppppp', '...yyyyy', '..ppppppp',
  ], { p: '#d287f4', y: GOLD }),
  'fr-tree-fir': fir,
  'fr-box-party': (c) => `<g>${sprite([
    '..ppp', '.pPppp', 'ppPpppp..yy', 'ppppppp.yYyy', '.ppppp.yYyyyy', '..ppp..yyyyyy', '...p...yyyyyy', '...s....yyyy', '...s.....yy',
    '....s....s', '....s...s', '....s...s', '.....s.s', '.....s.s', '......s', '......s', '......s', '......s', '......s',
  ], { P: '#fbd2ff', p: '#b673df', Y: SNOW, y: GOLD, s: '#d8c194' })}${aT(c, '0 0;1 0;1 -1;0 -1;0 0;-1 0', 4.5)}</g>`,
})
