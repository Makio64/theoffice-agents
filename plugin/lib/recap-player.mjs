// The Agent Recap in the dashboard: a dialog built as the office's console, its screen the recap's stage (lib/recap-stage.mjs)
// played frame by frame. The page imports this module when the recap is first asked for (lib/recap-page.mjs), and it asks
// the server for the office's sprites (lib/recap-atlas.mjs) and for a year. A year's data only ever becomes pixels or text
// nodes, never markup. The loop runs while the dialog is open and the page seen; for a reader who wants no motion there is
// none, and every scene stands as the picture it ends on.
//
// The reader leads: a card waits to be left, and its picture answers a hand. Two cards ask for a guess first
// (lib/recap-quiz.mjs) and three come out of a poster (lib/recap-poster.mjs), the first time they are met; the lift goes
// between all the others.
//
// Any card can be shared, and so can the whole year (lib/recap-year.mjs): the key opens a sheet over the screen with the
// film as it would go out (lib/recap-film.mjs), or a picture where the browser cannot film, and the words of a post
// (lib/recap-share.mjs). Nothing leaves this computer by itself: the reader saves the film, hands it to an app, or starts
// a post.
import { recapFacts } from './recap-facts.mjs'
import { recapTracks } from './recap-tracks.mjs'
import { H, Sheet, W, clamp, ease, lerp } from './recap-stage.mjs'
import { dress, signal } from './recap-set.mjs'
import { CALL, SCENES, carried, frame, ride, ticker } from './recap-scenes.mjs'
import { ROUND } from './recap-quiz.mjs'
import { LEAVE, OPENING, lookOf, opens, tell } from './recap-poster.mjs'
import { FILM, film, filming, soundOf } from './recap-film.mjs'
import { NAMED, PICTURE, POSTS, framed, postOf, postOfYear, unnamed } from './recap-share.mjs'
import { press, settle, slid, spotAt, untouched } from './recap-touch.mjs'
import { maskOf, onForeign } from './recap-type.mjs'
import { YEAR, yearFilm } from './recap-year.mjs'

const EXPORT = 5 // a shared card's pixels to one of the art's: 1320 × 1650, its frame counted in
const STRIP = 19 // the strip's height while the rest of a year is read (ticker())
const LIFT = 0.62 // seconds from a card to the next
const BUSY = 30 // how often to ask again, a second apart, while the office is reading another year
const NIGHT = '#050818' // the screen before anything is on
const CARDS = 12 // how many a full year has: the lamps that run while it is read
// who carries the boxes while the year's own crew is not known yet
const MOVERS = ['codex', 'claude', 'gemini', 'cursor', 'kimi', 'grok']

let art = null
/** Fetches the office's sprites, once (or takes them as they are); the page calls it as the pointer nears the button. Without them the scenes still read. */
export function warm(atlas = null) {
  return art ??= (atlas ? Promise.resolve(atlas) : fetch('/lib/recap-atlas.json').then((r) => { if (!r.ok) throw new Error('No sprites'); return r.json() }))
    .then((atlas) => { onForeign(foreignLetters()); dress(atlas); return true })
    .catch(() => { art = null; return false })
}

let sound = null
/** The sound a year's film is cut on, fetched once; null where the office has none, and the film is silent. */
const scoreOf = () => (sound ??= fetch('/lib/recap-year.aac').then(async (r) => (r.ok ? soundOf(new Uint8Array(await r.arrayBuffer())) : null)).catch(() => null))

// What the recap's own faces have no letter for, drawn by the browser and read back as pixels. Kanji and emoji fill the line;
// the rest stands on it beside the faces' letters, its tails hanging under, a little lower if it wears its marks on top.
const FULL = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}\p{scx=Bopo}\p{Extended_Pictographic}\p{Regional_Indicator}]/u
function foreignLetters() {
  const canvas = document.createElement('canvas')
  const c = canvas.getContext('2d', { willReadFrequently: true })
  return (letter, cap) => {
    if (!c?.getImageData) return null
    const full = FULL.test(letter), tall = cap + (full ? 2 : 4), font = `${full ? cap + 3 : Math.round(cap * 1.42)}px system-ui, sans-serif`
    c.font = font
    const size = c.measureText(letter), w = clamp(Math.ceil(size.width), 1, W)
    canvas.width = w
    canvas.height = tall
    c.font = font
    c.fillText(letter, 0, full ? cap + 1 : clamp(Math.ceil(size.actualBoundingBoxAscent || 0), cap, cap + 2))
    const { data } = c.getImageData(0, 0, w, tall)
    return Array.from({ length: tall }, (_, y) => Array.from({ length: w }, (_, x) => (data[(y * w + x) * 4 + 3] > 96 ? '#' : '.')).join(''))
  }
}

// ---------------------------------------------------------------- the console

