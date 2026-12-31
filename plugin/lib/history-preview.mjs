// The Month pane needs counts while the full project rollup is still waiting
// for parents, file paths and Git. Nothing here is a cache entry or an export.
import { fullBucket } from './cache.mjs'
import { localDay } from './buckets.mjs'

export function historyPreview(days, publish) {
  const allowed = new Set(days)
  const summary = { today: days.at(-1), files: 0, sessions: 0, subagents: 0, prompts: 0, minutes: 0, days: {} }
  const seen = new Set()
  const sessions = new Set()
  const copies = new Map()
  const order = new Map()
  const daily = {}
  const commits = new Set()
  let ms = 0

  function record(f, e) {
    // An early worker result will also pass through the ordered collector.
    if (!e || seen.has(f.key)) return
    seen.add(f.key)
    const main = e.kind === 'main'
    const id = e.ag ? e.ag + ':' + e.sid : e.sid
    let active = false
    for (const d in e.days) {
      if (!allowed.has(d)) continue
      active = true
      const b = fullBucket(e.days[d])
      let delta = b.a
      let prompts = main ? b.p : 0
      if (main && !e.ag) {
        // A resumed Claude session can have diverging copies. The final
        // rollup keeps the largest bucket each day, in walk order on ties.
        const key = id + ':' + d
        const prev = copies.get(key)
        const index = order.get(f.key) ?? Infinity
        if (prev) {
          delta -= prev.ms
          if (delta < 0 || (!delta && index >= prev.index)) continue
          prompts -= prev.prompts
        }
        copies.set(key, { ms: b.a, prompts: b.p, index })
      }
      summary.prompts += prompts
      ms += delta
      daily[d] = (daily[d] ?? 0) + delta
      summary.days[d] = Math.round(daily[d] / 60_000)
    }
    const firstActive = active && !summary.sessions && !summary.subagents
    if (active) {
      if (main) sessions.add(id)
      else summary.subagents++
    }
    summary.files++
    summary.sessions = sessions.size
    summary.minutes = Math.round(ms / 60_000)
    publish(summary, firstActive)
  }

  function seedFile(f, cache) {
    if (f.kind === 'main') order.set(f.key, order.size)
    const e = cache.files[f.key]
    if (e && e.partial == null && e.ino === f.st.ino && e.size === f.st.size && e.mtime === f.st.mtimeMs) record(f, e)
  }

  return {
    record,
    seedFile,
    // Show the matching checkpoints before waiting for a large worker batch.
    seed(files, cache) {
      for (const f of files) seedFile(f, cache)
    },
    repo(list) {
      for (const c of list) if (allowed.has(localDay(c.ms))) commits.add(c.sha)
      summary.commits = commits.size
      publish(summary, false)
    },
  }
}
