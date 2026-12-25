/**
 * Build one local speech recognition pack from a pinned ONNX export.
 * Run with COLLISION_ASR_MODEL=tiny for the smaller self-hosted variant.
 * A prefilled cache or a previously staged pack needs no network connection.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const tiny = {
  'config.json': '46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d',
  'generation_config.json': 'f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  'tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
  'onnx/encoder_model_quantized.onnx': 'd4397fbfed1975bb5dd1bedb748808367331c85293f54cbc927774728daec2b2',
  'onnx/decoder_model_merged_quantized.onnx': 'ced2053c1aa8ff7048927197416a5c169f50010e7b280e5d564b46a991fca011',
}
const base = {
  'config.json': 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b',
  'generation_config.json': '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  'tokenizer_config.json': '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573',
  'onnx/encoder_model_quantized.onnx': '2714484ebe1bae7c1646e8eadb768bb9d415cf11763466d21f23039a29c62e6f',
  'onnx/decoder_model_merged_quantized.onnx': 'cf9a8d5bcddc0917a0078135b484cedcaf44f28909cd91910abd29dced9171db',
}
const variant = process.argv.find(v => v.startsWith('--model='))?.slice(8) || process.env.COLLISION_ASR_MODEL || 'base'
if (!['base', 'tiny'].includes(variant)) throw new Error('COLLISION_ASR_MODEL must be base or tiny.')
const files = variant === 'base' ? base : tiny
const revision = variant === 'base' ? '608c49e61301901684bc36cac8f74b95ff6b5a8e' : '517244293732ee2d58139af5814231b7e6830a0d'
const model = 'whisper-' + variant
const origin = 'https://huggingface.co/onnx-community/' + model + '_timestamped/resolve/' + revision + '/'
const root = fileURLToPath(new URL('../', import.meta.url))
const workspace = join(root, '.cache/ingest')
const destination = process.argv.includes('--test-pack') ? join(workspace, 'pack-' + variant) : join(root, 'public/ingest/asr')
const cache = join(workspace, variant === 'tiny' ? 'whisper' : 'base')
const manifestPath = join(destination, 'manifest.json')
const previous = await readFile(manifestPath, 'utf8').then(JSON.parse).catch(() => undefined)
const partSize = 8 * 1024 * 1024
const partPattern = /^[a-f0-9]{64}-\d{1,2}\.bin$/
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function valid(bytes, expected) {
  return bytes && createHash('sha256').update(bytes).digest('hex') === expected
}

async function fetchFile(name, expected) {
  const path = join(cache, name)
  const cached = await readFile(path).catch(() => null)
  if (valid(cached, expected)) return cached

  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(origin + name, { signal: AbortSignal.timeout(180_000) })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (!valid(bytes, expected)) throw new Error('SHA-256 mismatch')
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes)
      return bytes
    } catch (error) {
      const message = name + ' (' + attempt + '/5): ' + (error.cause?.message || error.message)
      if (attempt === 5) throw new Error('Could not fetch Whisper model ' + message)
      console.warn('Retrying ' + message)
      await delay(1000 * (2 ** (attempt - 1)) + Math.random() * 500)
    }
  }
}

// Reuse a staged pack only if its members match the upstream digests.
async function staged(name, digest) {
  const entry = previous?.files?.[name]
  if (!entry || !Array.isArray(entry.parts) || entry.parts.length > 12 || entry.sha256 !== digest) return
  const parts = []
  for (const [index, path] of entry.parts.entries()) {
    if (typeof path !== 'string' || !partPattern.test(path)) return
    const part = await readFile(join(destination, path)).catch(() => null)
    if (!part || sha256(part) + '-' + index + '.bin' !== path) return
    parts.push(part)
  }
  if (valid(Buffer.concat(parts), digest)) return { bytes: parts.reduce((n, b) => n + b.length, 0), sha256: digest, parts: entry.parts }
}

async function pack(name, digest) {
  const existing = await staged(name, digest)
  if (existing) return existing
  const bytes = await fetchFile(name, digest)
  const parts = []
  for (let index = 0; index * partSize < bytes.length; index++) {
    const chunk = bytes.subarray(index * partSize, (index + 1) * partSize)
    const filename = sha256(chunk) + '-' + index + '.bin'
    await writeFile(join(destination, filename), chunk)
    parts.push(filename)
  }
  return { bytes: bytes.length, sha256: digest, parts }
}

await mkdir(destination, { recursive: true })
const queue = Object.entries(files)
const completed = new Map()
async function prepare() {
  while (queue.length) {
    const [name, digest] = queue.shift()
    completed.set(name, await pack(name, digest))
  }
}
await Promise.all([prepare(), prepare()])
const bytes = [...completed.values()].reduce((total, entry) => total + entry.bytes, 0)
const members = Object.fromEntries(Object.keys(files).map(name => [name, completed.get(name)]))
const manifest = { version: 1, model, revision, bytes, partSize, files: members }
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')

// A model switch must not ship both packs. Only remove previously generated,
// hash-verified members of this pack after the new manifest is complete.
const keep = new Set([...completed.values()].flatMap(entry => entry.parts))
for (const prior of Object.values(previous?.files || {})) {
  if (!Array.isArray(prior?.parts)) continue
  for (const name of prior.parts) {
    if (typeof name !== 'string' || !partPattern.test(name) || keep.has(name)) continue
    const path = join(destination, name)
    if (valid(await readFile(path).catch(() => null), name.slice(0, 64))) await unlink(path)
  }
}
// Migrate the unpacked layout from previous development builds. All names
// and expected digests are fixed in this script.
for (const [name, digest] of Object.entries(tiny)) {
  const path = join(destination, 'whisper-tiny', name)
  if (valid(await readFile(path).catch(() => null), digest)) await unlink(path)
}
console.log('Verified ' + model + ' q8 transcription pack (' + bytes + ' bytes, ' + keep.size + ' parts).')
