/**
 * Reproducible speech assets for the site, desktop apps and Docker image.
 * Download pinned neural weights once at build time, then serve everything
 * locally. Small immutable parts are friendly to CDNs and mobile retries.
 */
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

const root = fileURLToPath(new URL('../', import.meta.url))
const cache = resolve(root, '.cache/speech')
const output = resolve(root, 'public/speech')
const phonemes = join(output, 'phonemes')
const { assets, partSize } = JSON.parse(await readFile(resolve(root, 'src/speech/assets.json'), 'utf8'))
const spellophone = dirname(fileURLToPath(import.meta.resolve('@spelling-creator/spellophone/package.json')))
const languages = ['en', 'es', 'fr', 'it', 'hi', 'pt', 'de', 'nl', 'pl', 'ar', 'tr']
await Promise.all([mkdir(cache, { recursive: true }), mkdir(phonemes, { recursive: true })])
for (const file of ['manifest.json', 'core.bin.gz', ...languages.map(code => code + '_dict.gz')]) {
  await copyFile(join(spellophone, 'espeak-ng-data', file), join(phonemes, file))
}
await copyFile(join(spellophone, 'wasm/espeak-ng.wasm'), join(phonemes, 'espeak-ng.wasm'))
await copyFile(join(spellophone, 'LICENSE'), join(phonemes, 'LICENSE.txt'))

function valid(data, asset) {
  return data?.length === asset.bytes && createHash('sha256').update(data).digest('hex') === asset.sha
}

async function download(asset) {
  const local = join(cache, asset.file)
  let data = await readFile(local).catch(() => null)
  if (valid(data, asset)) return data
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      console.log('Downloading ' + asset.file + ' (' + (asset.bytes / 1e6).toFixed(1) + ' MB)')
      const response = await fetch(asset.url, { signal: AbortSignal.timeout(240_000) })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      data = Buffer.from(await response.arrayBuffer())
      if (!valid(data, asset)) throw new Error('Unexpected file length or checksum')
      await writeFile(local, data)
      return data
    } catch (error) {
      if (attempt === 3) throw new Error('Cannot prepare ' + asset.file + '. ' + error.message, { cause: error })
      console.warn('Retrying ' + asset.file + ' after ' + error.message)
      await wait(1500 * 2 ** attempt)
    }
  }
}

async function stage(asset) {
  const prefix = asset.sha.slice(0, 20) + '-'
  const parts = Array.from({ length: Math.ceil(asset.bytes / partSize) },
    (_, i) => join(output, prefix + i + '.bin'))
  const staged = createHash('sha256')
  let complete = true
  for (let i = 0; i < parts.length; i++) {
    const data = await readFile(parts[i]).catch(() => null)
    if (data?.length !== Math.min(partSize, asset.bytes - i * partSize)) {
      complete = false
      break
    }
    staged.update(data)
  }
  if (complete && staged.digest('hex') === asset.sha) return
  const data = await download(asset)
  for (let i = 0; i < parts.length; i++) {
    await writeFile(parts[i], data.subarray(i * partSize, (i + 1) * partSize))
  }
}

const queue = Object.values(assets)
await Promise.all(Array.from({ length: 3 }, async () => {
  while (queue.length) await stage(queue.shift())
}))
console.log('Verified ' + Object.keys(assets).length + ' speech assets and staged ' + languages.length + ' pronunciation dictionaries.')
