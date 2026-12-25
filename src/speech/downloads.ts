import manifest from './assets.json'
import { dictionaryId, findVoice, voices, voiceModel, type Voice } from './voices'
import type { Progress } from './types'

const { assets, partSize } = manifest
const storeName = 'collision-voices-v1'
type Asset = (typeof assets)[keyof typeof assets]

function assetFor(id: string) {
  if (!Object.hasOwn(assets, id)) throw new Error('This voice is unavailable.')
  return assets[id as keyof typeof assets]
}

function idsFor(voice: Voice) {
  if (voice.provider !== 'Kokoro') return []
  const dictionary = dictionaryId(voice)
  return [voiceModel(voice), ...(dictionary ? [dictionary] : []), voice.id]
}

const keyFor = (id: string) => new URL('/speech/cache/' + assetFor(id).sha, self.location.href).href
// Desktop workers read installed, content-verified files. The packaged
// protocol has no network component or mutable voice store.
const installed = () => globalThis.location?.protocol === 'collision:' && globalThis.location.hostname === 'app'

async function storage() {
  if (installed()) return undefined
  try { return await caches.open(storeName) } catch { return undefined }
}

export async function digest(input: ArrayBuffer) {
  if (!globalThis.crypto?.subtle) throw new Error('To verify a voice, open Collision on HTTPS or localhost.')
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input))
  return Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
}

async function fetchPart(url: string, length: number, signal?: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted()
    try {
      const response = await fetch(url, { signal, cache: 'no-store', credentials: 'omit' })
      if (!response.ok) throw new Error('Voice pack unavailable (HTTP ' + response.status + ').')
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.length !== length) throw new Error('Incomplete voice data. Please retry the download.')
      return bytes
    } catch (error) {
      signal?.throwIfAborted()
      if (attempt || installed() || !navigator.onLine) throw error
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
}

async function fetchAsset(asset: Asset, name: string, progress?: Progress, signal?: AbortSignal) {
  const bytes = new Uint8Array(asset.bytes)
  let offset = 0, complete = 0
  const action = (installed() ? 'Loading ' : 'Downloading ') + name + ' · '
  progress?.(action + (asset.bytes / 1e6).toFixed(1) + ' MB')
  async function nextPart() {
    while (offset < bytes.length) {
      const start = offset
      offset += partSize
      const url = '/speech/' + asset.sha.slice(0, 20) + '-' + (start / partSize) + '.bin'
      const chunk = await fetchPart(url, Math.min(partSize, bytes.length - start), signal)
      bytes.set(chunk, start)
      complete += chunk.length
      if (bytes.length > partSize) progress?.(action + Math.round(complete / bytes.length * 100) + '%')
    }
  }
  await Promise.all([nextPart(), nextPart()])
  signal?.throwIfAborted()
  if (await digest(bytes.buffer) !== asset.sha) {
    throw new Error('The voice data failed verification. Please retry.')
  }
  return bytes.buffer
}

/** Resolve and verify a content-addressed asset inside a browser or worker. */
export async function speechAsset(id: string, progress?: Progress, signal?: AbortSignal) {
  const asset = assetFor(id)
  const key = keyFor(id)
  async function resolveAsset() {
    signal?.throwIfAborted()
    const cache = await storage()
    const saved = await cache?.match(key).catch(() => undefined)
    if (saved) {
      const buffer = await saved.arrayBuffer()
      if (buffer.byteLength === asset.bytes && await digest(buffer) === asset.sha) return buffer
      await cache?.delete(key)
    }
    const name = id === 'full' ? 'Kokoro' : id === 'small' ? 'Kokoro Lite' :
      id.endsWith('_gold') ? 'pronunciations' : findVoice(id).name
    let data: ArrayBuffer
    try {
      data = await fetchAsset(asset, name, progress, signal)
    } catch (error) {
      signal?.throwIfAborted()
      if (installed()) throw new Error('The installed voice data could not be loaded. Reinstall Collision to restore it.')
      if (navigator.onLine === false) throw new Error('This voice needs a download. Choose an Instant voice to continue offline.')
      throw error
    }
    signal?.throwIfAborted()
    // Playback still works in private browsing or when the storage quota is full.
    try { await cache?.put(key, new Response(data)) } catch { progress?.('Voice loaded for this session') }
    return data
  }
  return !installed() && navigator.locks
    ? navigator.locks.request('collision-voice-' + asset.sha, { signal }, resolveAsset)
    : resolveAsset()
}

export async function isVoiceDownloaded(id: string) {
  const voice = findVoice(id)
  if (voice.cloud) return false
  if (installed() || voice.provider === 'eSpeak NG') return true
  const cache = await storage()
  if (!cache) return false
  const keys = new Set((await cache.keys()).map(r => r.url))
  return idsFor(voice).every(asset => keys.has(keyFor(asset)))
}

export async function downloadVoice(id: string, onProgress?: Progress, signal?: AbortSignal) {
  const voice = findVoice(id)
  if (voice.cloud) throw new Error('Cloud voices require a connection.')
  signal?.throwIfAborted()
  if (installed() || voice.provider === 'eSpeak NG') {
    onProgress?.(voice.name + ' is ready offline')
    return
  }
  const cache = await storage()
  for (const asset of idsFor(voice)) {
    signal?.throwIfAborted()
    if (!await cache?.match(keyFor(asset))) await speechAsset(asset, onProgress, signal)
  }
  if (!await isVoiceDownloaded(id)) {
    throw new Error('Offline storage is unavailable. Free some space or enable site storage, then try again.')
  }
  onProgress?.(voice.name + ' is ready offline')
}

/** Keep shared models until the last corresponding style is removed. */
export async function removeStoredVoice(id: string) {
  const voice = findVoice(id)
  const cache = await storage()
  if (!cache || voice.provider !== 'Kokoro') return
  await cache.delete(keyFor(id))
  const cached = new Set((await cache.keys()).map(r => r.url))
  const used = new Set(voices.filter(v => v.provider === 'Kokoro' && cached.has(keyFor(v.id))).flatMap(idsFor))
  for (const name of Object.keys(assets)) {
    if (!used.has(name) && cached.has(keyFor(name))) await cache.delete(keyFor(name))
  }
}

export async function removeAllVoices() {
  if (!installed() && globalThis.caches) await caches.delete(storeName)
}
