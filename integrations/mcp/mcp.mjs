#!/usr/bin/env node
// MCP stdio: one JSON-RPC message per line; stdout is protocol-only.
import { lstatSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Zero-Node fast path: hand stdio straight to the verified native Rust MCP binary when present (set THEOFFICE_MCP_JS=1 to force JS).
if (process.env.THEOFFICE_MCP_JS !== '1' &&
    process.execve && !process.execArgv.length && process.argv.length === 2 && !process.stdin.isTTY && process.getuid) {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const uid = process.getuid()
  const ok = st => st && (st.uid === uid || st.uid === 0) && !(st.mode & 0o022)
  for (const binDir of [path.join(here, '..', 'bin'), path.join(here, '..', '..', 'plugin', 'bin')]) {
    try {
      const dir = lstatSync(binDir, { throwIfNoEntry: false })
      if (!ok(dir) || !dir.isDirectory()) continue
      const bin = path.join(binDir, 'office-mcp')
      const st = lstatSync(bin, { throwIfNoEntry: false })
      if (ok(st) && st.isFile() && (st.mode & 0o100)) process.execve(bin, [bin], process.env)
    } catch { /* Fall back to the JS MCP transport. */ }
  }
}

import { createOfficeMcp } from './mcp-server.mjs'
const server = createOfficeMcp()
let buffered = ''
let activeUntil = 0
let pending = Promise.resolve()
const write = value => process.stdout.write(JSON.stringify(value) + '\n')
function accept(line) {
  let message
  try { message = JSON.parse(line) } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });return }
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || Array.isArray(message)) {
    write({ jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid request' } });return
  }
  // Initialized, cancelled, and progress notifications do not require replies.
  if (message.id === undefined) return
  // Keep an interactive burst warm. Discovery alone is typical of idle chats.
  if (message.method === 'tools/call' || message.method === 'resources/read') activeUntil = Date.now() + 60_000
  pending = pending.then(async () => {
    try { write({ jsonrpc: '2.0', id: message.id, result: await server.request(message.method, message.params) }) }
    catch (error) { write({ jsonrpc: '2.0', id: message.id, error: { code: error.code ?? -32603, message: error.code ? error.message : 'The Office request failed' } }) }
  })
}
// An installed macOS menu app supplies a tiny blocking waiter. The MCP
// protocol above is stateless between requests. After a burst of messages,
// replace the idle runtime in place, preserving the host's PID and pipes.
// The next byte wakes this script again. Never park a partial line, a pending
// request, or a response that has yet to drain.
let idle
function waiter() {
  if (process.platform !== 'darwin' || !process.execve || process.execArgv.length ||
      process.argv.length !== 2 || process.stdin.isTTY || process.env.THEOFFICE_MCP_KEEPALIVE === '1') return
  const file = path.join(os.homedir(), 'Applications/The Office.app/Contents/Helpers/OfficeWait')
  try {
    const st = lstatSync(file)
    if (st.isFile() && st.uid === process.getuid() && !(st.mode & 0o022) && (st.mode & 0o100)) return file
  } catch {}
}
function scheduleIdle() {
  if (process.platform !== 'darwin') return
  clearTimeout(idle)
  if (buffered) return
  const batch = pending
  idle = setTimeout(async () => {
    await batch
    if (batch !== pending || stopping || buffered || process.stdin.destroyed || process.stdin.readableLength) return
    if (process.stdout.writableLength) return scheduleIdle()
    const helper = waiter()
    if (!helper) return
    try { process.execve(helper, [helper, process.execPath, process.argv[1]], process.env) }
    catch { /* A removed menu app simply leaves this transport running. */ }
  }, Math.max(5000, activeUntil - Date.now()))
  idle.unref()
}
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => {
  buffered += chunk
  if (buffered.length > 1024 * 1024) { process.stderr.write('The Office MCP request exceeds 1 MiB\n');process.stdin.destroy();void server.close();return }
  let end
  while ((end = buffered.indexOf('\n')) !== -1) { const line = buffered.slice(0, end);buffered = buffered.slice(end + 1);if (line.trim()) accept(line) }
  scheduleIdle()
})
let stopping = false
async function stop() { if (stopping) return;stopping = true;await pending;await server.close() }
process.stdin.once('end', stop)
process.once('SIGTERM', () => { process.stdin.destroy();void stop() })
process.once('SIGINT', () => { process.stdin.destroy();void stop() })
