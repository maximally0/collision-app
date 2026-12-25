import { AnnotationMode, getDocument, GlobalWorkerOptions, OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import { checkAbort, checkLength, clean, DOCUMENT_LIMIT, fileTitle, finish, progress, TEXT_LIMIT } from './common'
import { canvasScale, ScanSession } from './ocr'
import { linesFromRuns, pageChapters, readingOrder, scanLines, type PageText, type TextRun } from './pdf-layout'
import type { ImportOptions, PDFPreview } from './types'

async function chapterTitles(doc: PDFDocumentProxy, options: ImportOptions) {
  const titles = new Map<number, string>()
  const outline = await doc.getOutline().catch(() => null)
  if (!outline?.length) return titles
  const entries = outline.flatMap(item => [item, ...item.items.slice(0, 200) as typeof outline]).slice(0, 1000)
  for (const { dest, title } of entries) {
    checkAbort(options)
    if (!dest || typeof title !== 'string' || !title.trim()) continue
    try {
      const destination = typeof dest === 'string' ? await doc.getDestination(dest) : dest
      const target = destination?.[0]
      if (target == null) continue
      const index = typeof target === 'number' ? target : await doc.getPageIndex(target)
      if (!titles.has(index + 1)) titles.set(index + 1, clean(title))
    } catch { /* Ignore broken bookmarks while preserving page content. */ }
  }
  return titles
}

async function extract(page: PDFPageProxy): Promise<PageText> {
  const viewport = page.getViewport({ scale: 1 })
  const { items } = await page.getTextContent()
  const runs: TextRun[] = []
  for (const item of items) {
    if (!('str' in item)) continue
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5])
    runs.push({
      text: item.str, x, y, width: item.width, font: item.height,
      eol: item.hasEOL, rtl: item.dir === 'rtl',
    })
  }
  const lines = linesFromRuns(runs, viewport.width)
  return { lines: readingOrder(lines, viewport.width, viewport.height), height: viewport.height }
}

async function needsScan(page: PDFPageProxy, text: PageText) {
  const characters = text.lines.reduce((sum, line) =>
    sum + (line.y < text.height * 0.1 || line.y > text.height * 0.9 ? 0 : line.text.replace(/[^\p{L}\p{N}]/gu, '').length), 0)
  if (characters >= 20) return false
  const operations = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE })
  return operations.fnArray.some(code => code === OPS.paintImageXObject || code === OPS.paintInlineImageXObject
    || code === OPS.paintImageMaskXObject) || (!text.lines.length && operations.fnArray.length > 30)
}

async function scanPDF(page: PDFPageProxy, scanner: ScanSession, index: number, count: number, options: ImportOptions) {
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: canvasScale(base.width, base.height, 2.6) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE, background: 'white' })
  const cancel = () => task.cancel()
  options.signal?.addEventListener('abort', cancel, { once: true })
  try {
    await task.promise
    const result = await scanner.read(canvas, n => progress(options,
      'Scanning page ' + index + ' of ' + count, 0.05 + 0.9 * ((index - 1 + n) / count)))
    return scanLines(result.text)
  } finally {
    options.signal?.removeEventListener('abort', cancel)
    canvas.width = canvas.height = 0
  }
}

async function open(source: Blob, signal?: AbortSignal) {
  checkLength(source.size, DOCUMENT_LIMIT)
  checkAbort({ signal })
  const root = new URL('/ingest/pdf/', location.href).href
  GlobalWorkerOptions.workerSrc = root + 'pdf.worker.min.mjs'
  const data = new Uint8Array(await source.arrayBuffer())
  checkAbort({ signal })
  return getDocument({
    data, enableXfa: false, stopAtErrors: false, maxImageSize: 50_000_000,
    cMapUrl: root + 'cmaps/', cMapPacked: true, iccUrl: root + 'iccs/',
    wasmUrl: root + 'wasm/', standardFontDataUrl: root + 'standard_fonts/',
    useWorkerFetch: true, verbosity: 0,
  })
}

