import { clean, checkLines, finish, shortTitle } from './common'
import type { Cue, ImportedDocument, WordBoundary } from './types'

const LIMIT = 80_000
const MAX_WORDS = 500_000
const MAX_TIME = 7 * 24 * 60 * 60
const stamp = /^(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)(?:[,.](\d{1,3}))?$/
const timingLine = /^([\d:.,]{4,18})\s*-->\s*([\d:.,]{4,18})(?:\s|$)/
const sbvLine = /^((?:\d{1,3}:)?\d{1,2}:\d{2}\.\d{1,3}),((?:\d{1,3}:)?\d{1,2}:\d{2}\.\d{1,3})$/
const inlineStamp = /<((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})>/g
const pasteStamp = /^\[?((?:\d{1,3}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]?(?:[ \t]+|$)/
const characterReferences: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', nbsp: ' ', lrm: '', rlm: '', quot: '"', apos: "'",
  hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
}

function seconds(text: string) {
  const match = stamp.exec(text)
  if (!match) return Number.NaN
  const [, h, m, s, decimal] = match
  if (h && Number(m) >= 60) return Number.NaN
  const value = Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number('0.' + (decimal || '0'))
  return value <= MAX_TIME ? value : Number.NaN
}

export function stripCaptionTags(text: string): string {
  return clean(text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:i|u|b|c|v|lang|font|ruby|rt|strong|em|span)(?:[ .\t][^<>]{0,240})?>/gi, '')
    .replace(/\{\\[^{}]{0,120}\}/g, '')
    .replace(/&(#(?:x[\da-f]{1,6}|\d{1,7})|[a-z]{2,10});/gi, (ref, id: string) => {
      if (!id.startsWith('#')) return characterReferences[id] ?? ref
      const cp = id[1]?.toLowerCase() === 'x' ? Number.parseInt(id.slice(2), 16) : Number(id.slice(1))
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : ''
    }))
}

/**
 * Caption intervals often contain multiple words and no phoneme evidence.
 * Mark subdivisions as estimates and keep each estimate within its true cue.
 */
export function interpolateWords(text: string, start: number, end: number, confidence = 0.35): WordBoundary[] {
  if (!(end > start && start >= 0)) return []
  checkCue(text)
  const parts = clean(text).split(' ').filter(Boolean)
  const weights = parts.map((value) =>
    Math.min(16, Math.max(2, value.length)) + (/[,.;:!?…]$/u.test(value) ? 2 : 0))
  const total = weights.reduce((a, b) => a + b, 0)
  let at = 0
  return parts.map((word, index) => {
    const from = start + (end - start) * at / total
    at += weights[index]!
    const to = index === parts.length - 1 ? end : start + (end - start) * at / total
    return { text: word, start: from, end: to, confidence }
  })
}

function checkCue(text: string) {
  if (text.length > 32_768) throw new Error('A caption is unusually long. Split the transcript into shorter cues.')
}

function cueFromMarkup(raw: string, start: number, end: number): Cue | undefined {
  checkCue(raw)
  const fragments = raw.split(inlineStamp)
  const words: WordBoundary[] = []
  let at = start
  let directed = false
  for (let i = 0; i < fragments.length; i += 2) {
    const boundary = i + 1 < fragments.length ? seconds(fragments[i + 1]!) : end
    if (!(boundary >= at && boundary <= end)) {
      // Malformed inline timing can still have a valid outer cue interval.
      const text = stripCaptionTags(raw.replace(inlineStamp, ''))
      if (!text) return
      return { text, start, end, timing: 'caption', confidence: 0.5, words: interpolateWords(text, start, end) }
    }
    const text = stripCaptionTags(fragments[i]!)
    if (text && boundary > at) {
      if (!text.includes(' ')) {
        directed = true
        words.push({ text, start: at, end: boundary, confidence: 1 })
      } else {
        words.push(...interpolateWords(text, at, boundary))
      }
    }
    at = boundary
  }
  if (!words.length) return
  return {
    text: words.map(w => w.text).join(' '),
    start: words[0]!.start, end: words[words.length - 1]!.end,
    timing: directed ? 'word' : 'caption', confidence: directed ? 1 : 0.75, words,
  }
}

