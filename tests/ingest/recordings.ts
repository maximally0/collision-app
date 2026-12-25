/**
 * Optional multilingual test inputs are generated with Collision's offline
 * narrator. Run after npm run assets, then python tests/ingest/fixtures.py.
 * Keep human-recorded and held-out samples separate from these round trips.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createEspeak } from '@spelling-creator/spellophone/node'
import * as ort from 'onnxruntime-node'
import { dictionaryId, voiceModel, voices } from '../../src/speech/voices'
import { renderKokoro, type KokoroContext } from '../../src/speech/render'
import manifest from '../../src/speech/assets.json'

const samples = [
  { name: 'english', id: 'af_heart', text: 'The morning sun filled the quiet library with light. A young reader opened a book and began to read.' },
  { name: 'spanish', id: 'ef_dora', text: 'Cada mañana, los niños van a la biblioteca para leer libros y aprender cosas nuevas sobre el mundo.' },
  { name: 'french', id: 'ff_siwis', text: 'Le matin, je vais à la bibliothèque pour lire un nouveau livre et regarder la lumière du soleil.' },
]
async function asset(id: string) {
  const { bytes, sha } = manifest.assets[id as keyof typeof manifest.assets]
  const parts: Buffer[] = []
  for (let i = 0; i * manifest.partSize < bytes; i++) {
    parts.push(await readFile('public/speech/' + sha.slice(0, 20) + '-' + i + '.bin'))
  }
  const data = Buffer.concat(parts)
  if (data.length !== bytes) throw new Error('Incomplete speech assets. Run npm run assets again.')
  return data
}

const engine = await createEspeak()
const folder = '.cache/ingest/'
await mkdir(folder, { recursive: true })
for (const model of ['small', 'full']) {
  const parts = samples.map(s => ({ ...s, voice: voices.find(v => v.id === s.id)! }))
    .filter(s => voiceModel(s.voice) === model)
  if (parts.length === 0) continue
  console.log('Loading', model)
  const bytes = await asset(model)
  const session = await ort.InferenceSession.create(bytes, { intraOpNumThreads: 2, graphOptimizationLevel: 'basic' })
  try {
    for (const { name, text, voice } of parts) {
      console.log('Preparing', voice.id)
      const dictionary = dictionaryId(voice)
      const result = await renderKokoro(text.split(' '), voice, 0, {
        engine, styles: new Float32Array(new Uint8Array(await asset(voice.id)).buffer),
        lexicon: dictionary ? JSON.parse((await asset(dictionary)).toString('utf8')) : undefined,
        session: session as unknown as KokoroContext['session'], ort: ort as unknown as KokoroContext['ort'],
      })
      const data = Buffer.from(await result.blob.arrayBuffer())
      await writeFile(folder + name + '.wav', data)
      if (name === 'english') {
        try { await writeFile(folder + 'speech.wav', data, { flag: 'wx' }) }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
      }
      console.log(name, result.duration.toFixed(3), 'seconds', text)
    }
  } finally { await session.release() }
}
