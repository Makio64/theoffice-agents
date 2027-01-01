// Stages The Office Ultra static UI + all pure zero-Node ES renderers + baked recap atlas
// into dist/ultra/desktop-stage/ so app.upak stays in sync with plugin/lib/ without duplicating sources.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../../..')
const libSrc = path.join(root, 'plugin/lib')
const uiSrc = path.join(here, 'dist')
const stage = path.join(root, 'dist/ultra/desktop-stage')
const stageLib = path.join(stage, 'lib')
const atlasGz = path.join(root, 'native/office-daemon/recap-atlas.json.gz')

fs.rmSync(stage, { recursive: true, force: true })
fs.mkdirSync(stageLib, { recursive: true })

for (const f of fs.readdirSync(uiSrc)) {
  fs.copyFileSync(path.join(uiSrc, f), path.join(stage, f))
}

// Resolve transitive closure of pure zero-Node ES modules starting at svg-client + recap + players.
const seen = new Set()
const queue = [
  'svg-client.mjs',
  'recap-player.mjs',
  'cast.mjs',
  'model.mjs',
  'month-player.mjs',
  'timelapse-player.mjs',
]
while (queue.length) {
  const f = queue.shift()
  if (seen.has(f)) continue
  seen.add(f)
  const src = fs.readFileSync(path.join(libSrc, f), 'utf8')
  for (const m of src.matchAll(/(?:import|export)[^"']*from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g)) {
    const spec = m[1] || m[2]
    if (spec.startsWith('node:')) throw new Error(`Refusing to bundle Node module ${spec} from ${f}`)
    if (spec.startsWith('./')) queue.push(spec.slice(2))
  }
}

let libBytes = 0
for (const f of seen) {
  const src = path.join(libSrc, f)
  const dst = path.join(stageLib, f)
  fs.copyFileSync(src, dst)
  libBytes += fs.statSync(dst).size
}

// The sound of a year's film, where the recap fetches it
const score = path.join(libSrc, '..', 'sounds', 'recap-year.aac')
if (fs.existsSync(score)) fs.copyFileSync(score, path.join(stageLib, 'recap-year.aac'))

// Include baked recap sprite atlas (gunzipped so ultra://app/lib/recap-atlas.json serves straight from mmap .upak).
let atlasBytes = 0
if (fs.existsSync(atlasGz)) {
  const json = zlib.gunzipSync(fs.readFileSync(atlasGz))
  fs.writeFileSync(path.join(stageLib, 'recap-atlas.json'), json)
  atlasBytes = json.length
}

fs.copyFileSync(
  path.join(root, 'test/fixtures/facts-sample.json'),
  path.join(stage, 'sample-facts.json'),
)

console.log(JSON.stringify({
  ok: true,
  stage,
  modules: seen.size,
  libBytes,
  atlasBytes,
  sampleBytes: fs.statSync(path.join(stage, 'sample-facts.json')).size,
}))
