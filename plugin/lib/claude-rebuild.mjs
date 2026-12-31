// Only large, uncached rebuilds reach this module. The collector owns every
// cache write and the final traversal order. Workers only read new files.
import { availableParallelism } from 'node:os'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { newClaudeRecord, syncClaude } from './collect.mjs'
import { historyPipe, readNativeClaude, readNativeHistory } from './native-history.mjs'
import { syncAgentLines, READERS } from './agents.mjs'
import { localDay } from './buckets.mjs'

if (parentPort && workerData?.officeRebuild) {
  const scratch = {}
  let native = workerData.nativeHistory
  const pipe = native ? historyPipe(workerData.codex) : null
  parentPort.on('message', async batch => {
    if (batch === null) {
      await pipe?.close()
      parentPort.close()
      return
    }
    // Decompress and parse each batch on its own lane. Never feed a
    // compressed file to the plain JSONL reader on a failed native scan.
    if (workerData.codex) {
      const items = batch.map(f => ({ f }))
      const ctx = { cache: { files: {} }, fromMs: workerData.fromMs, readScratch: scratch, checkpoint() {} }
      try {
        await readNativeHistory(ctx, READERS.codex, workerData.home, items, (item, entry) => {
          item.result = { entry, bytes: item.f.st.size }
        }, item => { item.result = { retry: true } }, pipe)
        parentPort.postMessage(items.map(item => item.result))
      } catch {
        parentPort.postMessage(null)
      }
      return
    }
    let ready
    if (native) {
      try { ready = await readNativeClaude(batch, workerData.fromMs, scratch, newClaudeRecord, pipe) } catch {}
      if (!ready) native = false
    }
    const results = batch.map(f => {
      if (ready?.has(f)) return ready.get(f)
      const cache = { files: {} }
      const result = workerData.home
        ? syncAgentLines({ cache, readScratch: scratch }, READERS[workerData.home.agent], workerData.home, f, workerData.fromMs)
        : syncClaude(cache, f, workerData.fromMs, undefined, scratch)
      // An interrupted read never populates the cache. Retry in the normal
      // collector instead of persisting a partially applied entry.
      return cache.files[f.key] ? result : null
    })
    parentPort.postMessage(results)
  })
}

export function rebuildClaude(ctx, missing, early) {
  return rebuild(ctx, missing, undefined, { early, maxWorkers: ctx.nativeHistory ? 8 : 6 })
}

// Give the calendar a spread of short sessions before tackling the biggest
// transcripts. File times affect scheduling only. All displayed days still
// come from complete rows, and publish() keeps the original cache order.
function firstDays(files) {
  const days = new Set()
  const early = [], rest = []
  for (const f of files) {
    if (f.kind === 'main' && f.st.size > 0 && f.st.size <= (1 << 20) && days.size < 62) {
      const day = localDay(f.st.mtimeMs)
      if (!days.has(day)) {
        early.push(f)
        days.add(day)
        continue
      }
    }
    rest.push(f)
  }
  return early.concat(rest)
}

// Keep the worker queue independent of the ordered pass for live desks,
// titles, archive retries and files which grew during the scan.
export async function rebuildAgentLogs(ctx, home, missing, options) {
  const byFile = options?.retryArchive && new Map(missing.map(item => [item.f, item]))
  const ready = await rebuild(ctx, missing.map(item => item.f), home, {
    ...options, retryArchive: byFile && (f => options.retryArchive(byFile.get(f))),
  })
  if (!ready?.size) return
  ctx.changed = true
  for (const item of missing) if (ready.has(item.f)) item.left = 0
}

async function rebuild(ctx, missing, home, { maxWorkers = 6, progress = ctx.progress, early, fromMs = ctx.fromMs, retryArchive } = {}) {
  const jobs = early?.size ? missing.filter(f => !early.has(f)) : missing
  const codex = !!retryArchive
  const nativeHistory = (!home || codex) && ctx.nativeHistory === true
  const cpus = availableParallelism()
  const budget = codex ? Math.ceil(cpus / 3) : Math.floor(cpus * (nativeHistory ? 0.6 : 0.5))
  const count = Math.min(maxWorkers, budget, jobs.length)
  if (count < 2) return
  const queue = ctx.preview && !home ? firstDays(jobs) : jobs
  // Several batches per worker keep an unusually large file from stranding
  // the rest of the pool. Each worker reuses the same native process.
  const limit = nativeHistory
    ? Math.min(64 << 20, Math.max(1, Math.ceil(missing.reduce((n, f) => n + f.st.size, 0) / (count * 2))))
    : 16 << 20
  let next = 0
  const completed = new Map(early)
  if (early) for (const [f, r] of early) progress?.advance(r.bytes, f.st.size)
  // The first known cwd in a folder is a fallback for sessions missing
  // their own. Keep that order in checkpoints regardless of worker speed.
  let written = 0
  function publish(final = false) {
    while (written < missing.length) {
      const f = missing[written]
      if (!final && !completed.has(f)) break
      written++
      const r = completed.get(f)
      if (!r) { completed.delete(f); continue }
      ctx.cache.files[f.key] = r.entry
      ctx.grew += r.bytes
    }
  }
  async function lane() {
    let worker
    try {
      worker = new Worker(new URL(import.meta.url), {
        execArgv: [], workerData: { officeRebuild: true, fromMs, home, nativeHistory, codex },
      })
      let answer
      const stopped = () => answer?.resolve(null)
      worker.once('error', stopped)
      worker.once('exit', stopped)
      const exited = new Promise(resolve => worker.once('exit', resolve))
      worker.on('message', results => answer.resolve(results))
      // A small first batch gets the first real days onto the calendar
      // without waiting for all the files in a full-size native batch.
      let budget = ctx.preview && nativeHistory ? Math.min(limit, 8 << 20) : limit
      while (next < queue.length) {
        const batch = []
        let bytes = 0
        while (next < queue.length && batch.length < (nativeHistory ? 128 : 32) && bytes < budget) {
          const f = queue[next++]
          batch.push(f)
          bytes += f.st.size
        }
        budget = limit
        answer = Promise.withResolvers()
        worker.postMessage(batch)
        const results = await answer.promise
        for (const [i, f] of batch.entries()) {
          const r = results?.[i]
          if (r?.retry) {
            retryArchive(f)
            completed.set(f, null)
            continue
          }
          completed.set(f, r)
          if (r) {
            ctx.preview?.record(f, r.entry)
            progress?.advance(r.bytes, f.st.size)
          }
        }
        publish()
        ctx.checkpoint()
        if (!results) return
      }
      worker.postMessage(null)
      await exited
      worker = null
    } catch {
      // Unavailable workers leave all unfinished files for the normal pass.
    } finally { await worker?.terminate() }
  }
  await Promise.all(Array.from({ length: count }, lane))
  publish(true)
  return completed
}
