#!/usr/bin/env node
// The recap's film for a post (lib/recap-year.mjs, the same the recap's Share key makes of a reader's own year), on the
// sample year or on a real one. Painted frame by frame without a browser, cut on the score's beats
// (promo/audio/music.mp3, 120 bpm) and encoded by ffmpeg as a 4:5 H.264 MP4 for X and LinkedIn.
//   node promo/recap.mjs                     → promo/out/video/recap-2026.mp4
//   node promo/recap.mjs --recap year.json   → on a year annualRecap() made, its projects' names left out
//   node promo/recap.mjs --stills 0.5,2,12   → a picture of each second instead
//   node promo/recap.mjs --score             → plugin/sounds/recap-year.aac, the sound every reader's film has
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { CAST } from '../plugin/lib/cast.mjs'
import { DEPARTMENT_WORK } from '../plugin/lib/model.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { dress } from '../plugin/lib/recap-set.mjs'
import { PICTURE, unnamed } from '../plugin/lib/recap-share.mjs'
import { CUES, YEAR, yearFilm } from '../plugin/lib/recap-year.mjs'
import { VIDEO, mixTrack } from './export.mjs'

const FPS = 60, SCALE = 4, LENGTH = YEAR.seconds

dress(recapAtlas())
const flag = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined }
const data = flag('recap') ? unnamed(JSON.parse(fs.readFileSync(flag('recap'), 'utf8'))) : sampleRecap(2026), kit = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK }
const year = yearFilm(data, kit)
const { hits, title, roof, turn } = CUES, SPLICE = 8
const SOUND = [
  // the score's groove from its drop on, then a bar's splice to land on its last hit
  { name: 'music', t: 0, from: 12, dur: SPLICE, bus: 'music', gain: -3 }, { name: 'music', t: SPLICE, from: SPLICE + 28.25 - (roof + 3.25), dur: 20, bus: 'music', gain: -3, fadeIn: 0.01 },
  ...hits.map((t) => ({ name: 'thud', t, gain: -8 })), ...hits.map((t) => ({ name: 'pop', t, gain: -12 })),
  ...[0, 1, 2, 3].map((l) => ({ name: 'pop', t: title + l * 0.125, gain: -14 })), { name: 'sparkle', t: title + 0.5, gain: -12 },
  ...year.cuts.map((t) => ({ name: 'pop', t: t - 0.02, gain: -14 })), { name: 'sparkle', t: turn, gain: -6 }, { name: 'thud', t: turn, gain: -8 }, { name: 'thud', t: roof + 2, gain: -8 }, { name: 'sparkle', t: turn + 2, gain: -10 },
]

const bytes = (g) => Buffer.from(g.px.buffer, g.px.byteOffset, g.w * g.h * 4), size = `${PICTURE.w}x${PICTURE.h}`, big = `scale=${PICTURE.w * SCALE}:${PICTURE.h * SCALE}:flags=neighbor:out_color_matrix=bt709:out_range=tv`
fs.mkdirSync(VIDEO, { recursive: true })
async function encode(frames, args) {
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size, '-r', String(FPS), '-i', '-', ...args], { stdio: ['pipe', 'inherit', 'inherit'] }), exited = once(ff, 'exit')
  for (const t of frames) if (!ff.stdin.write(Buffer.from(bytes(year.at(t))))) await once(ff.stdin, 'drain')
  ff.stdin.end()
  const [code] = await exited
  if (code !== 0) throw new Error(`ffmpeg failed (${code})`)
}
if (process.argv.includes('--score')) {
  const out = fileURLToPath(new URL('../plugin/sounds/recap-year.aac', import.meta.url)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-recap-'))
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', mixTrack(SOUND, LENGTH, tmp), '-af', 'alimiter=limit=0.6:level=false', '-c:a', 'aac', '-b:a', '112k', '-f', 'adts', out])
    console.log(`${path.relative(process.cwd(), out)} · ${LENGTH} s · ${Math.round(fs.statSync(out).size / 1024)} KB`)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
} else if (flag('stills')) {
  const times = flag('stills').split(',').map(Number), across = Math.min(times.length, 6), out = path.resolve(flag('out') ?? path.join(VIDEO, 'recap-stills.png'))
  await encode(times, ['-vf', `scale=${PICTURE.w * 1.25}:-1:flags=neighbor,tile=${across}x${Math.ceil(times.length / across)}`, '-frames:v', '1', out])
  console.log(out)
} else {
  const out = path.resolve(flag('out') ?? path.join(VIDEO, `recap-${data.year}.mp4`)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-recap-'))
  try {
    // the first frame is the whole count: some feeds show it before the film plays
    const frames = Array.from({ length: Math.round(LENGTH * FPS) }, (_, f) => (f ? f / FPS : YEAR.title))
    await encode(frames, ['-i', mixTrack(SOUND, LENGTH, tmp), '-vf', `${big},format=yuv420p`, '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-preset', 'slow', '-crf', '17', '-tune', 'animation', '-g', String(FPS * 2), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-af', 'alimiter=limit=0.6:level=false', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', out])
    console.log(`${path.relative(process.cwd(), out)} · ${LENGTH} s · ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`)
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
}
