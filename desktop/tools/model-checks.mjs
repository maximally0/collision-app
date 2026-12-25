import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const maxPart = 8 * 1024 * 1024
const wasm = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.asyncify.wasm']

/**
 * Verify bytes as consumed, in manifest order. The read callback operates on
 * app-root relative paths and can read the packaged archive or HTTP response.
 */
export async function checkModels(read, speech) {
  const manifest = async path => JSON.parse(Buffer.from(await read(path)).toString('utf8'))
  const stats = { voicesAndModels: 0, runtimes: 0, transcriptionFiles: 0, parts: 0, bytes: 0 }
  async function verify(dir, label, parts, bytes, sha256, chunkSize) {
    assert.ok(Number.isSafeInteger(bytes) && bytes > 0, 'Invalid size for ' + label)
    assert.match(sha256, /^[0-9a-f]{64}$/)
    assert.ok(Array.isArray(parts) && parts.length > 0, 'No parts for ' + label)
    if (chunkSize) assert.equal(parts.length, Math.ceil(bytes / chunkSize), 'Wrong part count for ' + label)
    const hash = createHash('sha256')
    let size = 0
    for (const [index, name] of parts.entries()) {
      assert.match(name, /^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/, 'Invalid part path in ' + label)
      const data = await read(dir + '/' + name)
      assert.ok(data.byteLength && data.byteLength <= maxPart, 'Invalid part size for ' + name)
      if (chunkSize) {
        assert.equal(data.byteLength, Math.min(chunkSize, bytes - size), 'Truncated part ' + name)
      }
      if (dir === 'ingest/asr') {
        assert.equal(name, createHash('sha256').update(data).digest('hex') + '-' + index + '.bin',
          'ASR shard name does not match its contents')
      }
      if (dir === 'ort' && index === 0) {
        assert.deepEqual([...data.subarray(0, 4)], [0, 97, 115, 109], 'Invalid WASM header in ' + label)
      }
      hash.update(data)
      size += data.byteLength
      stats.parts++
    }
    assert.equal(size, bytes, 'Incorrect byte count for ' + label)
    assert.equal(hash.digest('hex'), sha256, 'Digest mismatch for ' + label)
    stats.bytes += size
  }

  assert.ok(Number.isSafeInteger(speech.partSize) && speech.partSize > 0 && speech.partSize <= maxPart)
  assert.ok(Object.keys(speech.assets).length > 0, 'Empty speech catalogue')
  for (const { bytes, sha, file } of Object.values(speech.assets)) {
    const parts = Array.from({ length: Math.ceil(bytes / speech.partSize) },
      (_, i) => sha.slice(0, 20) + '-' + i + '.bin')
    await verify('speech', file, parts, bytes, sha, speech.partSize)
    stats.voicesAndModels++
  }
  for (const name of wasm) {
    const { size, sha256, parts } = await manifest('ort/' + name + '.json')
    await verify('ort', name, parts, size, sha256)
    stats.runtimes++
  }

  const asr = await manifest('ingest/asr/manifest.json')
  assert.equal(asr.version, 1)
  assert.match(asr.model, /^whisper-(base|tiny)$/)
  assert.ok(Number.isSafeInteger(asr.partSize) && asr.partSize > 0 && asr.partSize <= maxPart)
  const names = Object.keys(asr.files)
  assert.ok(names.some(name => name.includes('encoder') && name.endsWith('.onnx')), 'Missing speech encoder')
  assert.ok(names.some(name => name.includes('decoder') && name.endsWith('.onnx')), 'Missing speech decoder')
  let total = 0
  for (const [label, { bytes, sha256, parts }] of Object.entries(asr.files)) {
    await verify('ingest/asr', label, parts, bytes, sha256, asr.partSize)
    total += bytes
    stats.transcriptionFiles++
  }
  assert.equal(total, asr.bytes, 'ASR pack byte count')
  return stats
}
