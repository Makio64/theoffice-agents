#!/usr/bin/env node
// The story's narration, cut into its lines: ElevenLabs takes of the script (promo/audio/takes/, the flow "The Office —
// story promo audio"), each line from the start of its words to its last sound, at the pauses a take leaves between
// them ([long pause] in the script). A line is a WAV in promo/audio/ (vo-<line>.wav) that the story's panels place
// (promo/boards.mjs sounds) and the export mixes, every one at the same loudness (LEVEL): the takes came out up to 3 dB
// apart, and the lines of three takes follow one another as one sentence.
// The times are the take's own, measured with ffmpeg silencedetect (−38 dB, 0.3 s; −40 dB, 0.06 s for a line's own
// start and end): a new take needs new times.
//   node promo/voice.mjs        the story's lines
//   node promo/voice.mjs day    the day's (DAY_LINES)
import { execFileSync, spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AUDIO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'audio')
// [line, take, from, to] in seconds of the take
export const LINES = [
  ['a', 'narrator-2', 0, 3.2], // Every day, your agents go to work.
  ['b', 'narrator-2', 3.88, 6.05], // But… what do they DO in there?
  ['c', 'narrator-2', 6.53, 8.74], // Today… find out.
  ['n', 'now-1', 0.18, 1.95], // See what they're doing right now...
  ['w', 'now-1', 3.27, 5.38], // which projects they worked on this week...
  ['d2', 'months-1', 0, 1.98], // which AI did the work...
  ['g', 'months-1', 2.57, 6.24], // and for how long… month after month.
  ['e', 'plugin-1', 0.07, 2.83], // The Office plugin, available in Claude Code!
]
/** Every line's integrated loudness, in LUFS (the mix brings the whole to −14 after). */
const LEVEL = -18

/** How long each line lasts, in seconds: { a: 3.2, … }. */
export const VOICE = Object.fromEntries(LINES.map(([line, , from, to]) => [line, Math.round((to - from) * 100) / 100]))

// The day's narration (promo/boards.mjs `day`): one take of its script (day-2: the flow's "New tts node", the same
// narrator), each line its words' pieces ([from, to] in the take) joined by GAP of silence, the narrator's own pauses
// inside a line closed up and two half-lines left out ("Coding agent, nine to five", "Everyone has a say"), played
// DAY_TEMPO as fast with its pitch kept (atempo), so every line fits its chapter of the day played at 2×
export const DAY_TEMPO = 1.1
const GAP = 0.2, PAD = [0.03, 0.06]
export const DAY_LINES = [
  ['d1', 'day-2', [[0.14, 1.06]]], // Meet Clawd.
  ['d2', 'day-2', [[4.35, 8.64]]], // Mornings: read, think, code, test... repeat.
  ['d3', 'day-2', [[9.62, 11.5]]], // Every agent needs a coffee break.
  ['d4', 'day-2', [[12.34, 12.97], [13.37, 14.79]]], // Big job? It hires sub-agents.
  ['d5', 'day-2', [[15.55, 16.81]]], // Then the team meets.
  ['d6', 'day-2', [[19.09, 19.59], [20.17, 20.93]]], // Stuck? It asks you.
  ['d7', 'day-2', [[21.83, 22.82], [23.12, 23.63], [23.99, 25.43]]], // Tests green. Shipped. The commit rides home.
  ['d8', 'day-2', [[26.13, 27.21]]], // Same time tomorrow.
]
const pieces = (segs) => segs.map(([a, b]) => [Math.max(0, a - PAD[0]), b + PAD[1]])
/** How long each of the day's lines lasts as cut, in seconds: { d1: 0.92, … }. */
export const DAY_VOICE = Object.fromEntries(DAY_LINES.map(([line, , segs]) =>
  [line, Math.round(((pieces(segs).reduce((t, [a, b]) => t + b - a, 0) + GAP * (segs.length - 1)) / DAY_TEMPO) * 100) / 100]))

