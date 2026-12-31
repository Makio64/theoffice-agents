#!/usr/bin/env node
// The recap's film for a post: the year's title lit in the building's windows, six of the recap's own cards on its sample
// year, and the roof at midnight. Painted frame by frame without a browser, cut on the score's beats (promo/audio/music.mp3,
// 120 bpm) and encoded by ffmpeg as a 4:5 H.264 MP4 for X and LinkedIn.
//   node promo/recap.mjs                     → promo/out/video/recap-2026.mp4
//   node promo/recap.mjs --stills 0.5,2,12   → a picture of each second instead
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { CAST } from '../plugin/lib/cast.mjs'
import { DEPARTMENT_WORK } from '../plugin/lib/model.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { recapFacts } from '../plugin/lib/recap-facts.mjs'
import { lookOf } from '../plugin/lib/recap-poster.mjs'
import { SCENES, frame, ride } from '../plugin/lib/recap-scenes.mjs'
import { NIGHT, act, burst, buzz, dress, falling, inside, lightWindow, person, roofSign, shopfront, skyline, stars, street, tower } from '../plugin/lib/recap-set.mjs'
import { PICTURE, framed } from '../plugin/lib/recap-share.mjs'
import { Sheet, W, clamp, ease, mix, rnd, span } from '../plugin/lib/recap-stage.mjs'
import { rolling, wear } from '../plugin/lib/recap-titles.mjs'
import { recapTracks } from '../plugin/lib/recap-tracks.mjs'
import { untouched } from '../plugin/lib/recap-touch.mjs'
import { FACES, maskOf } from '../plugin/lib/recap-type.mjs'
import { VIDEO, mixTrack } from './export.mjs'

const FPS = 60, SCALE = 4, BEAT = 0.5
// the cards, how many beats each has, and how much faster than in the app they are told
const CUT = [['cover', 6], ['agents', 6], ['genres', 5], ['prompt', 6], ['beat', 5], ['type', 6]], OPENING = 8, TEMPO = 1.3
const CARDS = CUT.reduce((sum, [, beats]) => sum + beats, 0) * BEAT, ROOF = OPENING * BEAT + CARDS, LENGTH = ROOF + 4.5

dress(recapAtlas())
const data = sampleRecap(2026), kit = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK }
const tracks = recapTracks(data, kit), facts = recapFacts(data, kit), crew = data.agents.map((a) => a.agent), GUESTS = ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']
const PARTY = ['#ff5fa8', '#ffd36b', '#7fd6e8', '#66e3b2', '#d287f4']

// ---- the opening: a wall of windows, some of which spell

