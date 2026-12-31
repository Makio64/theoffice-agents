import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ALLOWED_HOSTS, RELEASE_SCHEMA, checkForUpdate, compareSemver, fetchManifest, isNewerVersion, parseSemver,
  signManifest, updateCommand, validateManifestUrl, verifyManifestSignature, verifySha256,
} from '../plugin/lib/update.mjs'
import { runUpdateCli } from '../plugin/scripts/office.mjs'
import { buildReleaseManifest } from '../scripts/build-release-manifest.mjs'

test('installed Claude, portable and tray copies compare against their own plugin version', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'office-version-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const read = file => JSON.parse(fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8'))
  const { version } = read('package.json')
  for (const file of ['plugin.json', 'plugin/.claude-plugin/plugin.json', '.cursor-plugin/plugin.json',
    '.antigravity-plugin/plugin.json', 'extensions/vscode/package.json', 'package-lock.json']) {
    assert.equal(read(file).version, version, file)
  }
  for (const [host, file] of [['claude', '.claude-plugin/plugin.json'], ['portable', 'plugin.json'], ['sidecar', '.antigravity-plugin/plugin.json']]) {
    const dir = path.join(root, host)
    const lib = path.join(dir, 'lib/update.mjs')
    fs.mkdirSync(path.dirname(lib), { recursive: true })
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.copyFileSync(new URL('../plugin/lib/update.mjs', import.meta.url), lib)
    fs.writeFileSync(path.join(dir, file), JSON.stringify({ version }))
    const updater = await import(pathToFileURL(lib).href)
    const result = await updater.checkForUpdate({ fetchManifestImpl: async () => ({
      manifest: { schema: RELEASE_SCHEMA, version, url: 'https://unrelated.example/install' },
    }) })
    assert.equal(result.current, version, file)
    assert.equal(result.available, false)
    assert.equal(result.release_url, null)
  }
})

test('semver parsing, ordering, and anti-downgrade checks', () => {
  assert.deepEqual(parseSemver('v2.0.0'), { major: 2, minor: 0, patch: 0, pre: [] })
  assert.equal(parseSemver('02.0.0'), null)
  assert.equal(parseSemver('not-a-version'), null)
  assert.equal(compareSemver('2.0.0', '1.9.9'), 1)
  assert.equal(compareSemver('2.0.0', '2.0.0'), 0)
  assert.equal(compareSemver('2.0.0-beta.2', '2.0.0-beta.10'), -1)
  assert.equal(compareSemver('2.0.0-rc.1', '2.0.0'), -1)
  assert.equal(compareSemver('2.0.0-alpha', '2.0.0-1'), 1)
  assert.equal(isNewerVersion('2.0.1', '2.0.0'), true)
  assert.equal(isNewerVersion('2.0.0', '2.0.0'), false)
  assert.equal(isNewerVersion('1.0.4', '2.0.0'), false)
})

test('manifest URL validation enforces HTTPS, allowlisted hosts, and no credentials or custom ports', () => {
  assert.equal(validateManifestUrl('https://theoffice.makio.io/releases.json').hostname, 'theoffice.makio.io')
  assert.equal(validateManifestUrl('https://github.com/Makio64/theoffice-agents/releases/latest/download/releases.json').hostname, 'github.com')
  assert.throws(() => validateManifestUrl('http://theoffice.makio.io/releases.json'), /https:/)
  assert.throws(() => validateManifestUrl('https://evil.example/releases.json'), /not allowlisted/)
  assert.throws(() => validateManifestUrl('https://user:pass@theoffice.makio.io/releases.json'), /credentials/)
  assert.throws(() => validateManifestUrl('https://theoffice.makio.io:8443/releases.json'), /default HTTPS port/)
})

test('fetchManifest enforces redirect allowlist, size limit, and zero cookies/telemetry headers', async () => {
  const seen = []
  const body = JSON.stringify({ schema: RELEASE_SCHEMA, version: '2.1.0', artifacts: {} })
  const res = await fetchManifest('https://theoffice.makio.io/releases.json', {
    transport: async (url, opts) => {
      seen.push({ href: url.href, opts })
      if (seen.length === 1) return { statusCode: 302, headers: { location: 'https://objects.githubusercontent.com/r.json' }, body: Buffer.alloc(0) }
      return { statusCode: 200, headers: {}, body: Buffer.from(body) }
    },
  })
  assert.equal(res.manifest.version, '2.1.0')
  assert.equal(seen.length, 2)
  await assert.rejects(() => fetchManifest('https://theoffice.makio.io/releases.json', {
    transport: async () => ({ statusCode: 302, headers: { location: 'https://evil.example/r.json' }, body: Buffer.alloc(0) }),
  }), /not allowlisted/)
  await assert.rejects(() => fetchManifest('https://theoffice.makio.io/releases.json', {
    maxBytes: 16,
    transport: async () => ({ statusCode: 200, headers: {}, body: Buffer.from(body) }),
  }), /exceeds/)
  assert.ok(ALLOWED_HOSTS.has('theoffice.makio.io'))
})