/** Raster-only source view. Ignore links, scripts, attachments and form actions. */
export async function preview(source: Blob, signal?: AbortSignal): Promise<PDFPreview> {
  const task = await open(source, signal)
  let closed = false
  let generation = 0
  let cancelRender: (() => void) | undefined
  const close = async () => {
    if (closed) return
    closed = true
    cancelRender?.()
    signal?.removeEventListener('abort', close)
    await task.destroy().catch(() => {})
  }
  signal?.addEventListener('abort', close, { once: true })
  try {
    checkAbort({ signal })
    const doc = await task.promise
    return {
      pages: doc.numPages,
      async render(number, canvas, width = 720, abort) {
        if (!Number.isInteger(number) || number < 1 || number > doc.numPages) throw new RangeError('Invalid PDF page.')
        if (closed || abort?.aborted) return
        const revision = ++generation
        cancelRender?.()
        const page = await doc.getPage(number)
        if (closed || abort?.aborted || revision !== generation) return
        const base = page.getViewport({ scale: 1 })
        const target = Math.max(100, width || 720) * Math.min(2.5, window.devicePixelRatio || 1)
        const viewport = page.getViewport({ scale: canvasScale(base.width, base.height, target / base.width) })
        const raster = document.createElement('canvas')
        raster.width = Math.ceil(viewport.width)
        raster.height = Math.ceil(viewport.height)
        const draw = page.render({ canvas: raster, viewport, annotationMode: AnnotationMode.DISABLE, background: 'white' })
        const cancel = () => draw.cancel()
        cancelRender = cancel
        abort?.addEventListener('abort', cancel, { once: true })
        try {
          await draw.promise
          if (closed || abort?.aborted || revision !== generation) return
          canvas.width = raster.width
          canvas.height = raster.height
          const context = canvas.getContext('2d', { alpha: false })
          if (!context) throw new Error('Your browser could not render this page.')
          context.drawImage(raster, 0, 0)
        } catch (error) {
          if (!closed && !abort?.aborted && revision === generation) throw error
        } finally {
          abort?.removeEventListener('abort', cancel)
          if (cancelRender === cancel) cancelRender = undefined
          raster.width = raster.height = 0
          page.cleanup()
        }
      },
      close,
    }
  } catch (error) {
    await close()
    checkAbort({ signal })
    throw error
  }
}

export async function importPDF(file: File, options: ImportOptions) {
  progress(options, 'Opening PDF', 0.01)
  const task = await open(file, options.signal)
  const cancel = () => { void task.destroy().catch(() => {}) }
  options.signal?.addEventListener('abort', cancel, { once: true })
  const scanner = new ScanSession(options)
  try {
    const doc = await task.promise
    if (doc.numPages > 2000) throw new Error('This PDF exceeds 2,000 pages. Split it into volumes first.')
    const metadata = await doc.getMetadata().catch(() => undefined)
    const info = metadata?.info as { Title?: string; Author?: string; Language?: string } | undefined
    const title = typeof info?.Title === 'string' && !/^(?:untitled|anonymous|document)$/i.test(info.Title.trim())
      ? clean(info.Title) || fileTitle(file) : fileTitle(file)
    const titles = await chapterTitles(doc, options)
    const pages: PageText[] = []
    let total = 0
    let scanned = 0
    let blank = 0
    for (let i = 1; i <= doc.numPages; i++) {
      progress(options, 'Reading page ' + i + ' of ' + doc.numPages, 0.05 + 0.9 * (i - 1) / doc.numPages)
      const page = await doc.getPage(i)
      try {
        let text = await extract(page)
        if (await needsScan(page, text)) {
          const recognized = await scanPDF(page, scanner, i, doc.numPages, options)
          if (recognized.lines.length) text = recognized
          scanned++
        }
        total += text.lines.reduce((n, line) => n + line.text.length, 0)
        checkLength(total, TEXT_LIMIT)
        if (!text.lines.length) blank++
        text.heading = titles.get(i)
        pages.push(text)
      } finally { page.cleanup() }
    }
    const { chapters, pageStarts } = pageChapters(pages, title)
    const warnings: string[] = []
    if (scanned) warnings.push('Used local English OCR on ' + scanned + (scanned === 1 ? ' page.' : ' pages.') + ' Check the text against the original.')
    if (blank) warnings.push('No readable text on ' + blank + (blank === 1 ? ' page.' : ' pages.'))
    return finish({
      title, format: 'PDF', source: file, chapters, warnings, pageStarts,
      author: typeof info?.Author === 'string' && info.Author !== 'anonymous' ? info.Author : undefined,
      language: typeof info?.Language === 'string' ? info.Language : undefined,
    })
  } catch (error) {
    checkAbort(options)
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('This PDF is password-protected. Choose an authorized, unlocked copy.')
    throw error
  } finally {
    options.signal?.removeEventListener('abort', cancel)
    await scanner.close()
    await task.destroy().catch(() => {})
  }
}
