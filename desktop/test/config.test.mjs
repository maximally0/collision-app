import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { CSP } from '../protocol.cjs'
import config from '../builder.cjs'
import { packagedPaths } from '../tools/packaged-paths.mjs'

const require = createRequire(import.meta.url)
const root = require('../../package.json')
const desktop = require('../package.json')
const readSource = name => readFile(new URL('../../' + name, import.meta.url), 'utf8')

test('release identity and tool versions agree across manifests and build settings', () => {
  assert.equal(root.version, desktop.version)
  assert.equal(root.license, desktop.license)
  assert.equal(root.repository, desktop.repository)
  assert.equal(config.productName, desktop.productName)
  assert.equal(config.electronVersion, desktop.devDependencies.electron)
  assert.equal(config.publish, null)
  assert.equal(config.asar, true)
  assert.equal(config.electronFuses.onlyLoadAppFromAsar, true)
  assert.equal(config.electronFuses.runAsNode, false)
  assert.equal(config.electronFuses.enableNodeOptionsEnvironmentVariable, false)
  assert.equal(config.electronFuses.enableNodeCliInspectArguments, false)
  assert.equal(config.electronFuses.grantFileProtocolExtraPrivileges, false)
  assert.equal(config.electronFuses.enableEmbeddedAsarIntegrityValidation, process.platform !== 'linux')
  for (const [pkg, lock] of [[desktop, require('../package-lock.json')], [root, require('../../package-lock.json')]]) {
    assert.equal(pkg.version, lock.version)
    assert.equal(pkg.version, lock.packages[''].version)
    assert.deepEqual(pkg.devDependencies, lock.packages[''].devDependencies)
  }
})

test('native, hosted and self-hosted resources use the same content security policy', async () => {
  const nginx = await readSource('docker/nginx.conf')
  const netlify = await readSource('public/_headers')
  const parse = text => Object.fromEntries(text.trim().split(/\s*;\s*/).map(directive => {
    const [key, ...values] = directive.split(/\s+/)
    return [key, values.sort()]
  }))
  assert.deepEqual(parse(nginx.match(/add_header Content-Security-Policy "([^"]+)"/)[1]), parse(CSP))
  assert.deepEqual(parse(netlify.match(/Content-Security-Policy: (.+)/)[1]), parse(CSP))
  assert.match(nginx, /Cross-Origin-Embedder-Policy require-corp always;/)
  assert.match(nginx, /Cross-Origin-Opener-Policy same-origin always;/)
  assert.match(nginx, /application\/wasm wasm;/)
  assert.match(nginx, /text\/javascript js mjs;/)
  assert.match(nginx, /audio\/flac flac;/)
})

test('distribution dependencies are pinned and publication is gated on tag pushes', async () => {
  const workflow = await readSource('.github/workflows/distribution.yml')
  const docker = await readSource('Dockerfile')
  const actions = Array.from(workflow.matchAll(/uses: ([^\s]+)/g), match => match[1])
  assert.ok(actions.length > 0)
  for (const action of actions) assert.match(action, /^actions\/[\w-]+@[0-9a-f]{40}$/)
  assert.equal((workflow.match(/if: github.event_name == 'push' && startsWith\(github.ref, 'refs\/tags\/'\)/g) || []).length, 2)
  const stages = Array.from(docker.matchAll(/^FROM ([^\s]+)/gm), match => match[1])
  assert.equal(stages.length, 2)
  for (const base of stages) assert.match(base, /@sha256:[0-9a-f]{64}$/)
  assert.match(docker, /^USER nginx\s*$/m)
})

test('the Windows installers keep user data and use an embedded MSZIP cabinet', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'collision-wix-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const file = join(folder, 'project.wxs')
  await writeFile(file, '<Media Cabinet="reader.cab" EmbedCab="yes" CompressionLevel="high"/>')
  await config.msiProjectCreated(file)
  assert.equal(await readFile(file, 'utf8'), '<Media Cabinet="reader.cab" EmbedCab="yes" CompressionLevel="mszip"/>')
  assert.equal(config.nsis.deleteAppDataOnUninstall, false)
  assert.equal(config.nsis.perMachine, false)
  assert.equal(config.msi.perMachine, false)
  assert.equal(config.msi.runAfterFinish, false)
  assert.equal(config.nsis.runAfterFinish, false)
})

test('resolve architecture-specific unpacked app paths without mixing Windows or Mac targets', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'collision-layout-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  for (const [platform, arch, dir, exe, resources] of [
    ['win32', 'x64', 'win-unpacked', 'Collision.exe', 'resources'],
    ['win32', 'arm64', 'win-arm64-unpacked', 'Collision.exe', 'resources'],
    ['linux', 'x64', 'linux-unpacked', 'collision', 'resources'],
    ['darwin', 'x64', 'mac/Collision.app', 'Contents/MacOS/Collision', 'Contents/Resources'],
    ['darwin', 'arm64', 'mac-arm64/Collision.app', 'Contents/MacOS/Collision', 'Contents/Resources'],
  ]) {
    const root = join(folder, dir)
    const binary = join(root, exe)
    await mkdir(join(binary, '..'), { recursive: true })
    await writeFile(binary, '')
    const found = packagedPaths(folder, platform, arch)
    assert.equal(found.executable, binary)
    assert.equal(found.resources, join(root, resources))
    assert.equal(found.fuseTarget, platform === 'darwin' ? root : binary)
  }
})
