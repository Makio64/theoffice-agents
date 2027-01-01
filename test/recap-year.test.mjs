// A whole year shared as one film: its cut, its counts, its score, the words beside it, the sheet that makes it, and the
// browser that films it for the pane (scripts/recap.mjs, lib/recap-camera.mjs).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { base64, png } from '../plugin/lib/png.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { browsers, findBrowser, shootRecap } from '../plugin/lib/recap-camera.mjs'
import { cardFilm, cardsOf, deckOf } from '../plugin/lib/recap-deck.mjs'
import { FILM, mp4, soundOf } from '../plugin/lib/recap-film.mjs'
import { dress } from '../plugin/lib/recap-set.mjs'
import { PICTURE, postOfYear, unnamed } from '../plugin/lib/recap-share.mjs'
import { recapTracks } from '../plugin/lib/recap-tracks.mjs'
import { CUES, YEAR, bandsOf, cutOf, yearFilm } from '../plugin/lib/recap-year.mjs'
import { answerOf, filmName, parseArgs } from '../plugin/scripts/recap.mjs'
import { flush, overlay, painted } from './helpers/recap-dialog.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), SCORE = path.join(ROOT, 'plugin/sounds/recap-year.aac')
const atlas = JSON.parse(JSON.stringify(recapAtlas()))
dress(atlas)
const KIT = answerOf(sampleRecap(2026), { year: 2026, art: atlas }).art.kit
const mine = (over = {}) => ({ ...sampleRecap(2026), sample: false, ...over })
// a year with hardly anything in it
const thin = () => mine({ teams: [], projects: [], genres: [], totals: { agent_minutes: 1, desk_minutes: 1, sessions: 1, subagents: 0, workflows: 0, prompts: 0, tool_calls: 0, files_edited: 0, commits: 0, projects: 0, teams: 0, active_days: 1 } })
const copy = (sheet) => Uint32Array.from(sheet.px)
const words = (film, seconds) => { painted.length = 0; for (const t of seconds) film.at(t); return painted.join('|') }

test('the film lasts the same whatever the year holds, its cards on whole beats', () => {
  for (const data of [mine(), thin(), sampleRecap(2026)]) {
    const tracks = recapTracks(data, KIT), cut = cutOf(tracks), film = yearFilm(data, KIT)
    assert.equal(cut.reduce((sum, [, beats]) => sum + beats, 0) * 0.5, CUES.roof - film.cuts[0], 'the cards fill their part of the score')
    assert.ok(cut.every(([id, beats]) => beats > 0 && tracks.some((t) => t.id === id)))
    assert.equal(new Set(film.cards).size, film.cards.length)
    assert.equal(film.seconds, YEAR.seconds)
    assert.ok(film.cuts.every((at) => Number.isInteger(at * 2)))
    assert.equal(film.cuts.at(-1), CUES.roof)
  }
  assert.deepEqual(yearFilm(mine(), KIT).cards, ['agents', 'genres', 'busiest', 'beat', 'type'])
  assert.deepEqual(cutOf(recapTracks(mine(), KIT)), cutOf(recapTracks(mine(), KIT)), 'asked twice, the same')
})

test('it opens on the year\'s counts: its minutes, then the first three it has, one of them said as one', () => {
  const said = (totals) => bandsOf(totals).map(({ n, words }) => `${n} ${words}`)
  assert.deepEqual(said({ agent_minutes: 798924, tool_calls: 2616160, subagents: 22246, commits: 8443, prompts: 20044 }), ['798924 MINUTES WORKED', '2616160 TOOL CALLS', '22246 HELPERS', '8443 COMMITS'])
  assert.deepEqual(said({ agent_minutes: 90, tool_calls: 1, commits: 0, files_edited: 1, prompts: 2 }), ['90 MINUTES WORKED', '1 TOOL CALL', '1 FILE EDITED', '2 PROMPTS'])
  assert.deepEqual(said({}), ['0 MINUTES WORKED'])
  assert.deepEqual(bandsOf({ agent_minutes: 5, sessions: 3 }).map((b) => b.at), [0, 2], 'each on its beat')
  assert.deepEqual(CUES.hits, [1, 1.5, 2])
})

test('every second of it paints the whole picture, and the same one each time; no count runs out of it', () => {
  const huge = mine({ totals: { ...mine().totals, agent_minutes: 123456789, tool_calls: 1234567890, subagents: 99999999, commits: 1 } })
  for (const data of [mine(), thin(), huge]) {
    const film = yearFilm(data, KIT), other = yearFilm(data, KIT)
    for (const t of [0, YEAR.title, 1.02, 2.4, 2.9, 3.4, 4.5, 6.5, 9, 12, 14.95, 15.3, 16.9, YEAR.seconds - 0.01]) {
      const g = film.at(t)
      assert.deepEqual([g.w, g.h], [PICTURE.w, PICTURE.h])
      assert.ok(g.px.every((c) => c >>> 24 === 255), `${t} s is opaque`)
      assert.deepEqual(copy(g), copy(other.at(t)), `${t} s`)
    }
  }
})

