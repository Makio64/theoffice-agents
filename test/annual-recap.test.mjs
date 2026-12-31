import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { annualRecap, sampleRecap } from '../plugin/lib/annual-recap.mjs'
import { collect } from '../plugin/lib/collect.mjs'
import { cacheFile } from '../plugin/lib/cache.mjs'
import { FROZEN, SID, assistant, buildFakeClaude, cleanup, enc, human, text, toolUse, writeJson, writeLines } from './helpers/fake-claude.mjs'

process.env.TZ = 'Europe/Paris'
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME', 'KIMI_CODE_HOME', 'KIMI_SHARE_DIR', 'GROK_HOME', 'THEOFFICE_HOME', 'THEOFFICE_CLAUDE_DIR', 'THEOFFICE_NO_GIT']) delete process.env[name]

function fixture(t, withGit = false) {
  const fx = buildFakeClaude({ withGit })
  t.after(() => cleanup(fx.root))
  return fx
}

const options = { year: 2024, now: FROZEN, cacheDir: null, git: false }
const codex = (timestamp, type, payload) => ({ timestamp, type, payload })
const ms = Date.parse('2024-03-02T09:00:00Z')
const instant = (day, m = 0) => '2024-' + day + 'T11:0' + m + ':00.000Z'

test('a leap year uses local buckets, keeps resumed sessions, separates interns and filters before ranking', async (t) => {
  const fx = fixture(t)
  const home = path.join(fx.root, 'annual-home')
  const claudeDir = path.join(home, '.claude')
  const opts = { ...options, home, agents: ['claude', 'codex'] }
  const project = path.join(claudeDir, 'projects', enc(fx.repo))
  writeLines(path.join(project, SID.A + '.jsonl'), [
    human(instant('02-28'), 'go', fx.repo),
    assistant(instant('02-28', 4), fx.repo, { blocks: [toolUse('a', 'Read', { file_path: '/private-name' })] }),
    human(instant('02-29'), [text('💫'), text('go')], fx.repo),
    assistant(instant('02-29', 1), fx.repo, { blocks: [toolUse('b', 'Bash', { command: 'npm test' })] }),
    human(instant('03-01'), '<system-reminder>private context</system-reminder> ok', fx.repo),
    assistant(instant('03-01', 1), fx.repo),
  ], ms)
  writeLines(path.join(project, SID.A, 'subagents', 'agent-abc.jsonl'), [
    human(instant('02-29'), 'an internal task, much longer than the real prompt', fx.repo, { isSidechain: true }),
    assistant(instant('02-29', 5), fx.repo),
  ], ms)
  writeLines(path.join(claudeDir, 'projects', enc(fx.other), SID.B + '.jsonl'), [
    human(instant('02-28'), 'ok', fx.other),
    assistant(instant('02-28', 2), fx.other),
  ], ms)
  // Began in an earlier year. Only this year's prompts and gap-capped activity count.
  writeLines(path.join(home, '.codex', 'sessions', '2023', '10', '01', 'rollout-2023-10-01T09-05-00-' + SID.C + '.jsonl'), [
    codex('2023-10-01T09:05:00Z', 'session_meta', { id: SID.C, cwd: fx.repo }),
    codex('2023-10-01T09:10:00Z', 'event_msg', { type: 'user_message', message: 'x'.repeat(500) }),
    codex(instant('02-29'), 'event_msg', { type: 'item_completed', item: { type: 'UserMessage', content: [text('seven💫!'), { type: 'image', text: 'unrelated data' }] } }),
    codex(instant('02-29', 2), 'event_msg', { type: 'task_complete' }),
  ], ms)
  const r = await annualRecap(opts)
  assert.equal(r.sample, false)
  assert.deepEqual(r.totals, {
    agent_minutes: 30, desk_minutes: 25, sessions: 3, subagents: 1, workflows: 0, prompts: 5, tool_calls: 2,
    files_edited: 0, commits: null, projects: 2, teams: 1, active_days: 3,
  })
  assert.deepEqual(r.teams, [{ name: 'repo', agents: ['claude', 'codex'], minutes: 28, overlap_days: 1, subagents: 1 }])
  assert.deepEqual(r.agents.map((a) => [a.agent, a.minutes, a.percent]), [['claude', 23, 76.7], ['codex', 7, 23.3]])
  assert.deepEqual(r.longest_prompt, { agent: 'codex', chars: 7, day: '2024-02-29' })
  assert.deepEqual(r.longest_session, { agent: 'claude', project: 'repo', minutes: 16, day: '2024-02-28' })
  // who was in on the longest day, hour by hour: main sessions at their desks, the helper counted beside them
  const { hours: clock, ...best } = r.busiest_day
  assert.deepEqual(best, {
    day: '2024-02-29', minutes: 18, sessions: 2, subagents: 1,
    agents: [{ agent: 'claude', minutes: 11, sessions: 1, subagents: 1 }, { agent: 'codex', minutes: 7, sessions: 1, subagents: 0 }],
    projects: [{ name: 'repo', minutes: 18, sessions: 2, subagents: 1 }],
    desks: [{ agent: 'codex', project: 'repo', minutes: 7, hours: [12] }, { agent: 'claude', project: 'repo', minutes: 6, hours: [12] }],
  })
  assert.deepEqual(clock.map((h) => h.minutes), Array.from({ length: 24 }, (_, hour) => (hour === 12 ? 18 : 0)))
  assert.deepEqual(clock[12], { minutes: 18, sessions: 2, subagents: 1 })
  assert.deepEqual(r.busiest_hour, { hour: 12, minutes: 30 })
  assert.equal(r.longest_streak, 3)
  assert.equal(r.prompts_measured, 5)
  assert.deepEqual(r.monthly.slice(0, 4), [0, 24, 6, 0])
  // the same minutes, by clock hour and by day: a day nobody came in is not a day of no minutes
  assert.deepEqual(r.hours, Array.from({ length: 24 }, (_, hour) => (hour === 12 ? 30 : 0)))
  assert.equal(r.daily.length, 366)
  assert.deepEqual(r.daily.slice(57, 62), [null, 6, 18, 6, null])
  assert.deepEqual(r.activities.map((a) => [a.kind, a.percent]), [['reading', 50], ['testing', 50]])
  assert.doesNotMatch(JSON.stringify(r), /private|seven|unrelated|internal task|npm test|annual-home|rollout/)
  const single = await annualRecap({ ...opts, project: 'OTHER' })
  assert.equal(single.totals.agent_minutes, 2)
  assert.equal(single.longest_prompt.chars, 2)
  assert.equal(single.agents[0].percent, 100)
  assert.deepEqual(single.teams, [])
})

