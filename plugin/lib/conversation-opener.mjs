import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const limits = { timeout: 5000, maxBuffer: 4096 }

/** Only the local dashboard supplies targets. Neither a command nor a URL comes from the page. */
export async function openConversation({ agent, id }, { platform = process.platform, launch = execute } = {}) {
  if (platform !== 'darwin' || typeof id !== 'string' || !UUID.test(id)) throw new Error('Unsupported conversation')
  try {
    if (agent === 'codex') {
      await launch('/usr/bin/open', ['-b', 'com.openai.codex', `codex://threads/${id}`], limits)
      return 'opened'
    }
    if (agent === 'antigravity') {
      await launch('/usr/bin/open', ['-b', 'com.google.antigravity'], limits)
      const { stdout } = await launch('/usr/bin/osascript', ['-l', 'JavaScript', '-e', run.toString(), id], limits)
      const status = stdout.trim()
      if (['opened', 'unavailable', 'accessibility'].includes(status)) return status
    }
  } catch { /* Never expose launch arguments or OS diagnostics to a web client. */ }
  throw new Error('Could not open conversation')
}

// Runs only on a click, in macOS JavaScript for Automation. Antigravity 2.43's
// external open URL starts a prompt. Its sidebar instead exposes AXLinks to
// /c/<UUID>. Use that exact link, never a title, keystroke or screen position.
function run(args) {
  ObjC.import('Cocoa')
  ObjC.import('ApplicationServices')
  if (!$.AXIsProcessTrusted()) return 'accessibility'
  const app = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.google.antigravity').firstObject
  if (!app || !app.processIdentifier) return 'unavailable'
  const root = $.AXUIElementCreateApplication(app.processIdentifier)
  const path = '/c/' + args[0]

  function get(node, name) {
    const out = Ref()
    if (node && $.AXUIElementCopyAttributeValue(node, $(name), out) === 0) return ObjC.castRefToObject(out[0])
  }
  function search(node, key, limit) {
    const out = Ref()
    const query = $({ AXSearchKey: key, AXDirection: 'AXDirectionNext', AXResultsLimit: limit })
    if ($.AXUIElementCopyParameterizedAttributeValue(node, $('AXUIElementsForSearchPredicate'), query, out) === 0) {
      return ObjC.castRefToObject(out[0])
    }
  }

  // Descend through the native window groups only. Ask Chromium for links
  // inside the navigation landmark, so message contents are never traversed.
  function sidebar() {
    const stack = [get(root, 'AXFocusedWindow')]
    for (let n = 0; stack.length && n < 48; n++) {
      const node = stack.pop()
      const role = ObjC.unwrap(get(node, 'AXRole'))
      if (role === 'AXWindow' || role === 'AXGroup') {
        const children = get(node, 'AXChildren')
        if (children) stack.push(...ObjC.unwrap(children))
      } else if (role === 'AXWebArea') {
        const page = get(node, 'AXURL')
        if (!page || ObjC.unwrap(page.host) !== '127.0.0.1') continue
        const landmarks = search(node, 'AXLandmarkSearchKey', 1)
        if (!landmarks || !landmarks.count) continue
        const nav = landmarks.firstObject
        if (ObjC.unwrap(get(nav, 'AXSubrole')) === 'AXLandmarkNavigation') return { page, nav }
      }
    }
  }

  // A cold launch may need a moment to mount the window.
  let target = sidebar()
  for (let i = 0; !target && i < 8; i++) { delay(0.2); target = sidebar() }
  if (!target) return 'unavailable'
  const links = search(target.nav, 'AXLinkSearchKey', 256)
  for (let i = 0; links && i < links.count; i++) {
    const link = links.objectAtIndex(i)
    const url = get(link, 'AXURL')
    if (!url || ObjC.unwrap(url.path) !== path) continue
    const expected = ObjC.unwrap(target.page.scheme) + '://127.0.0.1:' + ObjC.unwrap(target.page.port) + path
    if (ObjC.unwrap(url.absoluteString) !== expected) continue
    const classes = get(get(link, 'AXParent'), 'AXDOMClassList')
    if (classes && classes.containsObject($('agy-sidebar-row')) && $.AXUIElementPerformAction(link, $('AXPress')) === 0) return 'opened'
  }
  return 'unavailable'
}
