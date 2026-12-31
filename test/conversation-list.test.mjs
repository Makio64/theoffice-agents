import test from 'node:test'
import assert from 'node:assert/strict'
import { mountConversations } from '../plugin/lib/conversation-list.mjs'

// The local page inlines this function. No global DOM, network or timers in the test.
function panel() {
  const document = {}
  class Element {
    constructor(tag) {
      this.tag = tag
      this.children = []
      this.attrs = {}
      this.dataset = {}
      this.style = {}
      this.text = ''
    }
    set innerHTML(_) { assert.fail('No HTML from agent data') }
    set textContent(value) { this.text = String(value) }
    get textContent() { return this.text + this.children.map(n => n.textContent).join(' ') }
    setAttribute(key, value) { this.attrs[key] = value }
    addEventListener(type, listener) { this[type] = (event = {}) => listener(event) }
    focus() { document.activeElement = this }
    append(...nodes) { this.children.push(...nodes.map(n => typeof n === 'string' ? { textContent: n } : n)) }
    replaceChildren(...nodes) { this.children.length = 0;this.append(...nodes) }
    all() { return [this, ...this.children.flatMap(c => c.all?.() || [])] }
    querySelectorAll(tag) { return this.all().filter(el => el.tag === tag) }
  }
  document.createElement = tag => new Element(tag)
  const root = new Element('section')
  const opened = []
  const mount = Function('document', 'return (' + mountConversations.toString() + ')')(document)
  const controller = mount(root, key => opened.push(key))
  const find = name => root.all().filter(el => el.className === name)
  const button = id => root.querySelectorAll('button').find(b => b.dataset.groupFocus === id)
  return { ...controller, root, document, opened, find, button }
}

const parent = 'p'.repeat(22), child = 'c'.repeat(22)
const data = () => [
  { id: 'proj-a', name: 'app', conversations: [
    { id: 'first', agent: 'codex', title: '<script>review()</script>', key: parent, state: 'asking', children: [
      { agent: 'codex', title: 'Read sources', depth: 1 },
      { agent: 'antigravity', title: 'Test layouts', key: child, depth: 2, state: 'asking' },
    ] },
    { id: 'second', agent: 'claude', title: 'Wait for tests', state: 'waiting_on_agents' },
  ] },
  { id: 'proj-b', name: 'app', conversations: [{ id: 'third', agent: 'gemini', state: 'working', title: 'Read sources' }] },
]

test('summary counts parent conversations and actual hands without building the tree until expanded', () => {
  const app = panel()
  app.update(data())
  const summary = app.button('summary')
  assert.match(summary.textContent, /3 conversations.*2 projects/)
  assert.equal(app.find('hands')[0].textContent, '2')
  assert.equal(app.find('row').length, 0)
  summary.click()
  assert.equal(app.find('project').length, 2)
  assert.equal(app.find('row').length, 3)
  const children = app.find('child')
  assert.equal(children.length, 2)
  assert.notEqual(children[0].style.marginInlineStart, children[1].style.marginInlineStart)
  assert.ok(app.root.textContent.includes('<script>review()</script>'))
  assert.ok(!app.button('open-second'))
  app.button('open-first').click()
  app.button('open-' + child).click()
  app.button('open-first').click({ detail: 2 })
  assert.deepEqual(app.opened, [parent, child])
  summary.click()
  assert.equal(app.find('row').length, 0)
  app.update([])
  assert.equal(app.root.hidden, true)
})

test('tray expansion, focus and disclosure follow opaque identities across refresh and reordering', () => {
  const app = panel()
  app.expand()
  app.update(data())
  const first = app.button('open-first')
  app.update(data())
  assert.equal(app.button('open-first'), first, 'unchanged groups do not redraw')
  app.button('project-proj-b').click()
  app.button('helpers-first').click()
  app.update(data())
  app.button('helpers-first').click()
  assert.equal(app.find('child').length, 2)
  app.button('helpers-first').click()
  app.button('open-first').focus()
  const next = data().reverse()
  next[1].conversations.reverse()
  app.update(next)
  assert.equal(app.button('project-proj-b').attrs['aria-expanded'], 'false')
  assert.equal(app.button('helpers-first').attrs['aria-expanded'], 'false')
  assert.equal(app.find('child').length, 0)
  assert.equal(app.document.activeElement, app.button('open-first'))
  assert.deepEqual(app.opened, [])
  const resolved = data()
  resolved[0].conversations[0].state = 'working'
  resolved[0].conversations[0].children[1].state = 'working'
  app.update(resolved)
  app.button('project-proj-a').click()
  assert.equal(app.find('hands').length, 0)
  app.update(data())
  assert.equal(app.find('child').length, 2, 'a new request is visible even after closing the whole project')
  app.button('helpers-first').click()
  app.button('project-proj-a').click()
  app.expand()
  assert.equal(app.find('child').length, 2, 'the menu jump reveals folded hands')
  assert.equal(app.button('project-proj-b').attrs['aria-expanded'], 'false', 'unrelated folds stay closed')
  assert.deepEqual(app.opened, [])
})
