/**
 * Prepare the optional on-device transcription pack. Pin all files to one
 * upstream revision and verify their SHA-256 before publishing anything.
 * A populated cache or existing build directory needs no network access.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const destination = join(root, 'public/ingest/asr/whisper-tiny')
const cache = join(root, '.cache/ingest/whisper')
const revision = '517244293732ee2d58139af5814231b7e6830a0d'
const origin = 'https://huggingface.co/onnx-community/whisper-tiny_timestamped/resolve/' + revision + '/'
const files = {
  'config.json': '46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d',
  'generation_config.json': 'f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  'tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
  'onnx/encoder_model_quantized.onnx': 'd4397fbfed1975bb5dd1bedb748808367331c85293f54cbc927774728daec2b2',
  'onnx/decoder_model_merged_quantized.onnx': 'ced2053c1aa8ff7048927197416a5c169f50010e7b280e5d564b46a991fca011',
}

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

// Limit concurrency to avoid throttling shared self-hosted and CI builds.
const queue = Object.entries(files)
async function prepare() {
  while (queue.length) {
    const [name, expected] = queue.shift()
    const path = join(destination, name)
    if (valid(await readFile(path).catch(() => null), expected)) continue
    const bytes = await fetchFile(name, expected)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
  }
}
await Promise.all([prepare(), prepare()])
console.log('Verified Whisper Tiny q8 transcription pack (43.6 MB).')
