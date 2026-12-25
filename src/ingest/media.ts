import {
  ADTS, AudioBufferSink, BlobSource, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, WAVE, WEBM,
  type InputAudioTrack,
} from 'mediabunny'
import { checkAbort, clean, detectLanguage, fileTitle, MiB, progress, readText } from './common'
import { parseCaptions, parseTranscript, timedDocument } from './captions'
import { audible, sampleRate, windowedAudio, type AudioFrame, type AudioWindow } from './audio-windows'
import type { Cue, ImportedDocument, ImportOptions, WordBoundary } from './types'
import type { RecognizedWord } from './recognition-quality'

interface Recognition { chunks: RecognizedWord[]; language: string; uncertain: boolean }
type ResponseMessage =
  | { kind: 'progress'; file: string; bytes: number }
  | { kind: 'working' }
  | ({ kind: 'done' } & Recognition)
  | { kind: 'error'; message: string }

async function playbackDuration(file: Blob, options: ImportOptions): Promise<number> {
  const source = URL.createObjectURL(file)
  const player = document.createElement('audio')
  const message = 'This device cannot play the recording. Try exporting an MP3 or WAV copy.'
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  try {
    return await new Promise((resolve, reject) => {
      cancel = () => reject(new DOMException('Import cancelled.', 'AbortError'))
      options.signal?.addEventListener('abort', cancel, { once: true })
      player.preload = 'metadata'
      player.onloadedmetadata = () => resolve(Number.isFinite(player.duration) ? player.duration : 0)
      player.onerror = () => reject(new Error(message))
      timer = setTimeout(() => reject(new Error(message)), 20_000)
      player.src = source
    })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (cancel) options.signal?.removeEventListener('abort', cancel)
    player.onerror = player.onloadedmetadata = null
    player.removeAttribute('src')
    player.load()
    URL.revokeObjectURL(source)
  }
}

async function* decodeAudio(file: File, track: InputAudioTrack | null, duration: number, options: ImportOptions): AsyncGenerator<AudioFrame> {
  if (track && await track.canDecode()) {
    const sink = new AudioBufferSink(track)
    let sent = false
    try {
      for await (const frame of sink.buffers()) {
        checkAbort(options)
        sent = true
        yield frame
      }
      if (sent) return
    } catch {
      checkAbort(options)
      if (sent) throw new Error('Decoding stopped within the recording. Export a fresh WAV or MP3 file.')
    }
  }
  // Full-buffer decoding is a fallback for short clips on non-WebCodecs runtimes.
  if (file.size > 48 * MiB || duration > 1800 || !duration) {
    throw new Error('This codec needs a shorter clip on this device. Try a WAV export, or pair the recording with subtitles.')
  }
  const context = new OfflineAudioContext(1, 1, sampleRate)
  const buffer = await context.decodeAudioData(await file.arrayBuffer()).catch(() => {
    throw new Error('No decodable speech track. Try an MP3 or WAV export.')
  })
  yield { buffer, timestamp: 0 }
}

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + Math.floor(seconds % 60).toString().padStart(2, '0')
}

function recognize(worker: Worker, audio: AudioWindow, duration: number, options: ImportOptions) {
  const bytes = new Map<string, number>()
  const end = audio.start + audio.samples.length / sampleRate
  const percent = duration > 0 ? Math.min(1, audio.start / duration) : 0
  return new Promise<Recognition>((resolve, reject) => {
    const report = () => progress(options, 'Transcribing ' + clock(end) + (duration ? ' of ' + clock(duration) : ''), 0.18 + percent * 0.78)
    function stop() {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', cancel)
      worker.onmessage = worker.onerror = null
    }
    function cancel() {
      stop()
      reject(new DOMException('Import cancelled.', 'AbortError'))
    }
    const timer = setTimeout(() => {
      stop()
      reject(new Error('Local transcription timed out. Try a shorter recording or attach an SRT or WebVTT file.'))
    }, 300_000)
    options.signal?.addEventListener('abort', cancel, { once: true })
    worker.onerror = () => {
      stop()
      reject(new Error('Could not start local recognition. Reconnect to load the transcription files, or attach subtitles.'))
    }
    worker.onmessage = ({ data }: MessageEvent<ResponseMessage>) => {
      if (data.kind === 'progress') {
        bytes.set(data.file, data.bytes)
        const loaded = Array.from(bytes.values()).reduce((a, b) => a + b, 0)
        progress(options, 'Preparing on-device transcription', 0.05 + 0.12 * Math.min(1, loaded / 43_596_876))
      } else if (data.kind === 'working') report()
      else if (data.kind === 'done') {
        stop()
        resolve(data)
      } else {
        stop()
        reject(new Error('Local recognition failed. ' + data.message.slice(0, 220)))
      }
    }
    worker.postMessage({ samples: audio.samples, language: options.language }, [audio.samples.buffer])
  })
}

