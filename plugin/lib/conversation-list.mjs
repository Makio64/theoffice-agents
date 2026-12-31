// Inlined in the local dashboard. No separate requests, timers or HTML from session data.
export const conversationStyles = `
#conversations{margin-top:10px;border:1px solid var(--line);border-radius:6px;overflow:hidden;--ask:#ffa58d;--active:#acdb8c;font-size:12px;line-height:17px}
@media(prefers-color-scheme:light){#conversations{--ask:#ac371f;--active:#426821}}
#conversations button{margin:0;border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;text-align:left}
#conversations button:is(:hover,:focus-visible){background:var(--plate);color:var(--accent)}
#conversations button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
#conversations :is(.summary,.project,.helpers,.row,.entry,.byline,.state,.hands){display:flex;align-items:center;gap:8px;min-width:0}
#conversations :is(.summary,.project){width:100%;padding:8px 12px}
#conversations .summary{background:var(--plate);flex-wrap:wrap}
#conversations .summary strong{font-size:13px}
#conversations .summary:hover strong,#conversations .project:hover .name{color:var(--accent)}
#conversations [aria-expanded]::before{content:"";border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg);width:5px;height:5px;margin-right:3px;flex:none}
#conversations [aria-expanded=true]::before{transform:translateY(-1px) rotate(45deg)}
#conversations .projects{max-height:min(60vh,460px);overflow:auto;overscroll-behavior:contain}
#conversations .project{border-top:1px solid var(--line);font-weight:bold}
#conversations .project .name{flex-grow:1}
#conversations .name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#conversations .count{font-weight:normal;color:var(--muted);white-space:nowrap}
#conversations .summary .count{margin-left:auto}
#conversations .row{gap:0;padding:0 6px 0 22px}
#conversations .entry{flex:1;border-radius:4px;padding:6px;justify-content:space-between}
#conversations button.entry > .name{position:relative;width:max-content;max-width:100%;padding-inline-end:1.4em}
#conversations button.entry > .name::after{position:absolute;inset-inline-end:0;content:"↗";color:var(--muted)}
#conversations .byline{flex:none;font-size:11px;color:var(--muted)}
#conversations .byline .name{max-width:24ch}
#conversations .state{gap:5px;white-space:nowrap}
#conversations .state::before{content:"";width:6px;height:6px;background:currentColor}
#conversations .working{color:var(--active)}
#conversations :is(.asking,.error,.hands){color:var(--ask)}
#conversations .hands{gap:4px}
#conversations :is(.asking,.hands)::before{content:"";width:12px;height:13px;background:currentColor;clip-path:polygon(0 40%,15% 40%,15% 55%,25% 55%,25% 13%,36% 13%,36% 40%,46% 40%,46% 0,57% 0,57% 40%,67% 40%,67% 9%,78% 9%,78% 40%,88% 40%,88% 23%,100% 23%,100% 72%,84% 86%,84% 100%,38% 100%,38% 86%,0 58%)}
#conversations .helpers{color:var(--muted);font-size:11px;padding:7px 9px;gap:4px}
#conversations .child{position:relative;margin:0 6px 0 31px;padding-left:13px;color:var(--muted)}
#conversations .child::before{content:"";position:absolute;top:0;left:0;height:50%;width:10px;border:solid var(--line);border-width:0 0 1px 1px}
#conversations .child .entry{width:100%;padding:3px 6px}
@media(max-width:600px){
#conversations .entry{flex-direction:column;align-items:stretch;gap:2px}
#conversations .row{padding-left:12px}
#conversations .helpers{align-self:stretch}
#conversations .summary{padding:8px;gap:6px}
#conversations .child{margin-left:22px}
}
`

