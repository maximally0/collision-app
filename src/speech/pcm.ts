import type { Mark } from '../core/document'
import type { Narration } from './types'

export const RATE = 24_000
export const BYTES_PER_SECOND = 2 * RATE

export function wavHeader(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > 0xffffffff - 36) {
    throw new Error('The chapter is too large for a WAV file. Export a shorter selection.')
  }
  const header = new DataView(new ArrayBuffer(44))
  const name = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) header.setUint8(offset + i, text.charCodeAt(i))
  }
  name(0, 'RIFF')
  header.setUint32(4, bytes + 36, true)
  name(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, RATE, true)
  header.setUint32(28, BYTES_PER_SECOND, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  name(36, 'data')
  header.setUint32(40, bytes, true)
  return header.buffer
}

export function makeWav(parts: Blob[]) {
  const bytes = parts.reduce((total, part) => total + part.size, 0)
  return new Blob([wavHeader(bytes), ...parts], { type: 'audio/wav' })
}

/**
 * Word onsets may be absent for punctuation and symbols spoken as silence.
 * Attach such symbols to the nearby boundary without inventing precision.
 * Every supplied token remains seekable. End times include the trailing gap.
 */
export function intervals(starts: (number | undefined)[], duration: number): Mark[] {
  if (!(duration > 0) || !Number.isFinite(duration) || !starts.length) {
    throw new Error('The voice returned empty audio.')
  }
  const result = new Array<Mark>(starts.length)
  let end = duration
  for (let i = starts.length - 1; i >= 0; i--) {
    const raw = starts[i]
    const known = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < end
    const start = i === 0 ? 0 : known ? raw : end
    result[i] = { start, end, confidence: known ? 1 : 0 }
    end = start
  }
  return result
}

/** Windowed-sinc converter. The phase bank avoids a trig call per sample. */
export function resample(input: Float32Array, step: number) {
  if (step === 1) return input
  const output = new Float32Array(Math.round(input.length / step))
  const phases = 128, radius = 12, cutoff = Math.min(1, 1 / step)
  const bank = Array.from({ length: phases }, (_, phase) => {
    const coefficients = new Float32Array(2 * radius)
    let sum = 0
    for (let j = 0; j < coefficients.length; j++) {
      const x = j + 1 - radius - phase / phases
      const a = Math.PI * x
      const window = 0.5 + 0.5 * Math.cos(a / radius)
      coefficients[j] = window * (x === 0 ? cutoff : Math.sin(a * cutoff) / a)
      sum += coefficients[j]
    }
    return coefficients.map(c => c / sum)
  })
  for (let i = 0; i < output.length; i++) {
    const at = i * step, index = Math.floor(at)
    const coeff = bank[Math.floor((at - index) * phases)]
    let sample = 0
    for (let j = 0; j < coeff.length; j++) {
      sample += coeff[j] * (input[index + j + 1 - radius] ?? 0)
    }
    output[i] = sample
  }
  return output
}

/** Bounded gain and short edge ramps prevent clipping and splice clicks. */
export function pcmBlob(samples: Float32Array) {
  let peak = 0, energy = 0
  for (let i = 0; i < samples.length; i++) {
    peak = Math.max(peak, Math.abs(samples[i]))
    energy += samples[i] * samples[i]
  }
  if (!Number.isFinite(peak)) throw new Error('The voice returned invalid audio. Try another voice.')
  const gain = Math.min(3, 0.88 / peak, 0.105 / Math.sqrt(energy / samples.length))
  const buffer = new ArrayBuffer(samples.length * 2)
  const data = new DataView(buffer)
  for (let i = 0; i < samples.length; i++) {
    const edge = Math.min(1, i / 72, (samples.length - i - 1) / 72)
    data.setInt16(i * 2, Math.round(samples[i] * 32767 * gain * edge), true)
  }
  return new Blob([buffer])
}

export function assemble(parts: Blob[], starts: (number | undefined)[], source: Narration['source']): Narration {
  const blob = makeWav(parts)
  const duration = (blob.size - 44) / BYTES_PER_SECOND
  return { blob, duration, marks: intervals(starts, duration), source, cache: 'generated' }
}
