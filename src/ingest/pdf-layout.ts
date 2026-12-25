import { clean, Sections } from './common'
import { isHeading } from './text'

export interface TextRun {
  text: string
  x: number
  y: number
  width: number
  font: number
  eol?: boolean
  rtl?: boolean
}

export interface PageText {
  lines: TextRun[]
  height: number
  heading?: string
  scanned?: boolean
}

/** PDF producers split runs at font changes even midway through a word. */
export function linesFromRuns(items: TextRun[], pageWidth = 0): TextRun[] {
  const lines: TextRun[] = []
  let line: TextRun | undefined
  let end = 0
  function flush() {
    if (line) {
      line.text = clean(line.text)
      if (line.text) lines.push(line)
    }
    line = undefined
  }
  for (const item of items) {
    const font = Math.max(1, item.font || 12)
    if (line && Math.abs(item.y - line.y) > Math.max(line.font, font) * 0.55) flush()
    // PDF.js may synthesize a literal space spanning the entire gutter.
    // Keep the previous text edge for the next gap measurement.
    if (line && !item.text.trim() && item.width > line.font * 1.6) {
      if (item.eol) flush()
      continue
    }
    const gap = item.rtl ? end - item.x - item.width : item.x - end
    // Many periodicals have a narrow gutter and draw both columns in one row.
    const gutter = pageWidth && line && !item.rtl && item.x >= pageWidth * 0.45
      && line.x < pageWidth * 0.33 && end < pageWidth * 0.6
    if (line && gap > font * (gutter ? 1.6 : 4) && item.text.trim()) flush()
    if (!line && item.text.trim()) line = { ...item, font }
    else if (line) {
      const separator = gap > font * 0.16 && !/\s$/.test(line.text) && !/^\s/.test(item.text) ? ' ' : ''
      line.text += separator + item.text
      line.font = Math.max(line.font, font)
      line.width = Math.max(line.width, item.x + item.width - line.x)
    }
    end = item.rtl ? item.x : item.x + item.width
    if (item.eol) flush()
  }
  flush()
  return lines
}

/**
 * Some PDFs paint across both columns in alternating rows. Reorder only pages
 * with a consistent gutter between vertically overlapping blocks of prose.
 * Spanning headings separate regions. Sparse layouts keep publisher order.
 */
export function readingOrder(lines: TextRun[], width: number, height: number) {
  if (lines.length < 8 || lines.length > 2500 || width <= 0 || height <= 0) return lines
  const prose = lines.filter(item => item.y > height * 0.08 && item.y < height * 0.92 &&
    item.width >= width * 0.16 && item.text.replace(/[^\p{L}]/gu, '').length >= 12)
  if (prose.length < 8 || prose.length < lines.length * 0.45) return lines
  const gutter = width * 0.008
  let cut = 0
  let best = 0
  for (const position of [0.5, 0.48, 0.52, 0.46, 0.54, 0.44, 0.56, 0.42, 0.58]) {
    const middle = width * position
    const left = prose.filter(item => item.x + item.width <= middle - gutter)
    const right = prose.filter(item => item.x >= middle + gutter)
    const score = left.length + right.length
    if (score <= best || score < prose.length * 0.85 || Math.min(left.length, right.length) < 4) continue
    const a = left.map(item => item.y)
    const b = right.map(item => item.y)
    const overlap = Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b))
    if (overlap < height * 0.1) continue
    best = score
    cut = middle
  }
  if (!cut) return lines
  const rtl = prose.filter(item => item.rtl).length > prose.length / 2
  const ordered: TextRun[] = []
  let region: TextRun[] = []
  function append() {
    const left = region.filter(item => item.x < cut)
    const right = region.filter(item => item.x >= cut)
    if (Math.min(left.length, right.length) < 2) ordered.push(...region)
    else if (rtl) ordered.push(...right, ...left)
    else ordered.push(...left, ...right)
    region = []
  }
  for (const item of [...lines].sort((a, b) => a.y - b.y)) {
    if (item.x < cut && item.x + item.width > cut) {
      append()
      ordered.push(item)
    } else region.push(item)
  }
  append()
  return ordered
}