test('the roof turns to the next year only once this one is over, and says where to get one\'s own', () => {
  const over = yearFilm(mine(), KIT), running = yearFilm(mine(), KIT, { over: false }), last = YEAR.seconds - 0.4
  assert.deepEqual(copy(running.at(8)), copy(over.at(8)), 'the same film up to there')
  // the last digit's place: what it was before the turn is what it still is, lights apart, in a year that goes on
  assert.notDeepEqual(copy(running.at(last)), copy(over.at(last)))
  assert.notDeepEqual(copy(over.at(last)), copy(yearFilm(mine({ year: 2027 }), KIT).at(last)), 'any year has its own digits')
})

test('hidden names are in no picture of the film', () => {
  const names = mine().projects.map((p) => p.name), seconds = Array.from({ length: 39 }, (_, i) => i / 2)
  // a year with so few other cards that the one with its projects is in
  const few = mine({ genres: [], longest_prompt: null }), data = { ...few }
  const film = yearFilm(unnamed(data), KIT)
  const all = words(film, seconds)
  assert.ok(names.every((name) => !all.includes(name)))
  assert.equal(film.named, film.cards.some((id) => cardsOf(data, KIT).find((c) => c.id === id).named))
})

test('a deck told without names has none, and a card\'s film ends on the card', () => {
  const deck = deckOf(mine(), KIT, { named: false }), film = cardFilm(deck, 'projects'), name = mine().projects[0].name
  assert.equal(film.id, 'projects')
  assert.equal(deck.tracks[film.index].id, 'projects')
  assert.ok(!words(film, [0, 2, null]).includes(name))
  assert.ok(words(cardFilm(deckOf(mine(), KIT), 'projects'), [null]).includes(name))
  assert.equal(cardFilm(deck, 'nowhere').index, 0)
})

test('the score is as long as the film, and goes into it beside its pictures', () => {
  const sound = soundOf(new Uint8Array(fs.readFileSync(SCORE)))
  assert.deepEqual([sound.rate, sound.channels], [48000, 2])
  const lasts = sound.packets.length * 1024 / sound.rate
  assert.ok(lasts >= YEAR.seconds && lasts < YEAR.seconds + 1, `${lasts} s`)
  assert.equal(soundOf(Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8)), null)
  assert.equal(soundOf(new Uint8Array(0)), null)

  const samples = Array.from({ length: FILM.fps * 2 }, (_, at) => ({ data: Uint8Array.of(at, 1, 2), key: at % 30 === 0, at }))
  const about = { w: 1056, h: 1320, fps: FILM.fps, config: Uint8Array.of(1, 100, 0, 42) }
  const silent = Buffer.from(mp4(samples, about)), film = Buffer.from(mp4(samples, { ...about, sound }))
  const count = (b, name) => b.toString('latin1').split(name).length - 1
  assert.deepEqual([count(silent, 'trak'), count(film, 'trak'), count(film, 'mp4a')], [1, 2, 1])
  assert.ok(film.includes(Buffer.from(sound.packets[1])), 'its packets as they are')
})

test('the post beside the film fits, says the year\'s figures and names no project', () => {
  for (const data of [mine(), thin(), mine({ partial: true })]) {
    const post = postOfYear(data, recapTracks(data, KIT))
    assert.ok(post.length <= 280, post)
    assert.match(post, /2026/)
    assert.ok(post.endsWith('https://theoffice.makio.io'))
    assert.ok(mine().projects.every((p) => !post.includes(p.name)))
    assert.doesNotMatch(post, /undefined|NaN|null/)
  }
  assert.match(postOfYear(mine({ partial: true }), recapTracks(mine({ partial: true }), KIT)), /Still counting/)
  assert.doesNotMatch(postOfYear(sampleRecap(2026), recapTracks(sampleRecap(2026), KIT)), /\bmy\b/i)
})

