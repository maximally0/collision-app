/**
 * Regenerate Collision's bundled demo from the same front end, decoder and
 * aligner used by the browser. The samples are committed for instant playback.
 *
 * npm run assets
 * npx tsx scripts/generate-narration.ts [--benchmark]
 * Requires FFmpeg with FLAC support. Benchmark mode writes to .cache only.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { cpus } from 'node:os'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { createEspeak } from '@spelling-creator/spellophone/node'
import * as ort from 'onnxruntime-node'
import { prepare } from '../src/core/document'
import { sample } from '../src/content/sample'
import { dictionaryId, previewTexts, voiceModel, voices, defaultVoice } from '../src/speech/voices'
import { renderInstant, renderKokoro, type KokoroContext } from '../src/speech/render'
import { spokenWords, type Narration } from '../src/speech/types'
import { RATE } from '../src/speech/pcm'
import assets from '../src/speech/assets.json'

const heldOut = process.argv.includes('--holdout')
const benchmark = process.argv.includes('--benchmark') || heldOut
const output = heldOut ? '.cache/speech/holdout' : benchmark ? '.cache/speech/benchmark' : 'public/narration'
await mkdir(output, { recursive: true })
const engine = await createEspeak()
const items: { file: string; voice: string; words: string[]; samples: number; starts: (number | null)[] }[] = []
const existing: typeof items = !benchmark && process.argv.includes('--resume')
  ? JSON.parse(await readFile('src/speech/bundled.json', 'utf8')) : []
const results: Record<string, unknown>[] = []
const lessons = heldOut ? [
  'In the middle of the room stood a wooden table covered with books.',
  'What kind of tree would you plant beside a garden wall?',
  'Our neighbors invited us to stay for lunch and watch the boats go by.',
  'He set the letter on his desk, then reached for a clean sheet of paper.',
  'My aunt found a green bottle in the sand near the edge of the lake.',
  'When the bell rang, we closed our notebooks and went outside for a walk.',
  'The first snow of winter fell quietly over the roofs of the village.',
  'A curious child followed the path until she reached the old stone bridge.',
  'If the weather stays clear, the next flight will arrive just after dark.',
  'Before you leave, make sure the back door is shut and the windows are closed.',
] : [
  'The old train left the station just before the sun came up.',
  'While the children waited near the door, a small dog raced across the street.',
  'Tomorrow morning we will carry the boxes to the library and place them on the floor.',
  'An early summer storm swept through the valley and brought fresh water to the river.',
  'A reader can move between the written page and the spoken word without losing a single line.',
  'Every seven seconds its beam slipped through the window of the evening ferry and lit up the book on my knees.',
  'It was a bright and beautiful morning, and the entire city seemed to be awake.',
  'Can you tell me what time the next bus is likely to arrive?',
  'Somewhere beyond the last blue hill, a lighthouse was keeping time.',
  'Even a little practice can make it easier to follow the rhythm of a long sentence.',
]

async function asset(id: string) {
  const { bytes, sha } = assets.assets[id as keyof typeof assets.assets]
  const size = assets.partSize
  const parts: Buffer[] = []
  for (let i = 0; i * size < bytes; i++) {
    parts.push(await readFile('public/speech/' + sha.slice(0, 20) + '-' + i + '.bin'))
  }
  return Buffer.concat(parts)
}

const selected = voices.filter(v => v.provider === 'Kokoro' && (!benchmark || v.id === 'af_heart' || v.id === 'af_msa'))
async function writeManifest() {
  await writeFile('src/speech/bundled.json', '[\n' + items.map(item => '  ' + JSON.stringify(item)).join(',\n') + '\n]\n')
}

function flac(wav: Buffer, path: string) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', 'pipe:0', '-compression_level', '8',
    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', path], { input: wav })
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', path, '-f', 's16le', 'pipe:1'], { maxBuffer: 20_000_000 })
  if (!raw.equals(wav.subarray(44))) throw new Error('FLAC verification failed on ' + path)
}

function record(file: string, voice: string, words: string[], result: Narration, generated: number) {
  console.log(file, words.length + ' words', result.duration.toFixed(2) + 's', Math.round(generated) + 'ms')
  items.push({
    file, voice, words, samples: Math.round(result.duration * RATE),
    starts: result.marks.map(m => m.confidence ? Math.round(m.start * RATE) : null),
  })
}

for (const model of ['small', 'full']) {
  const bytes = await asset(model)
  const loading = performance.now()
  const session = await ort.InferenceSession.create(bytes, { intraOpNumThreads: 2, graphOptimizationLevel: 'basic' })
  const loadMs = Math.round(performance.now() - loading)
  for (const voice of selected.filter(v => voiceModel(v) === model)) {
    const styles = new Float32Array(new Uint8Array(await asset(voice.id)).buffer)
    const dict = dictionaryId(voice)
    const lexicon = dict ? JSON.parse((await asset(dict)).toString('utf8')) : undefined
    const render = async (name: string, words: string[]) => {
      const file = name + (benchmark ? '.wav' : '.flac')
      const path = join(output, file)
      const prior = existing.find(item => item.file === file && item.voice === voice.id &&
        JSON.stringify(item.words) === JSON.stringify(words))
      if (prior && (await readFile(path).catch(() => null))?.subarray(0, 4).toString() === 'fLaC') {
        items.push(prior)
        return
      }
      const before = performance.now()
      const result = await renderKokoro(words, voice, 0, {
        engine, lexicon, styles, ort: ort as unknown as KokoroContext['ort'],
        session: session as unknown as KokoroContext['session'],
      })
      const generated = performance.now() - before
      const wav = Buffer.from(await result.blob.arrayBuffer())
      if (benchmark) {
        await writeFile(path, wav)
        results.push({
          model, file, voice: voice.id, loadMs,
          words: words.length, generateMs: Math.round(generated), seconds: result.duration,
          rtf: Number((generated / (1000 * result.duration)).toFixed(4)),
        })
      } else {
        flac(wav, path)
      }
      record(file, voice.id, words, result, generated)
    }

    if (benchmark) {
      for (const [i, text] of lessons.entries()) await render(model + '-' + i, text.split(' '))
      continue
    }
    await render('preview-' + voice.id, previewTexts[voice.language.split('-')[0]].split(' '))
    if (voice.id === defaultVoice || /^(am_michael|bf_emma|af_heart)$/.test(voice.id)) {
      const reading = prepare(sample)
      const count = voice.id === defaultVoice ? reading.chunks.length : 1
      for (const [i, { start, end }] of reading.chunks.slice(0, count).entries()) {
        await render('north-point-' + voice.id + '-' + i, spokenWords(reading.tokens.slice(start, end)))
      }
    }
    if (voice.id === defaultVoice) {
      for (const id of [11, 35, 289, 1661]) {
        const book = JSON.parse(await readFile('public/books/' + id + '.json', 'utf8'))
        const reading = prepare(book)
        for (const [i, { start, end }] of reading.chunks.slice(0, 2).entries()) {
          await render('reading-' + id + '-' + i, spokenWords(reading.tokens.slice(start, end)))
        }
      }
    }
    if (!benchmark && !existing.length) await writeManifest()
  }
  if (!benchmark) await writeManifest()
  await session.release()
}
if (!benchmark) {
  for (const voice of voices.filter(v => v.provider === 'eSpeak NG')) {
    const words = previewTexts[voice.language.split('-')[0]].split(' ')
    const file = 'preview-' + voice.id + '.flac'
    const before = performance.now()
    const clip = renderInstant(words, voice, 0, engine)
    const elapsed = performance.now() - before
    flac(Buffer.from(await clip.blob.arrayBuffer()), join(output, file))
    record(file, voice.id, words, clip, elapsed)
  }
  await writeManifest()
}
engine.dispose()
if (benchmark) {
  await writeFile(join(output, 'native.json'), JSON.stringify({
    cpu: cpus()[0]?.model, threads: 2, node: process.version,
    ort: ort.env.versions, results, items,
  }, null, 2))
}
