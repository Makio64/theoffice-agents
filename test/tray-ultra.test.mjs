import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MACOS_DIR = path.join(ROOT, 'integrations', 'macos')
const ULTRA_DIR = path.join(ROOT, 'integrations', 'ultra')

test('pure-ObjC Office.app core passes URL, SSE, pose mask, label, and loopback POST checks', { skip: process.platform !== 'darwin' }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'theoffice-objc-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, 'check-core')
  execFileSync('xcrun', [
    'clang', '-Os', '-fobjc-arc', '-Wall', '-Wextra', '-Werror',
    '-framework', 'Foundation',
    path.join(MACOS_DIR, 'OfficeCore.c'),
    path.join(MACOS_DIR, 'OfficeRaster.c'),
    path.join(MACOS_DIR, 'OfficeCoreTests.m'),
    '-o', bin,
  ], { stdio: 'pipe' })
  const out = execFileSync(bin, { encoding: 'utf8' })
  assert.match(out, /checks passed/)
})

test('office-desktop host-ext app bundles pixel-console, dirty-rect Canvas 2D, office-core FSEvents, icon, and zero Node spawn', () => {
  const cargo = fs.readFileSync(path.join(ULTRA_DIR, 'office-desktop', 'Cargo.toml'), 'utf8')
  const rs = fs.readFileSync(path.join(ULTRA_DIR, 'office-desktop', 'src', 'main.rs'), 'utf8')
  const js = fs.readFileSync(path.join(ULTRA_DIR, 'office-desktop', 'dist', 'main.js'), 'utf8')
  const html = fs.readFileSync(path.join(ULTRA_DIR, 'office-desktop', 'dist', 'index.html'), 'utf8')
  const packer = fs.readFileSync(path.join(ULTRA_DIR, 'office-desktop', 'pack-assets.mjs'), 'utf8')
  const buildSh = fs.readFileSync(path.join(ULTRA_DIR, 'build.sh'), 'utf8')
  assert.match(cargo, /features\s*=\s*\["host-ext"\]/)
  assert.match(cargo, /office-core/)
  assert.match(rs, /\/_ext\/facts/)
  assert.match(rs, /\/_ext\/status/)
  assert.match(rs, /\/_ext\/snapshot/)
  assert.match(rs, /\/_ext\/conversations/)
  assert.match(rs, /\/_ext\/recap/)
  assert.match(rs, /build_recap_json/)
  assert.match(rs, /X-Office-Facts/)
  assert.match(rs, /"spec":"theoffice\/1"/)
  assert.match(rs, /emit_json\("office:update"/)
  assert.match(rs, /scan_live_snapshot/)
  assert.match(rs, /build_facts_from_snapshot/)
  assert.match(rs, /OfficeWatcher::start/)
  assert.match(rs, /THEOFFICE_ULTRA_SAMPLE/)
  assert.doesNotMatch(rs, /"source_file"|"source_home"|"source_id"/)
  assert.doesNotMatch(rs, /Command::new\("node"/)
  assert.doesNotMatch(rs, /Command::new\("sh"/)
  assert.match(js, /from '\.\/lib\/svg-client\.mjs'/)
  assert.match(js, /renderMenu/)
  assert.match(js, /renderPeriod/)
  assert.match(js, /mountConversations/)
  assert.match(js, /createCanvasRenderer/)
  assert.match(js, /window\.ultra\.invoke\('ext:office_info'/)
  assert.match(js, /window\.ultra\.invoke\('ext:open_conversation'/)
  assert.match(js, /window\.ultra\.on\('office:update'/)
  assert.match(js, /window\.ultra\.on\('blur'/)
  assert.match(js, /fetch\(`ultra:\/\/app\/_ext\/facts\?\$\{params\.toString\(\)\}`/)
  assert.match(js, /fetch\('ultra:\/\/app\/_ext\/conversations'/)
  assert.doesNotMatch(js, /window\.ultra\.ext\.invoke/)
  assert.match(packer, /svg-client\.mjs/)
  assert.match(packer, /recap-player\.mjs/)
  assert.match(packer, /recap-atlas\.json/)
  assert.match(js, /runMonthExport/)
  assert.match(js, /ultra:\/\/app\/_ext\/recap/)
  assert.match(buildSh, /CFBundleIconFile/)
  assert.match(buildSh, /--mode max --level 19/)
  assert.match(html, /id="deck-tabs"/)
  assert.match(html, /id="deck-strip"/)
  assert.match(html, /id="conversations"/)
  assert.match(html, /id="drawing"/)
  assert.doesNotMatch(html, /<svg/i)
})
