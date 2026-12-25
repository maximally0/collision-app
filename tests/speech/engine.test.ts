import 'fake-indexeddb/auto'
import { createEspeak, type Espeak } from '@spelling-creator/spellophone/node'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prepare } from '../../src/core/document'
import { cloudStarts, renderCloud } from '../../src/speech/cloud'
import { digest, downloadVoice, isVoiceDownloaded, removeAllVoices, removeStoredVoice, speechAsset } from '../../src/speech/downloads'
import manifest from '../../src/speech/assets.json'
import { clearDocumentSpeech, clearSpeechCache, previewVoice, synthesize } from '../../src/speech'
import { readClip, saveClip, speechCacheUsage } from '../../src/speech/cache'
import { frameOnsets, renderInstant } from '../../src/speech/render'
import { defaultVoice, findVoice, languageTag, previewTexts, voiceForLanguage, voices } from '../../src/speech/voices'
import { phoneticBlocks } from '../../src/speech/phonetics'
import { intervals, pcmBlob, RATE, resample, wavHeader } from '../../src/speech/pcm'
import { spokenWords } from '../../src/speech/types'

let engine: Espeak
beforeAll(async () => { engine = await createEspeak() }, 30_000)
afterAll(() => engine?.dispose())

describe('native Kokoro symbol ownership and decoder accounting', () => {
  it('selects a language without overriding a compatible accent or switching to a cloud voice', () => {
    expect(voiceForLanguage('en', 'bf_emma')).toBe('bf_emma')
    expect(voiceForLanguage('es-MX', defaultVoice)).toBe('ef_dora')
    expect(voiceForLanguage('hi_IN', 'instant-en')).toBe('instant-hi')
    expect(voiceForLanguage('fr-FR', 'unknown')).toBe('ff_siwis')
    expect(voiceForLanguage('und', 'am_michael')).toBe('am_michael')
    expect(voiceForLanguage('ar', 'elevenlabs')).toBe('elevenlabs')
  })

  it('keeps localized decimals, times and non-English names intact through phonemization', () => {
    const frontend = vi.spyOn(engine, 'phonemes')
    try {
      for (const [id, line] of [
        ['ef_dora', 'Sofía pagó 3,25 euros.'],
        ['ff_siwis', 'François arrive à 10:30.'],
        ['if_sara', 'Niccolò aspetta già da due ore.'],
        ['hf_alpha', 'राहुल सुबह आठ बजे पहुँचा।'],
        ['pf_dora', 'João vai ao mercado às 14:30.'],
      ]) {
        const words = line.split(' ')
        const blocks = phoneticBlocks(words, findVoice(id), engine)
        const owners = [...new Set(blocks.flatMap(b => b.owners).filter(n => n >= 0))]
        expect(owners, id).toEqual(words.map((_, i) => i))
      }
      expect(frontend.mock.calls.some(([word]) => word === '3,25')).toBe(true)
      expect(frontend.mock.calls.some(([word]) => word === '10:30')).toBe(true)
    } finally { frontend.mockRestore() }
  })

  it('splits inter-word space frames equally, without subtracting the lead-in twice', () => {
    const block = { ids: [0, 43, 16, 51, 0], owners: [-1, 0, -1, 1, -1] }
    const starts = frameOnsets(block, [4, 7, 2, 6, 4], 23 * 600)
    expect([...starts]).toEqual([[0, 2400], [1, 7200]])
    expect(() => frameOnsets(block, [1, 2], 1800)).toThrow(/timing/)
    expect(() => frameOnsets(block, [1, 2, 3, 4, 5], 500)).toThrow(/timing/)
    expect(() => frameOnsets(block, [1, 2, 3, -1, 5], 6000)).toThrow(/timing/)
  })

  it('retains a single display owner for expansions, pronunciation overrides and math', () => {
    const reading = prepare({
      language: 'en', chapters: [{ title: 'Test', paragraphs: ['Dr. Lee paid $12.50 for 2+3 books.'] }],
    }, { lee: 'Leigh' })
    const words = spokenWords(reading.tokens)
    expect(words[0]).toBe('doctor')
    expect(words[1]).toBe('Leigh')
    expect(words[3]).toContain('dollars')
    expect(words[5]).toBe('two plus three')
    const [block] = phoneticBlocks(words, findVoice('af_msa'), engine, {})
    expect([...new Set(block.owners.filter(n => n >= 0))]).toEqual(words.map((_, index) => index))
    expect(block.owners.filter(n => n === 3).length).toBeGreaterThan(12)
  })

  it('subdivides long input safely without losing or shifting any source index', () => {
    const words = [...Array(400).fill('bright'), 'over'.repeat(500)]
    const blocks = phoneticBlocks(words, findVoice('af_heart'), engine, { bright: 'bɹˈIt' })
    expect(blocks.length).toBeGreaterThan(5)
    expect(blocks.every(b => b.ids.length === b.owners.length && b.ids.length <= 330)).toBe(true)
    const owners = [...new Set(blocks.flatMap(b => b.owners).filter(n => n >= 0))]
    expect(owners).toEqual(words.map((_, index) => index))
  })

  it('recognizes all local language front ends using shipped pronunciations', () => {
    for (const voice of voices.filter(v => v.provider === 'Kokoro')) {
      const words = previewTexts[voice.language.split('-')[0]].split(' ')
      const blocks = phoneticBlocks(words, voice, engine, voice.language.startsWith('en') ? {} : undefined)
      expect(blocks.length, languageTag(voice.language)).toBeGreaterThan(0)
      const owners = [...new Set(blocks.flatMap(b => b.owners).filter(n => n >= 0))]
      expect(owners, voice.id).toEqual(words.map((_, i) => i))
    }
  })

  it('marks punctuation without word onsets as unaligned', () => {
    expect(intervals([0, undefined, 0.35], 0.6)).toEqual([
      { start: 0, end: 0.35, confidence: 1 },
      { start: 0.35, end: 0.35, confidence: 0 },
      { start: 0.35, end: 0.6, confidence: 1 },
    ])
    expect(() => intervals([], 0)).toThrow()
  })
})

