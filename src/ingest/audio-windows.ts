/** Media timestamps are always in seconds. PCM windows always use Whisper's 16 kHz. */
export const sampleRate = 16_000
const capacity = sampleRate * 28
const frame = sampleRate / 50

export interface AudioWindow { samples: Float32Array<ArrayBuffer>; start: number }
export interface AudioFrame { buffer: AudioBuffer; timestamp: number }

function quietBoundary(data: Float32Array) {
  // Prefer a pause close to the end, with ~100 ms of low energy around
  // the boundary. Never concatenate chunks with offsets from a separate clock.
  let best = data.length
  let minimum = Infinity
  for (let i = data.length - frame * 5; i >= sampleRate * 20; i -= frame) {
    let energy = 0
    for (let j = i; j < i + frame * 5; j++) energy += data[j]! ** 2
    if (energy < minimum) { minimum = energy; best = i + Math.floor(frame * 2.5) }
    if (energy < 0.000004 * frame * 5) break
  }
  return best
}

function mono(buffer: AudioBuffer, timestamp: number) {
  const start = Math.round(timestamp * sampleRate)
  const end = Math.round((timestamp + buffer.duration) * sampleRate)
  const output = new Float32Array(Math.max(0, end - start))
  const step = buffer.sampleRate / sampleRate
  const channels = buffer.numberOfChannels
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c)
    if (step === 1 && channels === 1 && data.length === output.length) {
      output.set(data)
      break
    }
    // Average source samples over their exact coverage of each output bin.
    // Frame start and end are independently rounded from source timestamps,
    // so resampling never accumulates per-packet rounding errors.
    for (let j = 0; j < output.length; j++) {
      const left = j * step
      const right = Math.min(data.length, (j + 1) * step)
      if (right <= left) break
      let sum = 0
      for (let k = Math.floor(left); k < right; k++) {
        sum += data[k]! * (Math.min(k + 1, right) - Math.max(k, left))
      }
      output[j] += sum / ((right - left) * channels)
    }
  }
  return { start, output }
}

export async function* windowedAudio(frames: AsyncIterable<AudioFrame>): AsyncGenerator<AudioWindow> {
  let origin = 0
  let used = 0
  const scratch = new Float32Array(capacity)
  function pop(length: number) {
    const result = { samples: scratch.slice(0, length), start: origin / sampleRate }
    scratch.copyWithin(0, length, used)
    used -= length
    origin += length
    return result
  }
  for await (const { buffer, timestamp } of frames) {
    if (!Number.isFinite(timestamp) || !Number.isFinite(buffer.duration) || buffer.duration > 1800) throw new Error('Invalid recording timestamp or packet size.')
    const { start, output } = mono(buffer, timestamp)
    if (start - (origin + used) > sampleRate || start - origin >= capacity) {
      if (used) yield pop(used)
      origin = Math.max(origin, start)
    }
    if (start > origin + used) {
      scratch.fill(0, used, start - origin)
      used = start - origin
    }
    let offset = Math.max(0, origin + used - start)
    while (offset < output.length) {
      const count = Math.min(capacity - used, output.length - offset)
      scratch.set(output.subarray(offset, offset + count), used)
      used += count
      offset += count
      if (used === capacity) yield pop(quietBoundary(scratch))
    }
  }
  if (used) yield pop(used)
}

/** Prevent an empty or silent track from producing a hallucinated transcript. */
export function audible(samples: Float32Array) {
  if (samples.length < sampleRate * 0.12) return false
  let energy = 0
  for (let i = 0; i < samples.length; i++) {
    energy += samples[i]! ** 2
    if (energy > 0.000003 * sampleRate * 0.1) return true
    if (i % (sampleRate / 10) === 0) energy = 0
  }
  return false
}
