import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sample } from '../../src/content/sample'
import { prepare } from '../../src/core/document'
import { spokenWords } from '../../src/speech/types'
import { defaultVoice, previewTexts, voices } from '../../src/speech/voices'
import { RATE } from '../../src/speech/pcm'
import bundled from '../../src/speech/bundled.json'
import assets from '../../src/speech/assets.json'

describe('bundled narration integrity', () => {
  it('includes one matching offline preview for every local voice', () => {
    const local = voices.filter(v => !v.cloud)
    expect(new Set(local.map(v => v.id)).size).toBe(local.length)
    for (const voice of local) {
      const clip = bundled.find(item => item.file === 'preview-' + voice.id + '.flac')
      expect(clip?.words.join(' '), voice.id).toBe(previewTexts[voice.language.split('-')[0]])
      expect(clip?.voice).toBe(voice.id)
      if (voice.provider === 'Kokoro') expect(assets.assets).toHaveProperty(voice.id)
    }
    expect(bundled.some(item => item.voice === 'elevenlabs')).toBe(false)
  })
  it('keeps every source mark on the sample grid of an actual mono FLAC', () => {
    expect(new Set(bundled.map(clip => clip.file)).size).toBe(bundled.length)
    for (const clip of bundled) {
      const data = readFileSync('public/narration/' + clip.file)
      expect(data.subarray(0, 4).toString('ascii')).toBe('fLaC')
      const info = data.readBigUInt64BE(18)
      expect(Number(info >> 44n)).toBe(RATE)
      expect((info >> 41n) & 7n).toBe(0n)
      expect(Number(info & ((1n << 36n) - 1n))).toBe(clip.samples)
      expect(clip.words.length).toBe(clip.starts.length)
      let previous = 0
      for (const offset of clip.starts) {
        if (offset == null) continue
        expect(offset, clip.file).toBeGreaterThanOrEqual(previous)
        expect(offset, clip.file).toBeLessThan(clip.samples)
        previous = offset
      }
    }
  })
  it('matches all starter-story chunks and the first two chunks of each book', () => {
    const books = [sample, ...[11, 35, 289, 1661].map(id =>
      JSON.parse(readFileSync('public/books/' + id + '.json', 'utf8')))]
    for (const [i, book] of books.entries()) {
      const reading = prepare(book)
      const chunks = i === 0 ? reading.chunks : reading.chunks.slice(0, 2)
      expect(chunks.length).toBeGreaterThanOrEqual(2)
      for (const { start, end } of chunks) {
        const target = spokenWords(reading.tokens.slice(start, end))
        expect(bundled.some(item => item.voice === defaultVoice &&
          JSON.stringify(item.words) === JSON.stringify(target)), book.title + ' at ' + start).toBe(true)
      }
    }
  })
})
