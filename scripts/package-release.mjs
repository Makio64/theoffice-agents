// Run after the site and both VSIX builds. Distribute the same portable JS
// packages even on Macs where the optional Rust helpers have been built.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { packagePlugin } from './package-plugin.mjs'
import { writePluginZip } from './plugin-zip.mjs'
import { buildReleaseManifest } from './build-release-manifest.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = path.join(root, 'dist')
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const targets = [
  ['vscode', `theoffice-${version}.vsix`],
  ['voxel-vscode', `theoffice-voxel-${version}.vsix`],
  ['voxel-plugin', `theoffice-voxel-plugin-${version}.zip`],
]
for (const id of ['plugin', 'sidecar']) {
  const name = `theoffice-${id}`
  const directory = packagePlugin(path.join(dist, name), { sidecar: id === 'sidecar', includeNative: false })
  const zip = `${name}-${version}.zip`
  await writePluginZip(directory, path.join(dist, zip))
  targets.push([id, zip])
}

const { outFile, sigFile, manifest } = buildReleaseManifest({ distDir: dist, version, targets })
for (const { sha256, path: file } of Object.values(manifest.artifacts)) console.log(sha256, file)
console.log(outFile)
if (sigFile) console.log(sigFile)