const LINES = ['DISCOVER', 'YOUR YEAR', 'IN RECAP'].map((line) => maskOf('text', line, 1)), CW = 4, CH = 6, COLS = W / CW, ROWS = 32
const LIT = new Map()
LINES.forEach((m, l) => {
  const left = Math.round((COLS - m.w) / 2)
  for (let y = 0; y < FACES.text.cap; y++) for (let x = 0; x < m.w; x++) if (m.on[(y + m.top) * m.w + x]) LIT.set(`${left + x},${4 + l * 9 + y}`, { l, x })
})
function hat(g, x, y, flip = false) {
  for (const [c, rows] of [['#ffce62', [[5, 0, 1], [4, 1, 3], [4, 4, 3], [3, 6, 5]]], ['#d287f4', [[5, 2, 1], [4, 3, 3], [3, 5, 5], [2, 7, 7]]]]) for (const [rx, ry, w] of rows) g.rect(flip ? x + 25 - 3 - rx - w : x + 3 + rx, y - 7 + ry, w, 1, c)
}
function guest(g, id, x, y, pose, flip = false) { person(g, id, x, y, pose, { flip, ground: true }); hat(g, x, y + (pose.dy ?? 0) + (pose.sink ?? 0), flip) }
function opening(g, t) {
  g.fill('#141848')
  const out = span(t, 3.2, 3.5) * (ROWS + 1)
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const px = x * CW, py = y * CH + 1, word = LIT.get(`${x},${y}`)
    g.rect(px, py, 3, 4, '#1d2362'); g.rect(px, py, 3, 1, '#262d78')
    if (y < out) continue
    const at = word && 0.15 + word.l * 0.32 + word.x * 0.007 + rnd(x, y) * 0.16
    if (word && t >= at) {
      // a wave of color goes through the words on every beat once they are all there
      const wave = t > 1.5 ? clamp(1 - Math.abs(((t - 1.5) / BEAT % 2) * 40 - word.x - word.l * 6) / 7) : 0, fresh = clamp(1 - (t - at) * 5)
      const c = mix(mix('#ffd36b', PARTY[Math.floor((t - 1.5) / BEAT / 2) % 5] ?? '#fff', wave * 0.85), '#ffffff', fresh * 0.8)
      g.rect(px - 1, py - 1, 5, 6, c, 0.16, 1); g.rect(px, py, 3, 4, c); g.rect(px, py, 3, 1, mix(c, '#ffffff', 0.55))
    } else if (!word && rnd(x * 7 + y * 131, Math.floor(t * 7 + rnd(x, y) * 7)) < 0.2 * clamp(1.3 - t) + 0.012) g.rect(px, py, 3, 4, rnd(x, y) < 0.5 ? '#c98f3f' : '#5f74d8', 0.85)
  }
  g.rect(0, 193, W, 1, '#6a5a4a'); g.rect(0, 194, W, 6, '#3a2c26')
  shopfront(g, 250); street(g, 250, t)
  const spots = [14, 52, 92, 130, 168, 206]
  GUESTS.forEach((id, i) => {
    const come = ease.out(span(t, i * 0.09, 0.7 + i * 0.09)), from = i < 3 ? -40 : W + 40, x = Math.round(from + (spots[i] - from) * come), gone = t > 3.2
    guest(g, id, x, 241, come < 1 ? act.walk(t, i, 10) : gone ? { eyes: [0, -1], arms: ['out', 'out'] } : act.dance(t * 2 / 1.9, i * 5 + 1), i >= 3)
  })
  if (out) g.rect(0, 0, W, 300, '#050818', 0.45 * span(t, 3.2, 3.5))
}

// ---- the roof at midnight

