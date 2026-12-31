// The recap's film on the first floor: the app's own cards on its sample year, one after the other.
import { recapFacts } from './lib/recap-facts.mjs';
import { recapTracks } from './lib/recap-tracks.mjs';
import { H, Sheet, W } from './lib/recap-stage.mjs';
import { SCENES, frame, ride } from './lib/recap-scenes.mjs';
import { lookOf } from './lib/recap-poster.mjs';
import { untouched } from './lib/recap-touch.mjs';
import { dress } from './lib/recap-set.mjs';
import { CAST } from './lib/cast.mjs';
import { DEPARTMENT_WORK } from './lib/model.mjs';

const FPS = 24;
const HOLD = 6.5; // seconds a card stays, at least

/** Plays the year on `screen` while it is in sight; resolves to its stop. */
export async function playRecap(screen) {
  const response = await fetch(new URL('./recap.json', import.meta.url));
  if (!response.ok) throw new Error('Sample year unavailable');
  const { data, atlas } = await response.json();
  dress(atlas);
  const kit = { names: Object.fromEntries(Object.entries(CAST).map(([id, { name }]) => [id, name])), work: DEPARTMENT_WORK };
  const tracks = recapTracks(data, kit), facts = recapFacts(data, kit), crew = data.agents.map(a => a.agent).slice(0, 6);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const stateOf = index => ({
    data, tracks, facts, crew, index, track: tracks[index], year: data.year, look: lookOf(tracks[index].id, facts),
    marks: `SAMPLE · ${data.year}`, play: { ...untouched(), at: null }, spots: [], still: motion.matches,
  });
  const context = screen.getContext('2d');
  const stage = new Sheet(), from = new Sheet(), to = new Sheet();
  const picture = new ImageData(new Uint8ClampedArray(stage.px.buffer, stage.px.byteOffset, W * H * 4), W, H);
  let index = 0, state = stateOf(0), t = SCENES[tracks[0].id].done; // the first card is whole at once
  let until = t + 5, lift = -1, last = 0, seen = false, frameId = 0;

  function draw() {
    const { id } = tracks[index];
    if (lift >= 0) ride(stage, lift, from, to, -1, `Floor ${index + 1}`);
    else frame(stage, id, motion.matches ? SCENES[id].done : t, state);
    context.putImageData(picture, 0, 0);
  }
  function next() {
    frame(from, tracks[index].id, t, state);
    index = (index + 1) % tracks.length;
    state = stateOf(index);
    t = lift = 0;
    until = Math.max(HOLD, SCENES[tracks[index].id].done + 2.6);
    frame(to, tracks[index].id, 0, state);
  }
  function tick(now) {
    frameId = 0;
    if (!seen || document.hidden || motion.matches) return;
    frameId = requestAnimationFrame(tick);
    if (now - last < 1000 / FPS) return;
    const dt = Math.min(.1, (now - last) / 1000);
    last = now;
    if (lift >= 0) { lift += dt / .62; if (lift >= 1) lift = -1; } else t += dt;
    if (t > until) next();
    draw();
  }
  const run = () => { if (!frameId) frameId = requestAnimationFrame(tick); };

  screen.width = W;
  screen.height = H;
  draw();
  const sight = new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; run(); }, { rootMargin: '80px' });
  sight.observe(screen);
  const wake = () => { draw(); run(); };
  document.addEventListener('visibilitychange', run);
  motion.addEventListener('change', wake);
  return () => {
    cancelAnimationFrame(frameId);
    sight.disconnect();
    document.removeEventListener('visibilitychange', run);
    motion.removeEventListener('change', wake);
  };
}
