import type { Espeak } from '@spelling-creator/spellophone/core'
import type { InferenceSession } from 'onnxruntime-web'
import { assemble, BYTES_PER_SECOND, pcmBlob, RATE, resample } from './pcm'
import { phoneticBlocks, type Lexicon, type PhoneticBlock } from './phonetics'
import { languageTag, type Voice } from './voices'
import type { Progress } from './types'

/** Kokoro v1 predicts one decoder frame per 600 PCM samples at 24 kHz. */
export const FRAME_SIZE = 600

/**
 * Native decoder timing. Split whitespace frames between their neighbours.
 * Keep the initial padding in the timebase. The PCM crop below compensates
 * for the actual lead-in. A second, fixed three-frame correction would make
 * most marks about 75 ms early. See docs/research/speech.md.
 */
export function frameOnsets(block: PhoneticBlock, durations: readonly number[], length: number) {
  if (durations.length !== block.ids.length ||
      durations.some(d => !Number.isSafeInteger(d) || d < 0) ||
      durations.reduce((sum, n) => sum + n, 0) * FRAME_SIZE !== length) {
    throw new Error('The narration model returned inconsistent timing data. Try a different voice.')
  }
  const starts = new Map<number, number>()
  let frame = 0
  for (let i = 0; i < block.owners.length; i++) {
    const owner = block.owners[i]
    if (owner >= 0 && !starts.has(owner)) {
      const gap = i > 1 && block.owners[i - 1] < 0 ? durations[i - 1] / 2 : 0
      starts.set(owner, Math.max(0, (frame - gap) * FRAME_SIZE))
    }
    frame += durations[i]
  }
  return starts
}

export interface KokoroContext {
  engine: Espeak
  lexicon?: Lexicon
  ort: typeof import('onnxruntime-web')
  session: InferenceSession
  styles: Float32Array
  onProgress?: Progress
  signal?: AbortSignal
}

/**
 * Clip excess synthetic silence at joins. Preserve a short lead in and a
 * phrase break so consecutive chunks do not run together. Return sample
 * offsets, since every timestamp has to account for the same crop.
 */
function speechRegion(waveform: Float32Array) {
  let first = 0, last = waveform.length
  while (first < last && Math.abs(waveform[first]) < 0.001) first++
  if (first === last) return [0, last]
  while (last > first && Math.abs(waveform[last - 1]) < 0.001) last--
  return [Math.max(first - 720, 0), Math.min(last + 4800, waveform.length)]
}

export async function renderKokoro(words: string[], voice: Voice, pitch: number, ctx: KokoroContext) {
  const { engine, lexicon, ort, session, styles, signal, onProgress } = ctx
  const blocks = phoneticBlocks(words, voice, engine, lexicon)
  const starts = new Array<number | undefined>(words.length)
  const parts: Blob[] = []
  const step = 2 ** (pitch / 12)
  let offset = 0
  for (let i = 0; i < blocks.length; i++) {
    // Let an abort posted during a synchronous inference pass reach this
    // worker before scheduling the next block of a long passage.
    if (i && signal) await new Promise(resolve => setTimeout(resolve, 0))
    signal?.throwIfAborted()
    const block = blocks[i]
    const n = block.ids.length
    const row = n - 3 // Phoneme count minus one. Padded by a zero at each end.
    if (row < 0 || row >= 510 || styles.length !== 510 * 256) {
      throw new Error('This voice pack does not match the narration model.')
    }
    onProgress?.('Narrating with ' + voice.name + (blocks.length > 1 ? ' · ' + (i + 1) + '/' + blocks.length : ''))
    const result = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(block.ids, BigInt), [1, n]),
      style: new ort.Tensor('float32', styles.slice(row * 256, (row + 1) * 256), [1, 256]),
      // Balance the transposition resampling with the model's prosody rate.
      speed: new ort.Tensor('float32', new Float32Array([1 / step]), [1]),
    })
    try {
      signal?.throwIfAborted()
      const waveform = result.waveform.data as Float32Array
      const durations = Array.from(result.duration.data as BigInt64Array, Number)
      const onsets = frameOnsets(block, durations, waveform.length)
      const [from, to] = speechRegion(waveform)
      for (const [word, sample] of onsets) {
        if (starts[word] == null) starts[word] = offset + Math.max(0, sample - from) / (RATE * step)
      }
      const pcm = pcmBlob(resample(waveform.subarray(from, to), step))
      parts.push(pcm)
      offset += pcm.size / BYTES_PER_SECOND
    } finally {
      for (const tensor of Object.values(result)) tensor.dispose()
    }
  }
  if (!parts.length) {
    // A chunk made only of unsupported marks has no spoken words to infer.
    // Render a brief pause and flag every word mark as unknown.
    parts.push(pcmBlob(new Float32Array(RATE / 5)))
  }
  return assemble(parts, starts, 'kokoro')
}

/** eSpeak emits 1-based Unicode character offsets and native sample positions. */
export function renderInstant(words: string[], voice: Voice, pitch: number, engine: Espeak) {
  const owners: number[] = []
  for (let i = 0; i < words.length; i++) {
    if (i) owners.push(-1)
    const length = Array.from(words[i]).length
    for (let j = 0; j < length; j++) owners.push(i)
  }
  const step = 2 ** (pitch / 12)
  const { samples, sampleRate, events } = engine.synthesize(words.join(' '), {
    voice: languageTag(voice.language), endPause: true, ssml: false, phonemes: false, rate: Math.round(172 / step),
  })
  const starts = new Array<number | undefined>(words.length)
  for (const event of events) {
    if (event.type !== 'word') continue
    const owner = owners[event.textPosition - 1]
    if (owner >= 0 && starts[owner] == null) starts[owner] = event.sample / (sampleRate * step)
  }
  const pcm = samples.length ? Float32Array.from(samples, s => s / 32768) : new Float32Array(sampleRate / 5)
  return assemble([pcmBlob(resample(pcm, sampleRate * step / RATE))], starts, 'espeak')
}
