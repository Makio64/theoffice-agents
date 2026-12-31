import assert from 'node:assert/strict'
import test from 'node:test'
import { DESK_SOURCE } from '../plugin/lib/agents.mjs'
import { conversationGroups } from '../plugin/lib/conversation-groups.mjs'

const desk = (id, path, parent, state = 'working', home = '/private/accounts/a') => ({
  [DESK_SOURCE]: { id, agent: 'gemini', app: 'antigravity', home, parent },
  id, agent: 'gemini', title: 'Same title', project: path.split('/').at(-1), project_path: path,
  state, activity: { label: 'sensitive' },
})

test('project paths disambiguate matching names and a deep request puts the right branch first', () => {
  const group = conversationGroups(() => null)
  const desks = [
    desk('thread-a', '/private/main/api'), desk('thread-b', '/private/other/api'),
    desk('thread-c', '/private/main/api'), desk('thread-d', '/private/sandbox', 'thread-c'),
    desk('thread-e', '/private/sandbox', 'thread-d', 'asking'),
    desk('thread-f', '/private/docs', 'thread-c', 'waiting_on_agents', '/private/accounts/b'),
  ]
  const groups = group(desks)
  assert.deepEqual(groups.map(g => g.name), ['api · 1', 'api · 2', 'docs'])
  const [first, second] = groups[0].conversations
  assert.notEqual(first.id, second.id)
  assert.equal(second.children.length, 0)
  assert.deepEqual(first.children.map(c => [c.depth, c.state]), [[1, 'working'], [2, 'asking']])
  assert.equal(groups[2].conversations[0].state, 'waiting_on_agents')
  assert.doesNotMatch(JSON.stringify(groups), /thread-|private|sensitive/)
  assert.deepEqual(group([...desks].reverse()), groups)
  desks[4].state = 'idle'
  desks[1].state = 'asking'
  const updated = group(desks)
  assert.equal(updated[0].id, groups[1].id)
  assert.equal(updated[0].name, 'api · 2')
  assert.equal(updated[0].conversations[0].state, 'asking')
})

test('malformed parent links keep every session, and native helpers retain their order and depth', () => {
  const group = conversationGroups(() => null)
  const a = desk('a', '/api', 'b'), b = desk('b', '/api', 'a')
  const c = { agent: 'codex', id: 'c', title: 'Build', project: 'api', project_path: '/api', state: 'idle', idle_reason: 'error',
    interns: [{ description: 'Review' }, { description: 'Tests', depth: 2 }, { type: 'Explore' }] }
  const [{ conversations }] = group([a, b, c])
  assert.equal(conversations.length, 2)
  const [parent, cyclic] = conversations
  assert.equal(cyclic.children.length, 1)
  assert.equal(parent.state, 'error')
  assert.deepEqual(parent.children.map(child => [child.title, child.depth]), [['Review', 1], ['Tests', 2], ['Explore', 1]])
  assert.deepEqual(group([]), [])
})