// The v2 cuts' and the two new trailers' narration (2026-11-09, promo/boards.mjs storytwo, daytwo, waiting, employee):
// a take a board in the same voice (the flow's four new speech nodes, their second takes: story2-2, day2-2, wait-2,
// eotm-2), its pauses measured with silencedetect (−42 dB, 0.12 s) and checked against the flow's transcript of each.
// A line is its pieces of the take joined by `gap` s of silence (a line's own pause shortened), played `tempo` as fast,
// pitch kept. [line, take, pieces, gap?, tempo?]
export const V2_TEMPO = 1.1
export const V2_LINES = [
  ['s1', 'story2-2', [[0.14, 2.10], [2.46, 4.10]], 0.22], // Your agents work all day... but what do they DO?
  ['s2', 'story2-2', [[4.92, 5.97]]], // One command...
  ['s3', 'story2-2', [[6.56, 7.51]]], // and you're in.
  ['s4', 'story2-2', [[8.17, 8.99], [9.34, 10.35]], 0.22], // Who's working. Who's waiting on you.
  ['s5', 'story2-2', [[10.96, 12.27]]], // What they built this week.
  ['s6', 'story2-2', [[12.83, 14.37]]], // Who's pulling their weight...
  ['s7', 'story2-2', [[14.96, 17.69]]], // And month after month... no days off.
  ['s8', 'story2-2', [[18.32, 19.11], [19.58, 22.03]], 0.3], // Now you know. The Office: free in Claude Code.
  ['t1', 'day2-2', [[0.0, 2.77]]], // Meet Clawd, your Claude Code agent.
  ['t2r', 'day2-2', [[4.05, 4.56]]], // Read.
  ['t2t', 'day2-2', [[5.39, 5.94]]], // Think.
  ['t2c', 'day2-2', [[6.60, 7.16]]], // Code.
  ['t2s', 'day2-2', [[7.80, 8.37]]], // Test.
  ['t2f', 'day2-2', [[9.01, 9.72]]], // Fail... (its tail cut short where it decays, so "Repeat" comes in on time)
  ['t2p', 'day2-2', [[10.55, 11.16]]], // Repeat.
  ['t3', 'day2-2', [[11.78, 12.46], [12.87, 13.58]], 0.2], // Long build? Coffee break.
  ['t4', 'day2-2', [[14.28, 14.94], [15.24, 16.38]], 0.2], // Big job? It hires interns.
  ['t5', 'day2-2', [[16.98, 19.17]]], // Then... the dreaded meeting.
  ['t6', 'day2-2', [[19.76, 20.25], [20.71, 21.43]], 0.2], // Stuck? It asks you.
  ['t7a', 'day2-2', [[22.08, 23.09]]], // One answer later...
  ['t7b', 'day2-2', [[23.35, 24.31]]], // tests green.
  ['t7c', 'day2-2', [[24.77, 26.39]]], // The commit rides home.
  ['t8', 'day2-2', [[26.88, 27.88]]], // Same time tomorrow.
  ['t9', 'day2-2', [[28.52, 29.55], [29.98, 32.38]], 0.3], // Now meet yours. The Office: free in Claude Code.
  ['w1', 'wait-2', [[0.17, 2.61]], 0, 1.05], // Your agent's been waiting on you...
  ['w2', 'wait-2', [[2.95, 4.0]], 0, 1.05], // since lunch.
  ['w3', 'wait-2', [[4.85, 6.62]], 0, 1.05], // You thought it was working.
  ['w4', 'wait-2', [[7.5, 9.55]], 0, 1.05], // One look, and you'd have known.
  ['w5', 'wait-2', [[10.46, 13.1]], 0, 1.05], // The Office. Free in Claude Code.
  ['e1', 'eotm-2', [[0.0, 1.57], [1.96, 3.12], [3.62, 4.84]], 0.1, 1.15], // Six AIs. One office. Who worked the most? (read tighter: #6 sooner)
  ['e2', 'eotm-2', [[5.86, 6.57]]], // Grok.
  ['e3', 'eotm-2', [[7.59, 8.15]]], // Kimi.
  ['e4', 'eotm-2', [[9.14, 9.8]]], // Cursor.
  ['e5', 'eotm-2', [[10.66, 11.48]]], // Gemini.
  ['e6', 'eotm-2', [[12.42, 13.19]]], // Codex.
  ['e7', 'eotm-2', [[14.09, 15.87], [16.36, 17.1]], 0.4], // And employee of the month... Claude.
  ['e8', 'eotm-2', [[18.04, 19.1], [19.56, 22.08]], 0.3], // Who's on your crew? The Office: free in Claude Code.
  // the crew trailer (crew-1, 2026-11-09): who's doing what, where it all goes, the game layer; a touch brisker
  ['c1', 'crew-1', [[0.0, 2.50]], 0, 1.15], // Your AI agents have an office now.
  ['c2', 'crew-1', [[3.41, 4.47]], 0, 1.15], // Claude's coding.
  ['c3', 'crew-1', [[5.19, 6.62]], 0, 1.15], // Codex runs the build.
  ['c4', 'crew-1', [[7.37, 8.99], [9.15, 10.08]], 0.2, 1.15], // Gemini reads… everything.
  ['c5', 'crew-1', [[10.80, 12.45]], 0, 1.15], // Cursor hires interns.
  ['c6', 'crew-1', [[13.08, 13.99], [14.29, 15.20]], 0.15, 1.15], // And yes… coffee breaks.
  ['c7', 'crew-1', [[15.93, 17.33], [17.57, 18.84], [19.17, 20.76]], 0.1, 1.15], // See where it all goes… project by project… AI by AI.
  ['c8', 'crew-1', [[21.41, 23.58]], 0, 1.15], // The longest shift wins a trophy.
  ['c9', 'crew-1', [[24.10, 25.15], [25.38, 26.99]], 0.2, 1.15], // And every month… an employee of the month.
  ['c10', 'crew-1', [[27.67, 28.60], [28.97, 29.72], [29.97, 31.46]], 0.12, 1.15], // Meet your crew. The Office: free in Claude Code.
]
/** How long each v2 line lasts as cut, in seconds. */
export const V2_VOICE = Object.fromEntries(V2_LINES.map(([line, , segs, gap = GAP, tempo = V2_TEMPO]) =>
  [line, Math.round(((pieces(segs).reduce((t, [a, b]) => t + b - a, 0) + gap * (segs.length - 1)) / tempo) * 100) / 100]))

