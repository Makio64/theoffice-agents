import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

/**
 * `virtual:office-sample/<piece>`: the website's sample office, made as the local plugin makes a real one (sample.mjs):
 * `live`, `quiet`, and a replay a range (`yesterday`, `week`, `month`), each built the first time it is asked for and
 * emitted as a gzip-compressed `.bin` asset (decoded lazily via DecompressionStream('gzip'), cutting dist/voxel ~3x
 * and removing ~1.3 MB of JS parse work). Uses `.bin` rather than `.gz` so static hosts never double-decompress.
 */
const officeSample = () => {
  const PREFIX = 'virtual:office-sample/', made = new Map()
  const builder = new URL('./sample.mjs', import.meta.url).href
  let isBuild = false
  return {
    name: 'office-sample',
    configResolved(config) { isBuild = config.command === 'build' },
    resolveId: id => (id.startsWith(PREFIX) ? `\0${id}` : null),
    async load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return null
      const piece = id.slice(PREFIX.length + 1)
      if (!made.has(piece)) {
        const { buildSample } = await import(/* @vite-ignore */ builder)
        made.set(piece, JSON.stringify(buildSample(piece)))
      }
      const rawJson = made.get(piece)
      if (!isBuild) {
        return `export default JSON.parse(${JSON.stringify(rawJson)})`
      }
      const refId = this.emitFile({ type: 'asset', name: `sample-${piece}.bin`, source: gzipSync(Buffer.from(rawJson), { level: 9 }) })
      return `const url = import.meta.ROLLUP_FILE_URL_${refId};\n` +
        `export default await (async () => {\n` +
        `  const res = await fetch(url);\n` +
        `  if (!res.ok) throw new Error('Sample load failed: ' + res.status);\n` +
        `  const ds = new DecompressionStream('gzip');\n` +
        `  return JSON.parse(await new Response(res.body.pipeThrough(ds)).text());\n` +
        `})();\n`
    },
  }
}

const woff2OnlyDmMono = () => ({
  name: 'woff2-only-dm-mono',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('@fontsource/dm-mono/latin-')) return null
    return code.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, '')
  },
})

export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  base: './',
  plugins: [officeSample(), woff2OnlyDmMono()],
  server: { port: 4186, strictPort: true },
  preview: { port: 4186, strictPort: true },
  build: {
    outDir: fileURLToPath(new URL('../../dist/voxel', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    // The local plugin's font-src policy permits same-origin files. Keep the tiny original pixel font external.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2400,
  },
})
