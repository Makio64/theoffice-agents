import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PROVIDERS, STATUS, VIEWS, escapeHtml, minutesLabel } from '../site/voxel/data.js'

test('Voxel manifests and installation guides match the package version', () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
  const { version } = JSON.parse(read('package.json'))
  for (const file of ['package.json', 'agent-plugin/plugin.json', 'agent-plugin/.claude-plugin/plugin.json']) {
    assert.equal(JSON.parse(read(`extensions/voxel/${file}`)).version, version, file)
  }
  for (const file of ['site/voxel/README.md', 'extensions/voxel/README.md', 'extensions/voxel/agent-plugin/README.md']) {
    const guide = read(file)
    assert.ok(guide.includes(`theoffice-voxel-${version}.vsix`), file)
    assert.ok(guide.includes(`theoffice-voxel-plugin-${version}.zip`), file)
  }
})

test('the page shell names the two views, every agent kind and every status it shows', () => {
  assert.deepEqual(VIEWS.map(view => [view.id, view.key]), [['live', '1'], ['timelapse', '2']])
  for (const id of ['claude', 'codex', 'gemini', 'cursor', 'kimi', 'grok']) assert.ok(PROVIDERS[id]?.label && PROVIDERS[id]?.color, id)
  for (const status of ['working', 'waiting', 'idle']) assert.ok(STATUS[status]?.label && STATUS[status]?.color, status)
})

test('local agent names, projects and task strings can be embedded as text or quoted HTML attributes', () => {
  const hostile = `<img src=x onerror="alert('agent')"> & \\n`
  const escaped = escapeHtml(hostile)
  assert.doesNotMatch(escaped, /[<>"']/)
  assert.ok(escaped.includes('&lt;img'))
  assert.ok(escaped.includes('&quot;'))
  assert.ok(escaped.includes('&#39;'))
  assert.ok(escaped.includes('&amp;'))
  assert.equal(escapeHtml(null), '')
  assert.equal(escapeHtml(undefined), '')
})

test('agent-time labels remain readable at hour boundaries and handle unavailable measurements', () => {
  const cases = [[0, '0m'], [59.4, '59m'], [59.5, '1h'], [60, '1h'], [61, '1h 1m'], [3490, '58h 10m'], ['90', '1h 30m'], [-1, '0m'], [undefined, '0m'], [NaN, '0m'], [Infinity, '0m'], [-Infinity, '0m']]
  for (const [input, expected] of cases) assert.equal(minutesLabel(input), expected)
})

test('demo sample module lazily loads the live sample and avoids static sample imports in app entry', () => {
  const demoSource = readFileSync(new URL('../site/voxel/demo.js', import.meta.url), 'utf8')
  assert.doesNotMatch(demoSource, /^\s*import\s+.*virtual:office-sample\//m)
  assert.match(demoSource, /import\('virtual:office-sample\/live'\)/)
  const appSource = readFileSync(new URL('../site/voxel/app.js', import.meta.url), 'utf8')
  assert.doesNotMatch(appSource, /\bdemoLive\b/)
})
