// Builds dist/releases.json (and optional Ed25519 dist/releases.json.sig when
// THEOFFICE_UPDATE_SIGNING_KEY is set). Zero private keys are ever committed.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RELEASE_SCHEMA, parseSemver, signManifest } from '../plugin/lib/update.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function walkFiles(baseDir, rel = '', out = []) {
  const full = rel ? path.join(baseDir, rel) : baseDir
  const entries = fs.readdirSync(full, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const ent of entries) {
    const nextRel = rel ? `${rel}/${ent.name}` : ent.name
    const nextFull = path.join(baseDir, nextRel)
    const st = fs.lstatSync(nextFull)
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) walkFiles(baseDir, nextRel, out)
    else if (st.isFile()) out.push({ rel: nextRel, full: nextFull, size: st.size })
  }
  return out
}

function digestTarget(targetPath) {
  const st = fs.lstatSync(targetPath, { throwIfNoEntry: false })
  if (!st) return null
  if (st.isFile()) {
    const bytes = fs.readFileSync(targetPath)
    return {
      kind: 'file',
      size: bytes.length,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    }
  }
  if (st.isDirectory()) {
    const files = walkFiles(targetPath)
    const hash = crypto.createHash('sha256')
    let total = 0
    for (const f of files) {
      total += f.size
      hash.update(`${f.rel}\0${f.size}\0`)
      hash.update(fs.readFileSync(f.full))
      hash.update('\0')
    }
    return {
      kind: 'directory',
      files: files.length,
      size: total,
      sha256: hash.digest('hex'),
    }
  }
  return null
}

function readSigningKey(spec) {
  if (!spec) return null
  if (spec.includes('BEGIN ')) return spec
  return fs.readFileSync(spec, 'utf8')
}

export function buildReleaseManifest({
  distDir = path.join(ROOT, 'dist'),
  version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version,
  signingKey = process.env.THEOFFICE_UPDATE_SIGNING_KEY || null,
  outFile = path.join(distDir, 'releases.json'),
  releaseUrl = `https://github.com/Makio64/theoffice-agents/releases/tag/v${version}`,
  targets,
} = {}) {
  if (!parseSemver(version) || version.startsWith('v') || version !== version.trim()) throw new Error('Expected a bare release version')
  // A release build supplies an exact list of uploads. Only the standalone
  // local inventory may include unpacked or machine-specific builds.
  const inventory = targets ?? [
    ['plugin', 'theoffice-plugin'],
    ['sidecar', 'theoffice-sidecar'],
    ['vscode', `theoffice-${version}.vsix`],
    ['voxel-vscode', `theoffice-voxel-${version}.vsix`],
    ['voxel-plugin', `theoffice-voxel-plugin-${version}.zip`],
    ['macos-tray', 'theoffice-tray/The Office.app'],
    ['ultra', 'ultra/The Office Ultra.app'],
  ]
  const artifacts = {}
  for (const [id, rel] of inventory) {
    const info = digestTarget(path.join(distDir, rel))
    if (targets && info?.kind !== 'file') throw new Error(`Missing release file: ${rel}`)
    if (info) artifacts[id] = { path: rel, ...info }
  }
  const manifest = {
    schema: RELEASE_SCHEMA,
    version,
    generated_at: new Date().toISOString(),
    url: releaseUrl,
    artifacts,
  }
  const json = `${JSON.stringify(manifest, null, 2)}\n`
  const keyPem = readSigningKey(signingKey)
  const signature = keyPem && signManifest(Buffer.from(json, 'utf8'), keyPem).toString('base64')
  const sigFile = signature ? `${outFile}.sig` : null
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.rmSync(`${outFile}.sig`, { force: true })
  fs.writeFileSync(outFile, json, { mode: 0o644 })
  if (sigFile) fs.writeFileSync(sigFile, `${signature}\n`, { mode: 0o644 })
  return { outFile, sigFile, manifest }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildReleaseManifest()
  process.stdout.write(`${result.outFile}${result.sigFile ? `\n${result.sigFile}` : ''}\n`)
}