const DIGITS = { 0: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], 2: ['####.', '....#', '....#', '.###.', '#....', '#....', '#####'], 6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '....#', '...#.', '..#..', '..#..', '..#..'] }
function bulbs(g, digit, x, y, t, on = 1) {
  const rows = DIGITS[digit], C = 9, at = (i, j) => rows[j]?.[i] === '#', cells = rows.flatMap((row, j) => [...row].flatMap((c, i) => (c === '#' ? [[i, j]] : [])))
  for (const [i, j] of cells) g.rect(x + i * C - 1, y + j * C - 1, C + 5, C + 5, '#140b1f')
  for (const [i, j] of cells) {
    const X = x + i * C, Y = y + j * C
    g.rect(X, Y, C, C, '#6a3588'); g.rect(X, Y, C, 2, '#7d44a0')
    if (!at(i, j - 1)) g.rect(X, Y, C, 1, '#ffe59a'); if (!at(i - 1, j)) g.rect(X, Y, 1, C, '#f2bd55')
    if (!at(i, j + 1)) g.rect(X, Y + C - 1, C, 1, '#a86a2c'); if (!at(i + 1, j)) g.rect(X + C - 1, Y, 1, C, '#a86a2c')
  }
  for (const [i, j] of cells) {
    const X = x + i * C + 3, Y = y + j * C + 3, lit = on * ((i + j + Math.floor(t / 0.25)) % 2 ? 1 : 0.62)
    g.rect(X - 2, Y - 1, 7, 5, '#ffb84a', 0.34 * lit, 1); g.rect(X - 1, Y - 2, 5, 7, '#ffb84a', 0.34 * lit, 1)
    g.rect(X, Y, 3, 3, mix('#7a4c2a', '#ffe27a', lit)); g.rect(X + 1, Y + 1, 1, 1, mix('#c98a45', '#fffdf0', lit))
  }
}
const TURN = 1 // the second the year turns
const ROCKETS = [[1, 44, 40, 0], [1.05, 196, 36, 1], [1.5, 120, 40, 2], [1.75, 18, 140, 3], [2, 222, 136, 4], [2.25, 28, 34, 1], [2.5, 214, 40, 0], [2.75, 30, 150, 2], [3, 212, 156, 3], [3.25, 16, 44, 4], [3.25, 226, 48, 1], [3.5, 34, 138, 0], [3.6, 208, 142, 2], [4, 20, 60, 3], [4, 220, 60, 4]]
function roof(g, t) {
  g.sky(NIGHT, 0, 300); stars(g, t, { n: 70, h: 180 }); skyline(g, 236, t)
  for (const [at, x, y, c] of ROCKETS) burst(g, x, y, (t - at) / 1.3, [PARTY[c], PARTY[(c + 1) % 5], '#ffffff'], { r: 42, seed: at * 20 + x, rays: 22 })
  const y = 216
  tower(g, y, 4)
  // the building's windows come on from the middle as the year turns, each in one of the party's colors, and swap on the beat
  for (let f = 0; f < 4; f++) for (let i = 0; i < 8; i++) {
    const on = t - TURN - Math.abs(i - 3.5) * 0.05 - f * 0.08
    if (on > 0) lightWindow(g, i, y + 11 + f * 22, PARTY[(i + f * 2 + Math.floor(Math.max(0, t - TURN) / BEAT)) % 5], { k: clamp(on * 6), who: inside(i, f) < 6 ? GUESTS[inside(i, f)] : null, bob: t })
  }
  ;[0, 1, 2].forEach((n) => bulbs(g, [2, 0, 2][n], 22 + n * 51, 62 - Math.round(3 * Math.max(0, Math.sin(clamp((t - TURN - 0.05 * n) * 3) * Math.PI))), t))
  // the last one goes round: 6 falls off, 7 drops in
  const go = t - TURN
  if (go < 0) bulbs(g, 6, 175, 62, t)
  else { if (go < 0.6) bulbs(g, 6, 175, Math.round(62 + 900 * go * go), t, 0.3); if (go > 0.1) bulbs(g, 7, 175, Math.round(62 - 130 * (1 - ease.bounce(span(go, 0.1, 0.5)))), t) }
  roofSign(g, 60, 150, t, { on: (i) => buzz(span(t, 0.1 + i * 0.05, 0.45 + i * 0.05), i), posts: 40 })
  const spots = [30, 58, 86, 130, 158, 186]
  GUESTS.forEach((id, i) => guest(g, id, spots[i], y - 15, go > 0 ? act.cheer(t * 2 / 1.9, i * 3) : { eyes: [i < 3 ? 2 : -2, -1], arms: ['out', 'out'] }, i >= 3))
  if (go > 0) falling(g, go, { n: 60, colors: PARTY, speed: 46, size: 2, seed: 8, flutter: true, a: clamp(go * 4) })
  wear('neon')
  if (t > 1.95) rolling(g, 'YOUR TURN', 120, 22, t - 1.95, { size: 2 })
}

// ---- the cut

