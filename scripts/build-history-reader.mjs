// Optional local build. No package installation and no dependency download.
// Builds the zero-dependency Rust workspace in native/ (opt-level="z", LTO,
// stripped) and atomically installs office-history, office-mcp, and
// office-daemon into plugin/bin/.
import { execFileSync } from 'node:child_process'
import { copyFileSync, chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = fileURLToPath(new URL('../', import.meta.url))
const nativeDir = path.join(root, 'native')
const binDir = path.join(root, 'plugin/bin')
const library = [process.env.ZSTD_LIB_DIR, '/opt/homebrew/opt/zstd/lib', '/usr/local/opt/zstd/lib', '/usr/local/lib', '/usr/lib']
  .find(dir => dir && existsSync(path.join(dir, 'libzstd.a')))
if (!library) throw Error('Set ZSTD_LIB_DIR to the directory containing libzstd.a')

// Bake pure sprite atlas for office-daemon's zero-Node GET /lib/recap-atlas.json (~7.8 KiB gz).
const { recapAtlas } = await import(new URL('../plugin/lib/recap-atlas.mjs', import.meta.url))
const atlasOut = path.join(nativeDir, 'office-daemon/recap-atlas.json.gz')
const atlasTmp = `${atlasOut}.${process.pid}.tmp`
try {
  writeFileSync(atlasTmp, gzipSync(JSON.stringify(recapAtlas()), { level: 9 }))
  renameSync(atlasTmp, atlasOut)
} finally {
  rmSync(atlasTmp, { force: true })
}

mkdirSync(binDir, { recursive: true })
execFileSync('cargo', ['build', '--release'], {
  cwd: nativeDir,
  stdio: 'inherit',
  env: { ...process.env, ZSTD_LIB_DIR: library },
})

const binaries = ['office-history', 'office-mcp', 'office-daemon']
for (const name of binaries) {
  const built = path.join(nativeDir, 'target/release', name)
  const target = path.join(binDir, name)
  const temp = `${target}.${process.pid}.tmp`
  try {
    copyFileSync(built, temp)
    chmodSync(temp, 0o755)
    renameSync(temp, target)
    console.log(target)
  } finally {
    rmSync(temp, { force: true })
  }
}
