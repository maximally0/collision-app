import { audible, sampleRate } from './audio-windows'

export interface RecognizedWord {
  text: string
  timestamp: [number, number | null]
  uncertain?: boolean
}

type Decoder = (samples: Float32Array) => Promise<RecognizedWord[]>

function quality(words: RecognizedWord[], samples: Float32Array) {
  const duration = samples.length / sampleRate
  let end = 0
  let close = 0
  let streak = 0
  let longest = 0
  let previous = -1
  for (const word of words) {
    const [from, to] = word.timestamp
    if (!Number.isFinite(from) || from >= duration || from - previous < 0.035) {
      close++
      longest = Math.max(longest, ++streak)
    } else streak = 0
    previous = from
    end = Math.max(end, to ?? from)
  }
  // Repeated words alone are legitimate. A decoder loop, by contrast, can
  // place hundreds of tokens at a single time, including on quiet recordings.
  const crowded = longest >= 7 || close > Math.max(8, words.length * 0.3) || words.length > Math.max(15, duration * 11)
  const partial = duration - end > Math.max(2.5, duration * 0.3) &&
    audible(samples.subarray(Math.floor((end + 0.5) * sampleRate)))
  return { crowded, partial, close }
}

function splitPoint(samples: Float32Array) {
  // Find a quiet 100 ms interval close to the middle of the suspect window.
  const frame = sampleRate / 10
  let best = Infinity
  let split = Math.floor(samples.length / 2)
  for (let at = Math.round(samples.length * 0.32); at + frame < samples.length * 0.68; at += frame / 5) {
    let energy = 0
    for (let i = at; i < at + frame; i++) energy += samples[i]! ** 2
    if (energy < best) {
      split = at + frame / 2
      best = energy
    }
  }
  return split
}

function withOffset(words: RecognizedWord[], seconds: number): RecognizedWord[] {
  return words.map(({ text, timestamp: [from, to] }) => ({
    text, timestamp: [from + seconds, to == null ? null : to + seconds],
  }))
}

/** Retry pathological timestamp clusters once using smaller acoustic windows.
 * No vocabulary blacklist or n-gram suppression can remove a real repetition.
 */
export async function recognizeWindow(samples: Float32Array, decode: Decoder) {
  let words = await decode(samples)
  let report = quality(words, samples)
  if (report.crowded && samples.length > 4 * sampleRate) {
    const at = splitPoint(samples)
    const left = samples.subarray(0, at)
    const right = samples.subarray(at)
    const first = audible(left) ? await decode(left) : []
    const second = audible(right) ? await decode(right) : []
    const replacement = [...first, ...withOffset(second, at / sampleRate)]
    const attempt = quality(replacement, samples)
    if (replacement.length && (!attempt.crowded || attempt.close < report.close)) {
      words = replacement
      report = attempt
    }
  }
  if (!report.crowded && !report.partial) return { words, uncertain: false }
  if (report.crowded) {
    // As a last resort avoid feeding stacks of identical onsets to the reader.
    // Preserve the original audio and surface a warning for manual review.
    let previous = -1
    words = words.filter(word => {
      if (word.timestamp[0] - previous < 0.035) return false
      previous = word.timestamp[0]
      return true
    })
  }
  return { words: words.map(word => ({ ...word, uncertain: true })), uncertain: true }
}
