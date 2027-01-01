// Shared DOM and event stream adapter for the Node and native dashboards.
export class Element {
  constructor(tag = 'div', id = '') {
    this.tagName = tag.toUpperCase();this.id = id;this.listeners = new Map();this.children = [];this.attributes = new Map();this.parent = null
    this.style = {};this.dataset = {};this.hidden = false;this.disabled = false;this.value = '';this.innerHTML = '';this._text = '';this.className = '';this.src = ''
    this.classList = { remove: (name) => { this.className = this.className.split(' ').filter((c) => c && c !== name).join(' ') } }
  }
  get textContent() { return this._text + this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('') }
  set textContent(value) { this.children = [];this._text = String(value) }
  addEventListener(type, listener) { const list = this.listeners.get(type) ?? [];list.push(listener);this.listeners.set(type, list) }
  dispatch(type, event = {}) { for (const listener of this.listeners.get(type) ?? []) listener({ target: this, button: 0, ...event }) }
  click() { if (!this.disabled) this.dispatch('click') }
  append(...children) {
    for (const child of children) {
      if (typeof child !== 'string') { child.parent?.children.splice(child.parent.children.indexOf(child), 1);child.parent = this }
      this.children.push(child)
    }
  }
  remove() { if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1);this.parent = null } }
  replaceChildren(...children) { for (const c of this.children) if (typeof c !== 'string') c.parent = null;this.children = [];this._text = '';this.append(...children) }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  removeAttribute(name) { this.attributes.delete(name) }
  querySelector(selector) { return this.children.find((c) => typeof c !== 'string' && c.tagName === selector.toUpperCase()) ?? null }
  /** The key whose `data-id` is `id`, among this holder's buttons. */
  key(id) { return this.children.find((c) => c.dataset?.id === id) ?? null }
}

export class Stream {
  static all = []
  constructor(url) { this.url = new URL(url);this.listeners = new Map();this.closed = false;Stream.all.push(this) }
  addEventListener(type, listener) { const list = this.listeners.get(type) ?? [];list.push(listener);this.listeners.set(type, list) }
  emit(type, data = {}) { for (const listener of this.listeners.get(type) ?? []) listener({ data: JSON.stringify(data) }) }
  close() { this.closed = true }
}
