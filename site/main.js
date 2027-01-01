// Show the native pictures in the viewport first, then draw the rest behind the opening curtain.
import * as art from './art.js';
import { CAST, INITIAL_LAYOUTS, NEW_YEAR } from './data.js';
import { mountRecap } from './recap.js';
import { menuIconSvg } from './lib/svg-menu.mjs';
import { createPictureRenderer } from './picture-renderer.js';
import { createProgressivePictures } from './progressive-pictures.js';
import { mountFooter, updateStreet } from './footer.js';
import { livelySamples } from './demo.js';
import { mountLoader } from './loader.js';

const root = document.documentElement;
const navigation = performance.getEntriesByType('navigation')[0]?.type;
const startAtTop = !location.hash && navigation !== 'back_forward';
const scrollRestoration = history.scrollRestoration;
if (startAtTop) history.scrollRestoration = 'manual';
let startWalkers;
const firstView = new Promise(resolve => { startWalkers = resolve; });
const loader = mountLoader({ onTimeout: () => revealFirstView(true) });
// The sky's decoration and the guide are chunks of their own, off the way to the first view: the sky downloads beside
// the first pictures and is built once the curtain rises (the bottom-up reveal uncovers it last); the guide follows.
const skyModule = import('./scenery.js');
skyModule.catch(() => {});
// The floor in view leads the guide's text; it is mounted with the first view.
const spotlightModule = import('./spotlight.js');
spotlightModule.catch(() => {});
// The first view is the roof, in its New Year dress while it lasts, and the recap's floor. Its film starts once both show.
const newYear = NEW_YEAR && Date.now() < Date.parse(NEW_YEAR.until);
let dress;
const recap = mountRecap();
firstView.then(() => recap.play()).catch(() => { /* The first card stays up. */ });
const roofArt = newYear && fetch(new URL('./newyear.json', import.meta.url));
const roofReady = newYear ? import('./newyear.js')
  .then(({ mountNewYear }) => mountNewYear({ art: roofArt, onMidnight: () => guide?.then(dialogue => dialogue?.explain('midnight')) }))
  .then(mounted => { dress = mounted; if (destroyed) dress.destroy(); }).catch(() => { /* The roof keeps its everyday props. */ }) : undefined;
const cleanupFooter = mountFooter({ animationsReady: firstView });
let guide;
let spotlight;
const images = Object.fromEntries([...document.querySelectorAll('[data-floor-view]')].map(image => [image.dataset.floorView, image]));
images.front = document.querySelector('#simple-front');
images.subway = document.querySelector('#simple-subway');
const tower = document.querySelector('.tower');
const switcher = document.querySelector('#sky-switch');
const install = document.querySelector('#install');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const fontReady = document.fonts.load('12px "Office Pixel"').catch(() => {});
let renderer;
let scenery;
let renderTimer;
let openingKey;
let firstDrawReady = false;
let destroyed = false;
let animObserver;
const onVis = () => {
  root.dataset.hidden = String(document.hidden);
  scenery?.setPlaying(!motion.matches && !document.hidden);
};
if (typeof document.addEventListener === 'function') {
  root.dataset.hidden = String(document.hidden);
  document.addEventListener('visibilitychange', onVis);
}
if (typeof IntersectionObserver === 'function') {
  const hero = document.querySelector('.simple-rooftop') || document.querySelector('.roof');
  const street = document.querySelector('#street');
  animObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.target === hero) root.dataset.heroVisible = String(entry.isIntersecting);
      else if (entry.target === street) root.dataset.streetVisible = String(entry.isIntersecting);
    }
  }, { rootMargin: '60px 0px' });
  if (hero) animObserver.observe(hero);
  if (street) animObserver.observe(street);
}

