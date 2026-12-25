export interface Chapter {
  title: string
  paragraphs: string[]
}

/** All timings refer to the original media clock, in seconds. */
export interface WordBoundary {
  text: string
  start: number
  end: number
  /** Provenance grade, not an acoustic confidence probability. */
  confidence: number
}

export interface Cue extends WordBoundary {
  words?: WordBoundary[]
  speaker?: string
  timing: 'word' | 'recognition' | 'caption' | 'transcript'
}

export interface FeedItem {
  id: string
  title: string
  description: string
  author?: string
  date?: string
  url?: string
  mediaURL?: string
  transcriptURL?: string
}

export interface ImportedDocument {
  title: string
  author?: string
  /** BCP 47 language tag, or 'und' where insufficient signal is available. */
  language: string
  format: string
  chapters: Chapter[]
  sourceURL?: string
  source?: Blob
  media?: Blob
  cover?: Blob
  /** Original PDF page (1-based) and the first global paragraph on it (0-based). */
  pageStarts?: { page: number; paragraph: number }[]
  cues?: Cue[]
  feed?: FeedItem[]
  warnings?: string[]
}

export interface PDFPreview {
  pages: number
  render(page: number, canvas: HTMLCanvasElement, width?: number, signal?: AbortSignal): Promise<void>
  close(): Promise<void>
}

export interface ImportOptions {
  onProgress?: (label: string, fraction: number) => void
  signal?: AbortSignal
  /** Optional caption sidecar for audio/video or an authorized YouTube transcript. */
  subtitles?: File
  /** A pasted transcript can replace a sidecar when importing a YouTube link. */
  transcript?: string
  /** Explicitly permit loading the local Whisper assets. Media stays on the device. */
  allowModelDownload?: boolean
  /** Optional source language hint for speech recognition, e.g. 'es'. */
  language?: string
}

export type Draft = Omit<ImportedDocument, 'language'> & { language?: string }