// Serialized by dashboardPage, so all helpers live inside the function.
export function mountConversations(container, open) {
  const apps = { codex: 'Codex', antigravity: 'Antigravity', claude: 'Claude', gemini: 'Gemini', cursor: 'Cursor', kimi: 'Kimi', grok: 'Grok' }
  const states = { asking: 'Needs you', working: 'Working', waiting_on_agents: 'Delegating', idle: 'Idle', error: 'Error', stopped: 'Stopped', break: 'On break' }
  const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
  function element(tag, name, text) {
    const el = document.createElement(tag)
    el.className = name
    if (text) el.textContent = text
    return el
  }
  function button(name, id, press) {
    const el = element('button', name)
    el.type = 'button'
    el.dataset.groupFocus = id
    el.addEventListener('click', press)
    return el
  }
  function label(title) {
    const name = element('span', 'name', title)
    name.title = title
    name.dir = 'auto'
    return name
  }
  function hands(n) {
    const span = element('span', 'hands', String(n))
    span.title = n + ' waiting for you'
    span.setAttribute('aria-label', span.title)
    return span
  }
  function entry(row, id) {
    const app = Object.hasOwn(apps, row.agent) ? apps[row.agent] : 'Agent'
    const title = row.title || app
    const linked = id && typeof row.key === 'string' && /^[\w-]{22}$/.test(row.key)
    const el = linked ? button('entry', 'open-' + id, e => {
      if (!(e.detail > 1 || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey)) open(row.key)
    }) : element('div', 'entry')
    const who = app + (row.account ? ' @' + row.account : '')
    const byline = element('span', 'byline')
    byline.append(label(who))
    const state = Object.hasOwn(states, row.state) ? states[row.state] : ''
    if (state) byline.append(element('span', 'state ' + row.state, state))
    el.append(label(title), byline)
    if (linked) el.setAttribute('aria-label', 'Open ' + title + ' in ' + who + (state ? ', ' + state : ''))
    return el
  }

  // The floor and the list share one snapshot. While closed, only the counts
  // are updated. Collapsed projects and helper trees create no hidden rows.
  const projects = element('div', 'projects')
  const summary = button('summary', 'summary', () => setExpanded(!expanded))
  const closed = new Set(), folded = new Set()
  let groups = [], expanded = false, drawn = '', heading = '', raised = new Map()
  function waitingCount(parent) {
    let n = Number(parent.state === 'asking')
    for (const child of parent.children || []) if (child.state === 'asking') n++
    return n
  }
  function setExpanded(value) {
    expanded = value
    summary.setAttribute('aria-expanded', String(value))
    projects.hidden = !value
    if (value) draw()
    else { projects.replaceChildren();drawn = '' }
  }
  function disclosure(name, id, collapsed) {
    const el = button(name, name + '-' + id, () => {
      if (collapsed.has(id)) collapsed.delete(id)
      else collapsed.add(id)
      drawn = ''
      draw()
    })
    el.setAttribute('aria-expanded', String(!collapsed.has(id)))
    return el
  }
  function draw() {
    const data = JSON.stringify(groups)
    if (drawn === data) return
    drawn = data
    const focused = document.activeElement?.dataset?.groupFocus
    const rows = []
    for (const group of groups) {
      const project = disclosure('project', group.id, closed)
      const parents = group.conversations
      const waiting = parents.reduce((n, p) => n + waitingCount(p), 0)
      project.append(label(group.name), element('span', 'count', count(parents.length, 'conversation')))
      if (waiting) project.append(hands(waiting))
      rows.push(project)
      if (closed.has(group.id)) continue
      for (const parent of parents) {
        const row = element('div', 'row')
        row.append(entry(parent, parent.id))
        rows.push(row)
        const children = parent.children
        if (!children?.length) continue
        const helpers = disclosure('helpers', parent.id, folded)
        const caption = count(children.length, 'helper')
        helpers.setAttribute('aria-label', caption + ' for ' + parent.title)
        helpers.append(caption)
        row.append(helpers)
        if (folded.has(parent.id)) {
          const hidden = waitingCount(parent) - Number(parent.state === 'asking')
          if (hidden) helpers.append(hands(hidden))
          continue
        }
        for (const child of children) {
          const branch = element('div', 'child')
          branch.style.marginInlineStart = (30 + Math.min(5, Math.max(0, (child.depth || 1) - 1)) * 13) + 'px'
          branch.append(entry(child, child.key))
          rows.push(branch)
        }
      }
    }
    projects.replaceChildren(...rows)
    if (focused && focused !== 'summary') {
      const next = [...projects.querySelectorAll('button')].find(b => b.dataset.groupFocus === focused)
      const target = next || summary
      target.focus({ preventScroll: true })
    }
  }
  function update(next) {
    groups = next || []
    container.hidden = !groups.length
    if (!groups.length) {
      if (drawn) projects.replaceChildren()
      drawn = ''
      closed.clear()
      folded.clear()
      raised.clear()
      return
    }
    let total = 0, waiting = 0
    // Keep disclosure state for live rows only, even if the page stays open for days.
    if (closed.size) {
      const live = new Set(groups.map(g => g.id))
      for (const id of closed) if (!live.has(id)) closed.delete(id)
    }
    if (folded.size) {
      const live = new Set(groups.flatMap(g => g.conversations.map(p => p.id)))
      for (const id of folded) if (!live.has(id)) folded.delete(id)
    }
    const handsUp = new Map()
    for (const group of groups) for (const parent of group.conversations) {
      total++
      const n = waitingCount(parent)
      waiting += n
      if (n) {
        handsUp.set(parent.id, n)
        if (n > (raised.get(parent.id) || 0)) { closed.delete(group.id);folded.delete(parent.id) }
      }
    }
    raised = handsUp
    const key = [groups.length, total, waiting].join('/')
    if (key !== heading) {
      heading = key
      summary.replaceChildren(element('strong', '', count(total, 'conversation')), element('span', 'count', count(groups.length, 'project')))
      if (waiting) summary.append(hands(waiting))
    }
    if (expanded) draw()
  }
  function expand() {
    // A jump from the menu bar should reveal a waiting branch even if the
    // window was left scrolled down or that project was manually folded.
    for (const group of groups) for (const parent of group.conversations) {
      if (!raised.has(parent.id)) continue
      if (closed.delete(group.id)) drawn = ''
      if (folded.delete(parent.id)) drawn = ''
    }
    setExpanded(true)
    projects.scrollTop = 0
  }
  setExpanded(false)
  container.append(summary, projects)
  return { update, expand }
}
