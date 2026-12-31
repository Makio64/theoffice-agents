// What the page shell shares with its tests: who the agents are, how a status reads, the tabs. The sample office itself
// is the plugin's (sample.mjs, built by vite.config.js; demo.js hands it to the page).
export const PROVIDERS = {
  claude: { label: 'Claude', name: 'Clawd', color: '#d77757', description: 'Thoughtful by nature. Always building.' },
  codex: { label: 'Codex', name: 'Dex', color: '#7f9df8', description: 'Tidy diffs. A very untidy desk.' },
  gemini: { label: 'Gemini', name: 'Gem', color: '#b49cf6', description: 'Big ideas. A little sparkle.' },
  cursor: { label: 'Cursor', name: 'Caret', color: '#8fd8e8', description: 'Quietly making everything click.' },
  kimi: { label: 'Kimi', name: 'Mooni', color: '#6fb2ff', description: 'Curious mind. Excellent coffee.' },
  grok: { label: 'Grok', name: 'Rok', color: '#e5e7ef', description: 'Fresh angles on familiar problems.' },
}
export const STATUS = {
  working: { label: 'In the zone', color: '#9ab86a', verb: 'Working on' },
  waiting: { label: 'Needs a little help', color: '#e07a61', verb: 'Waiting on' },
  idle: { label: 'Taking a breather', color: '#55c5b1', verb: 'Last working on' },
  done: { label: 'All wrapped up', color: '#7d9da8', verb: 'Finished' },
}
/** The voxel office's tabs: the live building and its replay, each the pixel office's own drawing given depth. */
export const VIEWS = [
  { id: 'live', label: 'Live', key: '1', unit: null },
  { id: 'timelapse', label: 'Timelapse', key: '2', unit: null },
]
export function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])) }
export function minutesLabel(value) { const parsed=Number(value);const n=Number.isFinite(parsed)?Math.max(0,Math.round(parsed)):0; return n>=60?`${Math.floor(n/60)}h${n%60?` ${n%60}m`:''}`:`${n}m` }
