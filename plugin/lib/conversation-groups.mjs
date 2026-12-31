// Only the interactive Live dashboard gets this projection. Paths, session
// identifiers and parent links stay local to this instance of the server.
import { DESK_SOURCE } from './agents.mjs'
import { sessionKey } from './dashboard-actions.mjs'

const byTitle = (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
const needsInput = row => row.state === 'asking' || row.children.some(c => c.state === 'asking')
const stateOf = desk => desk.state === 'idle' && ['error', 'stopped', 'break'].includes(desk.idle_reason) ? desk.idle_reason : desk.state

export function conversationGroups(conversation) {
  let sequence = 0, ids = new Map()
  function row(desk) {
    const action = conversation(desk)
    return {
      agent: action?.agent ?? (desk[DESK_SOURCE]?.app === 'antigravity' ? 'antigravity' : desk.agent),
      title: desk.title || desk.project,
      state: stateOf(desk),
      ...(desk.account ? { account: desk.account } : {}),
      ...(action ? { key: action.key } : {}),
    }
  }
  return function group(desks) {
    const nextIds = new Map(), sessions = new Map(), descendants = new Map(), projects = new Map()
    function identify(value) {
      const id = ids.get(value) ?? String(++sequence)
      nextIds.set(value, id)
      return id
    }
    for (const desk of desks) {
      const source = desk[DESK_SOURCE]
      const key = source ? sessionKey(source) : JSON.stringify([desk.agent, desk.account, desk.id])
      sessions.set(key, desk)
      if (!source?.parent) continue
      const parent = sessionKey(source, source.parent)
      if (!descendants.has(parent)) descendants.set(parent, [])
      descendants.get(parent).push(key)
    }
    const seen = new Set()
    function addRoot(key, root) {
      const folder = root.project_path || root.project
      let project = projects.get(folder)
      if (!project) {
        project = { id: identify('p:' + folder), name: root.project || 'Unknown project', conversations: [] }
        projects.set(folder, project)
      }
      const children = []
      const parent = { id: identify('c:' + key), ...row(root), children }
      project.conversations.push(parent)
      // Antigravity helpers are full desks. They keep their own actions and
      // waiting states, even when working in a different folder to the parent.
      const stack = [{ key, depth: 0 }]
      while (stack.length) {
        const { key, depth } = stack.pop()
        if (seen.has(key)) continue
        seen.add(key)
        const desk = sessions.get(key)
        if (depth) children.push({ ...row(desk), depth })
        for (const helper of desk.interns ?? []) {
          const action = conversation(helper)
          children.push({
            agent: helper.agent ?? desk.agent, depth: depth + (helper.depth ?? 1),
            title: helper.description || helper.type || 'Helper',
            ...(action ? { key: action.key } : {}),
          })
        }
        const subs = descendants.get(key)
        if (subs) for (let i = subs.length - 1; i >= 0; i--) stack.push({ key: subs[i], depth: depth + 1 })
      }
    }
    for (const [key, desk] of sessions) {
      const source = desk[DESK_SOURCE]
      if (source?.parent && sessions.has(sessionKey(source, source.parent))) continue
      addRoot(key, desk)
    }
    // Bad links (including cycles) must never hide a conversation.
    if (seen.size < sessions.size) for (const [key, desk] of sessions) if (!seen.has(key)) addRoot(key, desk)
    ids = nextIds

    const groups = [...projects.values()]
    const names = new Map(), waiting = new Set()
    for (const group of groups) {
      const peers = names.get(group.name)
      if (peers) peers.push(group)
      else names.set(group.name, [group])
      for (const parent of group.conversations) if (needsInput(parent)) {
        waiting.add(parent)
        waiting.add(group)
      }
      group.conversations.sort((a, b) => Number(waiting.has(b)) - Number(waiting.has(a)) || byTitle(a, b))
    }
    // Distinguish two repositories with the same basename without exposing a path.
    for (const peers of names.values()) if (peers.length > 1) {
      peers.sort((a, b) => Number(a.id) - Number(b.id))
      peers.forEach((project, i) => { project.name += ' · ' + (i + 1) })
    }
    return groups.sort((a, b) => Number(waiting.has(b)) - Number(waiting.has(a)) || a.name.localeCompare(b.name))
  }
}
