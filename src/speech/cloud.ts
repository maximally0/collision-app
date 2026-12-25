import { assemble, pcmBlob, resample } from './pcm'
import { pitchOf, type SpeechOptions } from './types'

export const fallbackCloudVoice = 'JBFqnCBsd6RMkjVDRZzb'
const base = 'https://api.elevenlabs.io/v1/text-to-speech/'

/** Preserve normalized spoken text ownership. Never align against the text
 * rewritten by the provider, which can have different character counts. */
export function cloudStarts(words: string[], characters: string[], times: number[], duration: number) {
  const message = 'ElevenLabs returned incomplete word alignment. Choose another voice.'
  if (!Array.isArray(characters) || !Array.isArray(times) || characters.length !== times.length ||
      characters.join('') !== words.join(' ')) throw new Error(message)
  const starts: number[] = []
  let at = 0, boundary = 0, word = 0
  for (let i = 0; i < characters.length; i++) {
    const t = times[i]
    if (!Number.isFinite(t) || t < 0 || t > duration || (i && t < times[i - 1])) throw new Error(message)
    if (at === boundary && word < words.length) {
      starts.push(t)
      boundary += words[word++].length + 1
    }
    at += characters[i].length
  }
  if (starts.length !== words.length) throw new Error(message)
  return starts
}

export async function renderCloud(words: string[], options: SpeechOptions) {
  const key = options.apiKey?.trim()
  if (!key) throw new Error('ElevenLabs needs your API key. Choose a local voice for offline listening.')
  const voice = options.cloudVoiceId?.trim() || fallbackCloudVoice
  if (!/^[\w-]{6,128}$/u.test(voice)) throw new Error('Check the ElevenLabs voice ID.')
  const step = 2 ** (pitchOf(options) / 12)
  const url = base + encodeURIComponent(voice) + '/with-timestamps?output_format=pcm_24000'
  options.onProgress?.('Generating narration with ElevenLabs')
  const response = await fetch(url, {
    method: 'POST', signal: options.signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    cache: 'no-store', headers: { 'content-type': 'application/json', 'xi-api-key': key },
    body: JSON.stringify({ text: words.join(' '), model_id: 'eleven_multilingual_v2' }),
  })
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('Check your ElevenLabs key, access and available credits.')
    if (response.status === 429) throw new Error('ElevenLabs rate limit reached. Try again later or choose a local voice.')
    throw new Error('ElevenLabs could not narrate this passage (HTTP ' + response.status + ').')
  }
  const { audio_base64: encoded, alignment } = await response.json()
  if (!alignment || typeof encoded !== 'string' || encoded.length > 24_000_000) {
    throw new Error('ElevenLabs did not return aligned narration.')
  }
  const binary = atob(encoded)
  if (!binary.length || binary.length % 2) throw new Error('ElevenLabs returned an invalid audio stream.')
  const pcm = new Float32Array(binary.length / 2)
  for (let i = 0; i < pcm.length; i++) {
    const val = binary.charCodeAt(2 * i) + binary.charCodeAt(2 * i + 1) * 256
    pcm[i] = (val > 32767 ? val - 65536 : val) / 32768
  }
  const starts = cloudStarts(words, alignment.characters, alignment.character_start_times_seconds, pcm.length / 24000)
  return assemble([pcmBlob(resample(pcm, step))], starts.map(t => t / step), 'elevenlabs')
}
