import type { Mark, Token } from '../core/document'

export type SpeechWord = Pick<Token, 'text' | 'spoken'>
export type Progress = (message: string) => void
export interface SpeechOptions {
  voice: string
  /** Isolate cached clips by document so deleting a book erases all versions. */
  documentId?: string
  /** Transposition in semitones, independent of playbackRate. */
  pitch?: number
  onProgress?: Progress
  signal?: AbortSignal
  /** Explicit opt-in. Only used by the ElevenLabs provider. Never persisted. */
  apiKey?: string
  cloudVoiceId?: string
  /** Prefer WebGPU for Mia when available. Defaults to CPU. */
  gpu?: boolean
}

export interface Narration {
  blob: Blob
  /** Seconds, including any leading or trailing pauses in the clip. */
  duration: number
  /** Exactly one local interval per supplied display token, in seconds. */
  marks: Mark[]
  source: 'kokoro' | 'espeak' | 'elevenlabs'
  cache: 'generated' | 'bundled' | 'saved'
  /** Selected execution path. Absent for clips recovered from a cache. */
  backend?: 'wasm' | 'webgpu'
}

export interface LocalRequest {
  id: number
  voice: string
  words: string[]
  pitch: number
  gpu: boolean
}

export type WorkerRequest = LocalRequest | { cancel: number }
export type WorkerMessage =
  | { id: number; status: string }
  | { id: number; result: Narration }
  | { id: number; error: string }

export function pitchOf(options: Partial<SpeechOptions>): number {
  const n = options.pitch ?? 0
  return Number.isFinite(n) ? Math.max(-4, Math.min(4, n)) : 0
}

export function spokenWords(words: readonly SpeechWord[]) {
  return words.map(({ spoken, text }) => (spoken || text).normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ').replace(/\s+/gu, ' ').trim())
}
