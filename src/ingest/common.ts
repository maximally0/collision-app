import { franc } from 'franc-min'
import type { Draft, ImportOptions, ImportedDocument, Chapter } from './types'

export const MiB = 1024 * 1024
export const TEXT_LIMIT = 12 * MiB
export const DOCUMENT_LIMIT = 150 * MiB
export const MEDIA_LIMIT = 512 * MiB
export const IMAGE_LIMIT = 40 * MiB
const MAX_PARAGRAPHS = 120_000
const MAX_CHAPTERS = 6_000

export function checkAbort(options: ImportOptions) {
  if (options.signal?.aborted) throw new DOMException('Import cancelled.', 'AbortError')
}

export function progress(options: ImportOptions, label: string, fraction: number) {
  checkAbort(options)
  options.onProgress?.(label, Math.max(0, Math.min(1, fraction)))
}

export function checkLength(length: number, limit: number) {
  if (length > limit) throw new Error('This source is too large. Split it into files of ' + Math.floor(limit / MiB) + ' MB or less.')
}

/** Check before splitting so a small file made of separators cannot allocate
 * millions of empty strings in the main thread. */
export function checkLines(text: string) {
  checkLength(text.length, TEXT_LIMIT)
  const limit = 400_000
  if (text.length < limit) return
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 10 || c === 12 || (c === 13 && text.charCodeAt(i + 1) !== 10) || c === 0x2028 || c === 0x2029) {
      if (++count >= limit) throw new Error('This document has too many lines. Split it into smaller parts.')
    }
  }
}

export function clean(value: string | null | undefined): string {
  // Preserve joiners and marks used in Arabic and Indic languages.
  return (value || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u00ad\u200b\ufeff]/g, '')
    .replace(/\s+/gu, ' ').trim().normalize('NFC')
}

export function shortTitle(value: string, limit = 88): string {
  const title = clean(value)
  if (title.length <= limit) return title
  const trimmed = title.slice(0, limit - 1).replace(/\s+\S*$/u, '')
  return (trimmed || title.slice(0, limit - 1)).replace(/[\ud800-\udbff]$/, '') + '…'
}

export function fileTitle(file: File): string {
  return shortTitle(file.name.replace(/\.[^.]*$/, '').replace(/_+/g, ' ')) || 'Untitled'
}

export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes.subarray(0, 8192).includes(0)) throw new Error('This looks like binary data. Try exporting readable UTF-8 text.')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Many earlier Word and Windows text exports are still in CP1252.
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

export async function readText(file: Blob): Promise<string> {
  checkLength(file.size, TEXT_LIMIT)
  return decode(new Uint8Array(await file.arrayBuffer()))
}

const languageCodes: Record<string, string> = {
  eng: 'en', spa: 'es', fra: 'fr', por: 'pt', deu: 'de', ita: 'it', zho: 'zh', cmn: 'zh', jpn: 'ja', kor: 'ko',
  rus: 'ru', ukr: 'uk', pol: 'pl', nld: 'nl', tur: 'tr', arb: 'ar', ara: 'ar', hin: 'hi', ben: 'bn', ind: 'id',
  pes: 'fa', fas: 'fa', vie: 'vi', swe: 'sv', dan: 'da', fin: 'fi', ces: 'cs', ron: 'ro', tha: 'th', heb: 'he',
  hun: 'hu', ell: 'el', cat: 'ca', tam: 'ta', tel: 'te', mar: 'mr', urd: 'ur', pan: 'pa', guj: 'gu', mal: 'ml',
  kan: 'kn', tgl: 'tl', zlm: 'ms', lit: 'lt', bel: 'be', bul: 'bg', azj: 'az', hrv: 'hr', slk: 'sk',
  nob: 'nb', hye: 'hy', mya: 'my', nep: 'ne', sin: 'si', yor: 'yo', amh: 'am', sun: 'su', jav: 'jv',
}

export function detectLanguage(text: string, hint?: string): string {
  if (hint) {
    try {
      const valid = Intl.getCanonicalLocales(hint.trim().replaceAll('_', '-'))[0]
      if (valid && valid !== 'und') return valid
    } catch { /* Invalid document metadata. Infer from the text instead. */ }
  }
  if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(text)) return 'ja'
  if (/\p{Script=Hangul}/u.test(text)) return 'ko'
  if (/\p{Script=Han}{2}/u.test(text)) return 'zh'
  if (text.length < 35) return 'und'
  const code = franc(text, { minLength: 35 })
  return languageCodes[code] || code || 'und'
}

export function finish(draft: Draft): ImportedDocument {
  if (draft.chapters.length > MAX_CHAPTERS) throw new Error('This source has too many sections. Import it in smaller parts.')
  const chapters: Chapter[] = []
  let total = 0
  let count = 0
  let sample = ''
  for (const chapter of draft.chapters) {
    const paragraphs: string[] = []
    for (const value of chapter.paragraphs) {
      const paragraph = clean(value)
      if (!paragraph) continue
      total += paragraph.length
      checkLength(total, TEXT_LIMIT)
      if (++count > MAX_PARAGRAPHS) throw new Error('Too many paragraphs. Split this document into smaller parts.')
      if (sample.length < 4096) sample += ' ' + paragraph.slice(0, 4096 - sample.length)
      paragraphs.push(paragraph)
    }
    if (paragraphs.length) {
      const title = shortTitle(chapter.title, 180) || 'Section ' + (chapters.length + 1)
      chapters.push({ title, paragraphs })
    }
  }
  if (!chapters.length) throw new Error('No readable text was found. Try a sharper scan or paste the text instead.')
  return {
    ...draft,
    title: shortTitle(draft.title, 220) || shortTitle(chapters[0]!.paragraphs[0]!),
    author: clean(draft.author).slice(0, 240) || undefined,
    language: detectLanguage(sample.trim(), draft.language),
    chapters,
  }
}

/** Collect headings and body blocks without losing isolated headings. */
export class Sections {
  readonly chapters: Chapter[] = []
  private current: Chapter
  private heading = false

  constructor(title: string) {
    this.current = { title, paragraphs: [] }
  }
  add(value: string, heading = false) {
    const text = clean(value)
    if (!text) return
    if (heading) {
      if (this.current.paragraphs.length) this.chapters.push(this.current)
      else if (this.heading && this.current.title !== text) {
        // A section label plus a subtitle often appear on consecutive lines.
        this.current.title = shortTitle(this.current.title + ' · ' + text, 180)
        return
      }
      this.current = { title: text, paragraphs: [] }
      this.heading = true
    } else {
      this.current.paragraphs.push(text)
    }
  }
  done(): Chapter[] {
    if (!this.current.paragraphs.length && this.heading) this.current.paragraphs.push(this.current.title)
    if (this.current.paragraphs.length) this.chapters.push(this.current)
    return this.chapters
  }
}
