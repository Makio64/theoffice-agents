/**
 * The replay's clock and its reel, from the snapshot's timeline (plugin/lib/voxel-dashboard.mjs lapseTimeline). The
 * replay itself is the pixel office's own drawing (renderTimelapse), played by the scene; these are the words and the
 * lanes the page shows beside it.
 */
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Slot i of a replay as its clock says it: 'Sun 09:15', 'Tue 27 16:00' for a month (model.mjs lapseSlot). */
export function lapseClock(timeline, i) {
  const days = timeline?.days?.length ? timeline.days : ['1970-01-01']
  const slotMin = Math.max(1, timeline?.slotMinutes || 60), perDay = Math.max(1, Math.round(1440 / slotMin))
  const n = Math.min(days.length * perDay - 1, Math.max(0, Math.floor(timeline?.start || 0) + Math.floor(i)))
  const date = days[Math.min(days.length - 1, Math.floor(n / perDay))]
  const min = (n % perDay) * slotMin
  const hm = `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
  const d = new Date(`${date}T12:00:00Z`)
  return { date, hour: Math.floor(min / 60), label: timeline?.kind === 'month' ? `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${hm}` : `${WEEKDAY[d.getUTCDay()]} ${hm}` }
}

/** The reel's lanes: sessions at work, interns and commits in each slot. */
export function lapseLanes(timeline) {
  const slots = Math.max(1, timeline?.slots || 1)
  const lanes = { sessions: new Array(slots).fill(0), interns: new Array(slots).fill(0), commits: new Array(slots).fill(0) }
  for (const desk of timeline?.desks ?? []) {
    for (const [from, to] of desk.runs ?? []) for (let s = Math.max(0, from); s < Math.min(slots, to); s++) lanes.sessions[s]++
    const points = desk.interns ?? []
    points.forEach(([at, count], k) => { const until = points[k + 1]?.[0] ?? slots; for (let s = Math.max(0, at); s < Math.min(slots, until); s++) lanes.interns[s] += count })
  }
  for (const c of timeline?.commits ?? []) if (c.slot >= 0 && c.slot < slots) lanes.commits[c.slot] += c.n
  return lanes
}
