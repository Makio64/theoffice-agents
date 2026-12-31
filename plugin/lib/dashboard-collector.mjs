// The shared server outlives its tabs. A major GC frees the JS objects but
// malloc can hold hundreds of MiB of empty pages after reading a large Month.
// Use one disposable reader for the visible session. No listener, token or
// second dashboard. The server alone owns the menu, actions and revisions.
import { fork } from 'node:child_process'
import { DESK_SOURCE } from './agents.mjs'
import { collect } from './collect.mjs'
import { createHistoryWatch } from './dashboard-watch.mjs'

// V8's structured clone preserves object identity but skips symbol keys.
// Pass private sources as references to the matching desks and helpers.
// They must never become enumerable string fields on the returned facts.
function sourcesOf(facts) {
  const sources = []
  for (const desk of facts.live?.desks ?? []) {
    if (desk[DESK_SOURCE]) sources.push([desk, desk[DESK_SOURCE]])
    for (const intern of desk.interns ?? []) {
      if (intern[DESK_SOURCE]) sources.push([intern, intern[DESK_SOURCE]])
    }
  }
  return sources
}

if (process.send && process.argv[2] === '--office-history') {
  const historyWatch = createHistoryWatch()
  const readerMemo = {}
  process.once('disconnect', () => process.exit(0))
  process.on('message', async options => {
    if (options.resetCache) historyWatch?.clear()
    try {
      const facts = await collect({
        ...options, historyWatch, readerMemo, stopsWithParent: true, parallelHistory: true,
        historyIndex: true, nativeHistory: true, backgroundNovi: true,
        onNovi: (arg, res) => { try { process.send?.({ type: 'novi', arg, count: res?.list?.length ?? 0 }) } catch {} },
      })
      process.send({ facts, sources: options.deskSources ? sourcesOf(facts) : [] })
    } catch {
      process.send({ failed: true })
    }
  })
}

// The dashboard serializes reads, including the retry on an invalid cache.
// Never treat a transport error as a reason to clear the user's cache.
export function dashboardCollector({ onNovi } = {}) {
  let child, pending
  function start() {
    const reader = fork(new URL(import.meta.url), ['--office-history'], {
      serialization: 'advanced', execArgv: ['--max-semi-space-size=8'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    })
    function stopped() {
      if (reader !== child) return
      child = null
      pending?.resolve({ error: true })
      pending = null
    }
    reader.once('error', stopped)
    reader.once('exit', stopped)
    reader.on('message', (msg) => {
      if (reader !== child) return
      if (msg?.type === 'novi') { onNovi?.(msg.arg, msg.count); return }
      if (!pending) return
      const { failed, facts, sources } = msg
      const job = pending
      pending = null
      if (failed) return job.reject(new Error('Could not collect history'))
      for (const [desk, source] of sources) desk[DESK_SOURCE] = source
      job.resolve(facts)
    })
    return reader
  }
  return {
    read(options) {
      if (pending) throw new Error('Concurrent dashboard history reads')
      try { child ??= start() } catch { return collect(options) }
      const job = pending = Promise.withResolvers()
      child.send(options, error => {
        if (error && pending === job) this.close()
      })
      return job.promise
    },
    close() {
      if (!child) return
      child.kill()
      child = null
      pending?.resolve({ error: true })
      pending = null
    },
  }
}