function appendWords(result: WordBoundary[], chunks: RecognizedWord[], start: number, end: number) {
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]!
    const text = clean(chunk.text)
    const from = chunk.timestamp?.[0]
    if (!text || from == null || !Number.isFinite(from)) continue
    const onset = Math.max(start, result.at(-1)?.start || 0, start + from)
    if (onset >= end) continue
    const stop = chunk.timestamp?.[1] ?? chunks[i + 1]?.timestamp?.[0] ?? end - start
    const offset = Math.min(end, Math.max(onset + 0.01, start + stop))
    if (!Number.isFinite(offset)) continue
    result.push({ text, start: onset, end: offset, confidence: chunk.uncertain ? 0.25 : 0.7 })
  }
}

async function transcribe(file: File, track: InputAudioTrack | null, duration: number, options: ImportOptions) {
  if (!options.allowModelDownload) throw new Error('Allow on-device transcription to load its model, or add an SRT or WebVTT file with your recording.')
  progress(options, 'Preparing on-device transcription', 0.05)
  const worker = new Worker(new URL('./recognition.worker.ts', import.meta.url), { type: 'module' })
  const words: WordBoundary[] = []
  let language: string | undefined
  let uncertain = false
  try {
    for await (const audio of windowedAudio(decodeAudio(file, track, duration, options))) {
      checkAbort(options)
      if (!audible(audio.samples)) continue
      const end = audio.start + audio.samples.length / sampleRate
      const result = await recognize(worker, audio, duration, options)
      language ||= result.language
      uncertain ||= result.uncertain
      appendWords(words, result.chunks, audio.start, duration ? Math.min(end, duration) : end)
      if (words.length > 125_000) throw new Error('This recording is too long. Split it into shorter episodes.')
    }
  } finally { worker.terminate() }
  const cues: Cue[] = []
  let start = 0
  for (let i = 0; i < words.length; i++) {
    const current = words[i]!
    if (i + 1 === words.length || /[?!.。！？]$/.test(current.text) || i - start >= 18 || words[i + 1]!.start - current.end >= 0.9) {
      const group = words.slice(start, i + 1)
      cues.push({
        words: group, timing: 'recognition', confidence: Math.min(...group.map(word => word.confidence)),
        text: group.map(part => part.text).join(' '), start: group[0]!.start, end: current.end,
      })
      start = i + 1
    }
  }
  return { cues, language, uncertain }
}

export async function importMedia(file: File, options: ImportOptions): Promise<ImportedDocument> {
  progress(options, 'Checking recording', 0.02)
  const duration = await playbackDuration(file, options)
  if (duration > 8 * 3600 && !options.subtitles) throw new Error('For recordings longer than eight hours, attach a subtitle file or split the recording.')
  const input = new Input({
    source: new BlobSource(file),
    // HLS playlists can reference third-party hosts. Only parse local containers.
    formats: [MP4, QTFF, MATROSKA, WEBM, WAVE, OGG, FLAC, MP3, ADTS],
  })
  try {
    const tags = await input.getMetadataTags().catch(() => undefined)
    const track = await input.getPrimaryAudioTrack().catch(() => null)
    const title = clean(tags?.title) || fileTitle(file)
    const author = clean(tags?.artist || tags?.albumArtist) || undefined
    const image = tags?.images?.find(im => im.data.length <= 4 * MiB && /^image\/(?:png|jpeg|webp)$/.test(im.mimeType))
    const cover = image ? new Blob([new Uint8Array(image.data)], { type: image.mimeType }) : undefined
    const captions = options.subtitles ? await readText(options.subtitles) : options.transcript
    let cues: Cue[]
    let language: string | undefined
    let uncertain = false
    if (captions !== undefined) {
      cues = parseCaptions(captions)
      if (!cues.length) cues = parseTranscript(captions)
      if (!cues.length) throw new Error('The supplied transcript has no usable timestamps. Choose a timed subtitle file.')
      if (duration && cues[0]!.start >= duration) throw new Error('The first subtitle begins after this recording ends. Check the selected files.')
    } else {
      const recognized = await transcribe(file, track, duration, options)
      cues = recognized.cues
      language = recognized.language
      uncertain = recognized.uncertain
    }
    const video = file.type.startsWith('video/') || /\.(mp4|mkv|mov|m4v)$/i.test(file.name)
    const result = timedDocument(cues, title, video ? 'Video' : 'Audio', options.subtitles, file)
    if (duration && cues.at(-1)!.end > duration + 2) {
      result.warnings = [...(result.warnings || []), 'Some subtitle timestamps exceed the recording length. Check the selected files.']
    }
    if (language) result.language = detectLanguage(cues[0]!.text, language)
    if (uncertain) result.warnings = ['Parts of this recording may be missing or mistimed. Check the transcript against the original audio or import captions.']
    return { ...result, author, cover }
  } finally {
    input.dispose()
  }
}
