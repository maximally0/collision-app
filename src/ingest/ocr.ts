import type { Worker as OCRWorker } from 'tesseract.js'
import { checkAbort, clean, fileTitle, finish, progress } from './common'
import { textChapters } from './text'
import type { ImportOptions } from './types'

export function canvasScale(width: number, height: number, target: number) {
  if (!(width > 0 && height > 0) || !Number.isFinite(width * height)) throw new Error('Invalid image dimensions.')
  return Math.min(target, 4096 / Math.max(width, height), Math.sqrt(8_000_000 / (width * height)))
}

/** Reuse one OCR worker for a scan, then release its WASM heap. */
export class ScanSession {
  private worker?: OCRWorker
  private disposed = false
  private report?: (fraction: number) => void
  private rejectTask?: (e: Error) => void
  private readonly options: ImportOptions
  constructor(options: ImportOptions) { this.options = options }

  private async load() {
    if (this.worker) return this.worker
    const { createWorker, OEM } = await import('tesseract.js')
    checkAbort(this.options)
    const root = new URL('/ingest/ocr/', location.href).href
    const worker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: root + 'worker.min.js', corePath: root, langPath: root,
      workerBlobURL: false, cacheMethod: 'none',
      logger: ({ status, progress }) => {
        if (this.disposed || this.options.signal?.aborted) return
        if (status === 'recognizing text') this.report?.(0.2 + progress * 0.8)
        else if (status === 'loading language traineddata') this.report?.(0.05 + progress * 0.1)
      },
      errorHandler: () => this.rejectTask?.(new Error('Unable to load the text scanner. Reconnect to load its offline files and try again.')),
    })
    if (this.disposed) {
      await worker.terminate()
      throw new DOMException('Import cancelled.', 'AbortError')
    }
    this.worker = worker
    return worker
  }

  async read(canvas: HTMLCanvasElement, report: (progress: number) => void) {
    checkAbort(this.options)
    this.report = report
    const abort = () => this.rejectTask?.(new DOMException('Import cancelled.', 'AbortError'))
    this.options.signal?.addEventListener('abort', abort, { once: true })
    const timeout = setTimeout(() => this.rejectTask?.(new Error('Scanning a page took too long. Try a smaller or clearer image.')), 180_000)
    try {
      const failure = new Promise<never>((_, reject) => { this.rejectTask = reject })
      const task = this.load().then(worker => worker.recognize(canvas, { rotateAuto: true }))
      const result = await Promise.race([failure, task])
      return { text: result.data.text, confidence: result.data.confidence }
    } finally {
      clearTimeout(timeout)
      this.rejectTask = undefined
      this.options.signal?.removeEventListener('abort', abort)
      this.report = undefined
    }
  }

  async close() {
    this.disposed = true
    await this.worker?.terminate()
    this.worker = undefined
  }
}

function dimensions(header: DataView) {
  if (header.byteLength < 26) return
  const signature = header.getUint32(0)
  if (signature === 0x89504e47) return [header.getUint32(16), header.getUint32(20)]
  if (signature >>> 8 === 0x474946) return [header.getUint16(6, true), header.getUint16(8, true)]
  if (signature >>> 16 === 0x424d) return [header.getUint32(18, true), Math.abs(header.getInt32(22, true))]
  if (signature >>> 16 === 0xffd8) {
    let cursor = 2
    while (cursor + 9 < header.byteLength) {
      if (header.getUint8(cursor) !== 0xff) break
      const kind = header.getUint8(cursor + 1)
      if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
        return [header.getUint16(cursor + 7), header.getUint16(cursor + 5)]
      }
      cursor += 2 + header.getUint16(cursor + 2)
    }
  }
}

function checkPixels(width: number, height: number) {
  if (width * height > 50_000_000 || width > 16_384 || height > 16_384) {
    throw new Error('Resize the image below 50 megapixels and 16,384 pixels per side before importing.')
  }
}

export async function importImage(file: File, options: ImportOptions) {
  progress(options, 'Preparing image', 0.03)
  const size = dimensions(new DataView(await file.slice(0, 131072).arrayBuffer()))
  if (size) checkPixels(size[0]!, size[1]!)
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('Could not decode this image. Export it as a PNG or JPEG first.')
  })
  const canvas = document.createElement('canvas')
  const scan = new ScanSession(options)
  try {
    checkPixels(bitmap.width, bitmap.height)
    const scale = canvasScale(bitmap.width, bitmap.height, Math.min(2.5, Math.max(1, 1950 / Math.max(bitmap.width, bitmap.height))))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Your browser could not prepare an image for OCR.')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const result = await scan.read(canvas, n => progress(options, 'Reading text on this device', 0.05 + n * 0.9))
    if (!clean(result.text)) throw new Error('No text was recognized. Try a clearer image with upright English text.')
    const title = fileTitle(file)
    const warnings = result.confidence < 65 ? ['Some characters were difficult to read. Check the scan against the original.'] : []
    return finish({ format: 'Image', title, source: file, chapters: textChapters(result.text, title), warnings })
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
    await scan.close()
  }
}
