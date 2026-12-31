// What the build bakes for the front page (build.mjs writes them): the app's own festive sprites one by one, for its New
// Year dress (newyear.js), and the 2.0 paper's two little films.
import { crc32, deflateSync } from 'node:zlib'
import { SPRITES, defsMarkup, figure, use } from '../plugin/lib/svg-kit.mjs'
import '../plugin/lib/svg-festive.mjs'
import { Sheet, mix } from '../plugin/lib/recap-stage.mjs'
import { DUSK, INKS, S, act, person } from '../plugin/lib/recap-set.mjs'
import * as art from './art.js'

/** A sheet as PNG bytes. */
export const png = ({ w, h, px }) => {
  const rows = Buffer.alloc(h * (w * 4 + 1)), bytes = Buffer.from(px.buffer, px.byteOffset, w * h * 4)
  for (let y = 0; y < h; y++) bytes.copy(rows, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 6], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

let n = 0
const ctx = (animate) => ({ id: `ny${n++}-`, defs: new Map(), animate, theme: 'nye', surface: 'browser', night: true, caps: {} })
const wrap = (c, w, h, body, box = `0 0 ${w} ${h}`) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 2}" height="${h * 2}" viewBox="${box}" shape-rendering="crispEdges" aria-hidden="true"><defs>${defsMarkup(c)}</defs>${body}</svg>`

function prop(name, w, h) { const c = ctx(true), body = use(c, name); return wrap(c, w, h, body) }
// one of the crew standing on the roof, in its party hat
function guest([agent, pose], i) {
  const c = ctx(true), body = figure(c, agent, { legs: true, ...pose, blinkAt: -1.3 * i })
  return wrap(c, 33, 25, body + use(c, 'ft-hat-party', 3, -7), '-4 -9 33 25')
}
const CREW = [['claude', { arms: ['out', 'high'] }], ['codex', { look: [0, -1] }], ['gemini', { arms: ['raise', 'raise'] }], ['cursor', { look: [0, -1] }], ['kimi', { arms: ['high', 'out'] }], ['grok', { arms: ['raise', 'raise'] }]]
// the string of lights as two background tiles: one bulb in two lit, then the others
function garland(turn) {
  const inks = ['#ffce62', '#cfa3ff', '#fff1a4', '#89eeec', '#ff8c9f'], dim = ['#8c6a35', '#6d5688', '#8c8358', '#48807f', '#8c4c57'], at = [[2, 1], [8, 2], [14, 3], [20, 2], [26, 1]]
  const wire = [[0, 0, 6], [6, 1, 5], [11, 2, 8], [19, 1, 5], [24, 0, 6]]
  return art.uri(art.svg(60, 7, art.rects([0, 30].flatMap((o) => [...wire.map(([x, y, w]) => [x + o, y, w, 1, '#a67c48']),
    ...at.flatMap(([x, y], i) => { const lit = (i + o / 30 + turn) % 2 === 0; return [...(lit ? [[x + o - 1, y - 1, 4, 4, `${inks[i]}/.28`]] : []), [x + o, y, 2, 2, lit ? inks[i] : dim[i]]] })]))))
}
/** All of it, as newyear.js fetches it. */
export const newYearArt = () => ({
  crew: CREW.map(guest), snowman: prop('ft-snowman', 27, 32), pine: prop('ft-pine', 30, 42),
  hat: art.uri(wrap(ctx(false), 9, 8, SPRITES['ft-hat-party']())), garland: [garland(0), garland(1)],
})

