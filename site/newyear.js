// The page's New Year dress, from the last days of the old year to NEW_YEAR.until (build.mjs): the year in lights on the
// roof with the crew in party hats under the sign, a countdown to the reader's own midnight, lights along the console and
// the eaves, and fireworks. The floors dress themselves: their sample stands on the year's last day.
import { NEW_YEAR } from './data.js'
import { mountFireworks } from './fireworks.js'

// channel letters of the app's New Year plum, a bulb in every cell
const DIGITS = {
  0: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'], 2: ['####.', '....#', '....#', '.###.', '#....', '#....', '#####'],
  6: ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'], 7: ['#####', '....#', '....#', '...#.', '..#..', '..#..', '..#..'],
}
function digitSvg(d, cell = 8) {
  const rows = DIGITS[d], on = (x, y) => rows[y]?.[x] === '#', w = 5 * cell + 6, h = 7 * cell + 6, back = [], face = [], a = [[], []]
  const r = (x, y, rw, rh, f, o = 1) => `<rect x="${x}" y="${y}" width="${rw}" height="${rh}" fill="${f}"${o < 1 ? ` fill-opacity="${o}"` : ''}/>`
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== '#') return
    const X = x * cell + 1, Y = y * cell + 1
    back.push(r(X - 1, Y - 1, cell + 2, cell + 2, '#140b1f'), r(X + 1, Y + 1, cell + 3, cell + 3, '#140b1f'))
    face.push(r(X, Y, cell, cell, '#6a3588'), r(X, Y, cell, 2, '#7d44a0'))
    if (!on(x, y - 1)) face.push(r(X, Y, cell, 1, '#ffe59a')); if (!on(x - 1, y)) face.push(r(X, Y, 1, cell, '#f2bd55'))
    if (!on(x, y + 1)) face.push(r(X, Y + cell - 1, cell, 1, '#a86a2c')); if (!on(x + 1, y)) face.push(r(X + cell - 1, Y, 1, cell, '#a86a2c'))
    const m = cell / 2 - 1
    const b = cell > 6 ? 4 : 2, q = cell / 2 - b / 2
    a[(x + y) % 2].push(r(X + q - 2, Y + q - 1, b + 4, b + 2, '#ffb84a', 0.35), r(X + q - 1, Y + q - 2, b + 2, b + 4, '#ffb84a', 0.35), r(X + q, Y + q, b, b, '#ffe27a'), r(X + m, Y + m, 2, 2, '#fffdf0'))
    face.push(r(X + q, Y + q, b, b, '#c98a45'), r(X + m, Y + m, 2, 2, '#ffd98a'))
  }))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ${w} ${h}" width="${w * 2}" height="${h * 2}" shape-rendering="crispEdges" aria-hidden="true">${back.join('')}${face.join('')}<g class="bulb-a">${a[0].join('')}</g><g class="bulb-b">${a[1].join('')}</g></svg>`
}

/** Dresses the page; `onMidnight` once the year turns while the reader is here. */
export async function mountNewYear({ art: arriving, onMidnight }) {
  const response = await arriving
  if (!response.ok) throw new Error('New Year art unavailable')
  const art = await response.json()
  const root = document.documentElement, $ = (s) => document.querySelector(s), tower = $('.tower')
  const make = (tag, attrs, html = '') => { const el = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.innerHTML = html; return el }
  root.style.setProperty('--garland-a', art.garland[0]); root.style.setProperty('--garland-b', art.garland[1]); root.style.setProperty('--party-hat', art.hat)
  const year = make('button', { class: 'year', type: 'button', 'aria-label': `${NEW_YEAR.year} in lights. Set off the fireworks.` }, '<span class="year-half"></span><span class="year-half"></span>')
  const count = make('p', { class: 'count', role: 'timer', 'aria-live': 'off' })
  $('.simple-rooftop').prepend(year)
  $('.simple-sign p').after(count)
  $('.simple-rooftop').append(make('div', { class: 'roof-crew', 'aria-hidden': 'true' }, art.crew.map((svg, i) => `<span style="--i:${i}">${svg}</span>`).join('')))
  $('#roof-props').innerHTML = `<span class="prop snowman" style="left:14px">${art.snowman}</span><span class="prop pine" style="right:12px">${art.pine}</span>`
  $('.cornice-row').append(make('div', { class: 'garland', 'aria-hidden': 'true' }))
  $('.shell').append(make('i', { class: 'shell-lights' }))
  document.body.classList.add('newyear')

  let cell
  const lights = () => {
    const next = tower.clientWidth < 1000 ? 6 : 10
    if (next === cell) return
    cell = next
    const digits = [...String(NEW_YEAR.year)].map((d) => digitSvg(d, cell))
    year.children[0].innerHTML = digits.slice(0, 2).join(''); year.children[1].innerHTML = digits.slice(2).join('')
  }
  lights()
  const resize = new ResizeObserver(lights)
  resize.observe(tower)

  const fireworks = mountFireworks($('.sky')), eve = new Date(NEW_YEAR.year, 0, 1).getTime(), two = (n) => String(n).padStart(2, '0')
  let timer
  const clock = () => {
    const s = Math.ceil((eve - Date.now()) / 1000), h = Math.floor(s / 3600)
    if (s <= 0) {
      count.textContent = 'Happy New Year!'
      if (timer) { clearInterval(timer); fireworks.finale(); onMidnight?.() }
      return
    }
    count.textContent = h > 99 ? `${NEW_YEAR.year} in ${Math.ceil(h / 24)} days` : `${NEW_YEAR.year} in ${two(h)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
    timer ??= setInterval(clock, 1000)
  }
  clock()
  year.addEventListener('click', () => fireworks.finale())
  return { destroy() { clearInterval(timer); resize.disconnect(); fireworks.destroy() } }
}
