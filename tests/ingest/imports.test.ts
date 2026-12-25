import { describe, expect, it } from 'vitest'
import { prepare } from '../../src/core/document'
import { importFile, importText, importURL, isMediaFile, isSubtitleFile, isYouTubeURL } from '../../src/ingest'
import { interpolateWords, parseCaptions, parseTranscript, stripCaptionTags } from '../../src/ingest/captions'
import { clean, decode, detectLanguage } from '../../src/ingest/common'
import { publicURL } from '../../src/ingest/links'
import { linesFromRuns, pageChapters, readingOrder, scanLines, type TextRun } from '../../src/ingest/pdf-layout'
import { audible, windowedAudio } from '../../src/ingest/audio-windows'
import { recognizeWindow, type RecognizedWord } from '../../src/ingest/recognition-quality'
import { checkPack } from '../../src/ingest/recognition-pack'

describe('reading layer', () => {
  it('preserves source text and removes discretionary breaks', async () => {
    const raw = '\ufeffWe   found a co\u00adherent text.\r\n\r\nAn o\u0308 ends the story.'
    const doc = importText(raw, 'Pages')
    expect(doc.chapters[0]?.paragraphs).toEqual(['We found a coherent text.', 'An ö ends the story.'])
    expect(await doc.source!.text()).toContain('co\u00adherent')
    expect(clean('क्‍ष')).toBe('क्‍ष')
  })
  it('recognizes semantic headings without misreading prose as a chapter', () => {
    const doc = importText('Chapter I. Landing\nA ship appeared.\n\nChapter II. Home\nAt last.\n\nA chapter about sailing.')
    expect(doc.chapters.map(c => c.title)).toEqual(['Chapter I. Landing', 'Chapter II. Home'])
    expect(doc.chapters[1]?.paragraphs).toEqual(['At last.', 'A chapter about sailing.'])
    const prose = importText('Chapter 2 of the book explains this idea.\n\nBook IV. Notes, Chapter II. Words.—The first line in a\nnew story.')
    expect(prose.chapters).toHaveLength(1)
    expect(prose.chapters[0]!.paragraphs).toEqual([
      'Chapter 2 of the book explains this idea.',
      'Book IV. Notes, Chapter II. Words.—The first line in a new story.',
    ])
  })
  it('preserves public-domain book metadata and removes duplicated contents', () => {
    const body = 'Title: The Lake\nAuthor: Poet\n\n*** START OF THE PROJECT GUTENBERG EBOOK THE LAKE ***\n\n' +
      'CONTENTS\n\nChapter 1\n\nChapter 2\n\nChapter 3\n\nChapter 1\n\nBlue.\n\nChapter 2\n\nRed.\n\nChapter 3\n\nGold.\n\n' +
      '*** END OF THE PROJECT GUTENBERG EBOOK THE LAKE ***\n\nLicense footer'
    const doc = importText(body)
    expect(doc.title).toBe('The Lake')
    expect(doc.author).toBe('Poet')
    expect(doc.chapters.flatMap(c => c.paragraphs)).toEqual(['Blue.', 'Red.', 'Gold.'])
    expect(doc.chapters[0]!.title).toBe('Chapter 1')
  })
  it('prefers metadata language and detects writing systems', () => {
    expect(detectLanguage('A short excerpt', 'fr_CA')).toBe('fr-CA')
    expect(detectLanguage('猫は本を読みます')).toBe('ja')
    expect(detectLanguage('大海')).toBe('zh')
    expect(detectLanguage('한국어')).toBe('ko')
    expect(detectLanguage('xyz')).toBe('und')
    expect(detectLanguage('The quick brown fox jumps over the lazy dog. Here is another sentence about the fox and the sleeping dog.')).toBe('en')
  })
  it('rejects empty, binary, SVG and unsupported inputs with actionable errors', async () => {
    expect(() => importText(' \t\n')).toThrow(/Paste/)
    expect(() => decode(new Uint8Array([65, 0, 66]))).toThrow(/binary/)
    expect(decode(new Uint8Array([255, 254, 65, 0]))).toEqual('A')
    await expect(importFile(new File(['<svg/>'], 'file.svg', { type: 'image/svg+xml' }))).rejects.toThrow(/raster/)
    await expect(importFile(new File(['id'], 'file.exe'))).rejects.toThrow(/Unsupported/)
    await expect(importFile(new File([], 'blank.txt'))).rejects.toThrow(/empty/)
  })
  it('preserves original file identity and reports completion', async () => {
    const file = new File(['A quiet word.'], 'Quiet_word.txt', { type: 'text/plain' })
    const values: number[] = []
    const doc = await importFile(file, { onProgress: (_, p) => values.push(p) })
    expect(doc.source).toBe(file)
    expect(doc.title).toBe('Quiet word')
    expect(values.at(-1)).toBe(1)
  })
  it('identifies caption and local recording types without relying on MIME', () => {
    expect(isMediaFile(new File([], 'Recording.M4A'))).toBe(true)
    expect(isSubtitleFile(new File([], 'Words.SRT'))).toBe(true)
    expect(isSubtitleFile(new File([], 'Words.sbv'))).toBe(true)
  })
  it('limits pathological line and cue counts and rejects remote playlists before decoding', async () => {
    expect(() => importText('Hi' + '\n'.repeat(400_001))).toThrow(/too many lines/)
    expect(() => parseCaptions('00:00.000 --> 00:03.000\n' + 'abc'.repeat(12_000))).toThrow(/caption is unusually long/)
    const list = new File(['#EXTM3U\n#EXTINF:15\nhttps://unrequested.example/a.mp3'], 'recording.mp3', { type: 'audio/mpeg' })
    await expect(importFile(list, { allowModelDownload: true })).rejects.toThrow(/Playlists/)
    const asx = new File(['  <ASX version="3.0"><ENTRY /></ASX>'], 'recording.mp4')
    await expect(importFile(asx)).rejects.toThrow(/Playlists/)
  })
})

