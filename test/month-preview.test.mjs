import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderMonthPreview } from '../plugin/lib/month-preview.mjs'
import { pageDays } from '../plugin/lib/period.mjs'

const empty = { today: '2027-01-02', files: 0, sessions: 0, subagents: 0, prompts: 0, minutes: 0, days: {} }
const partial = {
  ...empty, files: 3, sessions: 2, subagents: 1, prompts: 7, minutes: 198,
  days: { '2026-12-31': 198, '2027-01-01': 0 },
}

test('Month opens with its actual calendar, then updates without shifting the layout or claiming final results', () => {
  const start = renderMonthPreview(empty)
  assert.match(start, /data-month-preview="1"/)
  assert.match(start, /DEC 2026 – JAN 2027/)
  assert.match(start, /Reading sessions/)
  assert.equal(start.match(/still counting/g).length, 33)
  assert.doesNotMatch(start, /no agent-time|0m|>0<|busiest day|gold-star day/)
  const next = renderMonthPreview(partial)
  assert.equal(next.match(/viewBox="[^"]+"/)[0], start.match(/viewBox="[^"]+"/)[0])
  assert.match(next, /Partial totals/)
  assert.match(next, /Agent time 3.3h · Sessions 2 · Interns 1 · Prompts 7/)
  assert.match(next, /31 Dec · 3.3h agent-time so far/)
  assert.match(next, /1 Jan · 0m agent-time so far/)
  assert.match(next, /2 Jan \(today\) · still counting/)
  assert.doesNotMatch(next, /Commits \d|busiest day|gold-star day|mo-crown/)
  assert.match(renderMonthPreview({ ...partial, commits: 0 }), /Commits 0/)
  assert.match(renderMonthPreview({ ...partial, commits: 12 }), /Commits 12/)
})

test('every seasonal preview is deterministic, static and compact across pane widths', () => {
  for (let m = 1; m <= 12; m++) {
    const today = new Date(Date.UTC(2028, m, 0)).toISOString().slice(0, 10)
    const days = Object.fromEntries(pageDays('month', 0, today).map(d => [d, 1234]))
    const data = { ...partial, today, days }
    for (const width of [320, 729, 2400]) {
      const opts = { width, night: width !== 729 }
      const svg = renderMonthPreview(data, opts)
      assert.match(svg, new RegExp(`^<svg [^>]*width="${width}" height="\\d+"`))
      assert.ok(svg.length < 50_000, `${today} at ${width}px had ${svg.length} characters`)
      assert.doesNotMatch(svg, /<animate|<set\b|<script|\son[a-z]+=|href="(?!#)|undefined|NaN|Infinity/i)
      assert.equal(svg, renderMonthPreview(data, opts))
    }
  }
})

test('malformed preview data never reaches markup', () => {
  const bad = '"><script>alert(42)</script>'
  assert.equal(renderMonthPreview({ ...partial, today: bad }), '')
  assert.equal(renderMonthPreview({ ...partial, today: '2026-02-31' }), '')
  const svg = renderMonthPreview({ ...partial, prompts: bad, sessions: -1, days: { '2027-01-01': bad } })
  assert.doesNotMatch(svg, /script|alert|Sessions -1/)
})