const state = (index) => ({ data, tracks, facts, crew, index, track: tracks[index], year: data.year, look: lookOf(tracks[index].id, facts), marks: `SAMPLE · ${data.year}`, play: { ...untouched(), at: null }, spots: [], still: false })
const SHOTS = [{ at: 0, paint: opening }]
{
  let at = OPENING * BEAT
  for (const [id, beats] of CUT) {
    const index = tracks.findIndex((track) => track.id === id), s = state(index)
    SHOTS.push({ at, words: `Floor ${index + 1}`, paint: (g, t) => frame(g, id, Math.max(0, t) * TEMPO, s) })
    at += beats * BEAT
  }
  SHOTS.push({ at, words: 'Roof', paint: roof })
}
const LIFT = 0.44, one = new Sheet(), two = new Sheet(), art = new Sheet()
/** The film's picture at second `t`, in the office's window frame. */
export function pictureAt(t) {
  const next = SHOTS.find((s) => s.at > t - LIFT / 2 && s.at < t + LIFT / 2), now = SHOTS.findLast((s) => s.at <= t)
  if (next) {
    const before = SHOTS[SHOTS.indexOf(next) - 1]
    if (before) { before.paint(one, t - before.at); next.paint(two, t - next.at); ride(art, (t - next.at + LIFT / 2) / LIFT, one, two, -1, next.words); return framed(art, crew) }
  }
  now.paint(art, t - now.at)
  return framed(art, crew)
}
const cards = SHOTS.slice(1).map((s) => s.at), turn = ROOF + TURN
const SOUND = [
  // the score's four quiet seconds and the breath before its drop, then the groove, a bar's splice to land on its last hit
  { name: 'music', t: 0, from: 8, dur: 12, bus: 'music', gain: -3, fadeIn: 0.05 }, { name: 'music', t: 12, from: 12 + 28.25 - (ROOF + 3.25), dur: 20, bus: 'music', gain: -3, fadeIn: 0.01 },
  ...[0.15, 0.47, 0.79].map((t) => ({ name: 'pop', t, gain: -12 })), { name: 'thud', t: 3.2, gain: -6 },
  ...cards.map((t) => ({ name: 'pop', t: t - 0.02, gain: -14 })), { name: 'sparkle', t: turn, gain: -6 }, { name: 'thud', t: turn, gain: -8 }, { name: 'sparkle', t: turn + 2, gain: -10 },
]

const flag = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined }
const bytes = (g) => Buffer.from(g.px.buffer, g.px.byteOffset, g.w * g.h * 4), size = `${PICTURE.w}x${PICTURE.h}`, big = `scale=${PICTURE.w * SCALE}:${PICTURE.h * SCALE}:flags=neighbor:out_color_matrix=bt709:out_range=tv`
fs.mkdirSync(VIDEO, { recursive: true })
async function encode(frames, args) {
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size, '-r', String(FPS), '-i', '-', ...args], { stdio: ['pipe', 'inherit', 'inherit'] }), exited = once(ff, 'exit')
  for (const t of frames) if (!ff.stdin.write(Buffer.from(bytes(pictureAt(t))))) await once(ff.stdin, 'drain')
  ff.stdin.end()
  const [code] = await exited
  if (code !== 0) throw new Error(`ffmpeg failed (${code})`)
}
if (flag('stills')) {
  const times = flag('stills').split(',').map(Number), across = Math.min(times.length, 6), out = path.resolve(flag('out') ?? path.join(VIDEO, 'recap-stills.png'))
  await encode(times, ['-vf', `scale=${PICTURE.w * 1.25}:-1:flags=neighbor,tile=${across}x${Math.ceil(times.length / across)}`, '-frames:v', '1', out])
  console.log(out)
} else {
  const out = path.resolve(flag('out') ?? path.join(VIDEO, `recap-${data.year}.mp4`)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-recap-'))
  try {
    // the first frame is the whole title: some feeds show it before the film plays
    const frames = Array.from({ length: Math.round(LENGTH * FPS) }, (_, f) => (f ? f / FPS : 1.5))
    await encode(frames, ['-i', mixTrack(SOUND, LENGTH, tmp), '-vf', `${big},format=yuv420p`, '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-preset', 'slow', '-crf', '17', '-tune', 'animation', '-g', String(FPS * 2), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-af', 'alimiter=limit=0.75:level=false', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', out])
    console.log(`${path.relative(process.cwd(), out)} · ${LENGTH} s · ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
