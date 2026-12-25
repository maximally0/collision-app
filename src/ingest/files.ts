import {
  checkAbort, checkLength, DOCUMENT_LIMIT, fileTitle, IMAGE_LIMIT, MEDIA_LIMIT, progress, readText, TEXT_LIMIT,
} from './common'
import { parseCaptions, parseTranscript, timedDocument } from './captions'
import { importText } from './text'
import type { ImportOptions, ImportedDocument } from './types'

const documents = ['pdf', 'epub', 'docx', 'pptx']
const textFormats = ['txt', 'text', 'md', 'markdown', 'html', 'htm', 'xhtml', 'rss', 'xml', 'atom']
const images = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']
const captions = ['srt', 'vtt', 'sbv']
const recordings = ['wav', 'wave', 'mp3', 'm4a', 'm4b', 'flac', 'ogg', 'oga', 'opus', 'aac', 'mp4', 'webm', 'mov', 'm4v', 'mkv']

export const ACCEPT = [...documents, ...textFormats, ...images, ...captions, 'transcript.json', ...recordings].map(ext => '.' + ext).join(',')

function extension(file: File) {
  return /\.([a-z\d]{1,12})$/i.exec(file.name)?.[1]?.toLowerCase() || ''
}

export function isSubtitleFile(file: File) {
  return captions.includes(extension(file)) || /\.transcript\.json$/i.test(file.name) || /^(?:text\/vtt|application\/x-subrip)$/.test(file.type)
}

export function isMediaFile(file: File) {
  return recordings.includes(extension(file)) || /^(?:video|audio)\//.test(file.type)
}

function imageSignature(bytes: Uint8Array) {
  const first = new TextDecoder('latin1').decode(bytes.subarray(0, 32))
  return (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    || (bytes[0] === 0x89 && first.slice(1, 8) === 'PNG\r\n\x1a\n') || first.startsWith('GIF8') || first.startsWith('BM')
    || (first.startsWith('RIFF') && first.slice(8, 12) === 'WEBP') || /^....ftyp(?:avif|avis)/.test(first)
}

export async function importFile(file: File, options: ImportOptions = {}): Promise<ImportedDocument> {
  checkAbort(options)
  if (!file.size) throw new Error('This file is empty. Select a file containing readable text or speech.')
  const suffix = extension(file)
  const header = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
  const raw = new TextDecoder('latin1').decode(header)
  const title = fileTitle(file)
  let result: ImportedDocument
  if (raw.includes('%PDF-') || suffix === 'pdf' || file.type === 'application/pdf') {
    checkLength(file.size, DOCUMENT_LIMIT)
    if (!raw.includes('%PDF-')) throw new Error('This is not a valid PDF. Try exporting it again.')
    const { importPDF } = await import('./pdf')
    result = await importPDF(file, options)
  } else if (documents.includes(suffix)) {
    checkLength(file.size, DOCUMENT_LIMIT)
    if (!raw.startsWith('PK\x03\x04')) throw new Error('Choose an unencrypted EPUB, DOCX or PPTX export.')
    const { importArchive } = await import('./archive')
    result = await importArchive(file, suffix, options)
  } else if (images.includes(suffix) || file.type.startsWith('image/') || imageSignature(header)) {
    checkLength(file.size, IMAGE_LIMIT)
    if (!imageSignature(header)) throw new Error('Only raster images are supported. Try a PNG or JPEG export.')
    const { importImage } = await import('./ocr')
    result = await importImage(file, options)
  } else if (isMediaFile(file)) {
    checkLength(file.size, MEDIA_LIMIT)
    if (/mpegurl|x-scpls|dash\+xml/i.test(file.type) ||
        /^(?:ï»¿)?\s*(?:#EXTM3U|\[playlist\]|<\?xml|<(?:mpd|asx|smil|html)\b)/i.test(raw)) {
      throw new Error('Playlists can contain remote streams. Choose a local audio or video file instead.')
    }
    const { importMedia } = await import('./media')
    result = await importMedia(file, options)
  } else {
    checkLength(file.size, TEXT_LIMIT)
    const text = await readText(file)
    checkAbort(options)
    if (isSubtitleFile(file)) {
      const cues = parseCaptions(text)
      result = timedDocument(cues.length ? cues : parseTranscript(text), title, suffix.toUpperCase() || 'VTT', file)
    } else if (['rss', 'atom', 'xml'].includes(suffix) || /<(?:rss|feed)\b/i.test(text.slice(0, 1024))) {
      const { importFeed } = await import('./feed')
      result = importFeed(text, title, file)
    } else if (['html', 'htm', 'xhtml'].includes(suffix) || file.type === 'text/html' || /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(text)) {
      const { importHTML } = await import('./markup')
      result = importHTML(text, title, 'HTML', file)
    } else if (suffix === 'md' || suffix === 'markdown' || file.type === 'text/markdown') {
      const { importMarkdown } = await import('./markup')
      result = await importMarkdown(text, title, file)
    } else if (textFormats.includes(suffix) || file.type.startsWith('text/') || !suffix) {
      const parsed = importText(text)
      result = { ...parsed, title: parsed.author ? parsed.title : title, source: file, format: parsed.format === 'Text' ? 'TXT' : parsed.format }
      if (result.chapters.length === 1 && result.chapters[0]!.title === parsed.title) result.chapters[0]!.title = result.title
    } else {
      throw new Error('Unsupported file type. Try a PDF, EPUB, DOCX, PPTX, image, article, recording, or text export.')
    }
  }
  progress(options, 'Ready to read', 1)
  return result
}