function removeRollingRepeats(cues: Cue[]): Cue[] {
  const result: Cue[] = []
  for (const cue of cues) {
    const previous = result[result.length - 1]
    if (!previous || previous.end + 0.08 < cue.start || !cue.words || !previous.words) {
      result.push(cue)
      continue
    }
    // Auto-caption streams often repeat a whole previous line between cues.
    // Preserve short phrases and repetitions separated by an actual pause.
    const maxOverlap = Math.min(32, previous.words.length, cue.words.length)
    let overlap = maxOverlap
    while (overlap >= 3) {
      const suffix = previous.words.slice(-overlap).map(w => w.text).join(' ')
      const prefix = cue.words.slice(0, overlap).map(w => w.text).join(' ')
      if (suffix === prefix) break
      overlap--
    }
    if (overlap >= 3 || (previous.text === cue.text && previous.end > cue.start)) {
      if (previous.text === cue.text || overlap === cue.words.length) {
        previous.end = Math.max(previous.end, cue.end)
        previous.words[previous.words.length - 1]!.end = previous.end
        continue
      }
      const words = cue.words.slice(overlap)
      cue.text = words.map(w => w.text).join(' ')
      cue.words = cue.timing === 'word' ? words : interpolateWords(cue.text, cue.start, cue.end)
      cue.start = cue.words[0]!.start
    }
    result.push(cue)
  }
  return result
}

/** The Podcast Namespace permits word, phrase or line-level JSON segments.
 * Keep speaker identities as metadata, outside the timed word sequence. */
function podcastSegments(input: string): Cue[] {
  let data: unknown
  try { data = JSON.parse(input) } catch { throw new Error('The podcast transcript contains invalid JSON.') }
  const segments: unknown = (data as { segments?: unknown })?.segments
  if (!Array.isArray(segments)) throw new Error('Expected a podcast transcript with a segments array.')
  if (segments.length > LIMIT) throw new Error('This transcript has too many cues. Split it at a chapter boundary.')
  const entries = []
  for (const segment of segments) {
    if (typeof segment?.body !== 'string') continue
    const start = segment.startTime
    if (!Number.isFinite(start) || start < 0 || start >= MAX_TIME) continue
    checkCue(segment.body)
    const text = stripCaptionTags(segment.body)
    if (!text) continue
    const end = segment.endTime
    if (end != null && !(Number.isFinite(end) && end > start && end <= MAX_TIME)) continue
    const speaker = typeof segment.speaker === 'string' ? shortTitle(segment.speaker, 100) : undefined
    entries.push({ start, end, text, speaker })
  }
  if (!entries.length) throw new Error('No timed segments in this podcast transcript. Choose another subtitle file.')
  entries.sort((a, b) => a.start - b.start)
  let count = 0
  const cues: Cue[] = []
  for (const [i, entry] of entries.entries()) {
    const { start, text, speaker } = entry
    const end = entry.end ?? entries[i + 1]?.start ?? Math.min(MAX_TIME, start + Math.max(1, Math.min(12, text.split(' ').length / 2.75)))
    if (!(end > start)) continue
    const timing = entry.end == null ? 'transcript' : text.includes(' ') ? 'caption' : 'word'
    const confidence = timing === 'word' ? 1 : timing === 'caption' ? 0.35 : 0.25
    const words = interpolateWords(text, start, end, confidence)
    count += words.length
    if (count > MAX_WORDS) throw new Error('This transcript has too many words. Split it at a chapter boundary.')
    cues.push({ text, start, end, timing, words, confidence, speaker })
  }
  return cues
}