function getRenderer() {
  if (!renderer) {
    // These downloads belong to later views and light changes, never the first night-time screen.
    const samples = fetch(new URL('./sample.json', import.meta.url)).then(response => {
      if (!response.ok) throw new Error('Sample activity unavailable');
      return response.json();
    }).then(livelySamples);
    renderer = createPictureRenderer(samples);
  }
  return renderer;
}
const pictures = createProgressivePictures({
  images, layouts: INITIAL_LAYOUTS, createRenderer: getRenderer,
  initialPicture: window.__officeInitialPicture,
  baseURL: document.baseURI,
  onCommit: ([name]) => { if (name === 'front' || name === 'subway') updateStreet(); },
});
delete window.__officeInitialPicture;

function options() {
  return {
    sky: root.dataset.sky,
    width: Math.max(376, Math.min(1088, Math.floor(tower.clientWidth / 4) * 4)),
    animate: !motion.matches,
  };
}

function visibleNames() {
  return Object.entries(images).filter(([, image]) => {
    const rect = image.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < innerHeight;
  }).map(([name]) => name);
}

function loadViews(names, priority = 'auto') {
  if (!names.length || destroyed) return Promise.resolve();
  return pictures.load(names, { priority });
}

// A fast flick can cross the whole tower before a lazy image has decoded.
// Keep animation visibility-driven, but have a painted frame ready at every stop.
function drawBuilding() {
  pictures.loadBuilding(visibleNames()).catch(() => {});
}

async function revealFirstView(force = false) {
  if (destroyed || firstDrawReady) return;
  const key = pictures.key;
  if (!force && openingKey === key) return;
  openingKey = key;
  await nextFrame();
  if (destroyed || pictures.key !== key || firstDrawReady) return;
  if (startAtTop) scrollTo({ top: 0, left: 0, behavior: 'instant' });
  else if (navigation !== 'back_forward') {
    // the footer's own parts are not in the page yet when the browser looks for them
    if (location.hash === '#install') scrollToInstall('instant');
    else document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant', block: 'start' });
  }
  if (!force) await roofReady;
  if (destroyed || pictures.key !== key || firstDrawReady) return;
  // Exact heights are already reserved. Only native floor pictures actually on screen gate the opening.
  const critical = visibleNames().filter(name => images[name].dataset.floorView);
  if (!force) {
    try { await loadViews(critical, 'high'); }
    catch (error) {
      if (error?.name === 'AbortError') return;
      // A failed picture retains its framed placeholder while the rest of the page remains usable.
    }
  }
  await nextFrame();
  if (destroyed || pictures.key !== key || firstDrawReady) return;
  if (startAtTop) scrollTo({ top: 0, left: 0, behavior: 'instant' });
  firstDrawReady = true;
  performance.mark('office:first-view');
  const lights = mountSpotlight();
  const opened = loader.ready();
  startWalkers();
  drawBuilding();
  // after the curtain's first frame, so it starts to rise at once
  requestAnimationFrame(() => setTimeout(mountSky));
  loadGuide();
  await opened;
  if (startAtTop) history.scrollRestoration = scrollRestoration;
  if (destroyed) return;
  Promise.all([loadGuide(), fontReady, lights]).then(([dialogue]) => {
    if (destroyed) return;
    dialogue?.start(spotlight?.section);
    spotlight?.measure();
  });
}

function mountSky() {
  skyModule.then(({ mountScenery }) => {
    if (destroyed || scenery) return;
    scenery = mountScenery({ onPhase });
    scenery.setPlaying(!motion.matches);
  }).catch(() => { /* The stylesheet's own night sky stays. */ });
}

function mountSpotlight() {
  return spotlightModule.then(({ mountSpotlight }) => {
    if (destroyed || spotlight) return;
    spotlight = mountSpotlight({ onSection: id => guide?.then(dialogue => dialogue?.follow(id)) });
  }).catch(() => { /* Every floor stays lit and the guide waits for clicks. */ });
}

function loadGuide() {
  guide ??= import('./dialogue.js')
    .then(({ mountDialogue }) => (destroyed ? undefined : mountDialogue({ autoStart: false, newYear })))
    .catch(() => undefined);
  return guide;
}