describe('authorized transcript and caption timing', () => {
  it('preserves SRT times and marks estimated per-word subdivisions', () => {
    const cues = parseCaptions('1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Wait</i> for\r\nme.\r\n\r\n2\r\n00:00:04,100 --> 00:00:06,200\r\nCome back!')
    expect(cues.map(c => c.text)).toEqual(['Wait for me.', 'Come back!'])
    expect(cues[0]!.words![0]!.start).toBe(1.5)
    expect(cues[0]!.words!.at(-1)!.end).toBe(3)
    expect(cues[1]!.words!.every(w => w.confidence < 1)).toBe(true)
    expect(cues[1]!.end).toBeCloseTo(6.2, 8)
  })
  it('reads WebVTT inline word timestamps, cue settings and notes', () => {
    const text = 'WEBVTT\n\nNOTE\n00:00.000 --> 00:01.000\nignored\n\nQ1\n00:02.000 --> 00:06.000 align:start\n' +
      '<v Reader><c.green>Look</c><00:02.900> at<00:03.500> the<00:04.200> moon.</v>'
    const doc = importText(text)
    const marks = prepare(doc).sourceMarks!
    expect(doc.cues).toHaveLength(1)
    expect(doc.cues?.[0]?.text).toBe('Look at the moon.')
    expect(marks.map(m => m.start)).toEqual([2, 2.9, 3.5, 4.2])
    expect(marks.at(-1)!.end).toBe(6)
  })
  it('imports SBV and YT-style transcript lines with and without brackets', () => {
    const sbv = '0:00:03.125,0:00:05.867\nFirst line\n\n0:00:06.000,0:00:07.750\nSecond line'
    expect(parseCaptions(sbv).map(c => c.start)).toEqual([3.125, 6])
    expect(importText(sbv).format).toBe('SBV')
    const transcript = 'Transcript\n0:00\nRain on the roof.\n[0:03] Another drop.\n0:07 The end.'
    const cues = parseTranscript(transcript)
    expect(cues.map(c => c.text)).toEqual(['Rain on the roof.', 'Another drop.', 'The end.'])
    expect(cues[0]!.end).toBe(3)
    expect(importText(transcript).format).toBe('Transcript')
    expect(parseTranscript('4:30 A meeting on Thursday.')).toHaveLength(0)
  })
  it('recognizes authorized YouTube SBV captions without requesting media', async () => {
    const file = new File(['0:00:03.125,0:00:05.867\nFirst line.'], 'video.sbv')
    const doc = await importURL('https://youtube.com/watch?v=localTest', { subtitles: file })
    expect(doc.cues?.[0]?.start).toBe(3.125)
    expect(doc.format).toBe('YouTube')
    expect(doc.source).toBe(file)
    expect(doc.media).toBeUndefined()
  })
  it('supports podcast JSON with exact, line and start-only boundaries and avoids speaking the bylines', async () => {
    const file = new File([JSON.stringify({ version: '1.0.0', segments: [
      { startTime: 1.25, endTime: 1.8, speaker: 'Rae', body: 'Welcome.' },
      { startTime: 2.1, endTime: 3.65, speaker: 'Lee', body: 'Good morning.' },
      { startTime: 4.2, speaker: 'Lee', body: 'Shall we begin?' },
      { startTime: -2, endTime: 4, body: 'Ignore invalid timestamps' },
    ] })], 'shore.transcript.json')
    const doc = await importFile(file)
    expect(doc.chapters[0]?.paragraphs).toEqual(['Welcome.', 'Good morning. Shall we begin?'])
    expect(doc.cues?.map(c => c.timing)).toEqual(['word', 'caption', 'transcript'])
    expect(prepare(doc).sourceMarks?.[0]).toMatchObject({ start: 1.25, end: 1.8, confidence: 1 })
    expect(doc.cues?.[1]?.speaker).toBe('Lee')
    expect(doc.source).toBe(file)
  })
  it('skips backward and invalid cues and bounds interpolation', () => {
    expect(parseCaptions('00:05.000 --> 00:03.000\ninverted\n\n00:78.000 --> 01:09.000\nbad')).toEqual([])
    expect(interpolateWords('one two', 3, 2)).toEqual([])
    const words = interpolateWords('one two three four five', 3, 4.2)
    expect(words[0]!.start).toBe(3)
    expect(words.at(-1)!.end).toBe(4.2)
    expect(words.every((word, i) => !i || word.start === words[i - 1]!.end)).toBe(true)
    expect(stripCaptionTags('<b>Hello</b> &amp; &#x1f319;')).toBe('Hello & 🌙')
  })
  it('deduplicates adjacent rolling captions without dropping a repeated phrase after silence', () => {
    const text = '00:00.000 --> 00:01.000\nCome and see\n\n00:01.000 --> 00:02.000\nCome and see the sky\n\n00:05.000 --> 00:08.000\nCome and see'
    expect(parseCaptions(text).map(c => c.text)).toEqual(['Come and see', 'the sky', 'Come and see'])
  })
  it('round-trips timing through the parent tokenization layer', () => {
    const transcript = '0:03\nDr. Stone has 2.5 apples.\n0:06\nWait, who’s next?'
    const reading = prepare(importText(transcript))
    expect(reading.sourceMarks?.length).toBe(reading.tokens.length)
    expect(reading.sourceMarks?.[0]?.start).toBe(3)
    expect(reading.tokens.find(t => t.text === 'Wait,')?.audioStart).toBe(6)
  })
})