test('recap refills old length-free buckets without updating the live cache or exposing prompts and titles', async (t) => {
  const fx = fixture(t, true)
  const opts = { claudeDir: fx.claudeDir, cacheDir: fx.cacheDir, now: FROZEN }
  const month = await collect({ ...opts, view: 'month', git: false, novi: false })
  const file = cacheFile(fx.cacheDir)
  const cache = JSON.parse(fs.readFileSync(file, 'utf8'))
  let measured = 0
  for (const e of Object.values(cache.files)) for (const b of Object.values(e.days)) {
    if (b.pn) measured += b.pn
    delete b.pl
    delete b.pn
  }
  assert.ok(measured > 0)
  fs.writeFileSync(file, JSON.stringify(cache))
  const r = await annualRecap(opts)
  assert.equal(r.year, 2026)
  for (const key of ['sessions', 'prompts', 'tool_calls', 'agent_minutes', 'files_edited', 'workflows', 'subagents']) assert.equal(r.totals[key], month.totals[key])
  assert.equal(r.totals.commits, 2, 'deduplicated by sha across the repo and its clone')
  assert.equal(r.prompts_measured, month.totals.prompts)
  assert.equal(r.longest_prompt.chars, 'hello there (legacy line, no origin)'.length)
  const warm = await annualRecap(opts)
  assert.deepEqual(warm, r)
  const index = fs.readFileSync(path.join(fx.cacheDir, 'recap-counts-v1.json'), 'utf8')
  assert.doesNotMatch(index, /never surface|Build the office|hello there|secret result|\.jsonl|\.claude|\/tmp|\.git|review-flow/)
  for (const [key, [directory, sub, rows, parent]] of Object.entries(JSON.parse(index))) {
    assert.match(key, /^[a-zA-Z0-9_-]{43}$/)
    for (const digest of [directory, parent]) if (digest) assert.match(digest, /^[a-zA-Z0-9_-]{43}$/)
    assert.ok([0, 1].includes(sub))
    assert.ok(rows.flat(Infinity).every(Number.isFinite))
  }
  assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(cache))
  assert.doesNotMatch(JSON.stringify(r), /never surface|Build the office|feat: first desk|review-flow|other@example|hello there|secret result|\.jsonl|\.claude|\/tmp/)
})

