import assert from 'node:assert/strict'
import { test } from 'node:test'
import vm from 'node:vm'
import { sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { recapScript, recapTracks, recapYear } from '../plugin/lib/recap-page.mjs'
import { openRecap, warm } from '../plugin/lib/recap-player.mjs'
import { flush, overlay, painted } from './helpers/recap-dialog.mjs'

test('year story ranks measured activity and uses no prompt text', () => {
  const data = sampleRecap(2026)
  data.longest_prompt.text = 'private instructions'
  data.projects.at(-1).percent = 0.1
  const tracks = Object.fromEntries(recapTracks(data).map(s => [s.id, s]))
  assert.equal(tracks.cover.lead, '120,000')
  assert.equal(tracks.agents.rows[0][0], 'Codex')
  assert.equal(tracks.agents.rows[0][1], '45%')
  assert.equal(tracks.projects.rows[0][0], 'island-tour-3d')
  assert.equal(tracks.projects.rows.at(-1)[2], '<1%')
  assert.match(tracks.teams.rows[0][3], /251 helpers.*103 shared days/)
  assert.equal(tracks.genres.lead, 'Platformer')
  assert.equal(tracks.genres.caption, 'Coding: 34% of 40,000 tool calls')
  assert.deepEqual(tracks.genres.rows[0], ['Platformer', 'coding', '34%', '13,600 calls'])
  assert.equal(tracks.prompt.lead, '10,204')
  assert.deepEqual(tracks.prompt.rows[1], ['Prompts measured', '8,721 of 8,721'])
  assert.doesNotMatch(JSON.stringify(tracks), /private instructions/)
  assert.equal(tracks.solo.lead, '14h 6m')
  assert.equal(tracks.busiest.lead, '26h 3m')
  assert.equal(tracks.busiest.caption, '30 agents on Friday, Sep 4')
  assert.deepEqual(tracks.busiest.rows[0], ['Codex', '16h 48m', '4 sessions, 5 helpers'])
  assert.equal(tracks.days.lead, '245 days')
  assert.equal(tracks.beat.lead, 'September')
  assert.equal(tracks.days.rows[0][1], '38 days')
  assert.equal(tracks.type.title, 'Your office type')
  assert.ok(tracks.credits.rows.some(([key, value]) => key === 'Commits' && value === '984'))
})

test('unknown metrics are omitted rather than assigned sample values', () => {
  const data = sampleRecap(2026)
  data.longest_prompt = data.longest_session = data.totals.commits = null
  data.activities = data.teams = []
  data.hours = data.daily = null
  // a year read before its days told who was in has a busiest one all the same: no picture of it, but its row
  data.busiest_day = { day: '2026-09-04', minutes: 1563 }
  const tracks = recapTracks(data)
  assert.deepEqual(tracks.map(s => s.id), ['cover', 'agents', 'projects', 'beat', 'credits'])
  assert.ok(!tracks.at(-1).rows.some(([key]) => key === 'Commits'))
  assert.deepEqual(recapTracks({ totals: {} }), [])
})

// ---- what the page carries: a stub that fetches the player

test('the page carries a small stub: it fetches the player ahead of the click, once, and says so if it cannot', async () => {
  const script = recapScript(), fetched = "import('/lib/recap-player.mjs')"
  assert.doesNotMatch(script, /<\/script/i)
  assert.ok(script.length < 4000, 'the drawing stays out of the page')
  assert.equal(script.split(fetched).length, 2)
  const button = new EventTarget(), calls = [], shown = []
  const doc = {
    getElementById: (id) => (id === 'recap' ? button : shown.find((n) => n.id === id)),
    createElement: () => Object.assign(new EventTarget(), {
      append() {}, remove() { shown.pop() }, showModal() { this.open = true }, close() { this.dispatchEvent(new Event('close')) },
      set innerHTML(_) { assert.fail('no markup') },
    }),
    body: { append: (n) => shown.push(n) },
  }
  let fail = false, loads = 0
  const bring = () => { loads++; return fail ? Promise.reject(new Error('private path')) : Promise.resolve({ warm: () => calls.push(['warm']), openRecap: (...args) => calls.push(args) }) }
  const open = () => vm.runInNewContext(`${script.replace(fetched, 'bring()')};openRecap`, { document: doc, bring })

  const good = open(), year = async () => {}
  button.dispatchEvent(new Event('pointerenter'))
  await flush()
  await good(year, 2026)
  assert.equal(loads, 1)
  assert.deepEqual(calls[0], ['warm'])
  assert.equal(calls[1][0].names.claude, 'Claude')
  assert.equal(calls[1][1], year)
  assert.equal(calls[1][2], 2026)

  fail = true
  const bad = open()
  await bad(year, 2026)
  assert.equal(shown.length, 1)
  assert.match(shown[0].textContent, /Could not open the recap/)
  assert.doesNotMatch(shown[0].textContent, /private path/)
  shown[0].close()
  assert.equal(shown.length, 0)
  fail = false
  calls.length = 0
  await bad(year, 2026)
  assert.equal(calls.length, 1, 'the next click tries again')
})

// ---- the player, on a page of its own

const POLL = 5000, LEAF = 300

test('all twelve cards render, navigate, replay, save locally and release keyboard control on close', async (t) => {
  const sample = sampleRecap(2026)
  const app = overlay(t, async () => sample)
  assert.equal(app.dialog['aria-label'], 'Your Agent Recap')
  await flush()
  const canvas = app.find((n) => n.className === 'art')
  assert.equal(canvas.width % 240, 0)
  assert.equal(canvas.height * 240, canvas.width * 300)
  assert.equal(app.marks, 'SAMPLE · 2026')
  assert.match(app.caption.textContent, /^Sample\. 2026\. 1\/12\. .*120,000/)
  assert.equal(app.find((n) => n['aria-label'] === 'Previous card').disabled, true)
  app.click('Next card')
  for (const [i, card] of recapTracks(sample).entries()) {
    if (!i) continue
    // two of them are asked first
    if (/Question/.test(app.caption.textContent)) app.key('ArrowRight')
    assert.ok(app.caption.textContent.includes(`${i + 1}/12. ${card.title}`), card.title)
    assert.equal(app.find((n) => n['aria-label'] === `Card ${i + 1}: ${card.title}`)['aria-current'], 'true')
    if (card.id !== 'credits') assert.equal(app.key('ArrowRight'), true)
  }
  app.click('Save PNG of this card')
  assert.deepEqual(app.downloads, [['data:image/png;base64,pixels', 'agent-recap-2026-credits.png']])
  assert.deepEqual(app.saved, [[1320, 1650]])
  app.click('Replay recap')
  assert.match(app.caption.textContent, /1\/12\./)
  app.touch([210, 30], [140, 30])
  assert.match(app.caption.textContent, /2\/12\. Question 1 of 2/)
  app.click('Card 6: The extended cut')
  assert.match(app.caption.textContent, /6\/12\. The extended cut/)
  app.key('Escape')
  assert.equal(app.doc.body.children.length, 0)
  assert.equal(app.key('ArrowRight'), false)
})

test('one recap at a time, and a new one at once after the last is closed', async (t) => {
  const kit = { names: {}, work: {} }, app = overlay(t, async () => sampleRecap(2026))
  await flush()
  openRecap(kit, async () => sampleRecap(2026), 2026)
  assert.equal(app.doc.body.children.length, 1, 'the one that is open stays')
  // a browser tells of a dialog's closing a moment later: until then it is still in the page
  app.dialog.open = false
  openRecap(kit, async () => sampleRecap(2025), 2025)
  assert.equal(app.doc.body.children.length, 1)
  assert.notEqual(app.doc.body.children[0], app.dialog)
  assert.equal(app.doc.body.children[0].open, true)
  app.dialog.dispatchEvent(new Event('close'))
  assert.equal(app.doc.body.children.length, 1, 'and the word of it takes nothing else away')
  app.doc.body.children[0].close()
  assert.equal(app.doc.body.children.length, 0)
})

test('the sprites are fetched once, from this server, and the year only through the page', async (t) => {
  const app = overlay(t, async () => sampleRecap(2026))
  await flush()
  await Promise.all([warm(), warm()])
  assert.ok(app.asked.length <= 1)
  assert.ok(app.asked.every((url) => url === '/lib/recap-atlas.json'))
})

test('a year\'s names reach the page as text and pixels, whatever they are', async (t) => {
  const data = sampleRecap(2026), nasty = '</script><img src=x onerror=alert(1)>'
  data.projects[0].name = data.teams[0].name = data.longest_session.project = nasty
  const app = overlay(t, async () => data)
  await flush()
  for (let i = 1; i < 14; i++) app.key('ArrowRight')
  assert.match(app.caption.textContent, /12\/12\. Roll the credits/)
  app.click('Card 3: On heavy rotation')
  assert.ok(app.caption.textContent.includes(nasty))
  assert.ok(app.find((n) => n.tag === 'p' && n.textContent?.startsWith(nasty)))
})

test('recap ignores a stale year, handles missing history and retries without exposing an error payload', async (t) => {
  const pending = Promise.withResolvers()
  let i = 0
  const app = overlay(t, async (year) => {
    if (!i++) return pending.promise
    if (i === 2) return { year, totals: {} }
    if (i === 3) throw new Error('private log path')
    return sampleRecap(year)
  })
  app.click('Previous year')
  app.wait(LEAF)
  await flush()
  const msg = app.status
  assert.match(msg.children[0].textContent, /No local agent activity.*2025/)
  pending.resolve(sampleRecap(2026))
  await flush()
  assert.equal(msg.hidden, false)
  app.click('Next year')
  app.wait(LEAF)
  await flush()
  assert.match(msg.children[0].textContent, /Could not read 2026/)
  assert.doesNotMatch(msg.children[0].textContent, /private log path/)
  assert.ok(!painted.some((w) => /private/.test(w)))
  app.click('Retry recap')
  await flush()
  assert.equal(app.marks, 'SAMPLE · 2026')
  app.click('Close recap')
  assert.equal(app.doc.body.children.length, 0)
})

test('leafing through the years reads only the one stopped at', async (t) => {
  const years = []
  const app = overlay(t, async (year) => { years.push(year); return sampleRecap(year) })
  await flush()
  for (let i = 0; i < 5; i++) app.click('Previous year')
  assert.deepEqual(years, [2026])
  app.wait(LEAF)
  await flush()
  assert.deepEqual(years, [2026, 2021])
  assert.equal(app.marks, 'SAMPLE · 2021')
})

test('while the office is on another year the recap waits its turn, and gives up in the end', async (t) => {
  let asks = 0, busy = 3
  const app = overlay(t, async (year) => {
    asks++
    if (busy-- > 0) throw Object.assign(new Error('Recap unavailable'), { busy: true })
    return sampleRecap(year)
  })
  await flush()
  for (let i = 0; i < 3; i++) {
    assert.match(app.status.children[0].textContent, /Reading 2026/)
    app.wait(1000)
    await flush()
  }
  assert.equal(asks, 4)
  assert.equal(app.marks, 'SAMPLE · 2026')
  busy = Infinity
  app.click('Previous year')
  app.wait(LEAF)
  await flush()
  for (let i = 0; i < 30; i++) { app.wait(1000); await flush() }
  assert.equal(app.timers.size, 0)
  assert.match(app.status.children[0].textContent, /Could not read 2025/)
})

test('partial reads keep their card, show prompt coverage and stop polling on completion with notes', async (t) => {
  const early = { ...sampleRecap(2026), partial: true, sample: false, prompts_measured: 4567, activities: [], teams: [] }
  const final = { ...sampleRecap(2026), partial: false, sample: false, notes: ['Some prompt lengths are unavailable.'], prompts_measured: 7431 }
  const pending = Promise.withResolvers()
  const results = [{ partial: true, totals: {} }, early, pending.promise]
  const app = overlay(t, async () => results.shift())
  const details = app.find((n) => n.tag === 'details')
  // with no card yet the console keeps its size, and what belongs to a card is out of reach
  const empty = (value) => {
    assert.equal(app.caption.hidden, value)
    assert.equal(details.inert, value)
    for (const name of ['Save PNG of this card', 'Next card']) assert.equal(app.find((n) => n['aria-label'] === name).disabled, value, name)
    assert.equal(app.find((n) => n['aria-label']?.startsWith('Card 1:')) === undefined, value)
  }
  empty(true)
  await flush()
  empty(true)
  const msg = app.status
  assert.match(msg.children[0].textContent, /Reading older activity/)
  app.wait(POLL)
  await flush()
  empty(false)
  assert.equal(app.marks, 'PARTIAL · 2026')
  assert.match(app.caption.textContent, /^Partial\. 2026/)
  app.click('Save PNG of this card')
  assert.match(app.downloads[0][1], /-partial\.png$/)
  app.wait(POLL)
  assert.equal(app.timers.size, 0, 'no overlapping polls')
  // the agents, by way of their question; the projects; the prompt
  for (let i = 0; i < 4; ++i) app.key('ArrowRight')
  assert.match(app.caption.textContent, /The extended cut/)
  assert.match(app.caption.textContent, /4,567 of 8,721/)
  details.open = true
  pending.resolve(final)
  await flush()
  assert.equal(details.open, true)
  assert.match(app.caption.textContent, /The extended cut/, 'track remains selected when earlier cards are added')
  assert.match(app.caption.textContent, /7,431 of 8,721/)
  assert.equal(app.marks, '2026')
  assert.ok(app.find((n) => n.tag === 'p' && n.textContent === 'Some prompt lengths are unavailable.'))
  assert.ok(msg.hidden)
  assert.equal(app.timers.size, 0)
})

test('partial year polling stops on year change or close, and stale poll results cannot overwrite a new year', async (t) => {
  const pending = Promise.withResolvers()
  const partial = (year) => ({ ...sampleRecap(year), partial: true, sample: false })
  const results = [partial(2026), partial(2025), pending.promise, partial(2026)]
  const app = overlay(t, async () => results.shift())
  await flush()
  assert.equal(app.timers.size, 1)
  app.click('Previous year')
  app.wait(LEAF)
  assert.equal(app.timers.size, 0)
  await flush()
  app.wait(POLL)
  app.click('Next year')
  app.wait(LEAF)
  await flush()
  pending.resolve(sampleRecap(2025))
  await flush()
  assert.equal(app.marks, 'PARTIAL · 2026')
  assert.equal(app.timers.size, 1)
  app.key('Escape')
  assert.equal(app.timers.size, 0)
})

test('a failed update keeps partial stats and retry resumes on the same track', async (t) => {
  let attempt = 0
  const app = overlay(t, async () => {
    if (++attempt === 2) throw new Error('private error')
    return { ...sampleRecap(2026), partial: attempt === 1 }
  })
  await flush()
  app.key('End')
  app.wait(POLL)
  await flush()
  assert.equal(app.timers.size, 0)
  assert.equal(app.caption.hidden, false)
  assert.ok(painted.includes('The reading stopped.'))
  app.click('Retry recap')
  await flush()
  assert.equal(attempt, 3)
  assert.match(app.caption.textContent, /12\/12\. Roll the credits/)
  assert.equal(app.timers.size, 0)
})

test('a paused scan keeps the partial cover available and resumes only on demand', async (t) => {
  const reads = []
  const app = overlay(t, async (year, polling) => {
    reads.push(polling)
    return { ...sampleRecap(year), partial: reads.length === 1, paused: reads.length === 1, remaining: 3 }
  })
  await flush()
  assert.equal(app.caption.hidden, false)
  assert.equal(app.status.children[0].textContent, '3 files left')
  assert.deepEqual(reads, [false])
  assert.equal(app.timers.size, 0)
  app.click('Continue reading older activity')
  await flush()
  assert.deepEqual(reads, [false, false])
  assert.equal(app.marks, 'SAMPLE · 2026')
  app.click('Close recap')
})

test('played: when a read fails the lights go out, and Retry arrives with the words it stands beside', async (t) => {
  let fail = true
  const app = overlay(t, async (year) => { if (fail) throw new Error('private path'); return sampleRecap(year) }, { still: false })
  await flush()
  app.run(0.3)
  assert.equal(app.status.dataset.up, 'false')
  app.run(1.5)
  assert.equal(app.status.dataset.up, 'true')
  assert.ok(painted.some((w) => /^Could not read/.test(w)))
  fail = false
  app.click('Retry recap')
  await flush()
  app.run(5, 0.05)
  assert.equal(app.marks, 'SAMPLE · 2026')
  assert.equal(app.status.hidden, true)
  app.key('Escape')
})

test('played: the loader, the cover, the lift between cards and years, and nothing left running after', async (t) => {
  const years = [], slow = Promise.withResolvers()
  const app = overlay(t, async (year) => { years.push(year); return year === 2026 ? slow.promise : { ...sampleRecap(year), partial: true, remaining: 1204 } }, { still: false, pixels: 2 })
  await flush()
  app.run(1.5)
  assert.ok(app.frames.length > 40, 'the loader moves')
  assert.ok(painted.some((w) => /Reading/.test(w)))
  slow.resolve(sampleRecap(2026))
  await flush()
  app.run(4, 0.05)
  assert.equal(app.marks, 'SAMPLE · 2026')
  app.click('Card 3: On heavy rotation')
  painted.length = 0
  app.run(0.3)
  assert.ok(painted.includes('Floor 3'))
  app.run(3, 0.1)
  app.click('Previous year')
  assert.deepEqual(years, [2026])
  painted.length = 0
  app.run(0.3)
  assert.ok(painted.includes('2025'), 'the lift says where it goes')
  app.wait(620)
  await flush()
  painted.length = 0
  app.run(5, 0.05)
  assert.equal(app.marks, 'SAMPLE PARTIAL · 2025')
  assert.ok(painted.includes('1,204 left'))
  assert.equal(app.running, true)
  app.key('Escape')
  assert.equal(app.running, false)
  assert.equal(app.timers.size, 0)
})

test('in January the recap opens on the year just over, the new one a step away', async t => {
  assert.deepEqual(['2026-12-31', '2027-01-01', '2027-01-31', '2027-02-01'].map(recapYear), [2026, 2026, 2026, 2027])
  const years = []
  overlay(t, async (year) => { years.push(year); return sampleRecap(year) }, { first: 2025 })
  await flush()
  assert.deepEqual(years, [2025])
})
