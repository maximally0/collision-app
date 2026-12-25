/** A single same-origin recognition pack. Never let a manifest supply a URL. */
interface Member {
  bytes: number
  sha256: string
  parts: string[]
}

interface Manifest {
  version: number
  model: 'whisper-base' | 'whisper-tiny'
  revision: string
  bytes: number
  partSize: number
  files: Record<string, Member>
}

const files = [
  'config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
  'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx',
]
const partSize = 8 * 1024 * 1024
const invalid = 'The local transcription pack is incomplete. Reconnect and reload Collision.'
const root = '/ingest/asr/'

export function checkPack(pack: Manifest) {
  if (pack?.version !== 1 || !['whisper-base', 'whisper-tiny'].includes(pack.model) ||
      !/^[0-9a-f]{40}$/.test(pack.revision) || pack.partSize !== partSize ||
      !Number.isSafeInteger(pack.bytes) || pack.bytes < 1 || pack.bytes > 100_000_000 ||
      !pack.files || Object.keys(pack.files).length !== files.length) throw new Error(invalid)
  let total = 0
  for (const path of files) {
    const item = pack.files[path]
    if (!item || !/^[0-9a-f]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.bytes) ||
        item.bytes < 1 || item.bytes > pack.bytes || !Array.isArray(item.parts) ||
        item.parts.length !== Math.ceil(item.bytes / partSize) ||
        !item.parts.every((name, i) => typeof name === 'string' &&
          /^[a-f0-9]{64}-\d{1,2}\.bin$/.test(name) && name.slice(64) === '-' + i + '.bin')) throw new Error(invalid)
    total += item.bytes
  }
  if (total !== pack.bytes) throw new Error(invalid)
}

async function get(name: string) {
  const response = await fetch(new URL(root + name, self.location.href), { credentials: 'omit', redirect: 'error' })
  if (!response.ok) throw new Error(invalid)
  return response
}

export async function loadPack(onProgress: (bytes: number, total: number) => void) {
  const manifest: Manifest = await (await get('manifest.json')).json()
  checkPack(manifest)
  let loaded = 0
  const prefix = root + manifest.model + '/'
  // Present a stream to Transformers.js. At most one shard of a member is in
  // flight, and the reader can allocate its final buffer from Content-Length.
  async function member(name: string): Promise<Response> {
    if (!Object.hasOwn(manifest.files, name)) return new Response(null, { status: 404 })
    const { bytes, parts } = manifest.files[name]!
    let index = 0
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      async pull(controller) {
        const path = parts[index]!
        const expected = Math.min(partSize, bytes - index * partSize)
        const response = await get(path)
        const chunk = new Uint8Array(await response.arrayBuffer())
        if (chunk.byteLength !== expected) throw new Error(invalid)
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', chunk))
        const hex = Array.from(digest, value => value.toString(16).padStart(2, '0')).join('')
        if (hex !== path.slice(0, 64)) throw new Error(invalid)
        loaded += expected
        onProgress(loaded, manifest.bytes)
        controller.enqueue(chunk)
        if (++index === parts.length) controller.close()
      },
    })
    return new Response(stream, { headers: {
      'Content-Length': String(bytes),
      'Content-Type': name.endsWith('.json') ? 'application/json' : 'application/octet-stream',
    } })
  }
  return {
    model: manifest.model,
    async json(name: string) { return (await member(name)).json() },
    async fetch(input: string | URL) {
      const { pathname } = new URL(input, self.location.href)
      if (!pathname.startsWith(prefix)) return new Response(null, { status: 404 })
      return member(pathname.slice(prefix.length))
    },
  }
}