test('a preview yields to the dashboard, then completes with the same totals as a single scan', async (t) => {
  const fx = fixture(t)
  const opts = { claudeDir: fx.claudeDir, cacheDir: fx.cacheDir, now: FROZEN, git: false, persist: false }
  const previews = []
  const r = await annualRecap({ ...opts, previewMs: 0, onPreview: (p) => previews.push(p) })
  assert.equal(previews.length, 1)
  assert.equal(previews[0].partial, true)
  assert.ok(previews[0].remaining > 0)
  assert.ok(previews[0].notes[0].includes(String(previews[0].remaining)))
  assert.equal(r.remaining, 0)
  assert.equal(r.partial, false)
  assert.ok(r.longest_prompt.chars > 0)
  assert.deepEqual(r, await annualRecap(opts))
  assert.equal(fs.existsSync(path.join(fx.cacheDir, 'recap-counts-v1.json')), false)
})

test('a fresh worker resumes measured files without a read budget and invalidates a changed file', async (t) => {
  const fx = fixture(t)
  const home = path.join(fx.root, 'annual-home')
  const opts = { home, cacheDir: fx.cacheDir, now: FROZEN, agents: 'codex', git: false }
  const file = path.join(home, '.codex', 'sessions', '2026', '10', '24', 'rollout-2026-10-24T09-05-00-' + SID.C + '.jsonl')
  const prompt = (message) => codex(FROZEN, 'event_msg', { type: 'user_message', message })
  const lines = [codex(FROZEN, 'session_meta', { id: SID.C, cwd: fx.repo }), prompt('setup')]
  writeLines(file, lines, Date.parse(FROZEN))
  await collect({ ...opts, view: 'month', novi: false })
  const live = cacheFile(fx.cacheDir)
  const cache = JSON.parse(fs.readFileSync(live, 'utf8'))
  for (const e of Object.values(cache.files)) for (const b of Object.values(e.days)) {
    delete b.pl
    delete b.pn
  }
  fs.writeFileSync(live, JSON.stringify(cache))
  const first = await annualRecap(opts)
  assert.equal(first.longest_prompt.chars, 5)
  const previews = []
  const next = { ...opts, previewMs: 0, onPreview: (p) => previews.push(p) }
  assert.deepEqual(await annualRecap(next), first)
  assert.equal(previews.length, 0)
  writeLines(file, [...lines, prompt('longer message')], Date.parse(FROZEN))
  const updated = await annualRecap(next)
  assert.equal(previews[0].remaining, 1)
  assert.equal(updated.longest_prompt.chars, 14)
  assert.equal(updated.prompts_measured, 2)
  assert.equal(fs.readFileSync(live, 'utf8'), JSON.stringify(cache))
})

test('missing text stays unavailable, consecutive Grok chunks form one prompt and the next January is excluded', async (t) => {
  const fx = fixture(t)
  const home = path.join(fx.root, 'annual-home')
  const folder = path.join(home, '.grok', 'sessions', encodeURIComponent(fx.repo), 'session')
  writeJson(path.join(folder, 'summary.json'), { info: { id: 'session', cwd: fx.repo } })
  const chunk = (timestamp, content) => ({ timestamp, update: { sessionUpdate: 'user_message_chunk', content } })
  writeLines(path.join(folder, 'updates.jsonl'), [
    chunk('2024-12-31T22:59:01Z', text('hi')),
    chunk('2024-12-31T22:59:02Z', text('🙂')),
    { timestamp: '2024-12-31T22:59:03Z', update: { sessionUpdate: 'turn_completed' } },
    chunk('2024-12-31T22:59:04Z', { type: 'image', data: 'secret' }),
    { timestamp: '2024-12-31T22:59:05Z', update: { sessionUpdate: 'turn_completed' } },
    chunk('2024-12-31T23:00:00Z', text('This belongs to January in Paris.')),
  ], Date.parse('2024-12-31T23:00:00Z'))
  const r = await annualRecap({ ...options, home, agents: 'grok' })
  assert.deepEqual(r.longest_prompt, { agent: 'grok', day: '2024-12-31', chars: 3 })
  assert.equal(r.prompts_measured, 1)
  assert.equal(r.totals.prompts, 2)
  assert.ok(r.notes.includes('Some prompt lengths are unavailable.'))
})