describe('external source boundaries', () => {
  it('rejects private URLs, access credentials and unsafe schemes', () => {
    for (const url of ['file:///test', 'javascript:alert(1)', 'https://user:pass@example.org/', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://10.1.2.3', 'https://192.168.0.1']) {
      expect(() => publicURL(url)).toThrow()
    }
    expect(publicURL('https://en.wikipedia.org/wiki/River#History').href).toBe('https://en.wikipedia.org/wiki/River')
  })
  it('requires user-supplied captions for a YouTube link', async () => {
    expect(isYouTubeURL('https://m.youtube.com/watch?v=example')).toBe(true)
    expect(isYouTubeURL('https://fakeyoutube.com/watch')).toBe(false)
    await expect(importURL('https://youtu.be/example')).rejects.toThrow(/Show transcript/)
    const result = await importURL('https://youtu.be/example', { transcript: '0:00 A sunrise\n0:03 A sunset.' })
    expect(result.cues).toHaveLength(2)
    expect(result.sourceURL).toBe('https://youtu.be/example')
  })
})

describe('PDF reading order, page margins and line joins', () => {
  const run = (text: string, x: number, y: number, width = 32): TextRun => ({ text, x, y, width, font: 12 })
  it('joins contiguous formatting fragments and respects visible spaces', () => {
    const lines = linesFromRuns([run('inter', 0, 12), run('tidal', 32, 12), run('pool', 70, 12), run('next', 0, 26)])
    expect(lines.map(line => line.text)).toEqual(['intertidal pool', 'next'])
  })
  it('reads across a pair of newspaper columns in visual reading order', () => {
    const rows = Array.from({ length: 7 }, (_, i) => 120 + i * 21)
    const lines = rows.flatMap((y, i) => [
      run('Left column sentence ' + i, 30, y, 256),
      run('Right column sentence ' + i, 312, y, 256),
    ])
    const result = readingOrder(linesFromRuns(lines, 600), 600, 800)
    expect(result.map(line => line.text)).toEqual([
      ...rows.map((_, i) => 'Left column sentence ' + i), ...rows.map((_, i) => 'Right column sentence ' + i),
    ])
    const rtl = lines.map(line => ({ ...line, rtl: true }))
    const spaced = rows.flatMap((y, i) => [lines[2 * i]!, run(' ', 286, y, 26), lines[2 * i + 1]!])
    expect(readingOrder(linesFromRuns(spaced, 600), 600, 800)).toEqual(result)
    expect(readingOrder(rtl, 600, 800)[0]?.text).toBe('Right column sentence 0')
    const sparse = lines.slice(0, 4)
    expect(readingOrder(sparse, 600, 800)).toBe(sparse)
  })
  it('keeps repeated body lines on short scanned pages', () => {
    const pages = [1, 2, 3].map(i => scanLines('The library opens.\nPage ' + i))
    const { chapters, pageStarts, removed } = pageChapters(pages, 'Library')
    expect(chapters[0]!.paragraphs).toEqual(Array(3).fill('The library opens.'))
    expect(removed).toBe(3)
    expect(pageStarts.map(p => p.paragraph)).toEqual([0, 1, 2])
  })
  it('removes matching margins and page numbers while preserving text and dehyphenating', () => {
    const pages = [1, 2, 3].map(i => ({
      height: 800, lines: [run('Journal', 20, 20), run('The north-', 20, 140), run('bound boat ' + i, 20, 154), run('Page ' + i, 20, 770)],
    }))
    const { chapters, removed } = pageChapters(pages, 'River')
    expect(removed).toBe(6)
    expect(chapters[0]?.paragraphs).toEqual(['The northbound boat 1', 'The northbound boat 2', 'The northbound boat 3'])
  })
})

describe('streaming recognition windows', () => {
  it('requires a complete local recognition pack with bounded hash-named parts', () => {
    const paths = ['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json',
      'onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx']
    const hash = 'a'.repeat(64)
    const files = Object.fromEntries(paths.map(name => [name, { bytes: 1, sha256: hash, parts: [hash + '-0.bin'] }]))
    const pack: Parameters<typeof checkPack>[0] = {
      model: 'whisper-base', version: 1, revision: 'f'.repeat(40), bytes: 7, partSize: 8 * 1024 * 1024, files,
    }
    expect(() => checkPack(pack)).not.toThrow()
    expect(() => checkPack({ ...pack, bytes: 6 })).toThrow(/incomplete/)
    files['tokenizer.json']!.parts[0] = 'https://unrequested.example/model.bin'
    expect(() => checkPack(pack)).toThrow(/incomplete/)
    files['tokenizer.json']!.parts[0] = hash + '-1.bin'
    expect(() => checkPack(pack)).toThrow(/incomplete/)
  })
  const speech = new Float32Array(8 * 16_000).fill(0.1)
  const loop: RecognizedWord[] = Array.from({ length: 24 }, () => ({ text: 'word', timestamp: [0.1, 0.1] }))
  it('retries implausible onsets once and restores absolute offsets in the window', async () => {
    let calls = 0
    let split = 0
    const result = await recognizeWindow(speech, async part => {
      calls++
      if (calls === 1) return loop
      if (calls === 2) split = part.length / 16000
      return [{ text: 'word', timestamp: [0.15, part.length / 16000] }]
    })
    expect(calls).toBe(3)
    expect(result.uncertain).toBe(false)
    expect(result.words[1]!.timestamp[0]).toBeCloseTo(split + 0.15)
    expect(result.words[1]!.timestamp[1]).toBeCloseTo(8)
  })
  it('accepts real repeated words and marks suspiciously incomplete speech', async () => {
    const words: RecognizedWord[] = Array.from({ length: 16 }, (_, i) => ({ text: 'again', timestamp: [i / 2, (i + 1) / 2] }))
    const normal = await recognizeWindow(speech, async () => words)
    expect(normal.uncertain).toBe(false)
    expect(normal.words).toEqual(words)
    const incomplete = await recognizeWindow(speech, async () => words.slice(0, 4))
    expect(incomplete.uncertain).toBe(true)
    expect(incomplete.words.every(word => word.uncertain)).toBe(true)
    const failed = await recognizeWindow(speech, async () => loop)
    expect(failed.uncertain).toBe(true)
    expect(failed.words).toHaveLength(1)
  })
  it('retains original timestamps and duration across 44.1 kHz chunk boundaries', async () => {
    async function* frames() {
      let at = 0
      for (let i = 0; i < 1400; i++) {
        const samples = new Float32Array(1051).fill(0.25)
        const buffer = {
          duration: samples.length / 44100, sampleRate: 44100, numberOfChannels: 1,
          getChannelData: () => samples,
        } as unknown as AudioBuffer
        yield { timestamp: at, buffer }
        at += buffer.duration
      }
    }
    let count = 0
    let length = 0
    for await (const window of windowedAudio(frames())) {
      expect(window.start).toBeCloseTo(length / 16000, 7)
      expect(window.samples.length).toBeLessThanOrEqual(28 * 16000)
      expect(audible(window.samples)).toBe(true)
      count++
      length += window.samples.length
    }
    expect(count).toBeGreaterThan(1)
    expect(length).toBe(Math.round(1051 * 1400 / 44100 * 16000))
    expect(audible(new Float32Array(16000))).toBe(false)
  })
})
