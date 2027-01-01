// One request from office-daemon, on a private pipe. Only the collector knows
// which sessions, helpers and meetings occupied each slot. The dashboard's
// public projection strips local paths before the result leaves this process.
import { pathToFileURL } from 'node:url'
import { collect } from './collect.mjs'
import { publicFactsOf } from './dashboard.mjs'

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const range = process.argv[2]
  if (!['yesterday', 'week', 'month'].includes(range)) process.exit(2)
  const facts = await collect({
    view: 'all', range, timeline: true, novi: false, stopsWithParent: true,
    parallelHistory: true, nativeHistory: true,
  })
  if (facts.error || !facts.timeline) process.exit(1)
  process.stdout.write(JSON.stringify(publicFactsOf(facts)))
}
