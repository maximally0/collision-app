import bundled from './bundled.json'
import { chunksFor, type Token } from '../core/document'
import { clearClips, readClip, saveClip } from './cache'
import { fallbackCloudVoice, renderCloud } from './cloud'
import { digest, removeStoredVoice } from './downloads'
import { assemble, intervals, makeWav, pcmBlob, RATE, resample } from './pcm'
import { pitchOf, spokenWords, type Narration, type Progress, type SpeechOptions, type SpeechWord } from './types'
import { findVoice, previewTexts } from './voices'
import { renderLocal, stopSpeechWorker } from './worker-client'

export { downloadVoice, isVoiceDownloaded, removeAllVoices } from './downloads'
export { defaultVoice, voices, voiceForLanguage, type Voice } from './voices'
export { speechCacheUsage } from './cache'
export type { Narration, SpeechOptions, SpeechWord } from './types'

interface Bundled {
  file: string
  voice: string
  words: string[]
  samples: number
  starts: (number | null)[]
}

// Keep a few public demo clips hot for instant voice comparisons and seeks.
// Personal recordings stay in IndexedDB, scoped to their source document.
const starterAudio = new Map<string, Blob>()

async function sampleClip(words: string[], options: SpeechOptions) {
  if (pitchOf(options) !== 0) return
  const item = (bundled as Bundled[]).find(entry => entry.voice === options.voice &&
    words.length === entry.words.length && words.every((word, index) => entry.words[index] === word))
  if (!item) return
  let blob = starterAudio.get(item.file)
  if (blob) starterAudio.delete(item.file)
  else {
    const response = await fetch('/narration/' + item.file, { signal: options.signal })
    if (!response.ok) return
    blob = await response.blob()
    if (await blob.slice(0, 4).text() !== 'fLaC') return
  }
  starterAudio.set(item.file, blob)
  if (starterAudio.size > 8) starterAudio.delete(starterAudio.keys().next().value!)
  const duration = item.samples / RATE
  const marks = intervals(item.starts.map(n => n == null ? undefined : n / RATE), duration)
  const source = findVoice(item.voice).provider === 'eSpeak NG' ? 'espeak' : 'kokoro'
  return { blob: blob.slice(0, blob.size, 'audio/flac'), marks, duration, source, cache: 'bundled' } satisfies Narration
}

interface Task {
  documentId?: string
  voice: string
  controller: AbortController
  clients: Set<Progress>
  promise: Promise<Narration>
}
const active = new Map<string, Task>()

function documentScope(documentId: string) {
  return digest(new TextEncoder().encode('collision/speech/document/' + documentId).buffer)
}

function identity(words: string[], options: SpeechOptions, scope?: string) {
  const providerVoice = findVoice(options.voice).cloud ? options.cloudVoiceId?.trim() || fallbackCloudVoice : ''
  return JSON.stringify(['narration-2', scope ?? options.documentId, options.voice, pitchOf(options), providerVoice, words])
}

async function resolveSpeech(words: string[], options: SpeechOptions & { signal: AbortSignal; onProgress: Progress }) {
  const { signal, onProgress, voice } = options
  const bundledClip = await sampleClip(words, options).catch(() => undefined)
  signal.throwIfAborted()
  if (bundledClip) return bundledClip
  let scope: string | undefined, key: string | undefined
  if (globalThis.crypto?.subtle) {
    if (options.documentId) scope = await documentScope(options.documentId)
    key = await digest(new TextEncoder().encode(identity(words, options, scope)).buffer)
    signal.throwIfAborted()
    const saved = await readClip(key).catch(() => undefined)
    signal.throwIfAborted()
    if (saved?.blob?.size && saved.marks.length === words.length) return saved
  }
  const clip = findVoice(voice).cloud
    ? await renderCloud(words, options)
    : await renderLocal({ voice, words, pitch: pitchOf(options), gpu: !!options.gpu }, onProgress, signal)
  signal.throwIfAborted()
  if (clip.marks.length !== words.length || !clip.blob.size || !(clip.duration > 0)) {
    throw new Error('This passage did not return a complete narration.')
  }
  if (key) {
    await saveClip(key, voice, clip, scope).catch(() => onProgress('Narration ready. Offline cache unavailable.'))
  }
  signal.throwIfAborted()
  return clip
}

/**
 * Generate one chunk. A prefetch and the active player may ask for the same
 * clip concurrently. Cancel the shared work only when its last caller leaves.
 * Pass only text and normalized spoken forms to the worker. The API key never
 * enters the worker queue, persisted cache, logs or a URL.
 */
export async function synthesize(input: readonly SpeechWord[], options: SpeechOptions): Promise<Narration> {
  options.signal?.throwIfAborted()
  const voice = findVoice(options.voice)
  if (voice.cloud && !options.apiKey?.trim()) throw new Error('Enter your ElevenLabs key or choose a local voice.')
  if (!input.length) throw new Error('Choose text to narrate.')
  const words = spokenWords(input)
  if (words.length > 512 || words.join(' ').length > 8192) {
    throw new Error('This passage is too long for one clip. Use chapter export to generate it in sections.')
  }
  // Register before the first asynchronous digest. Deleting one book can
  // cancel its own in-flight work without interrupting a concurrent book.
  // The in-memory key lives only while the request has an active task.
  const key = identity(words, options)
  let task = active.get(key)
  if (!task || task.controller.signal.aborted) {
    const controller = new AbortController()
    const clients = new Set<Progress>()
    const sharedOptions = {
      ...options, signal: controller.signal,
      onProgress: (message: string) => { for (const notify of clients) notify(message) },
    }
    const promise = resolveSpeech(words, sharedOptions).finally(() => {
      if (active.get(key)?.controller === controller) active.delete(key)
    })
    task = { controller, clients, promise, documentId: options.documentId, voice: options.voice }
    active.set(key, task)
  }
  const current = task
  return new Promise((resolve, reject) => {
    const notify = (message: string) => options.onProgress?.(message)
    current.clients.add(notify)
    function detach() {
      current.clients.delete(notify)
      options.signal?.removeEventListener('abort', abort)
    }
    function abort() {
      detach()
      reject(options.signal?.reason)
      if (!current.clients.size) current.controller.abort()
    }
    options.signal?.addEventListener('abort', abort, { once: true })
    current.promise.then(result => { detach(); resolve(result) }, error => { detach(); reject(error) })
  })
}

