// The website's sample office: built by vite.config.js from the plugin's sample facts, through the plugin's own
// snapshot and drawings (sample.mjs), so the page shows what a real office would, with nothing read from this machine.
// The live building comes with the page; a replay is fetched when its range is first played.
// The live building and replays are fetched lazily so local mode never downloads or parses the sample bundle.
const LAPSES = {
  yesterday: () => import('virtual:office-sample/yesterday'),
  week: () => import('virtual:office-sample/week'),
  month: () => import('virtual:office-sample/month'),
}
let livePromise = null
const loadLive = () => (livePromise ??= import('virtual:office-sample/live').then(module => module.default))
/** The sample's live building, as a promise. */
export const demoLive = () => loadLive()
/** The sample snapshot for a tab, as a promise: the live building (`quiet`: with its names alone), or a replay of `range`. */
export function demoSnapshot({ view = 'live', range = 'week', quiet = false } = {}) {
  if (view === 'timelapse') return (LAPSES[range] ?? LAPSES.week)().then(module => module.default)
  return quiet ? import('virtual:office-sample/quiet').then(module => module.default) : loadLive()
}
