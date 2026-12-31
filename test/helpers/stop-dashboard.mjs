import assert from 'node:assert/strict'
import fs from 'node:fs'

// Windows terminates a process on SIGTERM without letting it remove its ready file.
export async function stopDashboard(t, file) {
  if (!fs.existsSync(file)) return
  const target = new URL(JSON.parse(fs.readFileSync(file, 'utf8')).url)
  assert.equal(target.hostname, '127.0.0.1')
  target.pathname = '/shutdown'
  const response = await fetch(target, {
    method: 'POST', headers: { Origin: target.origin }, signal: AbortSignal.timeout(5000),
  })
  assert.equal(response.status, 200)
  await t.waitFor(() => !fs.existsSync(file), { timeout: 5000 })
}