describe('PCM generation', () => {
  it('uses real synchronous eSpeak word events for every instant voice', async () => {
    for (const voice of voices.filter(v => v.provider === 'eSpeak NG')) {
      const words = previewTexts[voice.language.split('-')[0]].split(' ')
      const clip = renderInstant(words, voice, 0, engine)
      const audio = await clip.blob.arrayBuffer()
      const bytes = new DataView(audio)
      expect(bytes.getUint32(24, true)).toBe(RATE)
      expect(bytes.getUint32(40, true)).toBe(audio.byteLength - 44)
      expect(clip.duration).toBeGreaterThan(1)
      expect(clip.marks).toHaveLength(words.length)
      expect(clip.marks.filter(mark => mark.confidence).length, voice.id).toBeGreaterThan(words.length / 2)
      expect(clip.marks.at(-1)?.end).toEqual(clip.duration)
      expect(clip.marks.every((mark, i) => i === 0 || mark.start === clip.marks[i - 1].end)).toBe(true)
      expect(new Int16Array(audio, 44).some(sample => Math.abs(sample) > 1000)).toBe(true)
    }
  })
  it('resamples on a defined output grid, bounds gain and rejects invalid samples', async () => {
    const input = Float32Array.from({ length: 48000 }, (_, i) => 5 * Math.sin(i / 10))
    const out = resample(input, 2 ** (3 / 12))
    expect(out.length).toBe(Math.round(input.length / (2 ** (3 / 12))))
    const pcm = new Int16Array(await pcmBlob(out).arrayBuffer())
    expect(pcm.every(s => Math.abs(s) < 29000)).toBe(true)
    expect([pcm[0], pcm.at(-1)]).toEqual([0, 0])
    expect(() => pcmBlob(new Float32Array([Infinity]))).toThrow()
    expect(() => wavHeader(2 ** 32)).toThrow()
  })
})