const SVG = 'http://www.w3.org/2000/svg'
// words (or a small bitmap's rows) as an image in the text's color, one unit a pixel; the tails under their line take no room
function lettering(words, face = 'text') {
  let w, h, on, foot = 0
  if (Array.isArray(words)) {
    w = words[0].length; h = words.length
    on = (x, y) => words[y][x] === '#'
  } else {
    const m = maskOf(face, words), top = m.top, cap = { tiny: 5, text: 7, strong: 7, bold: 10 }[face]
    foot = /[gjpqy,;]/.test(words) && face !== 'tiny' ? 3 : 0
    w = m.w; h = cap + foot
    on = (x, y) => m.on[(y + top) * m.w + x]
  }
  let d = ''
  for (let y = 0; y < h; y++) for (let x = 0; x < w;) {
    let n = 0
    while (x + n < w && on(x + n, y)) n++
    if (n) d += `M${x} ${y}h${n}v1h${-n}z`
    x += n || 1
  }
  const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path')
  for (const [key, value] of Object.entries({ viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true', 'shape-rendering': 'crispEdges', style: `width:calc(${w}*var(--u));height:calc(${h}*var(--u))${foot ? `;margin-bottom:calc(-${foot}*var(--u))` : ''}` })) svg.setAttribute(key, value)
  path.setAttribute('d', d)
  path.setAttribute('fill', 'currentColor')
  svg.append(path)
  return svg
}
const LEFT = ['...##', '..##.', '.##..', '##...', '.##..', '..##.', '...##'], RIGHT = LEFT.map((r) => [...r].reverse().join(''))
const REPLAY = ['..###..', '.#...#.', '#.....#', '#..#..#', '#..##.#', '...###.', '...##..'].map((r) => r.slice(0, 7))
const CROSS = ['##...##', '.##.##.', '..###..', '...#...', '..###..', '.##.##.', '##...##']
const HAND = ['...##....', '...##....', '...##....', '...####..', '...######', '##.######', '#########', '.########', '..######.', '..######.']
const DISK = ['#########', '#..###..#', '#..###..#', '#..###..#', '#.......#', '#.#####.#', '#.#####.#', '#.#####.#', '#########']
const SHARE = ['....#....', '...###...', '..#.#.#..', '....#....', '....#....', '##..#..##', '#.......#', '#.......#', '#########']
const TICKED = ['#########', '#.......#', '#.....#.#', '#....##.#', '#.#.##..#', '#.###...#', '#..#....#', '#.......#', '#########'], OPEN = TICKED.map((r, y) => (y && y < 8 ? '#.......#' : r))

const NOTCH = 'polygon(var(--u) 0,calc(100% - var(--u)) 0,calc(100% - var(--u)) var(--u),100% var(--u),100% calc(100% - var(--u)),calc(100% - var(--u)) calc(100% - var(--u)),calc(100% - var(--u)) 100%,var(--u) 100%,var(--u) calc(100% - var(--u)),0 calc(100% - var(--u)),0 var(--u),var(--u) var(--u))'
const RIVETS = [['3', '3'], ['100% - 5', '3'], ['3', '100% - 5'], ['100% - 5', '100% - 5']].map(([x, y]) => {
  const at = (v) => (v.includes('%') ? `calc(100% - 3*var(--u))` : 'calc(3*var(--u))')
  return `linear-gradient(135deg,#f3dc8e 50%,#7a5d22 50%) ${at(x)} ${at(y)}/calc(2*var(--u)) calc(2*var(--u)) no-repeat`
}).join(',')
// the office's console (lib/svg-console.mjs C): the dark plate and its brass, cream keycaps, the coral key, the amber LED
const STYLE = `
html:has(#office-recap[open]){overflow:hidden}
#office-recap{--u:2px;--px:2px;box-sizing:border-box;width:max-content;max-width:100vw;max-height:100dvh;margin:auto;padding:0;border:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:none;background:none;color:#e9dfc7;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
#office-recap::backdrop{background:#07050ee6}
#office-recap *{box-sizing:border-box}
#office-recap [hidden]{display:none!important}
#office-recap .sr{position:absolute;clip-path:inset(50%);width:1px;height:1px;margin:0;overflow:hidden;white-space:nowrap}
#office-recap svg{display:block;flex:none}
#office-recap .shell{width:calc(${W}*var(--px) + 14*var(--u));padding:0 calc(4*var(--u)) calc(4*var(--u));background:${RIVETS},linear-gradient(#ffffff14 0 0) 0 var(--u)/100% var(--u) no-repeat,#241c17;border:solid #0e0b09;border-width:0 var(--u);clip-path:${NOTCH};outline:0}
#office-recap header{display:flex;align-items:center;gap:calc(2*var(--u));padding:calc(5*var(--u)) calc(3*var(--u)) calc(3*var(--u))}
#office-recap .brand{flex:1;min-width:0;overflow:hidden;color:#e9dfc7}
#office-recap .year{display:grid;place-items:center;height:calc(15*var(--u));padding:0 calc(5*var(--u));background:#14100c;color:#ff9d5c;clip-path:${NOTCH}}
#office-recap :is(button,a){all:unset;box-sizing:border-box;position:relative;display:grid;min-width:max(calc(16*var(--u)),32px);min-height:max(calc(17*var(--u)),34px);cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
#office-recap :is(button,a) i{display:flex;align-items:center;justify-content:center;gap:calc(3*var(--u));padding:0 calc(5*var(--u)) calc(2*var(--u));font-style:normal;color:#2a211b;background:linear-gradient(#fffaf0 0 0) 0 0/100% var(--u) no-repeat,linear-gradient(#a3967b 0 0) 0 100%/100% calc(2*var(--u)) no-repeat,#e9dfc7;clip-path:${NOTCH}}
#office-recap :is(button,a):hover:not(:disabled) i{background-color:#fbf3df}
#office-recap :is(button,a).go i{color:#fff6ea;background:linear-gradient(#f5a58f 0 0) 0 0/100% var(--u) no-repeat,linear-gradient(#9e4a35 0 0) 0 100%/100% calc(2*var(--u)) no-repeat,#e07a61}
#office-recap :is(button,a).go:hover:not(:disabled) i{background-color:#ea8a72}
#office-recap :is(button,a):active:not(:disabled) i{padding:calc(2*var(--u)) calc(5*var(--u)) 0;background:linear-gradient(#00000038 0 0) 0 0/100% calc(2*var(--u)) no-repeat,#d2c5a8}
#office-recap :is(button,a).go:active:not(:disabled) i{background-color:#cc6a52}
#office-recap button:disabled{cursor:default}
#office-recap button:disabled i{color:#2c2620;background:linear-gradient(#37302a 0 0) 0 100%/100% calc(2*var(--u)) no-repeat,#4f463b}
#office-recap :is(button,a,summary):focus-visible{outline:var(--u) solid #f6d860;outline-offset:var(--u)}
#office-recap .screen{position:relative;padding:calc(2*var(--u));background:#0e0b09;clip-path:${NOTCH};width:calc(${W}*var(--px) + 4*var(--u))}
#office-recap .art{display:block;width:calc(${W}*var(--px));height:calc(${H}*var(--px));background:#050818;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
#office-recap[data-crisp=true] canvas{image-rendering:pixelated}
#office-recap .tape{display:block;width:calc(${W}*var(--px));height:0;object-fit:cover;object-position:50% 100%}
#office-recap .tape.on{height:calc(${STRIP}*var(--px));margin-bottom:calc(2*var(--u))}
#office-recap .message{position:absolute;right:calc(12*var(--px) + 2*var(--u));bottom:calc(8*var(--px) + 2*var(--u))}
#office-recap .message.compact{inset:calc(2*var(--u) + var(--px)) calc(2*var(--u) + 2*var(--px)) auto auto}
#office-recap .message.compact button{min-height:0;height:calc(17*var(--px))}
#office-recap .message.compact button::after{content:"";position:absolute;inset:-6px -4px -14px}
#office-recap .lamps{display:flex;justify-content:center;padding:calc(2*var(--u)) 0 0}
#office-recap .lamps>*{flex:0 1 calc(17*var(--u));min-width:0;min-height:max(calc(13*var(--u)),24px);display:grid;place-items:center}
#office-recap .lamps i{display:grid;place-items:center;width:calc(11*var(--u));height:calc(9*var(--u));padding:0;color:#7d6c50;background:#14100c;clip-path:${NOTCH}}
#office-recap .lamps .past i{color:#c9a24a;background:#33271a}
#office-recap .lamps button:hover:not([aria-current=true]) i{color:#fff4dc;background:#5a4526}
#office-recap .lamps button:active i{padding:0;background:#8a6a35}
#office-recap .lamps button[aria-current=true]{background:linear-gradient(#ffb35c33 0 0) center/calc(15*var(--u)) calc(13*var(--u)) no-repeat}
#office-recap .lamps button[aria-current=true] i{color:#2a211b;background:linear-gradient(#fff3c0 0 0) 0 0/100% var(--u) no-repeat,#f6d860}
#office-recap .pad{display:flex;align-items:stretch;gap:calc(3*var(--u));padding:calc(2*var(--u)) calc(3*var(--u))}
#office-recap .pad .back{margin-right:auto}
#office-recap .pad .go{min-width:calc(48*var(--u))}
#office-recap .answers{display:flex;flex:1;justify-content:center;gap:calc(3*var(--u))}
#office-recap .answers button{flex:0 1 calc(26*var(--u))}
#office-recap .answers i{color:#1a1026;background:linear-gradient(#ffffff80 0 0) 0 0/100% var(--u) no-repeat,linear-gradient(#00000045 0 0) 0 100%/100% calc(2*var(--u)) no-repeat,var(--c)}
#office-recap .answers button:hover:not(:disabled) i{background-color:color-mix(in srgb,var(--c),#fff 35%)}
#office-recap .answers button:active:not(:disabled) i{background:linear-gradient(#00000038 0 0) 0 0/100% calc(2*var(--u)) no-repeat,var(--c)}
#office-recap .answers button:disabled:not(.mine) i{opacity:.35}
#office-recap .answers button.mine i{color:#1a1026;background:linear-gradient(#ffffff80 0 0) 0 0/100% var(--u) no-repeat,var(--c)}
#office-recap details{padding:0 calc(3*var(--u));overflow-wrap:anywhere;color:#d9cfb8}
#office-recap details[inert]{visibility:hidden}
#office-recap summary{display:flex;align-items:center;gap:calc(3*var(--u));width:fit-content;min-height:max(calc(12*var(--u)),28px);cursor:pointer;color:#a3967b;list-style:none}
#office-recap summary::-webkit-details-marker{display:none}
#office-recap summary:hover{color:#e9dfc7}
#office-recap details[open] summary svg:first-child{rotate:90deg}
#office-recap details p{margin:7px 0}
#office-recap details strong{display:block;color:#fff4dc}
#office-recap .notice:not(:empty){padding:4px calc(3*var(--u)) 8px;color:#ffc55c}
#office-recap[data-slim=true] .shell{width:calc(${W}*var(--px) + 2*var(--u));padding:0 0 calc(4*var(--u));border-width:0}
#office-recap[data-slim=true] .screen{padding:calc(2*var(--u)) var(--u);width:auto}
#office-recap .pad .share i{background-color:#f6d860}
#office-recap .pad .share:hover:not(:disabled) i{background-color:#ffe98a}
#office-recap .pad .share:disabled i{background-color:#4f463b}
#office-recap .sheet{position:absolute;inset:calc(2*var(--u));display:flex;flex-direction:column;gap:calc(5*var(--u));padding:calc(7*var(--u));overflow:auto;scrollbar-width:none;background:#120e1cf5;color:#fff4dc}
#office-recap .sheet canvas{flex:none;width:calc(${PICTURE.w * 0.44}*var(--px));height:calc(${PICTURE.h * 0.44}*var(--px));image-rendering:auto;outline:var(--u) solid #c9a24a}
#office-recap .sheet .out{display:flex;gap:calc(7*var(--u))}
#office-recap .sheet .say{display:flex;flex:1;flex-direction:column;align-items:flex-start;gap:calc(4*var(--u));min-width:0}
#office-recap .sheet .top{display:flex;align-items:center;gap:calc(3*var(--u));width:100%}
#office-recap .sheet .top :last-child{margin-left:auto}
#office-recap .sheet .top button[aria-pressed=true] i{background-color:#f6d860}
#office-recap .sheet p{margin:0}
#office-recap .sheet .post{flex:1;font-size:12px;overflow-wrap:anywhere;white-space:pre-line}
#office-recap .sheet .ways{display:flex;flex-wrap:wrap;gap:calc(3*var(--u))}
#office-recap .sheet .ways>*{flex:1 1 auto}
#office-recap .sheet [aria-disabled=true]{opacity:.5;cursor:default}
#office-recap .sheet .done{min-height:1.5em;color:#a6ff5c}
#office-recap .sheet .done[data-bad=true]{color:#ffc55c}
#office-recap[data-keys=few] .share svg+svg{display:none}
#office-recap[data-keys=few] :is(.pad,.answers){gap:calc(2*var(--u))}
#office-recap[data-keys=few] .pad .go{min-width:max-content}
#office-recap[data-keys=few] .answers{min-width:0}
#office-recap[data-keys=few] .answers button{flex:1 1 0;min-width:0}
#office-recap[data-keys=few] .answers button i{padding-left:0;padding-right:0}
#office-recap[data-keys=few] .lamps i{width:calc(100% - var(--u));max-width:calc(11*var(--u))}
@media(pointer:coarse){#office-recap :is(button,a){min-width:44px;min-height:44px}#office-recap .lamps button{min-width:0;min-height:32px}#office-recap .answers button{min-width:38px}}
@media(prefers-reduced-motion:no-preference){#office-recap .tape{transition:height .32s steps(8),margin .32s steps(8)}
#office-recap .message button{transition:opacity .2s steps(4),translate .2s steps(4)}#office-recap .message[data-up=false] button{opacity:0;translate:0 calc(12*var(--u));pointer-events:none}
#office-recap[open] .shell{animation:recap-in .24s steps(5) both}@keyframes recap-in{from{opacity:0;translate:0 calc(10*var(--u))}}
#office-recap .lamps.run i{animation:recap-run 1.62s steps(1) calc(var(--n)*.18s) infinite}@keyframes recap-run{0%{color:#2a211b;background-color:#f6d860}11%{color:#c9a24a;background-color:#33271a}22%{color:#7d6c50;background-color:#14100c}}}
`

// ---------------------------------------------------------------- the dialog

/**
 * Opens the recap on the year `first`; `currentYear` is the last it goes to. `kit` is recapTracks()'s, the agents' names
 * and the departments' words; `fetchYear(year, polling)` resolves with a year's recap (lib/annual-recap.mjs), perhaps
 * `partial` while older files are still read (it is asked again, `polling`, every five seconds), or `paused` until the
 * reader asks for more. It rejects with a `busy` error while the office is on another year, and is asked again shortly.
 * `saves`, whether a card's picture can be copied and kept as a PNG.
 */
export function openRecap(kit, fetchYear, currentYear, { saves = true, first = currentYear } = {}) {
  // one that has just been closed is still in the page for a moment: it does not stand in the way of the next
  const id = 'office-recap', was = document.getElementById(id)
  if (was?.open) return
  was?.remove()
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const element = (tag, className = '', text = '') => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (text) el.textContent = text
    return el
  }
  // a key of the console: `cap` its label, lettering or a bitmap
  const button = (name, run, className = '', ...cap) => {
    const el = element('button', className)
    el.type = 'button'
    name && rename(el, name)
    el.addEventListener('click', run)
    const face = element('i')
    face.append(...cap)
    el.append(face)
    return el
  }
  const rename = (el, name) => { el.setAttribute('aria-label', name); el.title = name }

  const modal = element('dialog')
  modal.id = id
  modal.setAttribute('aria-label', 'Your Agent Recap')
  const shell = element('div', 'shell')
  // the dialog itself takes the focus as it opens: its keys answer from anywhere in it, and no control lights up unasked
  shell.tabIndex = -1
  shell.setAttribute('autofocus', '')

  const header = element('header')
  const name = element('span', 'brand')
  const older = button('Previous year', () => load(year - 1), '', lettering(LEFT))
  const newer = button('Next year', () => load(year + 1), '', lettering(RIGHT))
  const close = button('Close recap', () => modal.close(), '', lettering(CROSS))
  const yearLabel = element('b', 'year')
  header.append(name, older, yearLabel, newer, close)

  const screen = element('div', 'screen')
  const canvas = element('canvas', 'art')
  canvas.setAttribute('aria-hidden', 'true')
  const message = element('div', 'message')
  message.setAttribute('role', 'status')
  const tape = element('canvas', 'tape')
  tape.width = W
  tape.height = STRIP
  tape.setAttribute('aria-hidden', 'true')
  const said = element('p', 'sr')
  const retry = button('Retry recap', () => read(request), 'go', lettering('Retry'))
  const resume = button('Continue reading older activity', () => read(request), 'go', lettering('Continue'))
  message.append(said, retry, resume)
  screen.append(tape, canvas, message)

  const caption = element('div', 'sr caption')
  caption.setAttribute('aria-live', 'polite')
  caption.setAttribute('aria-atomic', 'true')
  const nav = element('nav')
  nav.setAttribute('aria-label', 'Recap cards')
  const lamps = element('div', 'lamps'), pad = element('div', 'pad')
  const prev = button('Previous card', () => show(index - 1), 'back', lettering(LEFT))
  const toy = button('Play with this card', poke, 'toy', lettering(HAND))
  const share = button('Share this card', () => (sheet.hidden ? offer() : shut()), 'share', lettering(SHARE), lettering('Share'))
  const next = button('Next card', onward, 'go', lettering('Next'), lettering(RIGHT))
  // while a guess is asked for, a key an answer
  const answers = element('div', 'answers')
  answers.setAttribute('role', 'group')
  answers.hidden = true
  pad.append(prev, answers, toy, share, next)
  nav.append(lamps, pad)

  // the sheet a card is shared from: the picture as it goes out, the post, whether projects are named, and the ways out
  const sheet = element('section', 'sheet')
  sheet.setAttribute('aria-label', 'Sharing')
  sheet.hidden = true
  const top = element('div', 'top'), say = element('div', 'say'), out = element('div', 'out'), ways = element('div', 'ways')
  // what goes out: the card that is on, or the whole year
  const parts = [['Share this card alone', 'This card', false], ['Share the whole year', 'Whole year', true]].map(([name, cap, all]) => button(name, () => { if (whole !== all) { whole = all; done(); write() } }, '', lettering(cap)))
  top.append(...parts, button('Close sharing', () => shut(), '', lettering(CROSS)))
  const proof = element('canvas')
  proof.setAttribute('aria-hidden', 'true')
  const post = element('p', 'post')
  const named = button('', () => { bare = !bare; done(); write() })
  say.append(post, named)
  out.append(proof, say)
  const done = (words = '', bad = false) => { told.textContent = words; told.dataset.bad = String(bad) }
  const told = element('p', 'done')
  told.setAttribute('role', 'status')
  // on a phone the apps come first, on a computer the sites
  const thumb = window.matchMedia('(pointer: coarse)').matches
  const pass = button('Share with an app', () => { hand() }, thumb ? 'go' : '', lettering('Share…'))
  const posts = Object.keys(POSTS).map((where) => {
    const el = element('a', where === 'X' && !thumb ? 'go' : ''), face = element('i')
    rename(el, `Post on ${where}`)
    el.target = '_blank'
    el.rel = 'noopener noreferrer'
    face.append(lettering(`Post on ${where}`))
    el.append(face)
    el.addEventListener('click', (e) => start(e, el, where))
    return el
  })
  const copies = button('Copy the picture', () => { copyPicture().then((ok) => (ok ? done('Picture copied.') : done('Could not copy it here. Save it instead.', true))) }, '', lettering('Copy picture'))
  const keep = button('Save the video of this card', () => saveFilm() && done('Saved to your downloads.'), 'save', lettering(DISK), lettering('Save video'))
  const save = button('Save PNG of this card', download, 'save', lettering(DISK), lettering('Save PNG'))
  ways.append(...(thumb ? [pass, ...posts] : [...posts, pass]), keep, copies, save)
  sheet.append(top, out, ways, told)
  screen.append(sheet)

  const notes = element('details'), summary = element('summary'), lines = element('div')
  summary.setAttribute('aria-label', 'Stats & notes')
  summary.append(lettering(RIGHT.map((r) => r.slice(0, 5))), lettering('Stats & notes'))
  notes.append(summary, lines)
  const notice = element('div', 'notice')
  notice.setAttribute('role', 'status')
  shell.append(header, screen, caption, nav, notes, notice)
  modal.append(element('style', '', STYLE), shell)

  let tracks = [], index = 0, request = 0, data = null, facts = null, year = first, timer = null, busy = 0
  // the guesses made, by card (null: it was skipped); the cards that have been on, which come without their poster again;
  // and the part of the picture the hand's key has just played with
  const guesses = new Map(), met = new Set()
  let poked = -1
  // whether a shared picture goes without its projects' names: it does until the reader says so
  let bare = true
  // the shared card's film: how the browser films (null: it cannot), whether it is at it, and the file. A new `take` ends the last
  let camera, take = 0, shooting = false, reel = null, rolled = 0, rollOf = null
  // whether the sheet has the whole year, and that year's film as it was last cut, with its file once there is one
  let whole = false, movie = null

  // ---- the screen

  const stage = new Sheet(), before = new Sheet(), after = new Sheet(), strip = new Sheet(W, STRIP)
  // what is on, how long it has been, and the lift under way between two cards
  let on = { name: 'loading', clock: 0, state: { crew: MOVERS, play: untouched(), spots: [] } }, lift = null, flash = 0, stir = 0, loop = 0, last = 0
  // the strip over the cards: what it says, how long it has, and the seconds it has left (forever, while there is more)
  let strips = null, stripFor = 0, stripLeft = Infinity
  // The screen stays dark until the office's sprites are in (or are not coming), then warms up. If they take their time, a
  // prompt waits in a disc of light, and goes to its place in the sky as the street lights up: it is the office's signal.
  let ready = still, dark = still ? 0 : 1, opened = 0, spun = 0
  let blow = 1 // the canvas's own pixels to one of the art's
  const small = document.createElement('canvas')
  small.width = W
  small.height = H

  const targets = new WeakMap()
  const copy = (to, sheet) => {
    let slot = targets.get(to)
    if (!slot || slot.w !== sheet.w || slot.h !== sheet.h) {
      const ctx = to.getContext('2d')
      if (!ctx) return
      const buf = new Uint8ClampedArray(sheet.w * sheet.h * 4)
      slot = { ctx, buf, img: new ImageData(buf, sheet.w, sheet.h), w: sheet.w, h: sheet.h }
      targets.set(to, slot)
    }
    slot.buf.set(new Uint8Array(sheet.px.buffer, sheet.px.byteOffset, sheet.w * sheet.h * 4))
    slot.ctx.putImageData(slot.img, 0, 0)
  }
  const paint = (g, { name, clock, state }) => tell(g, name, clock, state)
  // how long what is on has been, its poster aside
  const clock = () => on.clock - (opens(on.name, on.state) ? OPENING : 0)
  /** Takes the poster that is up away at once; false when there is none. */
  function skip() {
    if (clock() >= -LEAVE || lift) return false
    on.clock = OPENING - LEAVE
    return true
  }
  function picture() {
    if (lift) ride(stage, lift.k, before, after, lift.dir, lift.words)
    else paint(stage, on)
    // a finger that has something to pull up or to read across does not scroll the page
    const lock = on.state.spots.some((s) => s.slide || (s.drag && s.min[1] !== s.max[1])) ? 'none' : ''
    if (canvas.style.touchAction !== lock) canvas.style.touchAction = lock
  }
  function draw() {
    picture()
    // a key in the street waits for the box it stands on
    const up = String(tracks.length > 0 || on.clock > 0.55)
    if (message.dataset.up !== up) message.dataset.up = up
    if (flash > 0) stage.rect(0, 0, W, H, '#ffffff', Math.min(0.85, flash))
    if (dark > 0) stage.rect(0, 0, W, H, NIGHT, dark)
    if (dark > 0 && spun > 0) {
      const k = ease.both(clamp((1 - dark) * 1.4))
      signal(stage, lerp(W / 2, CALL[0], k), lerp(H / 2 - 10, CALL[1], k), Math.round(lerp(28, CALL[2], k)), spun, null, { a: clamp(spun * 4) * clamp(dark * 3) })
    }
    if (blow === 1) copy(canvas, stage)
    else {
      copy(small, stage)
      const c = canvas.getContext('2d')
      if (c) { c.imageSmoothingEnabled = false; c.drawImage(small, 0, 0, W * blow, H * blow) }
    }
    if (strips) { ticker(strip, stripFor, strips); copy(tape, strip) }
  }
  // sixty frames a second while something is told or the lift moves, half that once the picture only lives on
  function syncLoop() {
    if (still || !modal.open || document.hidden) {
      if (loop) { cancelAnimationFrame(loop); loop = 0 }
      last = 0
      return
    }
    if (!loop) loop = requestAnimationFrame(tick)
  }
  function tick(now) {
    loop = 0
    if (!modal.open || document.hidden) { last = 0; return }
    loop = requestAnimationFrame(tick)
    const moving = lift || flash > 0 || dark > 0 || stir > 0 || on.state.play?.held || clock() < SCENES[on.name].done
    if (now - last < (moving ? 14 : 31)) return
    const dt = last ? clamp((now - last) / 1000, 0, 0.1) : 0
    last = now
    opened ||= now
    if (!ready && now - opened < 8000) {
      if (now - opened > 250) { spun += dt; draw() }
      return
    }
    if (dark > 0) { dark = Math.max(0, dark - dt * (spun ? 1.6 : 4)); if (spun) spun += dt }
    if (lift && (lift.k += dt / LIFT) >= 1) lift = null
    if (!lift) on.clock += dt
    flash = Math.max(0, flash - dt * 4)
    stripFor += dt
    if (strips && (stripLeft -= dt) < 0.4) {
      tape.className = 'tape'
      if (stripLeft <= 0) strips = null
    }
    if (!lift) goOn(dt)
    sheet.hidden ? draw() : roll(dt)
  }
  // what time does by itself: what was pulled goes home, and a round of guessing ends in its card
  function goOn(dt) {
    const { name, state } = on
    if (settle(state.play, state.spots, dt)) stir = 0.2
    stir = Math.max(0, stir - dt)
    if (name === 'quiz' && state.picked >= 0 && on.clock - state.at >= ROUND) reveal()
  }
  /** Puts a scene on: by the lift (`dir` 1 down, -1 up), over what was there (`over`), or at once. */
  function play(scene, state, { dir = 0, words = '', over = false } = {}) {
    if ((dir || over) && !still) { picture(); before.px.set(stage.px) }
    on = { name: scene, clock: still ? SCENES[scene].done : 0, state: { ...state, still, hint: true, play: { ...untouched(), at: on.state.play?.at ?? null }, spots: [], behind: over && !still ? before : null } }
    lift = null
    poked = -1
    if (dir && !still) {
      paint(after, on)
      lift = { k: 0, dir, words }
    }
    if (still) draw()
  }

  // As many whole screen pixels to an art pixel as there is room for; where that would waste much of it, the picture is
  // blown up first and the browser brings it down, which keeps its edges.
  const px = () => parseFloat(modal.style.getPropertyValue?.('--px')) || 2
  function fit() {
    const ratio = window.devicePixelRatio || 1, whole = (room) => Math.floor(room * ratio + 0.001)
    let wide
    // the console's own pixels follow the picture's, so its frame is measured again once they have
    for (let turn = 0; turn < 2; turn++) {
      const u = parseFloat(modal.style.getPropertyValue?.('--u')) || 2
      const around = [header, nav, summary, notice].reduce((sum, el) => sum + (el.offsetHeight || 0), 0) + 10 * u
      const beside = (sides) => clamp(Math.min((window.innerWidth - sides) / W, (window.innerHeight - around - 12) / (H + STRIP)), 0.9, 3)
      // on a phone the console gives up its sides, where that makes every pixel a step larger
      const framed = beside(14 * u + 4), bare = beside(2 * u), slim = window.innerWidth < 480 && whole(bare) > whole(framed), room = slim ? bare : framed
      // from two screen pixels up, whole ones: every pixel of the art as sharp as the next
      const steps = whole(room), crisp = steps > 1 || (steps > 0 && steps / (room * ratio) > 0.82)
      const size = crisp ? steps / ratio : room
      modal.dataset.slim = String(slim)
      wide = W * size
      blow = crisp ? 1 : Math.max(2, Math.ceil(size * ratio))
      modal.dataset.crisp = String(crisp)
      modal.style.setProperty('--px', `${size}px`)
      modal.style.setProperty('--u', `${size >= 1.9 ? Math.min(size, 2.5) : 2}px`)
    }
    if (canvas.width !== W * blow) { canvas.width = W * blow; canvas.height = H * blow }
    // with little room for the keys, saving is its picture alone, and the console goes without its name
    modal.dataset.keys = wide < 344 ? 'few' : 'all'
    name.replaceChildren(lettering('AGENT RECAP', wide < 420 ? 'text' : 'bold'))
    name.style.visibility = name.scrollWidth > name.clientWidth ? 'hidden' : ''
    makeRoom()
    draw()
  }
  // the words on the screen stop short of the key over them
  function makeRoom() {
    const key = message.hidden ? null : [retry, resume].find((k) => !k.hidden), room = key ? Math.ceil((key.offsetWidth || 0) / px()) + 8 : 0
    on.state.room = strips ? 0 : room
    if (strips) strips.room = room
  }

  // ---- the cards

  const crewOf = (d) => { const known = d.agents.map((a) => a.agent); return known.length ? known.slice(0, 6) : [tracks[0]?.people[0] ?? 'claude'] }
  // the credits count the guesses in
  const asked = () => tracks.filter((item) => facts.ask[item.id])
  const won = () => [...guesses.values()].filter(Boolean).length
  const scored = (item) => item.id === 'credits' && [...guesses.values()].some((g) => g !== null)
  const score = (item) => (scored(item) ? { ...item, rows: [['Guessed right', `${won()} of ${asked().length}`], ...item.rows] } : item)
  function remarks(item, facts) {
    if (!scored(item)) return facts
    const k = won() / asked().length, words = k >= 0.8 ? 'You know your office by heart!' : k >= 0.5 ? 'You do drop by now and then.' : 'You should come in more often!'
    return { ...facts, cards: { ...facts.cards, credits: [words, ...facts.cards.credits] } }
  }
  const cardState = (n, of = { data, tracks, facts }) => ({
    ...of, track: score(of.tracks[n]), index: n, crew: crewOf(data), year, facts: remarks(of.tracks[n], of.facts), look: lookOf(tracks[n].id, facts),
    marks: [data.sample ? 'SAMPLE' : '', data.partial === true ? 'PARTIAL' : ''].filter(Boolean).join(' ') + (data.sample || data.partial === true ? ' · ' : '') + year,
  })
  // the key on the right: from a question or a poster to its card, else on to the next; after the last, all over again
  function onward() {
    if (on.name === 'quiz') return reveal()
    if (skip()) return
    if (index + 1 === tracks.length) afresh()
    show((index + 1) % tracks.length)
  }
  function afresh() { guesses.clear(); met.clear() }
  function reveal() {
    if (!guesses.has(tracks[index].id)) guesses.set(tracks[index].id, null)
    show(index, true, true)
  }
  /** Goes to card `n`: one with a question asks it first, unless it has been `answered`, and one with a poster comes out of it. */
  function show(n, animate = true, answered = false) {
    if (n < 0 || n >= tracks.length) return
    const from = on, dir = Math.sign(n - index)
    index = n
    const item = score(tracks[n]), state = cardState(n), ask = !answered && !guesses.has(item.id) && facts.ask[item.id], news = !met.has(item.id)
    if (!animate && from.name === 'quiz') on.state = { ...on.state, ...state }
    else if (!animate) on.state = { ...on.state, ...state, look: from.state.look, was: from.state.data?.totals, turn: clock() }
    else if (ask) {
      const all = asked()
      play('quiz', { ...state, ask, round: all.findIndex((x) => x.id === item.id) + 1, of: all.length, score: all.map((x) => guesses.get(x.id)), picked: -1, hung: from.name === 'quiz' || from.state.look === 'marquee' }, { over: true })
    } else if (from.name === 'quiz') play(item.id, { ...state, from: 'curtain' })
    else if (state.look === 'poster' && news) play(item.id, { ...state, from: 'poster' }, { over: true })
    else if (item.id === 'cover' && from.name === 'loading') {
      // the loader's own street, as it stands: the camera goes up from there
      play('cover', { ...state, from: 'street', lit: carried(from.clock), clock: from.clock, movers: from.state.crew, left: from.state })
    } else play(item.id, state, { dir: dir < 0 ? 1 : -1, words: `Floor ${n + 1}` })
    if (on.name === item.id) met.add(item.id)
    if (still) draw()
    keys()
    ;[...lamps.children].forEach((lamp, i) => {
      lamp.className = i < n ? 'past' : ''
      lamp.setAttribute('aria-current', String(i === n))
    })
    const place = `${n + 1}/${tracks.length}`
    if (on.name === 'quiz') {
      const { ask, round, of, picked } = on.state
      if (picked < 0) caption.textContent = [year, place, `Question ${round} of ${of}`, ask.ask, ...ask.options.map(({ text }, i) => `${'ABCD'[i]}: ${text}`)].join('. ')
      lines.replaceChildren(element('p', '', 'Guess first: the card and its notes come after your answer.'))
      shut()
      return
    }
    // the whole year is the same from every card
    if (!sheet.hidden && !(whole && movie?.of === data)) { done(); write() }
    const summary = [item.title, item.lead, item.caption].join(' · ')
    const rows = item.rows.map((row) => row.filter(Boolean).join(' · '))
    if (item.id === 'beat') data.monthly.forEach((minutes, month) => {
      if (minutes) rows.push(`${new Date(year, month, 1).toLocaleDateString('en-US', { month: 'long' })} · ${minutes.toLocaleString('en-US')} agent-minutes`)
    })
    const description = [data.sample ? 'Sample' : '', data.partial === true ? 'Partial' : '', year, place, summary, ...rows.slice(0, 6)].filter(Boolean).join('. ')
    if (caption.textContent !== description) caption.textContent = description
    const fun = facts.cards[item.id] ?? []
    const more = ['Agent time adds up active minutes for each agent, including helpers. Concurrent sessions count separately. Gaps between events count for up to five minutes.']
    if (item.id === 'prompt') more.push('Measured in characters where the local log supports it. Prompt text stays out of the recap.')
    if (item.id === 'genres') more.push('Agents call tools. The kind of tool says what the work was.')
    if (item.id === 'busiest') more.push('The day with the most agent time. Everyone in the picture worked on it; a helper is one run of a helper agent.')
    if (item.id === 'solo') more.push('The date marks the first day this session was active during the selected year.')
    if (item.id === 'beat') more.push('Peak hour adds up activity in that local clock hour across the year.')
    if (item.id === 'teams') more.push('Each team is a project with helpers or multiple agent types. Shared days have activity from at least two sessions.')
    if (item.id === 'credits' && data.totals.prompts) more.push(`Prompt lengths measured for ${data.prompts_measured.toLocaleString('en-US')} of ${data.totals.prompts.toLocaleString('en-US')} prompts.`)
    if (item.id === 'credits' && data.totals.commits != null) more.push('Commits count your non-merge commits in the year’s local agent projects, with duplicates counted once.')
    lines.replaceChildren(element('strong', '', summary), ...[...rows, ...fun, ...more, ...data.notes].map((text) => element('p', '', text)))
    notice.textContent = ''
  }
  // The keys under the screen, for what is on it: a guess has one an answer.
  function keys() {
    const asks = on.name === 'quiz' ? on.state : null, again = index + 1 === tracks.length, none = !tracks.length
    prev.disabled = none || !index
    answers.hidden = !asks
    toy.hidden = Boolean(asks)
    share.hidden = Boolean(asks)
    toy.disabled = share.disabled = save.disabled = next.disabled = none
    const words = asks ? (asks.picked < 0 ? 'Skip' : 'Next') : again ? 'Replay' : 'Next'
    rename(next, asks ? (asks.picked < 0 ? 'Skip the question' : 'See the card') : again ? 'Replay recap' : 'Next card')
    next.children[0].replaceChildren(lettering(words), lettering(again && !asks ? REPLAY : RIGHT))
    if (!asks) return
    if (answers.title !== asks.ask.ask) {
      rename(answers, asks.ask.ask)
      answers.replaceChildren(...asks.ask.options.map(({ text }, i) => {
        const el = button(`${'ABCD'[i]}: ${text}`, () => guess(i), '', lettering('ABCD'[i], 'bold'))
        el.setAttribute('style', `--c:${['#ff6fae', '#ffcf2e', '#4fd8f5', '#74ecb0'][i]}`)
        // its plate lights up in the picture while the key is pointed at
        for (const [event, near] of [['focus', i], ['pointerenter', i], ['blur', -1], ['pointerleave', -1]]) el.addEventListener(event, () => { on.state.near = near; if (still && !lift) draw() })
        return el
      }))
    }
    ;[...answers.children].forEach((el, i) => { el.disabled = asks.picked >= 0; el.className = asks.picked === i ? 'mine' : '' })
  }
  function guess(i) {
    const { state } = on
    if (on.name !== 'quiz' || state.picked >= 0 || i >= state.ask.options.length) return
    const right = i === state.ask.right
    Object.assign(state, { picked: i, at: on.clock })
    guesses.set(tracks[index].id, right)
    stir = ROUND
    caption.textContent = right ? `That is right: ${state.ask.answer}.` : `Not quite. It was ${state.ask.answer}.`
    keys()
    if (still) draw()
  }
  // The picture's parts by turns, for a reader without a pointer: those that have something to say come first, by their rank.
  function poke() {
    const { state } = on, says = (s) => (facts.tell(s.id).length ? 0 : 1), rank = (s) => Number(s.id.split('/')[1]) || 0
    if (skip()) return
    const parts = [...new Map(state.spots.filter((s) => !s.slide).map((s) => [s.id, s])).values()].sort((a, b) => says(a) - says(b) || rank(a) - rank(b))
    if (!parts.length || lift) return
    const s = parts[poked = (poked + 1) % parts.length]
    if (s.drag) {
      state.play.slid[s.id] = s.home ? { x: s.min[0] * 0.6, y: s.min[1] * 0.6 } : { x: slid(state, s.id).x + 90, y: 0 }
      state.play.used = true
    }
    if (!s.drag || !says(s)) press(state.play, s, Math.round(s.x + s.w / 2), Math.round(s.y + s.h / 2), clock())
    stir = 2
    if (!says(s)) caption.textContent = facts.tell(s.id).join('. ')
    if (still) draw()
  }
  // The lift's floors: a lamp a card, which also goes there. Between two years there are none, and the console keeps its
  // size: as many lamps run in their place, and the card's keys are dead.
  function floors() {
    const none = !tracks.length
    caption.hidden = notes.inert = none
    if (none) keys()
    const names = none ? Array(CARDS).fill('') : tracks.map((item) => item.title)
    if (lamps.children.length === names.length && [...lamps.children].every((lamp, i) => lamp.title === names[i])) return
    lamps.replaceChildren(...names.map((title, i) => {
      const digit = lettering(String(i + 1), 'tiny')
      const lamp = title ? button(`Card ${i + 1}: ${title}`, () => { if (i !== index) show(i) }, '', digit) : element('span')
      if (!title) {
        const face = element('i')
        face.append(digit)
        lamp.append(face)
        lamp.setAttribute('style', `--n:${i}`)
      }
      lamp.title = title
      return lamp
    }))
  }

  // ---- reading a year

  function load(target) {
    if (target < 2000 || target > currentYear) return
    clearTimeout(timer)
    const dir = Math.sign(year - target)
    year = target
    rename(yearLabel, String(year))
    yearLabel.replaceChildren(lettering(String(year), 'bold'))
    older.disabled = year <= 2000
    newer.disabled = year >= currentYear
    tracks = []
    data = facts = null
    afresh()
    notes.open = false
    shut()
    floors()
    caption.textContent = notice.textContent = ''
    play('loading', { crew: MOVERS }, { dir, words: String(year) })
    keys()
    const token = ++request
    busy = 0
    if (!dir) return read(token)
    // someone leafing through the years reads only the one they stop at
    status('', 'reading')
    timer = setTimeout(() => read(token), lift ? LIFT * 1000 : 300)
  }
  /** What the office has to say, to a screen reader and on the screen: over the cards in the strip, else in the street. */
  function status(text, kind = '', count = '') {
    message.hidden = !text
    message.className = tracks.length ? 'message compact' : 'message'
    lamps.className = !tracks.length && kind === 'reading' ? 'lamps run' : 'lamps'
    if (said.textContent !== text) said.textContent = text
    retry.hidden = kind !== 'error'
    resume.hidden = kind !== 'paused'
    if (tracks.length && text) {
      const reading = kind === 'reading'
      if (!strips) stripFor = 0
      strips = { words: reading ? 'Reading older activity…' : kind === 'error' ? 'The reading stopped.' : text, count: reading ? count : '', paused: !reading, crew: crewOf(data) }
      stripLeft = Infinity
      tape.className = 'tape on'
    } else if (strips) {
      // the rest of the year is in: it says so, and goes
      const full = !still && tracks.length > 0
      if (full) strips = { words: 'The whole year is in.', done: true, crew: crewOf(data) }
      else strips = null
      stripLeft = full ? 2.6 : 0
      if (!full) tape.className = 'tape'
    }
    if (!tracks.length && text) {
      const scene = { reading: 'loading', paused: 'loading', error: 'outage' }[kind] ?? 'closed'
      const state = {
        crew: MOVERS, year, paused: kind === 'paused',
        say: kind === 'reading' ? [text, 'Nothing leaves the building.', 'Unpacking the year, box by box…', 'Counting the late nights…', 'Warming up the neon…'] : text,
        who: scene === 'closed' ? { id: 'robot', name: 'Night watch' } : null,
      }
      if (on.name === scene) on.state = { ...on.state, ...state }
      else {
        const { name, clock } = on
        play(scene, { ...state, ...(name === 'loading' && { movers: MOVERS, clock, lit: carried(clock), left: on.state }) })
        // the power goes, or comes back
        if (!still && (scene === 'outage' || name === 'outage')) flash = 0.6
      }
    }
    makeRoom()
    if (still) draw()
  }
  // A year can arrive in stages. Leave the current card and its controls in place while checking for a newer result, with
  // one request at a time.
  async function read(token, polling = false) {
    if (token !== request || !modal.open) return
    if (!polling) status(tracks.length ? 'Reading older activity…' : `Reading ${year} on this computer…`, 'reading')
    try {
      const result = await fetchYear(year, polling)
      if (request !== token || !modal.open) return
      const selected = tracks[index]?.id
      const partial = result.partial === true
      const updated = partial && !result.totals ? [] : recapTracks(result, kit)
      data = result
      tracks = updated
      facts = tracks.length ? recapFacts(data, kit) : null
      floors()
      if (tracks.length) {
        const at = Math.max(0, tracks.findIndex((item) => item.id === selected))
        show(at, tracks[at].id !== selected)
      }
      const left = result.remaining ? result.remaining.toLocaleString('en-US') : ''
      const remaining = left && `${left} files left`
      if (partial && result.paused) status(remaining || 'More activity to read', 'paused')
      else if (partial) {
        status(`Reading older activity…${remaining && ` ${remaining}`}`, 'reading', left && `${left} left`)
        timer = setTimeout(() => read(token, true), 5000)
      } else status(tracks.length ? '' : `No local agent activity found for ${year}. Try another year.`)
    } catch (error) {
      if (request !== token || !modal.open) return
      // the office reads two years at most: the one before this has to stop first
      if (error?.busy && busy++ < BUSY) { timer = setTimeout(() => read(token, polling), 1000); return }
      status(`Could not read ${year} from the local office.`, 'error')
    }
  }

  // ---- sharing

  function offer() {
    if (!tracks.length || on.name === 'quiz') return
    skip()
    bare = !data.sample
    // the last card looks back on the year: that is what it shares first
    whole = tracks[index].id === 'credits'
    done()
    write()
    sheet.hidden = false
    share.setAttribute('aria-expanded', 'true')
    ;[...ways.children].find((el) => !el.hidden)?.focus?.()
  }
  function shut() {
    if (sheet.hidden) return
    sheet.hidden = true
    take++
    share.setAttribute('aria-expanded', 'false')
    share.focus?.()
  }
  // whether this browser films at all, as far as is known
  const films = () => saves && camera !== null && Boolean(window.VideoEncoder)
  /** The film of the year that is on, its names as the reader wants them; it is cut again only when one of those changes. */
  function yearly() {
    if (movie?.of !== data || movie.bare !== bare) movie = { of: data, bare, reel: null, ...yearFilm(open()?.data ?? data, kit, { over: Boolean(data.sample) || year < currentYear }) }
    return movie
  }
  /** Puts the card that is on into the sheet, or the whole year. */
  function write() {
    const item = score(tracks[index]), words = whole ? postOfYear(data, tracks) : postOf(item, data, facts), names = whole ? yearly().named : NAMED.has(item.id)
    parts.forEach((el, i) => el.setAttribute('aria-pressed', String(whole === Boolean(i))))
    whole && films() ? enlarged(proof, yearly().at(YEAR.title), 3) : shared(proof, 3)
    rename(keep, whole ? 'Save the video of the year' : 'Save the video of this card')
    rename(save, whole ? 'Save PNG of the year' : 'Save PNG of this card')
    post.textContent = words
    for (const [i, to] of Object.values(POSTS).entries()) posts[i].href = to(words)
    named.hidden = !names
    if (names) {
      rename(named, bare ? 'Show project names' : 'Hide project names')
      named.setAttribute('aria-pressed', String(bare))
      named.children[0].replaceChildren(lettering(bare ? TICKED : OPEN), lettering('Hide names'))
    }
    save.hidden = !saves
    rolled = 0
    rollOf = still ? null : !whole ? scene() : films() ? (t) => yearly().at(t) : null
    shoot()
  }
  // the ways out there are: with the film while there is one or it is being made, else with the picture
  function waysOut() {
    const rolls = shooting || reel
    keep.hidden = !rolls
    copies.hidden = Boolean(rolls) || !saves || !window.ClipboardItem || !navigator.clipboard?.write
    pass.hidden = !saves || !sends(rolls ? FILM.type : 'image/png')
    keep.disabled = pass.disabled = shooting
    for (const el of posts) el.setAttribute('aria-disabled', String(shooting))
  }
  // said a fifth at a time: a screen reader hears each of them
  const filmed = (k) => { const words = `Filming… ${Math.floor(k * 5) * 20}%`; if (told.textContent !== words) done(words) }
  /** Films what is in the sheet, ahead of the key that sends it: a browser lets a page save and share only as a key goes down. */
  async function shoot() {
    const mine = ++take, stopped = () => mine !== take || !modal.open, all = whole ? yearly() : null
    // a year's film takes a while: the one there is stays good
    reel = all?.reel ?? null
    shooting = !reel && films()
    waysOut()
    if (!shooting) return
    const big = document.createElement('canvas'), width = PICTURE.w * FILM.scale, height = PICTURE.h * FILM.scale
    try {
      camera ??= await filming(width, height)
      if (stopped()) return
      if (camera) {
        const sound = all && await scoreOf(), at = all ? (t) => all.at(t ?? YEAR.title) : scene()
        if (stopped()) return
        const made = await film(camera, (n) => enlarged(big, at(n ? n / FILM.fps : null), FILM.scale), { ...(all && { seconds: all.seconds, sound }), stopped, onProgress: (k) => { if (!stopped()) filmed(k) } })
        if (stopped()) return
        reel = made
        if (all) all.reel = made
      }
    } catch { if (!stopped()) camera = null } finally {
      big.width = big.height = 0
      // without a camera the year goes out as a picture after all
      if (!stopped()) { shooting = false; waysOut(); done(); if (all && !camera) write() }
    }
  }
  /** The card that is on as a film shows it: its picture at a second, or whole (null). */
  function scene() {
    const item = tracks[index], art = new Sheet(), whole = SCENES[item.id].done, crew = crewOf(data)
    const state = { ...cardState(index, open()), play: { ...untouched(), at: null }, spots: [], still: false }
    return (t) => { frame(art, item.id, t ?? whole, state); return framed(art, crew) }
  }
  /** Plays it in the sheet. */
  function roll(dt) {
    rolled = (rolled + dt) % (whole ? YEAR : FILM).seconds
    if (rollOf) enlarged(proof, rollOf(rolled), 3)
  }
  // whether this browser hands pictures to other apps
  const sends = (type) => { try { return Boolean(navigator.canShare?.({ files: [new File([], `card.${type.slice(6)}`, { type })] })) } catch { return false } }
  const fileName = (type = 'png') => `agent-recap-${year}${whole ? '' : `-${tracks[index].id}`}${data.partial === true ? '-partial' : ''}.${type}`
  // the year as it is shown outside: its projects numbered, unless the reader said otherwise
  const open = () => { if (!bare) return undefined; const blank = unnamed(data); return { data: blank, tracks: recapTracks(blank, kit), facts: recapFacts(blank, kit) } }
  // The card as it stands, or as it ends if it is still being told, in the office's frame; `k` pixels to one of the art's.
  // A whole year is its last card, which counts it all.
  function shared(to, k = EXPORT) {
    const n = whole ? tracks.length - 1 : index, item = tracks[n], art = new Sheet(), at = on.name === item.id ? clock() : 0
    frame(art, item.id, Math.max(SCENES[item.id].done, at), { ...cardState(n, open()), still: true })
    return enlarged(to, framed(art, crewOf(data)), k)
  }
  const plain = document.createElement('canvas')
  plain.width = PICTURE.w
  plain.height = PICTURE.h
  function enlarged(to, sheet, k) {
    copy(plain, sheet)
    const c = to.getContext('2d')
    if (to.width !== PICTURE.w * k) { to.width = PICTURE.w * k; to.height = PICTURE.h * k }
    c.imageSmoothingEnabled = false
    c.drawImage(plain, 0, 0, to.width, to.height)
    return to
  }
  const blobOf = async () => {
    const big = shared(document.createElement('canvas'))
    try { return await new Promise((ok, no) => big.toBlob((blob) => (blob ? ok(blob) : no(new Error('No picture'))), 'image/png')) } finally { big.width = big.height = 0 }
  }
  // the picture is promised to the clipboard within the click itself: Safari takes it no later
  async function copyPicture() {
    try { await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blobOf() })]); return true } catch { return false }
  }
  function saveFilm() {
    const link = element('a'), url = URL.createObjectURL(reel)
    link.download = fileName('mp4')
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    return true
  }
  // A site's own form takes words but no film nor picture: the film is saved first, for the reader to add, or the picture
  // copied, for them to paste.
  let going = ''
  async function start(e, link, where) {
    if (shooting) { e.preventDefault(); return }
    if (reel) { saveFilm(); done(`Video saved: add it to your post on ${where}.`); return }
    if (going === 'out' || copies.hidden) return
    e.preventDefault()
    if (going) return
    going = 'copying'
    const ok = await copyPicture()
    ok ? done(`Picture copied: paste it into your post on ${where}.`) : done('Save the picture, then add it to your post.', true)
    going = 'out'
    try { link.click() } finally { going = '' }
  }
  async function hand() {
    try {
      const file = reel ? new File([reel], fileName('mp4'), { type: FILM.type }) : new File([await blobOf()], fileName(), { type: 'image/png' })
      await navigator.share({ files: [file], text: post.textContent })
    } catch (error) {
      if (error?.name !== 'AbortError') done('Could not share it from here. Save it instead.', true)
    }
  }
  function download() {
    let big
    try {
      big = shared(document.createElement('canvas'))
      const link = element('a')
      link.download = fileName()
      link.href = big.toDataURL('image/png')
      link.click()
      done('Saved to your downloads.')
    } catch {
      done('Could not save here. Try the local dashboard in a browser.', true)
    } finally {
      if (big) { big.width = 0; big.height = 0 }
    }
  }

  // A newly disabled year or previous-card button can send focus back to the document. Keep dashboard shortcuts out until
  // the dialog closes.
  function navigate(e) {
    if (!modal.open) return
    e.stopPropagation()
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape') { e.preventDefault(); sheet.hidden ? modal.close() : shut(); return }
    if (on.name === 'quiz') {
      const at = 'abcd1234'.indexOf(e.key.toLowerCase())
      if (e.key.length === 1 && at >= 0) { e.preventDefault(); guess(at % 4); return }
    }
    // Enter and the space bar are the hand's key; one of the console's that has the focus is pressed instead
    if ((e.key === ' ' || e.key === 'Enter') && tracks.length && !e.target?.closest?.('button,a,summary')) {
      e.preventDefault()
      if (!toy.hidden) toy.click()
      return
    }
    if (e.key === 'ArrowRight') { e.preventDefault(); if (tracks.length) forth() }
    const jump = { ArrowLeft: index - 1, Home: 0, End: tracks.length - 1 }
    if (Object.hasOwn(jump, e.key)) { e.preventDefault(); if (jump[e.key] !== index) show(jump[e.key]) }
  }
  // on, by a key or a swipe: as the key on the right does, but the last card is the end
  function forth() { if (on.name === 'quiz' || clock() < -LEAVE || index + 1 < tracks.length) onward() }
  // Where a pointer is on the picture, in the art's own pixels, and what it is over.
  const place = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H] }
  function near(e) {
    const { play, spots } = on.state
    play.at = place(e)
    const s = lift ? null : spotAt(spots, ...play.at)
    play.over = s?.id ?? null
    canvas.style.cursor = !s || s.slide ? '' : !s.drag ? 'pointer' : play.held ? 'grabbing' : 'grab'
    return s
  }
  let down = null
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button) return
    const s = near(e), { play } = on.state
    down = { id: e.pointerId, x: e.clientX, y: e.clientY, s, scene: on, from: s ? slid(on.state, s.id) : null }
    if (s?.drag) { play.held = s.id; canvas.style.cursor = 'grabbing' }
    canvas.setPointerCapture(e.pointerId)
  })
  canvas.addEventListener('pointermove', (e) => {
    near(e)
    if (still && on.state.spots.some((s) => s.slide)) draw()
    if (down?.id !== e.pointerId || down.scene !== on || !down.s?.drag) return
    const { s, from } = down, k = W / canvas.getBoundingClientRect().width
    on.state.play.used = true
    on.state.play.slid[s.id] = { x: clamp(from.x + (e.clientX - down.x) * k, s.min[0], s.max[0]), y: clamp(from.y + (e.clientY - down.y) * k, s.min[1], s.max[1]) }
    if (still) draw()
  })
  const letGo = () => { on.state.play.held = null; down = null }
  canvas.addEventListener('pointercancel', letGo)
  canvas.addEventListener('pointerleave', () => { if (!down) on.state.play.at = on.state.play.over = null })
  canvas.addEventListener('pointerup', (e) => {
    if (down?.id !== e.pointerId) return
    const { s, x, y, scene } = down, dx = e.clientX - x, dy = e.clientY - y
    letGo()
    if (Math.hypot(dx, dy) < 7) { if (scene === on && !(tracks.length && skip()) && s) touch(s, ...place(e)) } else if (!s?.drag && !s?.slide && Math.abs(dx) > Math.max(40, Math.abs(dy))) { if (dx > 0) show(index - 1); else if (tracks.length) forth() }
    // a finger leaves nothing behind it, but on what it was reading
    if (e.pointerType === 'touch' && !s?.slide) on.state.play.at = on.state.play.over = null
    if (still) draw()
  })
  function touch(s, x, y) {
    if (s.id.startsWith('option/')) { guess(Number(s.id.slice(7))); return }
    press(on.state.play, s, Math.round(x), Math.round(y), clock())
    stir = 2
    const words = facts.tell(s.id)
    if (words.length) caption.textContent = words.join('. ')
  }
  modal.addEventListener('close', () => {
    request++
    clearTimeout(timer)
    cancelAnimationFrame(loop)
    loop = 0
    small.width = small.height = 0
    canvas.width = canvas.height = 0
    proof.width = proof.height = 0
    tape.width = tape.height = 0
    window.removeEventListener('resize', fit)
    document.removeEventListener('keydown', navigate, true)
    document.removeEventListener('visibilitychange', syncLoop)
    modal.remove()
  }, { once: true })
  notes.addEventListener('toggle', () => { if (notes.open) lines.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' }) })
  document.body.append(modal)
  modal.showModal()
  document.addEventListener('keydown', navigate, true)
  document.addEventListener('visibilitychange', syncLoop)
  window.addEventListener('resize', fit)
  load(year)
  fit()
  warm().then(() => { ready = true; if (modal.open && still) draw() })
  syncLoop()
}