// ---- the 2.0 news: two little films of 80 x 40 art pixels, their frames one under the other (floors.css plays them)
const WIDE = 80, HIGH = 40, FLOOR = 34
function hall(g, color, paper) {
  g.rect(0, 0, WIDE, HIGH, mix(color, '#141026', 0.62))
  g.tile(S[paper], 0, 0, WIDE, FLOOR, { a: 0.5 })
  g.rect(0, FLOOR - 3, WIDE, 3, mix(color, '#0c0812', 0.75))
  g.rect(0, FLOOR, WIDE, 1, INKS.stoneHi); g.rect(0, FLOOR + 1, WIDE, 4, INKS.stone); g.rect(0, FLOOR + 5, WIDE, 1, INKS.stoneLo)
}
const POINTER = ['#', '##', '#o#', '#oo#', '#ooo#', '#oooo#', '#ooooo#', '#oooo##', '#o##o#', '##..#o#', '.....##']
const bits = (g, rows, x, y, inks) => rows.forEach((row, j) => [...row].forEach((c, i) => { if (inks[c]) g.rect(x + i, y + j, 1, 1, inks[c]) }))
// a hand goes up, the desk is clicked, the chat opens
function hand(g, f) {
  const t = f / 8, open = f >= 18, click = f >= 15 && f < 18
  hall(g, '#d77757', 'rm-damask')
  g.put2(S['rm-chair'], 2, -2)
  person(g, 'claude', 24, 10, open ? { arms: ['out', 'out'], eyes: [2, 0] } : act.wave(t))
  for (const part of ['rm-mcoding', 'rm-desk', 'rm-kb', 'lv-succ']) g.put2(S[part], 2, -2)
  if (!open) {
    const y = f % 8 < 4 ? 2 : 3
    g.rect(55, y, 13, 14, '#0c0812'); g.rect(54, y + 1, 15, 12, '#0c0812'); g.rect(55, y + 1, 13, 12, '#fff8ea'); g.rect(52, y + 9, 3, 3, '#0c0812'); g.rect(53, y + 9, 3, 2, '#fff8ea')
    g.say('?', 59, y + 3, { face: 'bold', c: '#d8432f' })
  }
  if (open) {
    const h = Math.min(26, 8 + (f - 18) * 9), lines = [[3, 16, '#5b4b9a'], [10, 14, '#d77757'], [3, 11, '#5b4b9a']]
    g.rect(51, 3, 28, h + 2, '#0c0812'); g.rect(52, 4, 26, h, '#f4f1fb'); g.rect(52, 4, 26, 4, '#d77757')
    lines.forEach(([x, w, c], i) => { if (f > 21 + i * 3) g.rect(52 + x, 11 + i * 6, w, 3, c) })
  }
  if (f >= 7) {
    const k = Math.min(1, (f - 7) / 7), x = Math.round(76 - 34 * k), y = Math.round(36 - 16 * k) + (click ? 1 : 0)
    if (click) for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2, r = 3 + (f - 15) * 3; g.rect(Math.round(x + Math.cos(a) * r), Math.round(y + Math.sin(a) * r), 1, 1, '#fff8dc') }
    bits(g, POINTER, x, y, { '#': '#0c0812', o: '#ffffff' })
  }
}
// the robot in the menu bar, its hand up, and the word it left
const ROBOT = [[7, 0, 3, 2], [8, 2, 1, 1], [3, 3, 10, 1], [2, 4, 12, 1], [2, 5, 3, 2], [7, 5, 2, 2], [11, 5, 3, 2], [2, 7, 12, 1], [3, 8, 10, 1], [6, 9, 4, 1], [4, 10, 8, 4], [1, 10, 3, 2], [1, 12, 2, 2], [4, 14, 3, 1], [9, 14, 3, 1], [3, 15, 4, 1], [9, 15, 4, 1]]
const WAVE = [[[12, 10, 6, 2], [16, 7, 2, 3], [15, 4, 4, 3]], [[12, 10, 6, 2], [17, 7, 2, 3], [17, 4, 4, 3]]]
function robot(g, f) {
  g.sky(DUSK, 0, HIGH + 14)
  g.rect(0, 0, WIDE, 20, '#171326'); g.rect(0, 20, WIDE, 1, '#0b0913')
  g.rect(2, 1, 33, 18, '#5b4b9a')
  for (const [x, y, w, h] of [...ROBOT, ...WAVE[Math.floor(f / 4) % 2]]) g.rect(4 + x, 2 + y, w, h, '#f4f1fb')
  g.say('1', 27, 6, { face: 'bold', c: '#f4f1fb' })
  g.say('23:59', WIDE - 4, 7, { align: 'right', c: '#cbbfe0' })
  const down = Math.min(0, f - 6) * 3
  g.inside(0, 21, WIDE, 19, () => { g.rect(3, 24 + down, 74, 13, '#0c0812'); g.rect(4, 25 + down, 72, 11, '#f4f1fb'); g.say('Your turn!', WIDE / 2, 27 + down, { align: 'center', c: '#2a1f45' }) })
}
/** Both strips; the recap's sprites must be dressed first. */
export const newsStrips = () => Object.fromEntries([['hand', hand, 36], ['robot', robot, 32]].map(([name, draw, frames]) => {
  const strip = new Sheet(WIDE, HIGH * frames)
  for (let f = 0; f < frames; f++) { const one = new Sheet(WIDE, HIGH); draw(one, f); strip.put2(one, 0, f * HIGH) }
  return [name, strip]
}))