export function parseCaptions(input: string): Cue[] {
  checkLines(input)
  if (input.trimStart().startsWith('{') && input.includes('"segments"')) return podcastSegments(input.trimStart())
  const lines = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n')
  const cues: Cue[] = []
  let words = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (/^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(line)) {
      while (i < lines.length && lines[i]!.trim()) i++
      continue
    }
    const match = timingLine.exec(line) || sbvLine.exec(line)
    if (!match) continue
    const start = seconds(match[1]!)
    const end = seconds(match[2]!)
    const body: string[] = []
    while (i + 1 < lines.length) {
      const next = lines[i + 1]!.trim()
      if (!next || timingLine.test(next) || sbvLine.test(next) || (/^\d+$/.test(next) && timingLine.test(lines[i + 2]?.trim() || ''))) break
      body.push(next)
      i++
    }
    if (!(end > start && start >= 0)) continue
    const cue = cueFromMarkup(body.join(' '), start, end)
    if (cue) {
      cues.push(cue)
      words += cue.words?.length || 0
    }
    if (cues.length > LIMIT || words > MAX_WORDS) throw new Error('This transcript has too many cues or words. Split it at a chapter boundary.')
  }
  return removeRollingRepeats(cues.sort((a, b) => a.start - b.start))
}

/** Accept an authorized, copied transcript with timestamps on separate lines or inline. */
export function parseTranscript(input: string): Cue[] {
  checkLines(input)
  const entries: { start: number; lines: string[] }[] = []
  for (const line of input.split(/\r?\n|\r/)) {
    const value = line.trim()
    if (!value) continue
    const stamp = pasteStamp.exec(value)
    let last = entries[entries.length - 1]
    if (stamp) {
      const start = seconds(stamp[1]!)
      if (!Number.isFinite(start) || (last && start < last.start)) return []
      if (!last || start !== last.start) {
        last = { start, lines: [] }
        entries.push(last)
      }
      last.lines.push(value.slice(stamp[0].length))
      if (entries.length > LIMIT) throw new Error('This transcript has too many cues. Split it into smaller parts.')
    } else if (last) last.lines.push(value)
  }
  if (entries.length < 2) return []
  const cues: Cue[] = []
  let words = 0
  for (let i = 0; i < entries.length; i++) {
    const { start, lines } = entries[i]!
    const text = stripCaptionTags(lines.join(' '))
    if (!text) continue
    checkCue(text)
    const end = entries[i + 1]?.start ?? Math.min(MAX_TIME, start + Math.max(1, Math.min(12, text.split(' ').length / 2.75)))
    if (end > start) {
      const estimated = interpolateWords(text, start, end, 0.25)
      words += estimated.length
      if (words > MAX_WORDS) throw new Error('This transcript has too many words. Split it at a chapter boundary.')
      cues.push({ text, start, end, confidence: 0.55, timing: 'transcript', words: estimated })
    }
  }
  return cues
}

export function timedDocument(cues: Cue[], title: string, format: string, source?: Blob, media?: Blob): ImportedDocument {
  if (!cues.length) throw new Error('No timed speech was found. Try another recording or pair it with a valid SRT or WebVTT file.')
  // Concatenate short cues for readable paragraphs. The word sequence remains
  // identical to cues.flatMap(cue => cue.words), including punctuation.
  const paragraphs: string[] = []
  let paragraph = ''
  let previousEnd = 0
  let speaker: string | undefined
  for (const cue of cues) {
    if (paragraph && ((cue.speaker && speaker !== cue.speaker) || cue.start - previousEnd >= 2.2 ||
        paragraph.length >= 480 || (paragraph.length > 180 && /[.!?。！？]["’”)]?$/u.test(paragraph)))) {
      paragraphs.push(paragraph)
      paragraph = ''
    }
    paragraph += (paragraph ? ' ' : '') + cue.text
    previousEnd = cue.end
    speaker = cue.speaker || speaker
  }
  if (paragraph) paragraphs.push(paragraph)
  const warnings: string[] = []
  if (cues.some(cue => cue.timing === 'recognition')) warnings.push('Automatic transcript. Check names, wording and word timing against the recording.')
  else if (cues.some(cue => cue.timing === 'transcript')) warnings.push('The transcript supplies start times. Word positions and the last cue end are estimated.')
  else if (cues.some(cue => cue.words?.some(word => word.confidence < 1))) warnings.push('Caption intervals are preserved. Timing between caption markers is estimated.')
  return finish({
    title: title || shortTitle(paragraphs[0]!), format, source, media, cues,
    chapters: [{ title: 'Transcript', paragraphs }], warnings,
  })
}
