// One bit per pixel, 25 bytes per row. The screen keeps this exact picture while the board sleeps.
import { AGENT_IDS, CAST, agentId } from '../../plugin/lib/cast.mjs'
import { deskClass } from '../../plugin/lib/model.mjs'

// A tiny engraved alphabet. Each hex digit is one four-pixel row.
const FONT = {
  0: '699996', 1: '262227', 2: '69124f', 3: 'e1611e', 4: '999f11',
  5: 'f8e11e', 6: '68e996', 7: 'f11244', 8: '696996', 9: '699716',
  A: '699f99', B: 'e9e99e', C: '788887', D: 'e9999e', E: 'f8e88f', F: 'f8e888',
  H: '999f99', I: '722227', K: '9acca9', L: '88888f', N: '9ddbb9',
  O: '699996', R: 'e99ea9', S: '78611e', T: 'f22222', U: '999996', W: '999ff9',
  Y: '999622', '?': '691202', '!': '222202', '+': '022722', ' ': '000000',
}

// Only the cast, state and headcount cross into the drawing. Fixed bins keep a desk shuffle, a change of tool,
// or a ticking clock from changing the image. The first seats always go to agents needing attention.
function roster(facts) {
  const bins = Object.fromEntries(['asking', 'error', 'stopped', 'working', 'waiting', 'break', 'done']
    .map(state => [state, new Map(AGENT_IDS.map(id => [id, 0]))]))
  let interns = 0
  const desks = facts?.live?.desks ?? []
  for (const { agent, state, idle_reason, interns: helpers } of desks) {
    const bin = bins[deskClass({ state, idle_reason }, 0)]
    const id = agentId(agent)
    bin.set(id, bin.get(id) + 1)
    if (Array.isArray(helpers)) interns += helpers.length
  }
  const seats = [], counts = {}
  for (const [state, agents] of Object.entries(bins)) {
    counts[state] = 0
    for (const [agent, count] of agents) {
      counts[state] += count
      for (let i = 0; i < count && seats.length < 12; i++) seats.push({ state, agent })
    }
  }
  const { working, asking, waiting } = counts
  return { seats, total: desks.length, interns, metrics: { BUSY: working, ASK: asking, WAIT: waiting, IDLE: desks.length - working - asking - waiting } }
}

export function renderCanvas(facts) {
  const { seats, total, interns, metrics } = roster(facts)
  const bits = Buffer.alloc(5000)
  function rect(x, y, w, h, ink = true) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
      const b = j * 25 + (i >> 3), mask = 128 >> (i & 7)
      if (ink) bits[b] |= mask
      else bits[b] &= ~mask
    }
  }
  function label(text, cx, y, scale, ink = true) {
    let x = cx - Math.floor((text.length * 5 - 1) * scale / 2)
    for (const letter of text) {
      const glyph = FONT[letter]
      for (let j = 0; j < 6; j++) for (let i = 0; i < 4; i++) {
        if (parseInt(glyph[j], 16) & (8 >> i)) rect(x + i * scale, y + j * scale, scale, scale, ink)
      }
      x += 5 * scale
    }
  }
  function stamp(rows, x, y, paper = '') {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (row[i] !== '.') rect(x + i, y + j, 1, 1, !paper.includes(row[i]))
    })
  }

  // The rooftop sign, water tank and aerial.
  rect(41, 4, 118, 22)
  label('THE OFFICE', 100, 9, 2, false)
  for (const x of [45, 153]) {
    for (const y of [8, 20]) rect(x, y, 2, 2, false)
    rect(x, 26, 2, 4)
  }
  rect(19, 12, 15, 12)
  rect(17, 11, 19, 2)
  rect(20, 9, 13, 2)
  rect(23, 7, 7, 2)
  for (const x of [21, 25, 29]) rect(x, 14, 1, 8, false)
  for (const x of [20, 31]) rect(x, 24, 2, 6)
  rect(22, 26, 9, 1)
  rect(177, 6, 2, 24)
  for (let i = 0; i < 3; i++) rect(167 + i * 2, 9 + i * 5, 21 - i * 4, 2)
  rect(5, 30, 190, 2)
  rect(8, 33, 184, 94)

  function desk(x, y, seat) {
    const state = seat?.state
    // Screen, stand and desk. The monitor shows a mark for the state, never the current tool.
    rect(x + 3, y + 6, 15, 11)
    rect(x + 9, y + 17, 3, 3)
    rect(x + 6, y + 19, 9, 1)
    if (!state) rect(x + 4, y + 7, 13, 9, false)
    else if (state === 'asking' || state === 'error') label(state === 'asking' ? '?' : '!', x + 10, y + 8, 1, false)
    else if (state === 'stopped') rect(x + 8, y + 9, 5, 5, false)
    else if (state === 'waiting') for (const dx of [5, 9, 13]) rect(x + dx, y + 11, 2, 2, false)
    else if (state === 'working') stamp(['ww......', '.ww.....', '..ww....', '.ww.....', 'ww..wwww'], x + 6, y + 9, 'w')
    else if (state === 'done') stamp(['......ww', '.....ww.', 'ww..ww..', '.wwww...', '..ww....'], x + 6, y + 9, 'w')
    else stamp(['wwwww.', 'w...ww', 'w...ww', 'wwwww.', 'wwww..'], x + 7, y + 9, 'w')
    if (seat) {
      const cast = CAST[seat.agent]
      stamp(cast.sprite, x + 20, y + 9, cast.eyes + 'IMPS')
      if (state === 'asking') rect(x + 36, y + 5, 2, 10)
    } else {
      stamp(['.##...##.', '.###.###.', '..#####..', '....#....', '#########', '.#######.', '.#######.', '..#####..'], x + 24, y + 12)
    }
    rect(x + 1, y + 20, 39, 2)
    for (const dx of [3, 36]) rect(x + dx, y + 22, 2, 5)
    rect(x + 30, y + 23, 6, 4)
    rect(x + 32, y + 24, 2, 1, false)
  }

  // Three floors, four desks on each. The counters include the desks beyond these windows.
  for (let floor = 0; floor < 3; floor++) {
    const y = 35 + floor * 31
    rect(12, y, 176, 27, false)
    for (let i = 0; i < 4; i++) {
      const x = 13 + 44 * i
      rect(x + 10, y, 21, 2)
      rect(x + 13, y + 1, 15, 1, false)
      desk(x, y, seats[floor * 4 + i])
    }
    rect(99, y, 2, 27)
    for (let x = 16; x < 188; x += 12) rect(x, y + 28, 6, 1, false)
  }
  rect(5, 127, 190, 2)

  const count = n => n > 999 ? '999+' : String(n)
  label(`${count(total)} DESK${total === 1 ? '' : 'S'}   +   ${count(interns)} INTERN${interns === 1 ? '' : 'S'}`, 100, 134, 1)
  rect(5, 144, 190, 1)
  Object.entries(metrics).forEach(([name, n], i) => {
    const cx = 28 + i * 48, alert = name === 'ASK' && n > 0
    if (alert) rect(cx - 23, 147, 46, 49)
    const digits = count(n), scale = digits.length <= 2 ? 4 : 2
    label(digits, cx, 164 - scale * 3, scale, !alert)
    label(name, cx, 180, 2, !alert)
  })
  return bits
}
