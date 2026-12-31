import { test } from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { openConversation } from '../plugin/lib/conversation-opener.mjs'

const id = '00000000-0000-4000-8000-000000000001'
const launchOnMac = (target, launch) => openConversation(target, { platform: 'darwin', launch })

test('Codex uses the macOS bundle and the full thread UUID', async () => {
  const calls = []
  const result = await launchOnMac({ agent: 'codex', id }, async (file, argv) => calls.push([file, argv]))
  assert.equal(result, 'opened')
  assert.deepEqual(calls, [['/usr/bin/open', ['-b', 'com.openai.codex', `codex://threads/${id}`]]])
})

test('rejects unsupported apps, platforms and non-UUIDs before launching anything', async () => {
  let calls = 0
  const launch = async () => { calls++ }
  for (const agent of ['gemini', 'antigravity-cli', 'antigravity-ide', 'toString']) {
    await assert.rejects(launchOnMac({ agent, id }, launch))
  }
  for (const agent of ['antigravity', 'codex']) {
    for (const value of [undefined, [id], id.slice(-8), id + '?q=stuff', '../' + id, id + '\n', '--help']) {
      await assert.rejects(launchOnMac({ agent, id: value }, launch))
    }
    await assert.rejects(openConversation({ agent, id }, { platform: 'linux', launch }))
  }
  assert.equal(calls, 0)
})

test('launch failures and unexpected replies do not echo identifiers or diagnostics', async () => {
  await assert.rejects(launchOnMac({ agent: 'codex', id }, async () => { throw Error(`launch failed for ${id}`) }),
    { message: 'Could not open conversation' })
  await assert.rejects(launchOnMac({ agent: 'antigravity', id }, async () => ({ stdout: id })),
    { message: 'Could not open conversation' })
})

// Run the actual JXA program against an in-memory Accessibility tree on all platforms.
// No app, macOS permissions or real session is needed.
function mockMac({ trusted = true, sidebar = true, url = 'http://127.0.0.1:1234/c/' + id, press = 0 } = {}) {
  const list = (...items) => ({ count: items.length, firstObject: items[0], objectAtIndex: i => items[i] })
  const link = {
    AXURL: { path: new URL(url).pathname, absoluteString: url },
    AXParent: { AXDOMClassList: { containsObject: name => sidebar && name === 'agy-sidebar-row' } },
  }
  const nav = { AXSubrole: 'AXLandmarkNavigation', AXLinkSearchKey: list(link) }
  const web = { AXRole: 'AXWebArea', AXURL: { scheme: 'http', host: '127.0.0.1', port: 1234 }, AXLandmarkSearchKey: list(nav) }
  const root = { AXFocusedWindow: { AXRole: 'AXWindow', AXChildren: [web] } }
  const actions = [], calls = []
  const $ = Object.assign(x => x, {
    AXIsProcessTrusted: () => trusted,
    NSRunningApplication: { runningApplicationsWithBundleIdentifier: () => list({ processIdentifier: 123 }) },
    AXUIElementCreateApplication: () => root,
    AXUIElementCopyAttributeValue(node, name, out) { out[0] = node[name]; return 0 },
    AXUIElementCopyParameterizedAttributeValue(node, name, query, out) { out[0] = node[query.AXSearchKey]; return 0 },
    AXUIElementPerformAction(node, action) { actions.push([node, action]); return press },
  })
  async function launch(file, args) {
    calls.push(file)
    if (file === '/usr/bin/open') { assert.deepEqual(args, ['-b', 'com.google.antigravity']); return }
    assert.equal(file, '/usr/bin/osascript')
    assert.deepEqual(args.slice(0, 3), ['-l', 'JavaScript', '-e'])
    assert.equal(args[3].includes(id), false)
    assert.equal(args[4], id)
    const ObjC = { import() {}, unwrap: x => x, castRefToObject: x => x }
    const stdout = vm.runInNewContext(args[3] + '\nrun(argv)', { $, ObjC, Ref: () => [], argv: args.slice(4) })
    return { stdout: stdout + '\n' }
  }
  return { actions, calls, link, launch }
}

test('Antigravity presses only the matching local sidebar link', async () => {
  const mac = mockMac()
  assert.equal(await launchOnMac({ agent: 'antigravity', id }, mac.launch), 'opened')
  assert.deepEqual(mac.calls, ['/usr/bin/open', '/usr/bin/osascript'])
  assert.deepEqual(mac.actions, [[mac.link, 'AXPress']])
})

test('Antigravity reports denied access and missing or unsafe links without pressing anything', async () => {
  for (const options of [
    { trusted: false }, { sidebar: false }, { url: 'http://127.0.0.1:1234/c/' + id.replace(/^0/, '1') },
    { url: 'http://127.0.0.1:3456/c/' + id }, { url: 'https://example.org/c/' + id },
    { url: 'http://127.0.0.1:1234/c/' + id + '?q=stuff' },
  ]) {
    const mac = mockMac(options)
    const result = await launchOnMac({ agent: 'antigravity', id }, mac.launch)
    assert.equal(result, options.trusted === false ? 'accessibility' : 'unavailable')
    assert.deepEqual(mac.actions, [])
  }
  assert.equal(await launchOnMac({ agent: 'antigravity', id }, mockMac({ press: 1 }).launch), 'unavailable')
})