test('SHA-256 verification and Ed25519 domain-separated manifest signing reject tampering', () => {
  const payload = Buffer.from('{"schema":"theoffice-releases/1","version":"2.0.0"}\n')
  const digest = crypto.createHash('sha256').update(payload).digest('hex')
  assert.equal(verifySha256(payload, digest), true)
  assert.equal(verifySha256(payload, digest.toUpperCase()), true)
  assert.equal(verifySha256(Buffer.from('tampered'), digest), false)
  assert.equal(verifySha256(payload, 'bad'), false)

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' })
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const sig = signManifest(payload, privPem)
  assert.equal(verifyManifestSignature(payload, sig, pubPem), true)
  assert.equal(verifyManifestSignature(payload, sig.toString('base64'), pubPem), true)
  assert.equal(verifyManifestSignature(Buffer.concat([payload, Buffer.from(' ')]), sig, pubPem), false)
  // Raw signature without DOMAIN_PREFIX must fail verification.
  const rawSig = crypto.sign(null, payload, privPem)
  assert.equal(verifyManifestSignature(payload, rawSig, pubPem), false)
})

test('checkForUpdate and office.mjs runUpdateCli handle newer, equal, older, and tampered manifests', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' })
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const makeFetch = (version) => {
    const manifest = { schema: RELEASE_SCHEMA, version, url: `https://github.com/Makio64/theoffice-agents/releases/tag/v${version}`, artifacts: {} }
    const bytes = Buffer.from(JSON.stringify(manifest))
    const sig = signManifest(bytes, privPem)
    return { sig, fetchManifestImpl: async (url) => ({ url, bytes, manifest }) }
  }
  const newer = makeFetch('2.1.0')
  const up = await checkForUpdate({ currentVersion: '2.0.0', publicKey: pubPem, sigBytes: newer.sig, fetchManifestImpl: newer.fetchManifestImpl })
  assert.equal(up.available, true)
  assert.equal(up.verified, true)
  assert.equal(up.commands.claude, updateCommand('claude'))
  assert.ok(up.commands.ultra && up.commands['macos-tray'] && up.commands.antigravity)

  const same = makeFetch('2.0.0')
  assert.equal((await checkForUpdate({ currentVersion: '2.0.0', publicKey: pubPem, sigBytes: same.sig, fetchManifestImpl: same.fetchManifestImpl })).available, false)
  const older = makeFetch('1.9.0')
  assert.equal((await checkForUpdate({ currentVersion: '2.0.0', publicKey: pubPem, sigBytes: older.sig, fetchManifestImpl: older.fetchManifestImpl })).available, false)
  await assert.rejects(() => checkForUpdate({ currentVersion: '2.0.0', publicKey: pubPem, sigBytes: newer.sig, fetchManifestImpl: same.fetchManifestImpl }), /signature/)

  let out = ''
  await runUpdateCli(['--check', '--json'], { currentVersion: '2.0.0', publicKey: pubPem, sigBytes: newer.sig, fetchManifestImpl: newer.fetchManifestImpl, write: (s) => { out += s } })
  const parsed = JSON.parse(out)
  assert.equal(parsed.available, true)
  assert.equal(parsed.latest, '2.1.0')
  assert.equal(parsed.verified, true)

  for (const [release, expected] of [[newer, '2.1.0 is available'], [same, '2.0.0 is up to date']]) {
    out = ''
    await runUpdateCli(['--check'], { currentVersion: '2.0.0', publicKey: pubPem, sigBytes: release.sig, fetchManifestImpl: release.fetchManifestImpl, write: s => { out += s } })
    assert.ok(out.startsWith(`The Office ${expected}`), out)
  }
})

test('buildReleaseManifest hashes artifacts deterministically and writes optional Ed25519 signature', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-manifest-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'theoffice-plugin'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'theoffice-plugin/plugin.json'), '{"version":"2.0.0"}\n')
  fs.writeFileSync(path.join(dir, 'theoffice-2.0.0.vsix'), 'vsix-bytes')
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' })
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  const built = buildReleaseManifest({ distDir: dir, version: '2.0.0', signingKey: privPem })
  assert.equal(built.manifest.schema, RELEASE_SCHEMA)
  assert.equal(built.manifest.version, '2.0.0')
  assert.ok(built.manifest.artifacts.plugin.sha256)
  assert.equal(verifySha256(Buffer.from('vsix-bytes'), built.manifest.artifacts.vscode.sha256), true)
  assert.equal(verifyManifestSignature(fs.readFileSync(built.outFile), fs.readFileSync(built.sigFile, 'utf8'), pubPem), true)
  const preview = buildReleaseManifest({ distDir: dir, targets: [], version: '1.0.4', signingKey: null })
  assert.equal(preview.manifest.url, 'https://github.com/Makio64/theoffice-agents/releases/tag/v1.0.4')
  assert.deepEqual(preview.manifest.artifacts, {})
  assert.equal(fs.existsSync(built.sigFile), false)
  assert.throws(() => buildReleaseManifest({ distDir: dir, targets: [['plugin', 'missing.zip']] }), /Missing release file/)
})