export async function previewVoice(id: string, options: Partial<SpeechOptions> = {}) {
  const voice = findVoice(id)
  const language = voice.language.split('-')[0]
  const words = (previewTexts[language] || previewTexts.en).split(' ').map(text => ({ text, spoken: text }))
  // Adjust the short public preview locally. Listening to a different pitch
  // must not trigger an entire neural model download.
  if (!voice.cloud && pitchOf(options) && typeof OfflineAudioContext !== 'undefined') {
    const clip = await sampleClip(spokenWords(words), { voice: id, signal: options.signal })
    if (clip) {
      options.signal?.throwIfAborted()
      const decoder = new OfflineAudioContext(1, 1, RATE)
      const decoded = await decoder.decodeAudioData(await clip.blob.arrayBuffer())
      options.signal?.throwIfAborted()
      const step = 2 ** (pitchOf(options) / 12)
      const pcm = pcmBlob(resample(decoded.getChannelData(0), step))
      const starts = clip.marks.map(mark => mark.confidence ? mark.start / step : undefined)
      const result = assemble([pcm], starts, clip.source)
      result.cache = 'bundled'
      return result
    }
  }
  return synthesize(words, { ...options, voice: id, documentId: undefined })
}

async function cancelTasks(matches: (task: Task) => boolean) {
  const canceled = [...active.values()].filter(matches)
  for (const task of canceled) task.controller.abort()
  // Wait for writes that may already be inside their IndexedDB transaction.
  await Promise.allSettled(canceled.map(task => task.promise))
}

export async function clearDocumentSpeech(documentId: string) {
  if (!documentId) throw new Error('A document ID is required to delete speech.')
  await cancelTasks(task => task.documentId === documentId)
  if (!active.size) stopSpeechWorker()
  if (globalThis.crypto?.subtle) await clearClips({ scope: await documentScope(documentId) })
}

export async function clearSpeechCache() {
  await cancelTasks(() => true)
  starterAudio.clear()
  stopSpeechWorker()
  await clearClips()
}

export async function removeVoice(id: string) {
  if (findVoice(id).provider !== 'Kokoro') return
  await cancelTasks(task => task.voice === id)
  if (!active.size) stopSpeechWorker()
  await Promise.all([removeStoredVoice(id), clearClips({ voice: id })])
}

function* parts(words: readonly SpeechWord[]) {
  // Preserve the player's cache keys for a chapter selected from a book.
  // API callers can also supply plain display/spoken pairs without structure.
  if (words.length && words.every(word => 'sentence' in word && 'paragraph' in word && 'chapter' in word)) {
    const tokens = Array.from(words) as Token[]
    const sentences = []
    let start = 0
    for (let i = 1; i <= tokens.length; i++) {
      if (tokens[i]?.sentence !== tokens[start].sentence) {
        sentences.push({ start, end: i })
        start = i
      }
    }
    yield* chunksFor(tokens, sentences)
    return
  }
  let start = 0
  while (start < words.length) {
    let end = start, length = 0, sentence = start
    while (end < words.length && end - start < 44) {
      const next = words[end].spoken.length + 1
      if (end > start && length + next > 255) break
      length += next
      if (/[.?!…。！？।][”»"’)'\]]*$/u.test(words[end].text)) sentence = end + 1
      end++
    }
    if (sentence > start && end < words.length) end = sentence
    yield { start, end }
    start = end
  }
}

/** Pull one clip at a time to bound memory and let the caller apply backpressure. */
export async function* streamSpeech(words: readonly SpeechWord[], options: SpeechOptions) {
  for (const { start, end } of parts(words)) {
    options.signal?.throwIfAborted()
    const clip = await synthesize(words.slice(start, end), options)
    yield { start, end, clip }
  }
}

/** Export one chapter to mono PCM. An encoded sample must be decoded before concatenation. */
export async function exportSpeech(words: readonly SpeechWord[], options: SpeechOptions): Promise<Blob> {
  if (findVoice(options.voice).cloud) throw new Error('Choose a local voice to export this chapter.')
  if (!words.length) throw new Error('Choose a chapter to export.')
  const pcm: Blob[] = []
  let context: OfflineAudioContext | undefined
  for await (const { clip, end } of streamSpeech(words, options)) {
    options.signal?.throwIfAborted()
    if (clip.blob.type === 'audio/wav') {
      pcm.push(clip.blob.slice(44))
    } else {
      context ??= new OfflineAudioContext(1, 1, RATE)
      const decoded = await context.decodeAudioData(await clip.blob.arrayBuffer())
      const data = decoded.getChannelData(0)
      const samples = new DataView(new ArrayBuffer(data.length * 2))
      for (let i = 0; i < data.length; i++) samples.setInt16(i * 2, Math.round(data[i] * 32768), true)
      pcm.push(new Blob([samples.buffer]))
    }
    options.onProgress?.('Exporting chapter · ' + Math.round(end / words.length * 100) + '%')
  }
  return makeWav(pcm)
}