export function scanLines(text: string): PageText {
  const lines: TextRun[] = []
  let y = 0
  for (const raw of text.trim().split(/\r?\n/)) {
    const value = clean(raw)
    y += value ? 14 : 8
    if (value) lines.push({ text: value, y, x: 0, width: 0, font: 12 })
  }
  return { lines, height: y + 14, scanned: true }
}

function marginKey(item: TextRun, page: PageText, index: number) {
  // PDF drawing order is independent of screen position. A page footer
  // can precede every main-body paragraph in the text-content stream.
  if (page.scanned && page.lines.length <= 4 && !pageNumber.test(item.text)) return ''
  const top = page.scanned ? index < 2 : item.y <= page.height * 0.115
  const bottom = page.scanned ? index >= page.lines.length - 2 : item.y >= page.height * 0.885
  if ((!top && !bottom) || item.text.length > 125) return ''
  const normalized = item.text.toLowerCase().replace(/^(?:page\s*)?\d+\s*[·|–—-]\s*|\s*[·|–—-]\s*(?:page\s*)?\d+$/g, '')
  return (top ? 'head:' : 'foot:') + normalized
}

const pageNumber = /^[—–-]?\s*(?:page\s*)?\d{1,5}(?:\s*(?:of|\/)\s*\d{1,5})?\s*[—–-]?$/i

export function pageChapters(pages: PageText[], title: string) {
  const recurring = new Map<string, number>()
  const fonts: number[] = []
  for (const page of pages) {
    const keys = new Set<string>()
    page.lines.forEach((line, i) => {
      const key = marginKey(line, page, i)
      if (key) keys.add(key)
      if (fonts.length < 3000 && line.text.length > 24 && line.font > 0) fonts.push(line.font)
    })
    keys.forEach(key => recurring.set(key, (recurring.get(key) || 0) + 1))
  }
  const normal = fonts.sort((a, b) => a - b)[Math.floor(fonts.length / 2)] || 12
  const sections = new Sections(title)
  const pageStarts: { page: number; paragraph: number }[] = []
  let removed = 0
  let paragraphIndex = 0
  for (const [pageIndex, page] of pages.entries()) {
    const before = paragraphIndex
    let paragraph = ''
    let previous: TextRun | undefined
    let announced = false
    function flush() {
      if (paragraph) {
        sections.add(paragraph)
        paragraphIndex++
      }
      paragraph = ''
    }
    for (const [index, item] of page.lines.entries()) {
      const key = marginKey(item, page, index)
      if (key && (pageNumber.test(item.text) || (recurring.get(key) || 0) >= Math.max(3, Math.ceil(pages.length * 0.45)))) {
        removed++
        continue
      }
      if (page.heading && !announced) {
        announced = true
        sections.add(page.heading, true)
        if (item.text.toLowerCase() === page.heading.toLowerCase()) continue
      }
      const heading = isHeading(item.text) || (item.font >= normal * 1.35 && item.text.length < 135 && !page.scanned)
      if (heading) {
        flush()
        sections.add(item.text, true)
        previous = undefined
        continue
      }
      if (previous) {
        const vertical = item.y - previous.y
        const font = Math.max(item.font, previous.font)
        if (vertical > font * 1.55 || vertical < 0 || paragraph.length > 1400
            || (item.x - previous.x > font && /[.!?]["’”)]?$/.test(previous.text))) flush()
      }
      if (/\p{L}[-‐]$/u.test(paragraph) && /^\p{Ll}/u.test(item.text)) {
        paragraph = paragraph.slice(0, -1) + item.text
      } else paragraph += (paragraph ? ' ' : '') + item.text
      previous = item
    }
    flush()
    if (paragraphIndex > before) pageStarts.push({ page: pageIndex + 1, paragraph: before })
  }
  return { chapters: sections.done(), removed, pageStarts }
}
