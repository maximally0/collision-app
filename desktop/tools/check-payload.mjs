/** Check the files inside the actual application bundle before shipping it. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, normalize } from 'node:path'
import { packagedPaths } from './packaged-paths.mjs'

const require = createRequire(import.meta.url)
const asar = require('@electron/asar')
const { getCurrentFuseWire, FuseV1Options: fuse } = require('@electron/fuses')
const expectedArch = process.argv[3] ?? process.arch
const { archive, executable, fuseTarget, resources } = packagedPaths(process.argv[2], process.platform, expectedArch)
const pkg = require('../package.json')
const { partSize, assets } = require('../../src/speech/assets.json')
const wire = await getCurrentFuseWire(fuseTarget)

// The NSIS bootstrapper can differ in architecture from the application it
// installs. Read the PE header of the inner executable, including cross-builds.
if (process.platform === 'win32') {
  const handle = await open(executable, 'r')
  try {
    const header = Buffer.alloc(64)
    await handle.read(header, 0, header.length, 0)
    assert.equal(header.toString('ascii', 0, 2), 'MZ')
    await handle.read(header, 0, 6, header.readUInt32LE(60))
    assert.equal(header.readUInt32LE(0), 0x4550)
    assert.equal(header.readUInt16LE(4), { x64: 0x8664, arm64: 0xaa64 }[expectedArch],
      'Wrong CPU architecture in Collision.exe')
  } finally { await handle.close() }
}

// Electron's V1 fuse wire stores ASCII 0 or 1 in each configured byte.
assert.equal(wire.version, '1')
for (const option of [fuse.RunAsNode, fuse.EnableNodeOptionsEnvironmentVariable,
  fuse.EnableNodeCliInspectArguments, fuse.GrantFileProtocolExtraPrivileges]) {
  assert.equal(wire[option], 0x30, 'Unexpectedly enabled ' + fuse[option])
}
assert.equal(wire[fuse.OnlyLoadAppFromAsar], 0x31, 'Application must load exclusively from ASAR')
if (process.platform !== 'linux') {
  assert.equal(wire[fuse.EnableEmbeddedAsarIntegrityValidation], 0x31, 'Missing ASAR validation')
}
assert.ok((await readFile(join(resources, 'LICENSE.collision.txt'))).equals(
  await readFile(new URL('../../LICENSE', import.meta.url))), 'Missing or stale project license')

const paths = asar.listPackage(archive).map(name => name.replaceAll('\\', '/').replace(/^\//, ''))
const mainFiles = ['main.cjs', 'native-smoke.cjs', 'protocol.cjs', 'package.json']
for (const name of paths) {
  assert.ok(mainFiles.includes(name) || name === 'web' || name.startsWith('web/'), 'Unexpected archive entry ' + name)
  assert.doesNotMatch(name, /(^|\/)(?:node_modules|\.env[^/]*|\.git)(\/|$)|\.(?:map|pem|key|pfx)$/i)
}
const included = JSON.parse(asar.extractFile(archive, 'package.json').toString('utf8'))
for (const field of ['name', 'version', 'main', 'license']) assert.equal(included[field], pkg[field])
assert.deepEqual(Object.keys(included.dependencies || {}), [], 'Unexpected Node runtime packages')

const required = [
  ...mainFiles, 'web/app/index.html', 'web/manifest.webmanifest', 'web/third-party-licenses.md',
  'web/licenses/Speech.txt', 'web/speech/phonemes/espeak-ng.wasm', 'web/speech/phonemes/LICENSE.txt',
  'web/ingest/ocr/eng.traineddata.gz', 'web/ingest/pdf/pdf.worker.min.mjs',
  'web/ingest/asr/whisper-tiny/onnx/encoder_model_quantized.onnx',
  'web/ingest/asr/whisper-tiny/onnx/decoder_model_merged_quantized.onnx',
  'web/ort/ort-wasm-simd-threaded.wasm', 'web/ort/ort-wasm-simd-threaded.asyncify.wasm',
]
for (const path of required) {
  const entry = asar.statFile(archive, normalize(path))
  assert.ok(entry.size > 0 && !entry.unpacked && !entry.link, 'Missing bundled file ' + path)
}

// Each model is split into content-addressed chunks. Reassemble the digest in
// order from packaged bytes, bounding memory to one chunk per iteration.
for (const { bytes, sha, file } of Object.values(assets)) {
  const digest = createHash('sha256')
  for (let pos = 0, index = 0; pos < bytes; pos += partSize, index++) {
    const part = join('web/speech', sha.slice(0, 20) + '-' + index + '.bin')
    const data = asar.extractFile(archive, part)
    assert.equal(data.byteLength, Math.min(bytes - pos, partSize), 'Incomplete chunk ' + part)
    digest.update(data)
  }
  assert.equal(digest.digest('hex'), sha, 'Packaged model digest mismatch for ' + file)
}
console.log('Verified Electron fuses, licenses, application metadata and ' + Object.keys(assets).length +
  ' speech assets from ' + archive)
