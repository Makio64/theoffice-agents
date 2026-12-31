// The floor the reader is on: its lights come on, the others dim, and the guide's text follows it.
// The reading line sits a third of the way down what the guide box leaves of the window; the section whose top has
// passed it last is the current one, and the foot of the page is always the street's.

const SETTLE = 250;

/** Watch the scroll; onSection(id) fires once the reader has settled on a new section. */
export function mountSpotlight({ onSection } = {}) {
  const root = document.documentElement;
  const floor = (id) => document.querySelector(id)?.closest('.building-floor');
  const floors = { live: floor('#live-title'), week: floor('#weekly-title'), month: floor('#monthly-title') };
  // In page order: the roof welcomes, each floor speaks for itself, the entrance and the street invite you in.
  const sections = [
    ['live', floors.live],
    ['week', floors.week],
    ['month', floors.month],
    ['install', document.querySelector('.front') || document.querySelector('#street')],
  ].filter(([, element]) => element);
  // The roof has no floor of its own: the first one under it keeps its lights on.
  const lights = { welcome: floors.live, live: floors.live, week: floors.week, month: floors.month };
  let section;
  let lit;
  let stops = [];
  let timer;
  let destroyed = false;

  // Reserve the guide's final height even during its short slide into place.
  // A scroll then needs only the scroll position, never a layout read per floor.
  function measure() {
    if (destroyed) return;
    const guide = document.querySelector('.office-dialogue');
    if (guide) observer.observe(guide);
    const dock = guide && !guide.hidden && !guide.classList.contains('is-folded') ? guide.offsetHeight : 0;
    const line = Math.max(0, innerHeight - dock) / 3;
    const scroller = document.scrollingElement || root;
    const bottom = Math.max(1, scroller.scrollHeight - innerHeight - 2);
    const y = scrollY;
    stops = sections.map(([key, element]) => [key, Math.min(bottom, element.getBoundingClientRect().top + y - line)]);
    update();
  }

  function light(next) {
    const element = lights[next];
    if (element === lit) return;
    lit?.removeAttribute('data-lit');
    lit = element;
    lit?.setAttribute('data-lit', '');
  }

  function update() {
    const y = scrollY;
    let next = 'welcome';
    for (const [key, start] of stops) if (y >= start) next = key;
    if (next === section) return;
    const initial = section === undefined;
    section = next;
    light(next);
    clearTimeout(timer);
    if (!initial) timer = setTimeout(() => { if (!destroyed && section === next) onSection?.(next); }, SETTLE);
  }

  const observer = new ResizeObserver(measure);
  observer.observe(document.body);
  for (const [, element] of sections) observer.observe(element);
  addEventListener('scroll', update, { passive: true });
  addEventListener('resize', measure, { passive: true });
  measure();
  root.dataset.lights = '';

  return {
    get section() { return section; },
    measure,
    destroy() {
      destroyed = true;
      observer.disconnect();
      clearTimeout(timer);
      removeEventListener('scroll', update);
      removeEventListener('resize', measure);
      lit?.removeAttribute('data-lit');
      delete root.dataset.lights;
    },
  };
}