/** A line cut from `src` by the audio filter `cut` (its graph ending in [v]) into vo-<line>.wav, at LEVEL. */
function cutLine(line, src, cut) {
  const log = spawnSync('ffmpeg', ['-hide_banner', '-i', src, '-filter_complex', `${cut};[v]ebur128[o]`, '-map', '[o]', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  const I = Number([...log.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)[1])
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-filter_complex', `${cut};[v]volume=${(LEVEL - I).toFixed(2)}dB[o]`, '-map', '[o]', '-ar', '44100', path.join(AUDIO, `vo-${line}.wav`)])
  return I
}

/** A line of pieces of a take: each piece faded at its edges, `gap` s of silence after all but the last, joined, sped up. */
function cutPieces(line, take, segs, gap, tempo) {
  const src = path.join(AUDIO, 'takes', `${take}.mp3`), ps = pieces(segs)
  const parts = ps.map(([a, b], k) => `[0:a]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=${(b - a - 0.05).toFixed(3)}:d=0.05` +
    `${k < ps.length - 1 && gap ? `,apad=pad_dur=${gap}` : ''}[p${k}]`)
  const cut = `${parts.join(';')};${ps.map((_, k) => `[p${k}]`).join('')}concat=n=${ps.length}:v=0:a=1,atempo=${tempo}[v]`
  return cutLine(line, src, cut)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === 'day') {
  for (const [line, take, segs] of DAY_LINES) {
    const I = cutPieces(line, take, segs, GAP, DAY_TEMPO)
    console.log(`vo-${line}.wav ${DAY_VOICE[line].toFixed(2)} s, ${I.toFixed(1)} LUFS → ${LEVEL}`)
  }
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv[2] === 'v2') {
  for (const [line, take, segs, gap = GAP, tempo = V2_TEMPO] of V2_LINES) {
    const I = cutPieces(line, take, segs, gap, tempo)
    console.log(`vo-${line}.wav ${V2_VOICE[line].toFixed(2)} s, ${I.toFixed(1)} LUFS → ${LEVEL}`)
  }
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [line, take, from, to] of LINES) {
    const d = to - from, src = path.join(AUDIO, 'takes', `${take}.mp3`)
    const cut = `atrim=start=${from}:end=${to},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=${(d - 0.06).toFixed(3)}:d=0.06`
    // the line's loudness as cut (ebur128's summary is the last I: it prints)
    const log = spawnSync('ffmpeg', ['-hide_banner', '-i', src, '-af', `${cut},ebur128`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr
    const I = Number([...log.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)[1])
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-af', `${cut},volume=${(LEVEL - I).toFixed(2)}dB`, '-ar', '44100', path.join(AUDIO, `vo-${line}.wav`)])
    console.log(`vo-${line}.wav ${d.toFixed(2)} s, ${I.toFixed(1)} LUFS → ${LEVEL}`)
  }
}