function onPhase({ sky }) {
  switcher.setAttribute('aria-label', sky === 'day' ? 'Switch to night' : 'Switch to day');
  draw();
}

function draw() {
  if (destroyed) return;
  pictures.setOptions(options());
  updateStreet();
  if (!firstDrawReady) revealFirstView();
  else drawBuilding();
}

document.querySelector('#neon').innerHTML = art.neonSvg(3);
document.querySelector('#header-mascot').innerHTML = art.castSvg(CAST.find(agent => agent.id === 'claude'), 2);
document.querySelector('#github-icon').innerHTML = art.iconSvg('cat');
const toggle = art.toggleIcons();
switcher.querySelector('.tg').innerHTML = toggle.sun + toggle.moon;
for (const icon of document.querySelectorAll('[data-floor-icon]')) icon.innerHTML = menuIconSvg(icon.dataset.floorIcon);
const props = art.roofProps();
if (!newYear) document.querySelector('#roof-props').innerHTML = `<span class="prop water-tower" style="left:48px">${props.tower}</span><span class="prop" style="left:132px">${props.ac}</span><span class="prop wide" style="right:116px">${props.dish}</span><span class="prop antenna" style="right:44px">${props.antenna}</span>`;
document.querySelector('#roof-cat').innerHTML = props.cat;
document.querySelector('#roof-pigeon').innerHTML = props.pigeon;

// Keep the app picker visible above the steps when the console is taller than the screen.
function scrollToInstall(behavior) {
  const style = getComputedStyle(root);
  const room = innerHeight - parseFloat(style.scrollPaddingTop) - parseFloat(style.scrollPaddingBottom);
  install.scrollIntoView({ behavior, block: install.offsetHeight <= room ? 'center' : 'start' });
}
install.tabIndex = -1;
function showInstall(event) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  draw();
  history.replaceState(null, '', '#install');
  install.focus({ preventScroll: true });
  scrollToInstall(motion.matches ? 'instant' : 'smooth');
  loadViews(['front', 'subway'], 'high').catch(() => {});
}
for (const link of document.querySelectorAll('a[href="#install"]')) link.addEventListener('click', showInstall);
document.addEventListener('click', event => {
  const topic = event.target.closest?.('[data-dialogue-topic]')?.dataset.dialogueTopic;
  if (images[topic]) loadViews([topic], 'high').catch(() => {});
  else if (topic === 'live') loadViews(['office'], 'high').catch(() => {});
  else if (topic === 'install' && !event.defaultPrevented) loadViews(['front', 'subway'], 'high').catch(() => {});
});

function updateMotion() {
  const active = !motion.matches;
  root.dataset.playing = String(active);
  for (const svg of document.querySelectorAll('svg')) {
    if (active) svg.unpauseAnimations?.(); else svg.pauseAnimations?.();
  }
  scenery?.setPlaying(active);
  draw();
}
switcher.addEventListener('click', () => {
  if (!scenery) return;
  scenery.setTheme(root.dataset.sky === 'day' ? 'night' : 'day');
  scenery.setPlaying(!motion.matches);
});
motion.addEventListener('change', updateMotion);
let measuredWidth = tower.clientWidth;
const resize = new ResizeObserver(() => {
  const width = tower.clientWidth;
  if (width === measuredWidth) return;
  measuredWidth = width;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(draw, 60);
});
resize.observe(tower);
updateMotion();
addEventListener('pagehide', event => {
  if (event.persisted) return;
  destroyed = true;
  if (startAtTop) history.scrollRestoration = scrollRestoration;
  pictures.destroy();
  loader.destroy();
  guide?.then(dialogue => dialogue?.destroy());
  spotlight?.destroy();
  recap.destroy();
  dress?.destroy();
  scenery?.destroy();
  cleanupFooter();
  animObserver?.disconnect();
  document.removeEventListener('visibilitychange', onVis);
  resize.disconnect();
  clearTimeout(renderTimer);
  motion.removeEventListener('change', updateMotion);
});