test('Cursor, Gemini CLI, Antigravity and Kimi measure only explicit user text', async (t) => {
  const fx = fixture(t)
  const home = path.join(fx.root, 'annual-home')
  const day = instant('02-29')
  const long = 'internal metadata'.repeat(40)
  writeLines(path.join(home, '.cursor', 'projects', 'project', 'agent-transcripts', 'session.jsonl'), [
    { role: 'user', message: { content: [text('<user_query>\nHi 💫\n</user_query>' + long)] } },
    { role: 'user', message: { content: [{ type: 'tool_result', content: long }] } },
  ], ms)
  writeLines(path.join(home, '.gemini', 'antigravity', 'brain', SID.A, '.system_generated', 'logs', 'transcript.jsonl'), [
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', created_at: day, content: 'Once' },
    { type: 'USER_INPUT', source: 'MODEL', created_at: day, content: long },
  ], ms)
  writeJson(path.join(home, '.gemini', 'tmp', 'profile', 'chats', 'session-1.json'), {
    messages: [{ timestamp: day, type: 'user', content: [text('Twice')] }],
  }, ms)
  writeLines(path.join(home, '.kimi-code', 'sessions', 'project', 's', 'wire.jsonl'), [
    { type: 'turn.prompt', origin: { kind: 'user' }, time: day, input: [text('six!'), text('!!')] },
    { type: 'turn.prompt', origin: { kind: 'tool' }, time: day, input: [text(long)] },
  ], ms)
  const r = await annualRecap({ ...options, home, agents: ['cursor', 'gemini', 'kimi'] })
  assert.equal(r.totals.prompts, 4)
  assert.equal(r.prompts_measured, 4)
  assert.deepEqual(r.longest_prompt, { agent: 'kimi', day: '2024-02-29', chars: 6 })
  assert.equal(r.teams.length, 0, 'unresolved working directories cannot establish a project team')
  assert.ok(r.notes.includes('Cursor activity times are estimated.'))
})

test('empty years stay empty, invalid years fail and only an explicit sample contains demo data', async (t) => {
  const fx = fixture(t)
  const r = await annualRecap({ ...options, claudeDir: fx.claudeDir })
  assert.deepEqual(r.projects, [])
  assert.deepEqual(r.agents, [])
  assert.equal(r.totals.agent_minutes, 0)
  assert.equal(r.longest_session, null)
  assert.equal(r.longest_prompt, null)
  assert.equal(r.busiest_day, null)
  assert.equal(r.sample, false)
  for (const year of [2027, 2024.2, '2023', null, 1999]) await assert.rejects(annualRecap({ ...options, year }), /Invalid recap year/)
  const demo = sampleRecap(2025)
  assert.equal(demo.sample, true)
  assert.equal(demo.year, 2025)
  assert.deepEqual(demo, sampleRecap(2025))
  const sum = (list) => list.reduce((a, b) => a + b, 0)
  assert.equal(sum(demo.monthly), demo.totals.agent_minutes)
  // its days and hours tell the same year as its totals
  for (const year of [2023, 2024, 2026]) {
    const { daily, hours, monthly, totals, busiest_day: best, longest_streak: streak } = sampleRecap(year)
    const day = (i) => new Date(Date.UTC(year, 0, 1 + i)), worked = daily.filter((m) => m !== null)
    assert.equal(daily.length, year % 4 ? 365 : 366)
    assert.equal(worked.length, totals.active_days)
    assert.deepEqual(monthly.map((_, month) => sum(daily.filter((m, i) => m && day(i).getUTCMonth() === month))), monthly)
    assert.equal(day(daily.indexOf(Math.max(...worked))).toISOString().slice(0, 10), best.day)
    assert.equal(Math.max(...worked), best.minutes)
    assert.equal(Math.max(...daily.map((m) => (m === null ? ' ' : 'x')).join('').split(' ').map((run) => run.length)), streak)
    assert.equal(sum(hours), totals.agent_minutes)
    assert.equal(hours.indexOf(Math.max(...hours)), 22)
    // the longest day holds the longest session, and its crew's time adds up to it
    for (const list of [best.agents, best.projects]) assert.equal(sum(list.map((row) => row.minutes)), best.minutes)
    for (const list of [best.agents, best.projects]) assert.deepEqual([sum(list.map((row) => row.sessions)), sum(list.map((row) => row.subagents))], [best.sessions, best.subagents])
    assert.equal(best.desks.length, best.sessions)
    assert.ok(best.hours.every((h) => h.minutes <= 60 * (h.sessions + h.subagents)), 'nobody works more than an hour in an hour')
    const { project, agent, minutes, day: date } = sampleRecap(year).longest_session
    assert.deepEqual([best.desks[0].project, best.desks[0].agent, best.desks[0].minutes, best.day], [project, agent, minutes, date])
  }
})

test('a dashboard shutdown cancels pending and in-progress historical reads', async (t) => {
  const fx = fixture(t)
  const controller = new AbortController()
  const opts = { ...options, claudeDir: fx.claudeDir, signal: controller.signal }
  const scan = annualRecap(opts)
  controller.abort()
  await assert.rejects(scan, { name: 'AbortError' })
  await assert.rejects(annualRecap(opts), { name: 'AbortError' })
})
