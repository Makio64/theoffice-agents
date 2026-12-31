import test from 'node:test'
import assert from 'node:assert/strict'
import { historyPreview } from '../plugin/lib/history-preview.mjs'

const days = ['2026-11-30', '2026-12-01', '2026-12-02']
function file(key) {
  return { key, kind: 'main', st: { ino: 1, mtimeMs: 2, size: 3 } }
}
function entry(sid, a, p, extra = {}) {
  return { sid, kind: 'main', ino: 1, mtime: 2, size: 3, ct: 'private title', cwds: { '/private/path': 1 },
    days: { [days[0]]: { a, p }, '2026-10-31': { a: 86400000, p: 200 } }, ...extra }
}

test('preview seeds only unchanged checkpoints, deduplicates workers and keeps the largest Claude day in walk order', () => {
  const updates = []
  const preview = historyPreview(days, data => updates.push(structuredClone(data)))
  const files = ['first', 'second', 'third', 'other', 'sub', 'partial'].map(file)
  const second = entry('same', 60_000, 9)
  preview.seed(files, { files: {
    first: entry('same', 900_000, 5, { size: 99 }),
    second,
    third: entry('same', 600_000, 3, { ino: 12 }),
    other: entry('other', 600_000, 1, { mtime: 0 }),
    partial: entry('old', 120_000, 1, { partial: 1 }),
  } })
  assert.deepEqual(updates, [{ today: days[2], files: 1, sessions: 1, subagents: 0, prompts: 9, minutes: 1, days: { [days[0]]: 1 } }])
  preview.record(files[1], second)
  assert.equal(updates.length, 1)
  preview.record(files[2], entry('same', 120_000, 4))
  assert.equal(updates.at(-1).prompts, 4)
  preview.record(files[0], entry('same', 120_000, 3))
  preview.record(files[3], entry('same', 29_000, 1, { ag: 'codex' }))
  preview.record(files[4], entry('same', 29_000, 5, { kind: 'sub' }))
  assert.deepEqual(updates.at(-1), { today: days[2], files: 5, sessions: 2, subagents: 1, prompts: 4, minutes: 3, days: { [days[0]]: 3 } })
  assert.doesNotMatch(JSON.stringify(updates), /private|same|other|subagent_id/)
})

test('preview leaves unseen days and Git unknown, then counts each in-range commit once across repos', () => {
  const updates = []
  const preview = historyPreview(days, data => updates.push(structuredClone(data)))
  preview.record(file('now'), entry('abc', 0, 1))
  assert.deepEqual(updates[0].days, { [days[0]]: 0 })
  assert.equal(updates[0].commits, undefined)
  const commit = { sha: 'one', ms: new Date(2026, 11, 1).getTime() }
  preview.repo([commit, { sha: 'old', ms: 0 }])
  preview.repo([commit, { ...commit, sha: 'two' }])
  assert.deepEqual(updates.map(p => p.commits), [undefined, 1, 2])
})
