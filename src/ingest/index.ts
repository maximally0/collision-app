import type { FeedItem, ImportOptions } from './types'

export type { ImportedDocument, ImportOptions, Chapter, Cue, WordBoundary, FeedItem, PDFPreview } from './types'
export { importText } from './text'
export { importFile, ACCEPT, isMediaFile, isSubtitleFile } from './files'
export { isYouTubeURL } from './links'
export { parseCaptions, parseTranscript, interpolateWords } from './captions'

export async function importURL(url: string, options?: ImportOptions) {
  const { importURL } = await import('./network')
  return importURL(url, options)
}

export async function importEpisode(item: FeedItem, options?: ImportOptions) {
  const { importEpisode } = await import('./network')
  return importEpisode(item, options)
}

/** Load the PDF worker only if a user opens a PDF source pane. */
export async function openPDFPreview(source: Blob, signal?: AbortSignal) {
  const { preview } = await import('./pdf')
  return preview(source, signal)
}