test('a picture as a PNG comes back pixel for pixel', () => {
  const read = (bytes) => {
    const b = Buffer.from(bytes), parts = {}
    assert.equal(b.toString('hex', 0, 8), '89504e470d0a1a0a')
    for (let at = 8; at < b.length;) { const size = b.readUInt32BE(at); parts[b.toString('latin1', at + 4, at + 8)] = b.subarray(at + 8, at + 8 + size); at += size + 12 }
    const w = parts.IHDR.readUInt32BE(0), h = parts.IHDR.readUInt32BE(4), raw = inflateSync(parts.IDAT), px = new Uint32Array(w * h)
    for (let y = 0; y < h; y++) { assert.equal(raw[y * (w * 3 + 1)], 0); for (let x = 0; x < w; x++) { const i = y * (w * 3 + 1) + 1 + x * 3; px[y * w + x] = (255 << 24 | raw[i + 2] << 16 | raw[i + 1] << 8 | raw[i]) >>> 0 } }
    return px
  }
  const film = yearFilm(mine(), KIT)
  for (const t of [0.5, 3.2, 7, 16]) { const g = film.at(t); assert.deepEqual(read(png(g.px, g.w, g.h)), copy(g)) }
  let seed = 7
  const noise = Uint32Array.from({ length: 61 * 37 }, () => { seed = Math.imul(seed, 48271) >>> 0; return (seed | 0xff000000) >>> 0 })
  for (const [px, w, h] of [[noise, 61, 37], [noise.slice(0, 1), 1, 1], [new Uint32Array(300 * 300).fill(0xff102030), 300, 300], [noise.slice(0, 200), 1, 200]]) assert.deepEqual(read(png(px, w, h)), px)
  for (const n of [0, 1, 2, 3, 100]) { const b = Uint8Array.from({ length: n }, (_, i) => i * 37); assert.equal(base64(b), Buffer.from(b).toString('base64')) }
})

// ---- the browser's sheet

const key = (app, label) => app.find((x) => x['aria-label'] === label || x.textContent === label)
const camera = () => {
  class VideoFrame { constructor(canvas, { timestamp }) { this.timestamp = timestamp } close() {} }
  class VideoEncoder {
    static async isConfigSupported() { return { supported: true } }
    constructor(to) { this.to = to; this.encodeQueueSize = 0; this.n = 0 }
    configure() {}
    encode(picture, { keyFrame }) { this.to.output({ byteLength: 1, type: keyFrame ? 'key' : 'delta', timestamp: picture.timestamp, copyTo: (d) => d.set([1]) }, this.n++ ? {} : { decoderConfig: { description: Uint8Array.of(1, 77, 0, 42).buffer } }) }
    async flush() {}
    close() {}
  }
  return { VideoEncoder, VideoFrame }
}

test('Share on the last card starts on the whole year: its film saved under the year, a switch back to the card', async (t) => {
  const app = overlay(t, async () => mine(), { page: camera(), clipboard: true })
  await flush()
  app.find((x) => x['aria-label']?.startsWith('Card 12:')).click()
  app.click('Share this card')
  const whole = key(app, 'Share the whole year'), card = key(app, 'Share this card alone')
  assert.deepEqual([whole['aria-pressed'], card['aria-pressed']].map(String), ['true', 'false'])
  while (key(app, 'Save the video of the year').disabled) await new Promise((go) => setImmediate(go))
  app.click('Save the video of the year')
  assert.equal(app.downloads[0][1], 'agent-recap-2026.mp4')
  card.click()
  assert.deepEqual([whole['aria-pressed'], card['aria-pressed']].map(String), ['false', 'true'])
  assert.ok(key(app, 'Save the video of this card'))
  app.key('Escape')
})

// ---- the pane's script

test('the pane\'s script takes only what it knows', () => {
  const now = new Date(2027, 0, 2), ask = (...argv) => parseArgs(argv, now)
  assert.equal(ask().year, 2026, 'the year just over until January is')
  assert.equal(parseArgs([], new Date(2027, 5, 1)).year, 2027)
  assert.deepEqual([ask('--year', '2027').year, ask('--film', 'year', '--post', 'X', '--named', '--stdin').post], [2027, 'X'])
  for (const argv of [['--year', '2028'], ['--year', '1999'], ['--year', 'x'], ['--year'], ['--film'], ['--film', '../year'], ['--film', 'year', '--post', 'constructor'], ['--film', 'year', '--post', 'x'], ['--named'], ['--post', 'X'], ['--film', 'year', '--quick'], ['year']]) assert.throws(() => ask(...argv), /^Error: Usage/, argv.join(' '))
})

