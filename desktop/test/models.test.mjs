import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { checkModels } from '../tools/model-checks.mjs'

const digest = data => createHash('sha256').update(data).digest('hex')
function resources() {
  const files = new Map()
  const json = (name, value) => files.set(name, Buffer.from(JSON.stringify(value)))
  function split(bytes, name, chunkSize) {
    const parts = []
    for (let position = 0; position < bytes.length; position += chunkSize) {
      const data = bytes.subarray(position, position + chunkSize)
      const id = name(data, parts.length)
      files.set(id, data)
      parts.push(id.split('/').at(-1))
    }
    return { parts, bytes: bytes.length, sha256: digest(bytes) }
  }
  const speechData = Buffer.from('narration')
  const sha = digest(speechData)
  split(speechData, (_, i) => 'speech/' + sha.slice(0, 20) + '-' + i + '.bin', 4)
  const speech = { partSize: 4, assets: { voice: { bytes: speechData.length, sha, file: 'voice' } } }
  for (const suffix of ['', '.asyncify']) {
    const name = 'ort/ort-wasm-simd-threaded' + suffix + '.wasm'
    const wasm = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0])
    const { parts, sha256, bytes: size } = split(wasm, (_, i) => name + '.' + i + '.bin', 4)
    json(name + '.json', { parts, sha256, size })
  }
  const model = { version: 1, model: 'whisper-base', partSize: 4, bytes: 0, files: {} }
  for (const label of ['encoder', 'decoder']) {
    const file = split(Buffer.from(label), (data, i) => 'ingest/asr/' + digest(data) + '-' + i + '.bin', 4)
    model.bytes += file.bytes
    model.files[label + '.onnx'] = file
  }
  json('ingest/asr/manifest.json', model)
  const check = () => checkModels(path => {
    assert.ok(files.has(path), 'Missing test resource ' + path)
    return files.get(path)
  }, speech)
  return { files, model, json, check }
}

test('all three resource families reassemble from ordered local parts', async () => {
  const { check } = resources()
  assert.deepEqual(await check(), { voicesAndModels: 1, runtimes: 2, transcriptionFiles: 2, parts: 11, bytes: 39 })
})

test('reject corrupted ASR data, missing parts and unsafe resource paths', async () => {
  const asr = resources()
  const key = asr.model.files['encoder.onnx'].parts[0]
  asr.files.get('ingest/asr/' + key).fill(0)
  await assert.rejects(asr.check(), /ASR shard name/)
  const ort = resources()
  ort.files.delete('ort/ort-wasm-simd-threaded.wasm.1.bin')
  await assert.rejects(ort.check(), /Missing test resource/)
  const path = resources()
  path.model.files['decoder.onnx'].parts[0] = '../../outside'
  path.json('ingest/asr/manifest.json', path.model)
  await assert.rejects(path.check(), /Invalid part path/)
})