describe('cloud privacy and source ownership', () => {
  it('uses installed desktop voices without Cache Storage and still rejects corrupted files', async () => {
    const location = new URL('collision://app/app/index.html')
    const storage = { open: vi.fn(), delete: vi.fn() }
    const asset = manifest.assets.af_msa
    const read = vi.fn(async () => new Response(new Uint8Array(asset.bytes)))
    const progress = vi.fn()
    try {
      vi.stubGlobal('self', { location })
      vi.stubGlobal('location', location)
      vi.stubGlobal('caches', storage)
      vi.stubGlobal('fetch', read)
      for (const voice of voices) expect(await isVoiceDownloaded(voice.id)).toBe(!voice.cloud)
      await downloadVoice(defaultVoice, progress)
      expect(read).not.toHaveBeenCalled()
      await expect(downloadVoice('elevenlabs')).rejects.toThrow(/connection/)
      await expect(speechAsset(defaultVoice, progress)).rejects.toThrow(/installed voice data/)
      expect(progress).toHaveBeenCalledWith(expect.stringContaining('Loading Mia'))
      expect(read).toHaveBeenCalledWith('/speech/' + asset.sha.slice(0, 20) + '-0.bin', expect.any(Object))
      await removeStoredVoice(defaultVoice)
      await removeAllVoices()
      expect(storage.open).not.toHaveBeenCalled()
      expect(storage.delete).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })
  it('indexes provider characters by normalized source token including multiword expansions', () => {
    const words = ['five dollars', 'is', '€5.', '🌊', 'Done']
    const chars = Array.from(words.join(' '))
    const times = chars.map((_, i) => i / 10)
    expect(cloudStarts(words, chars, times, 6)).toEqual([0, 1.3, 1.6, 2, 2.2])
    expect(() => cloudStarts(words, chars.slice(1), times, 6)).toThrow(/alignment/)
    expect(() => cloudStarts(words, chars, times.reverse(), 6)).toThrow(/alignment/)
  })
  it('rejects requests without credentials and untrusted voice path components before a request', async () => {
    const network = vi.spyOn(globalThis, 'fetch')
    try {
      await expect(previewVoice('elevenlabs')).rejects.toThrow(/key/)
      await expect(renderCloud(['private'], { voice: 'elevenlabs', apiKey: 'test', cloudVoiceId: '../other' })).rejects.toThrow(/ID/)
      expect(network).not.toHaveBeenCalled()
    } finally { network.mockRestore() }
  })
  it('keeps cloud credentials in the request header and decodes aligned 24 kHz PCM', async () => {
    const words = ['A', 'book.']
    const original = renderInstant(words, findVoice('instant-en'), 0, engine)
    const bytes = Buffer.from(await original.blob.arrayBuffer())
    const characters = Array.from(words.join(' '))
    const second = original.marks[1].start
    const response = Response.json({
      audio_base64: bytes.subarray(44).toString('base64'),
      alignment: { characters, character_start_times_seconds: characters.map((_, i) => i < 2 ? 0 : second) },
    })
    const network = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response)
    try {
      const clip = await renderCloud(words, { voice: 'elevenlabs', cloudVoiceId: 'voice123', apiKey: 'test-key' })
      expect(network).toHaveBeenCalledTimes(1)
      const [url, options] = network.mock.calls[0]
      expect(String(url)).toBe('https://api.elevenlabs.io/v1/text-to-speech/voice123/with-timestamps?output_format=pcm_24000')
      expect(options).toMatchObject({
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { 'xi-api-key': 'test-key' },
      })
      expect(JSON.parse(String(options?.body))).toEqual({ text: 'A book.', model_id: 'eleven_multilingual_v2' })
      expect(clip.source).toBe('elevenlabs')
      expect(clip.marks).toEqual(original.marks)
      expect(clip.duration).toBe(original.duration)
    } finally { network.mockRestore() }
  })
  it('honors cancellation before any provider starts', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(synthesize([{ text: 'stop', spoken: 'stop' }], {
      voice: 'instant-en', signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('clears all cached versions of a document without affecting the other book', async () => {
    const clip = renderInstant(['test', 'clip'], findVoice('instant-en'), 0, engine)
    const hash = (id: string) => digest(new TextEncoder().encode('collision/speech/document/' + id).buffer)
    await saveClip('a', 'instant-en', clip, await hash('book-one'))
    await saveClip('b', 'instant-en', clip, await hash('book-two'))
    await saveClip('c', 'instant-en', clip, await hash('book-one'))
    expect((await speechCacheUsage()).clips).toBe(3)
    await clearDocumentSpeech('book-one')
    expect(await readClip('a')).toBeUndefined()
    expect(await readClip('c')).toBeUndefined()
    expect((await readClip('b'))?.cache).toBe('saved')
    expect(await speechCacheUsage()).toEqual({ clips: 1, bytes: clip.blob.size })
    await clearSpeechCache()
    expect((await speechCacheUsage()).clips).toBe(0)
  })
  it('does not abort the other book when a deletion races a cache lookup', async () => {
    const words = ['a', 'second', 'book']
    const scope = await digest(new TextEncoder().encode('collision/speech/document/other-book').buffer)
    const cacheKey = JSON.stringify(['narration-2', scope, 'instant-en', 0, '', words])
    const key = await digest(new TextEncoder().encode(cacheKey).buffer)
    const clip = renderInstant(words, findVoice('instant-en'), 0, engine)
    await saveClip(key, 'instant-en', clip, scope)
    try {
      const input = words.map(text => ({ text, spoken: text }))
      const removed = synthesize(input, { voice: 'instant-en', documentId: 'deleted-book' }).catch(e => e.name)
      const kept = synthesize(input, { voice: 'instant-en', documentId: 'other-book' })
      await clearDocumentSpeech('deleted-book')
      expect(await removed).toBe('AbortError')
      expect((await kept).cache).toBe('saved')
    } finally { await clearSpeechCache() }
  })
})
