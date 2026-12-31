// Reuse the staged app and the check runner's disposable home. Never touch
// a real MCP server, session folder or menu installation.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'

const home = path.resolve(process.argv[2])
assert.ok(path.basename(home).startsWith('.theoffice.'))
fs.mkdirSync(path.join(home, 'Applications'))
fs.symlinkSync(path.join(home, 'The Office.app'), path.join(home, 'Applications/The Office.app'))
const script = fileURLToPath(new URL('../mcp/mcp.mjs', import.meta.url))
const child = spawn(process.execPath, [script], {
  env: { HOME: home, PATH: process.env.PATH, THEOFFICE_HOME: home, THEOFFICE_MCP_JS: '1' },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const exited = once(child, 'exit')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
const read = async () => JSON.parse((await lines.next()).value)
const parked = () => execFileSync('/bin/ps', ['-p', String(child.pid), '-o', 'comm='], { encoding: 'utf8' }).trim().endsWith('OfficeWait')
const timeout = setTimeout(() => child.kill(), 25000)
try {
  child.stdin.write('{"jsonrpc":"2.0","method":"initialize","params":{},"id":1}\n')
  assert.equal((await read()).result.serverInfo.name, 'theoffice')
  for (let i = 0; i < 80 && !parked(); i++) await sleep(100)
  assert.ok(parked(), 'idle connection released Node')
  const started = performance.now()
  child.stdin.write('{"jsonrpc":"2.0","method":"tools/list","id":2}\n{"jsonrpc":"2.0","method":"ping","id":')
  assert.equal((await read()).result.tools[0].name, 'open_office')
  const wake = Math.round(performance.now() - started)
  await sleep(5300)
  assert.equal(parked(), false, 'a split request must keep its first bytes')
  child.stdin.write('3}\n')
  assert.equal((await read()).id, 3)
  for (let i = 0; i < 80 && !parked(); i++) await sleep(100)
  assert.ok(parked())
  child.stdin.end()
  assert.deepEqual(await exited, [0, null])
  console.log('MCP idle, wake, split request and EOF passed. Wake took ' + wake + ' ms.')
} finally {
  clearTimeout(timeout)
  if (child.exitCode === null) child.kill()
}