test('what it answers is a year ready to draw, and the pane\'s suite is given the same', () => {
  const said = JSON.parse(JSON.stringify(answerOf(mine({ partial: true, remaining: 12 }), { year: 2026, art: atlas })))
  assert.deepEqual([said.spec, said.year, said.partial, said.left, said.cards.length], ['theoffice-recap/1', 2026, true, 12, 12])
  assert.deepEqual(said.cards.filter((c) => c.named).map((c) => c.id), ['projects', 'teams', 'solo'])
  assert.deepEqual(Object.keys(said.art), ['atlas', 'kit'])
  const none = answerOf({ year: 2019, totals: null }, { year: 2019 })
  assert.deepEqual([none.data, none.cards, none.partial, 'art' in none], [null, [], false, false])
  assert.deepEqual(['year', 'busiest'].map((what) => filmName({ year: 2026, partial: what === 'year' }, what)), ['agent-recap-2026-partial.mp4', 'agent-recap-2026-busiest.mp4'])

  const held = fs.readFileSync(path.join(ROOT, 'tests/fixtures/recap-sample.ts'), 'utf8').match(/JSON\.parse\(`(.*)`\)/s)[1]
  const { sample, ...data } = sampleRecap(2026)
  assert.deepEqual(JSON.parse(Function(`return \`${held}\``)()), JSON.parse(JSON.stringify(answerOf(data, { year: 2026, art: atlas }))))
})

test('a browser is looked for where each system keeps it, and none is a code of its own', async () => {
  assert.ok(browsers('darwin', {}, '/Users/me').includes('/Users/me/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'))
  assert.deepEqual(browsers('win32', { ProgramFiles: 'C:\\Program Files' })[0], 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
  assert.deepEqual(browsers('linux', { PATH: '/usr/bin:relative' }).slice(0, 2), ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'])
  assert.equal(findBrowser({ THEOFFICE_BROWSER: '/nowhere/chrome' }), null)
  await assert.rejects(shootRecap({}, { browser: null }), /^Error: no browser here/)
  const ran = spawnSync(process.execPath, [path.join(ROOT, 'plugin/scripts/recap.mjs'), '--film', 'year', '--year', '2026', '--stdin'], { input: JSON.stringify(mine()), env: { ...process.env, THEOFFICE_BROWSER: '/nowhere/chrome', THEOFFICE_CACHE_DIR: os.tmpdir() }, encoding: 'utf8' })
  assert.deepEqual([ran.status, ran.stdout], [3, ''])
})

test('the page that films gets its own modules and the year, under a secret address, from this computer alone; nothing stays', { skip: process.platform === 'win32' }, async (t) => {
  // a "browser" that asks for what the page would, then hands a film in
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-fake-browser-')), log = path.join(dir, 'log.json'), fake = path.join(dir, 'browser')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(fake, `#!${process.execPath}
const http = require('node:http'), fs = require('node:fs'), url = process.argv.at(-1), profile = process.argv.find((a) => a.startsWith('--user-data-dir=')).slice(16)
const ask = (at, init = {}) => new Promise((done) => { const u = new URL(at, url), r = http.request({ host: '127.0.0.1', port: u.port, path: init.raw ?? u.pathname, method: init.method ?? 'GET', headers: init.headers }, (res) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => done({ status: res.statusCode, body: Buffer.concat(b).toString() })) }); r.end(init.body) })
;(async () => {
  const seen = { profile, page: (await ask('')).status, modules: {} }, todo = ['recap-shoot.mjs']
  while (todo.length) {
    const name = todo.pop(), { status, body } = await ask(name)
    seen.modules[name] = status
    for (const [, next] of body.matchAll(/from '\\.\\/([\\w-]+\\.mjs)'/g)) if (!(next in seen.modules) && !todo.includes(next)) todo.push(next)
  }
  seen.job = JSON.parse((await ask('job.json')).body).what
  seen.score = (await ask('score.aac')).status
  seen.refused = [(await ask('/')).status, (await ask('/job.json')).status, (await ask('collect.mjs')).status, (await ask('', { raw: new URL(url).pathname + '../package.json' })).status, (await ask('job.json', { headers: { Host: 'evil.example' } })).status, (await ask('job.json', { method: 'DELETE' })).status]
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen))
  await ask('film.mp4', { method: 'PUT', body: Buffer.from('\\0\\0\\0\\x08ftypfilm', 'latin1') })
  setInterval(() => {}, 1000)
})()
`, { mode: 0o755 })
  const film = await shootRecap({ what: 'year', data: mine(), kit: KIT, atlas }, { browser: fake, timeoutMs: 20_000 })
  assert.equal(film.toString('latin1', 4), 'ftypfilm')
  const seen = JSON.parse(fs.readFileSync(log, 'utf8'))
  assert.deepEqual([seen.page, seen.job, seen.score], [200, 'year', 200])
  assert.ok(Object.keys(seen.modules).length > 10)
  assert.deepEqual(Object.entries(seen.modules).filter(([, status]) => status !== 200), [], 'every module the page needs is served')
  assert.deepEqual(seen.refused, [404, 404, 404, 404, 404, 405])
  assert.equal(fs.existsSync(seen.profile), false)
  await assert.rejects(shootRecap({}, { browser: fake, signal: AbortSignal.timeout(1) }), /stopped/)
  await assert.rejects(shootRecap({}, { browser: '/nowhere/chrome' }), /did not start/)
})
