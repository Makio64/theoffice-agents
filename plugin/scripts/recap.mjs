#!/usr/bin/env node
// Your Agent Recap for the pane (hooks/register.tsx, its Recap key), which tells it in place: a year read and ready to
// draw, and the film its Share row asks for. Everything stays on this computer.
//   recap.mjs [--year N] [--art] [--quick]     one line of JSON: the year, its cards, and with --art what draws them
//   recap.mjs --film <year|card> [--year N] [--named] [--post <X|LinkedIn>] [--stdin]
//                                              the film's path on its first line; it is shown in its folder, and with
//                                              --post that site's own form opens on words the reader sends, or not
// --quick answers with what is read in two seconds, as `partial`: the rest is kept for the next ask. --stdin takes the
// year as an ask gave it, so what is filmed is what is on screen.
import fs from 'node:fs'
import path from 'node:path'
import { CAST } from '../lib/cast.mjs'
import { DEPARTMENT_WORK } from '../lib/model.mjs'
import { cardsOf } from '../lib/recap-deck.mjs'
import { recapYear } from '../lib/recap-page.mjs'
import { POSTS, postOf, postOfYear } from '../lib/recap-share.mjs'
import { recapTracks } from '../lib/recap-tracks.mjs'
import { cutOf } from '../lib/recap-year.mjs'

const SPEC = 'theoffice-recap/1'
const USAGE = 'Usage: recap.mjs [--year N] [--art] [--quick] | --film <year|card> [--year N] [--named] [--post <X|LinkedIn>] [--stdin]'
const KIT = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK }

export function parseArgs(argv, now = new Date()) {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const o = { year: recapYear(today), current: now.getFullYear(), art: false, quick: false, film: null, named: false, post: null, stdin: false }
  const args = [...argv], value = () => { const v = args.shift(); if (v === undefined) throw new Error(USAGE); return v }
  while (args.length) {
    const flag = args.shift()
    if (['--art', '--quick', '--named', '--stdin'].includes(flag)) o[flag.slice(2)] = true
    else if (flag === '--year') o.year = Number(value())
    else if (flag === '--film') o.film = value()
    else if (flag === '--post') o.post = value()
    else throw new Error(USAGE)
  }
  if (!Number.isInteger(o.year) || o.year < 2000 || o.year > o.current || (o.film !== null && !/^[a-z]{2,20}$/.test(o.film))) throw new Error(USAGE)
  if (o.film === null ? o.named || o.post || o.stdin : o.art || o.quick || (o.post && !Object.hasOwn(POSTS, o.post))) throw new Error(USAGE)
  return o
}

/** A year read from this computer's sessions; `quick`, what two seconds give of it. */
async function read(year, { quick = false, signal } = {}) {
  const { annualRecap } = await import('../lib/annual-recap.mjs')
  if (!quick) return annualRecap({ year, signal })
  const enough = new AbortController()
  let first = null
  try {
    return await annualRecap({ year, signal: AbortSignal.any([enough.signal, ...(signal ? [signal] : [])]), onPreview: (data) => { first = data; enough.abort() } })
  } catch (error) {
    if (first) return first
    throw error
  }
}

/** What the pane draws a year from: null for `data` when nothing of it has been read, or there was nothing. */
export function answerOf(data, { year, art = null }) {
  const cards = data?.totals ? cardsOf(data, KIT) : [], cut = new Set(cards.length ? cutOf(recapTracks(data, KIT)).map(([id]) => id) : [])
  return {
    spec: SPEC, year, data: cards.length ? data : null, cards, named: cards.some((card) => card.named && cut.has(card.id)),
    partial: data?.partial === true, left: Math.max(0, Math.floor(Number(data?.remaining) || 0)), ...(art ? { art: { atlas: art, kit: KIT } } : {}),
  }
}

/** The film's file, beside the other drawings the office keeps: `agent-recap-2026.mp4`, a card's with its name. */
export const filmName = (data, what) => `agent-recap-${data.year}${what === 'year' ? '' : `-${what}`}${data.partial === true ? '-partial' : ''}.mp4`

async function main(argv) {
  const o = parseArgs(argv), stop = new AbortController()
  for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(name, () => stop.abort(new Error('stopped')))
  const atlas = async () => (await import('../lib/recap-atlas.mjs')).recapAtlas()
  if (o.film === null) {
    process.stdout.write(`${JSON.stringify(answerOf(await read(o.year, { quick: o.quick, signal: stop.signal }), { year: o.year, art: o.art ? await atlas() : null }))}\n`)
    return
  }
  const data = o.stdin ? JSON.parse(fs.readFileSync(0, 'utf8')) : await read(o.year, { signal: stop.signal })
  const tracks = data?.totals ? recapTracks(data, KIT) : [], track = tracks.find((item) => item.id === o.film)
  if (!tracks.length || (o.film !== 'year' && !track)) throw new Error('nothing to film in that year')
  const { shootRecap } = await import('../lib/recap-camera.mjs')
  const film = await shootRecap({ data, kit: KIT, atlas: await atlas(), what: o.film, named: o.named, over: Boolean(data.sample) || data.year < o.current }, { signal: stop.signal })
  const { launch, monthFile, revealer, writePrivate } = await import('./office.mjs')
  const file = path.join(path.dirname(monthFile('x', 'mp4')), filmName(data, o.film))
  writePrivate(file, film)
  process.stdout.write(`${file}\n`)
  launch(revealer(file), {})
  if (!o.post) return
  const { recapFacts } = await import('../lib/recap-facts.mjs'), { unnamed } = await import('../lib/recap-share.mjs')
  const shown = o.named ? data : unnamed(data)
  const words = track ? postOf(recapTracks(shown, KIT).find((item) => item.id === track.id), shown, recapFacts(shown, KIT)) : postOfYear(data, tracks)
  ;(await import('./dashboard.mjs')).openBrowser(POSTS[o.post](words))
}

let isMain = import.meta.main
if (isMain == null) try { isMain = fs.realpathSync(process.argv[1] ?? '') === fs.realpathSync(new URL(import.meta.url)) } catch { isMain = false }
if (isMain) {
  main(process.argv.slice(2)).catch((error) => {
    // no browser to film with is told apart (3): the pane then offers the recap in the person's own browser
    const words = String(error?.message ?? error)
    process.stderr.write(`${words}\n`)
    process.exitCode = words === USAGE ? 2 : /^no browser here|no camera/.test(words) ? 3 : 1
  })
}
