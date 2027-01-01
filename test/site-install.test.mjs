import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Exercise the shipped console and its change listener without requiring the
// generated site/data.js or loading the optional street animations.
function consoleFixture() {
  const hosts = new EventTarget(), guide = {}, requirements = {};
  const nodes = { '.install-hosts': hosts, '.footer-requirements span': requirements, '.footer-requirements a': guide };
  const panels = [];
  const footer = {
    classList: { add() {} },
    querySelector: key => nodes[key] ?? new EventTarget(),
    querySelectorAll: key => key === '[data-steps]' ? panels : [],
  };
  const context = vm.createContext({
    document: { querySelector: key => key === 'footer#street' ? footer : null }, matchMedia: () => new EventTarget(), AbortController,
    addEventListener() {}, requestAnimationFrame() {}, cancelAnimationFrame() {},
    CAST: [], art: { iconSvg: () => '', castSvg: () => '', streetLampSvg: () => '' },
  });
  const source = readFileSync(new URL('../site/footer.js', import.meta.url), 'utf8')
    .replace(/^import .*;\n/gm, '').replaceAll('export function ', 'function ');
  vm.runInContext(source, context);
  const dispose = context.mountFooter({ animationsReady: new Promise(() => {}) });
  for (const [, steps, hidden, html] of footer.innerHTML.matchAll(/<div [^>]*data-steps="(\w+)"( hidden)?>([\s\S]*?)(?=<div [^>]*data-steps=|<p class="footer-requirements")/g)) {
    panels.push({ dataset: { steps }, hidden: !!hidden, html });
  }
  function choose(name) {
    hosts.value = name;
    hosts.dispatchEvent(new Event('change'));
    assert.deepEqual(panels.filter(panel => !panel.hidden).map(panel => panel.dataset.steps), [name]);
    assert.equal(requirements.hidden, name !== 'Claude');
    assert.equal(guide.hash, name === 'Claude' ? 'install' : 'cursor-antigravity-and-codex');
    return panels.find(panel => !panel.hidden).html;
  }
  return { choose, panels, html: footer.innerHTML, dispose };
}

test('Install offers a keyboard-selectable app and shows only the matching setup and open commands', t => {
  const { choose, panels, html, dispose } = consoleFixture();
  t.after(dispose);
  const radios = [...html.matchAll(/type="radio" name="install-host" value="(\w+)"( checked)?/g)];
  assert.deepEqual(radios.map(([, name]) => name), ['Claude', 'Codex', 'Cursor', 'Antigravity']);
  assert.deepEqual(radios.filter(([, , checked]) => checked).map(([, name]) => name), ['Claude']);
  assert.deepEqual(panels.filter(panel => !panel.hidden).map(panel => panel.dataset.steps), ['Claude']);

  const commands = markup => [...markup.matchAll(/<code class="cmd">([\s\S]*?)<\/code>/g)].map(([, cmd]) => cmd.replace(/<[^>]*>/g, ''));
  const build = 'npm run package:plugin';
  assert.deepEqual(commands(choose('Codex')), [
    build, 'codex plugin marketplace add ./dist/theoffice-plugin', 'codex plugin add theoffice@makio64', '$theoffice',
  ]);
  const cursor = choose('Cursor');
  assert.ok(cursor.includes('dist/theoffice-plugin/') && cursor.includes('~/.cursor/plugins/local/theoffice/'));
  assert.deepEqual(commands(cursor), [build, '/theoffice']);
  assert.deepEqual(commands(choose('Antigravity')), [build, 'agy plugin install ./dist/theoffice-plugin', '/theoffice']);
  assert.deepEqual(commands(choose('Claude')), [
    '/plugin install theoffice --marketplace Makio64/theoffice-agents',
    'Install The Office for me by following https://theoffice.makio.io/install.md', '/theoffice',
  ]);
});
