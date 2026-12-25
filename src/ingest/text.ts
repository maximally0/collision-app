import { Sections, checkLength, clean, finish, shortTitle, TEXT_LIMIT } from './common'
import { parseCaptions, parseTranscript, timedDocument } from './captions'
import type { ImportedDocument, Chapter } from './types'

const chapterHeading = /^(?:(?:chapter|ch\.?|part|book|volume|section|lesson|module|unit|act|canto|chapitre|capítulo|capitolo|kapitel|глава|bab|अध्याय|الفصل)\s+[\p{N}ivxlcdm]+(?=$|[\s.:—–-])|chapter\s+(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|(?:introduction|foreword|preface|prologue|epilogue|afterword|acknowledg(?:e)?ments|references|bibliography|appendix|conclusion|summary)\s*[.:\d]*$|第[\p{N}一二三四五六七八九十百千]{1,8}[章部節卷])/iu

export function isHeading(text: string) {
  if (text.length > 140 || !chapterHeading.test(text)) return false
  // Keep prose in the spoken paragraph. In particular, an inline reference
  // or two numbered labels followed by an explanation can begin a full line.
  if (/^(?:book|part|section)\s+[\p{N}ivxlcdm]+\b.{0,75}\b(?:book|chapter|part|section)\s+[\p{N}ivxlcdm]+\b/iu.test(text)) return false
  if (/^(?:book|chapter|part|section|lesson)\s+(?:[\p{N}ivxlcdm]+|one|two|three)\s+(?:of|is|in|was|has|contains|shows|describes|explains|covers|introduces)\b/iu.test(text)) return false
  return true
}

function readGutenberg(text: string) {
  const marker = /^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK\b[^\r\n]{0,500}\*{3}\s*$/im.exec(text)
  if (!marker) return { text }
  const header = text.slice(0, marker.index)
  const raw = text.slice(marker.index + marker[0].length)
  const end = /^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK\b/im.exec(raw)
  return {
    title: /^Title:\s*(.+)$/im.exec(header)?.[1]?.trim(),
    author: /^Author:\s*(.+)$/im.exec(header)?.[1]?.trim(),
    text: end ? raw.slice(0, end.index) : raw,
  }
}

function separateHeader(text: string) {
  const multiline = text.split('\n')
  const headed = isHeading(clean(multiline[0]))
  return (headed && multiline.length > 1) ? [multiline[0]!, multiline.slice(1).join(' ')] : [text]
}

export function textChapters(input: string, title: string): Chapter[] {
  const text = input.replace(/\r\n?|\u2028/g, '\n').replace(/[\f\u2029]/g, '\n\n').trim()
  const blocks = text.split(/\n[^\S\n]*\n+/)
  const split = blocks.length > 1 ? blocks.flatMap(separateHeader) : text.split('\n')
  const sections = new Sections(title)
  // A run of chapter headings at the front of a book is typically a repeated
  // table of contents. Suppress it only if the same headings recur below.
  const headings = new Map<string, number>()
  const key = (line: string) => chapterHeading.exec(line)?.[0]?.toLowerCase() || ''
  const start = split.findIndex(paragraph => /^(?:table of )?contents[.:]?$/i.test(clean(paragraph)))
  let skip = start
  if (start >= 0 && start < 40) {
    for (let i = start + 1; i < split.length; i++) {
      const line = clean(split[i])
      if (isHeading(line)) headings.set(key(line), (headings.get(key(line)) ?? 0) + 1)
    }
    let repeated = 0
    const seen = new Set<string>()
    for (let i = start + 1; i < split.length; i++) {
      const line = clean(split[i])
      if (line.length > 160) break
      if (seen.has(key(line))) break
      if ((headings.get(key(line)) || 0) > 1) {
        seen.add(key(line))
        skip = i + 1
        repeated++
      } else if (repeated > 2 && i - skip > 1) break
    }
    if (repeated < 3) skip = start
  }

  for (let index = 0; index < split.length; index++) {
    if (index >= start && index < skip) continue
    const value = clean(split[index])
    if (!value || /^[-_*·•]{3,}$/u.test(value)) continue
    const md = /^#{1,3}\s+(.+)$/.exec(value)
    if (md) sections.add(md[1]!, true)
    else sections.add(value, isHeading(value))
  }
  return sections.done()
}

export function importText(input: string, title = ''): ImportedDocument {
  checkLength(input.length, TEXT_LIMIT)
  const text = input.replace(/^\ufeff/, '').trim()
  if (!text) throw new Error('Paste a passage or transcript to begin.')
  const sbv = /(?:^|\n)\s*(?:\d{1,3}:)?\d{1,2}:\d{2}\.\d{1,3},(?:\d{1,3}:)?\d{1,2}:\d{2}\.\d{1,3}(\s|$)/.test(text)
  if (text.includes('-->') || sbv) {
    const cues = parseCaptions(text)
    if (cues.length) return timedDocument(cues, title, sbv ? 'SBV' : text.startsWith('WEBVTT') ? 'VTT' : 'SRT', new Blob([input], { type: 'text/plain' }))
  } else if (/(?:^|\n)[ \t]*\[?(?:\d{1,3}:)?\d{1,2}:\d{2}\]?(?:[ \t\r\n]|$)/.test(text)) {
    const cues = parseTranscript(text)
    if (cues.length > 1) return timedDocument(cues, title, 'Transcript', new Blob([input], { type: 'text/plain' }))
  }
  const book = readGutenberg(text)
  const proposed = shortTitle(book.text.trim().split('\n', 1)[0]!.replace(/^#+\s+/, ''), 68)
  const name = clean(title) || book.title || proposed || 'Untitled'
  return finish({
    title: name, author: book.author, format: 'Text',
    chapters: textChapters(book.text, name),
    source: new Blob([input], { type: 'text/plain;charset=utf-8' }),
  })
}
