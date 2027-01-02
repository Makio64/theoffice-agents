// Sharing a card: what a post says, what stays in the building, and each key of the sheet.
import assert from 'node:assert/strict'
import test from 'node:test'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { recapAtlas } from '../plugin/lib/recap-atlas.mjs'
import { recapFacts } from '../plugin/lib/recap-facts.mjs'
import { lookOf } from '../plugin/lib/recap-poster.mjs'
import { SCENES, frame } from '../plugin/lib/recap-scenes.mjs'
import { dress } from '../plugin/lib/recap-set.mjs'
import { NAMED, PICTURE, POSTS, SITE, framed, postOf, unnamed } from '../plugin/lib/recap-share.mjs'
import { Sheet } from '../plugin/lib/recap-stage.mjs'
import { recapTracks } from '../plugin/lib/recap-tracks.mjs'
import { flush, overlay, painted } from './helpers/recap-dialog.mjs'

const KIT = { names: { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', cursor: 'Cursor' }, work: { coding: 'coding' } }
// a year of somebody's own, its projects named so that no other word of the recap could hold them
const mine = (year = 2026) => {
  const data = structuredClone({ ...sampleRecap(year), sample: false }), secret = (name) => `zq-${name}`
  for (const p of [...data.projects, ...data.teams, ...data.busiest_day.projects]) p.name = p.name.startsWith('zq-') ? p.name : secret(p.name)
  for (const d of data.busiest_day.desks) d.project = secret(d.project)
  data.longest_session.project = secret(data.longest_session.project)
  return data
}
const link = (app, where) => app.find((n) => n['aria-label'] === `Post on ${where}`)
const sheet = (app) => app.find((n) => n.className === 'sheet')
const told = (app) => app.find((n) => n.className === 'done').textContent
const goTo = (app, n) => { app.find((x) => x['aria-label']?.startsWith(`Card ${n}:`)).click(); if (/Question/.test(app.caption.textContent)) app.key('ArrowRight') }

test('every card has a post that fits, says its own figure and names no project', () => {
  for (const data of [mine(), { ...mine(), partial: true }]) {
    const facts = recapFacts(data, KIT)
    for (const item of recapTracks(data, KIT)) {
      const words = postOf(item, data, facts), [text, url] = words.split('\n\n')
      assert.equal(url, SITE)
      // a site counts any address as 23 letters
      assert.ok(text.length + 2 + 23 <= 280, `${item.id}: ${text.length}`)
      assert.ok(text.includes(item.lead), `${item.id}: ${text}`)
      assert.ok(text.includes('2026'), item.id)
      assert.doesNotMatch(text, /zq-|undefined|null|NaN|false|\s{2}|\.\./, text)
      assert.equal(text.includes('Still counting.'), data.partial === true)
    }
  }
})

test('a year with little in it still makes whole sentences', () => {
  const data = { ...mine(), agents: [{ agent: 'claude', percent: 100, minutes: 90, sessions: 1, subagents: 0 }], longest_streak: 1 }
  data.projects = data.projects.slice(0, 1)
  data.totals = { ...data.totals, agent_minutes: 90, sessions: 1, subagents: 0, prompts: 0, commits: 0, projects: 1, active_days: 1 }
  const facts = recapFacts(data, KIT)
  for (const item of recapTracks(data, KIT)) assert.match(postOf(item, data, facts), /^[^\n]+[.?] What does your year look like\?\n\nhttps:/, item.id)
})

test('the sample year is never posted as somebody\'s own', () => {
  const data = sampleRecap(2026), facts = recapFacts(data, KIT)
  for (const item of recapTracks(data, KIT)) assert.doesNotMatch(postOf(item, data, facts), /\bmy\b|\d{3}/i, item.id)
})

test('a post travels whole in its address', () => {
  const words = 'A & B: 45% #1?\n\n' + SITE
  assert.equal(new URL(POSTS.X(words)).searchParams.get('text'), words)
  assert.equal(new URL(POSTS.LinkedIn(words)).searchParams.get('text'), words)
})

test('hidden names are in no card, and the cards that have some are the ones that offer to hide them', () => {
  dress(JSON.parse(JSON.stringify(recapAtlas())))
  const words = (data) => {
    const tracks = recapTracks(data, KIT), facts = recapFacts(data, KIT), said = new Map()
    for (const [index, track] of tracks.entries()) {
      painted.length = 0
      frame(new Sheet(), track.id, SCENES[track.id].done, { data, tracks, track, index, crew: ['codex', 'claude'], year: 2026, facts, look: lookOf(track.id, facts), marks: '2026', still: true, spots: [] })
      said.set(track.id, painted.join('\n'))
    }
    return said
  }
  const data = mine(), before = JSON.stringify(data), open = words(data), hidden = words(unnamed(data))
  assert.equal(JSON.stringify(data), before, 'the year itself is left alone')
  assert.deepEqual([...open].filter(([, w]) => w.includes('zq')).map(([id]) => id), [...NAMED].filter((id) => open.has(id)))
  for (const [id, w] of hidden) assert.doesNotMatch(w, /zq/, id)
  assert.match(hidden.get('projects'), /Project 1[^]*Project 2/)
  assert.doesNotMatch(JSON.stringify(unnamed(data)), /zq/)
})

test('the sill under a picture invites whoever sees it to their own recap, and says where', () => {
  painted.length = 0
  const red = new Sheet(), blue = new Sheet()
  red.fill('#ff0000'); blue.fill('#0000ff')
  const first = framed(red), again = new Sheet(PICTURE.w, PICTURE.h)
  assert.deepEqual(painted, ['Discover your agent recap', 'theoffice.makio.io'])
  assert.equal(PICTURE.w / PICTURE.h, 4 / 5)
  // painted over another, a picture is the same as on a new sheet; and the card is in it, pixel for pixel
  framed(blue, again)
  assert.equal(framed(red, again), again)
  assert.deepEqual(again.px, first.px)
  assert.equal(first.px.filter((p) => p === red.px[0]).length, red.w * red.h)
})

test('a card is shared from its sheet: names hidden until asked for, the picture copied before the post', async (t) => {
  const app = overlay(t, async () => mine(), { clipboard: true })
  await flush()
  assert.equal(sheet(app).hidden, true)
  goTo(app, 3)
  painted.length = 0
  app.click('Share this card')
  assert.equal(sheet(app).hidden, false)
  assert.ok(painted.includes('Project 1') && !painted.some((w) => w.includes('zq-')))
  assert.match(app.find((n) => n.className === 'post').textContent, /5 projects in 2026/)
  painted.length = 0
  app.click('Show project names')
  assert.ok(painted.some((w) => w.includes('zq-')))
  app.click('Hide project names')
  app.click('Post on X')
  app.click('Post on X')
  assert.deepEqual(app.downloads, [], 'not before the picture is there')
  await flush()
  await flush()
  assert.equal(app.copied.length, 1)
  assert.equal(app.copied[0].type, 'image/png')
  assert.deepEqual(app.saved, [[1320, 1650]])
  assert.equal(app.downloads.length, 1)
  assert.match(app.downloads[0][0], /^https:\/\/x\.com\/intent\/post\?text=My%20coding%20agents/)
  assert.match(told(app), /Picture copied: paste it into your post on X/)
  assert.equal(link(app, 'X').rel, 'noopener noreferrer')
})

test('without a clipboard a post opens all the same', async (t) => {
  const app = overlay(t, async () => mine())
  await flush()
  app.click('Share this card')
  assert.equal(app.find((n) => n['aria-label'] === 'Copy the picture').hidden, true)
  assert.equal(app.find((n) => n['aria-label'] === 'Share with an app').hidden, true)
  app.click('Post on LinkedIn')
  assert.match(app.downloads[0][0], /^https:\/\/www\.linkedin\.com\//)
})

test('a refused copy still opens the post, and says to save the picture', async (t) => {
  const app = overlay(t, async () => mine(), { clipboard: 'refused' })
  await flush()
  app.click('Share this card')
  app.click('Post on X')
  await flush()
  await flush()
  assert.equal(app.downloads.length, 1)
  assert.match(told(app), /Save the picture/)
})

test('the sheet follows the cards, closes for a question and before the recap does', async (t) => {
  const app = overlay(t, async () => mine())
  await flush()
  const post = () => app.find((n) => n.className === 'post').textContent
  goTo(app, 6)
  app.click('Share this card')
  assert.match(post(), /longest prompt/)
  app.key('ArrowRight')
  assert.equal(sheet(app).hidden, false)
  assert.match(post(), /longest session/)
  app.key('ArrowRight')
  assert.match(app.caption.textContent, /Question/)
  assert.equal(sheet(app).hidden, true)
  app.key('ArrowRight')
  app.click('Share this card')
  app.key('Escape')
  assert.equal(sheet(app).hidden, true)
  assert.equal(app.dialog.open, true)
  app.click('Share this card')
  app.click('Previous year')
  assert.equal(sheet(app).hidden, true, 'and with the year it was about')
  app.key('Escape')
  assert.equal(app.doc.body.children.length, 0)
})

test('a sample year shows its names, and nothing is kept where nothing can be', async (t) => {
  const app = overlay(t, async () => sampleRecap(2026), { saves: false, clipboard: true })
  await flush()
  goTo(app, 3)
  painted.length = 0
  app.click('Share this card')
  assert.ok(painted.includes('island-tour-3d'))
  for (const name of ['Save PNG of this card', 'Copy the picture', 'Share with an app']) assert.equal(app.find((n) => n['aria-label'] === name).hidden, true, name)
  app.click('Post on X')
  assert.equal(app.downloads.length, 1)
  assert.equal(app.copied.length, 0)
})
