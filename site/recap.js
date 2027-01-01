// The first floor: a year in recap on the big screen, beside a front of small windows whose lit ones spell the title.
// The screen opens on its first card as a picture (floors.css); recap-screen.js then plays the rest over it.
import { RECAP_TITLE } from './data.js';

const W = 240; // the card's width, in art pixels
const STEP = 9; // panes from one line of the title to the next

const rnd = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };

/** A front of `cols` × `rows` windows, `pane` art pixels each, the title told by the ones that are lit. */
function paintFront(canvas, cols, rows, [a, b], [left, top]) {
  const on = new Set(RECAP_TITLE.lines.flatMap((line, n) => line.flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [`${left + x}:${top + n * STEP + y}`] : [])))));
  canvas.width = cols * (a + 1) + 1;
  canvas.height = rows * (b + 1) + 1;
  const c = canvas.getContext('2d');
  const rect = (x, y, w, h, color) => { c.fillStyle = color; c.fillRect(x, y, w, h); };
  rect(0, 0, canvas.width, canvas.height, '#0f1236');
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const X = 1 + x * (a + 1), Y = 1 + y * (b + 1), r = rnd(x, y), lit = on.has(`${x}:${y}`);
    rect(X, Y, a, b, lit ? (r < .3 ? '#ffe9a6' : r < .75 ? '#ffd766' : '#ffc84a') : r < .5 ? '#171b4e' : '#1c2160');
    rect(X, Y, a, 1, lit ? '#fff6d2' : '#2a3178');
  }
}

/** Draws the floor, then starts its film when the page has nothing more urgent to do. */
export function mountRecap(floor = document.querySelector('.recap')) {
  const screen = floor.querySelector('#recap-screen'), panes = floor.querySelector('.panes');
  let width, stop, destroyed = false;
  // the screen at whole device pixels, and as many windows as the floor has room for
  function fit() {
    if (floor.clientWidth === width) return;
    width = floor.clientWidth;
    const room = width - 40, ratio = devicePixelRatio || 1;
    screen.style.width = `${Math.min(room, Math.min(2, Math.max(1, Math.floor(room * ratio / W) / ratio)) * W)}px`;
    const pane = width < 600 ? [2, 3] : [3, 4], cols = Math.ceil(width / 2 / (pane[0] + 1)), rows = Math.ceil(floor.clientHeight / 2 / (pane[1] + 1));
    const words = RECAP_TITLE.width;
    paintFront(panes, cols, rows, pane, width < 1000 ? [Math.round((cols - words) / 2), 4] : [Math.min(78, cols - words - 4), 9]);
    panes.style.width = `${panes.width * 2}px`;
  }
  fit();
  floor.dataset.ready = '';
  const resize = new ResizeObserver(fit);
  resize.observe(floor);
  return {
    async play() {
      const { playRecap } = await import('./recap-screen.js');
      const ended = await playRecap(screen);
      if (destroyed) ended(); else stop = ended;
    },
    destroy() { destroyed = true; resize.disconnect(); stop?.(); },
  };
}
