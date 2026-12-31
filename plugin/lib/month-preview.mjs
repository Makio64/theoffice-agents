// A first Month can draw the calendar well before project and commit attribution
// finishes. Only the running counts go on this card. It never becomes OfficeFacts.
import { fmtAgentTime } from './format.mjs'
import { pageDays } from './period.mjs'
import { rootSvg } from './svg.mjs'
import { HEAD, K, ROLE, SKY, clamp, paint, r1, roomHeader, sceneHeader, textW, txt, use } from './svg-kit.mjs'
import { previewCalendar } from './svg-month.mjs'

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined
const center = ' text-anchor="middle"'

// The directory's brass and felt, with room for each number to change without
// moving the next. An em dash means the corresponding reader has yet to report.
function scoreboard(x, y, w, h, rows) {
  const cx = x + w / 2
  const pitch = Math.min(Math.floor((h - 8) / rows.length), 36)
  const size = r1(Math.min(6, (w - 5) / textW('Agent time', 1), pitch / 4))
  const height = pitch * rows.length + 8
  const top = y + Math.floor((h - height) / 2)
  let s = paint([[x + 1, top + 2, w, height, '#000/.3'], [x, top, w, height, '#8f6d43'],
    [x, top, w, 1, '#f7d47c'], [x, top + 1, w, 1, '#c9a26b'], [x + 2, top + 2, w - 4, height - 4, '#1d1916']])
  rows.forEach(([label, value, color], i) => {
    const row = top + 4 + pitch * i
    const shown = value ?? '—'
    const big = r1(Math.min(pitch * 0.4, (w - 7) / textW(shown, 1)))
    if (i) s += paint([[x + 5, row, w - 10, 1, K.part]])
    s += txt(cx, row + pitch * 0.34, label, size, K.groupText, center)
    s += txt(cx, row + pitch * 0.84, shown, big, value == null ? ROLE.dim : color, center + ' font-weight="bold"')
  })
  return s
}

export function renderMonthPreview(p, { width = 640, night = false } = {}) {
  const px = clamp(Math.round(Number(width) || 640), 240, 2400)
  const W = clamp(Math.round(px / 2), 200, 600)
  const today = p.today
  if (typeof today !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(today) || !Number.isFinite(Date.parse(today)) ||
      new Date(today).toISOString().slice(0, 10) !== today) return ''
  const days = pageDays('month', 0, today)
  const ready = !!count(p.files)
  const mins = d => ready ? count(p.days?.[d]) : undefined
  const value = (n, format = String) => ready && count(n) != null ? format(n) : undefined
  const rows = [
    ['Agent time', value(p.minutes, fmtAgentTime), ROLE.busy],
    ['Sessions', value(p.sessions), ROLE.title],
    ['Interns', value(p.subagents), ROLE.intern],
    ['Prompts', value(p.prompts), ROLE.accent],
    ['Commits', value(p.commits), ROLE.ship],
  ]
  const ctx = { f: { now: { local_date: today } }, W, night, id: 'mp-', defs: new Map(), animate: false, card: true, roof: 1 }
  const top = SKY + 5
  const roomW = W - 20
  const y = top + HEAD + 8
  const calendar = previewCalendar(ctx, 14, y, Math.min(roomW, 220 + (roomW - 220) * 0.7), days, mins)
  const floor = y + calendar.h + 9
  const H = floor + 7
  const info = [['Updating Month', ROLE.accent], [ready ? 'Partial totals' : 'Reading sessions', ROLE.title]]
  let body = sceneHeader(ctx, 0, { view: 'Month', shift: 'Partial totals', info, groundY: H }).svg
  body += paint([[10, top, roomW, floor - top, K.wall], [10, floor - 14, roomW, 14, K.wallLow],
    [10, floor, roomW, 7, K.slab], [10, floor, roomW, 2, K.wood], [10, floor + 2, roomW, 1, K.woodD]])
  const seen = days.filter(d => mins(d) > 0).length
  const activity = seen ? [[`${seen} day${seen === 1 ? '' : 's'} with agent time so far`]] : []
  body += roomHeader(ctx, { name: 'WALL CALENDAR', color: ROLE.busy }, 10, top, roomW, activity)
  const x = 14 + calendar.w + 5
  const w = W - 14 - x
  body += calendar.svg + scoreboard(x, y, w, calendar.h - 14, rows)
  body += use(ctx, 'mo-clawd', x, floor - 15)
  if (w >= 44) body += use(ctx, 'plant', x + w - 11, floor - 12)
  const alt = ['The Office', 'Month in progress', ...rows.filter(([, n]) => n != null).map(([label, n]) => `${label} ${n}`)].join(' · ')
  return rootSvg(ctx, { px, h: Math.round(H * px / W), H, alt, data: ' data-month-preview="1"' }, body)
}
