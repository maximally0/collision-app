import { checkAbort, clean, decode, fileTitle, finish, progress, Sections } from './common'
import { element, elements, field, markupBlocks, parseXML } from './markup'
import type { Chapter, ImportedDocument, ImportOptions } from './types'

type Files = Record<string, Uint8Array<ArrayBuffer>>

async function unpack(file: File, options: ImportOptions, only?: string): Promise<Files> {
  checkAbort(options)
  const worker = new Worker(new URL('./archive.worker.ts', import.meta.url), { type: 'module' })
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  try {
    return await new Promise<Files>((resolve, reject) => {
      cancel = () => reject(new DOMException('Import cancelled.', 'AbortError'))
      options.signal?.addEventListener('abort', cancel, { once: true })
      timer = setTimeout(() => reject(new Error('Document unpacking took too long. Try a smaller export.')), 45_000)
      worker.onerror = () => reject(new Error('Unable to start the document worker. Reload and try again.'))
      worker.onmessage = ({ data }: MessageEvent<{ files?: Files; error?: string }>) => {
        if (data.files) resolve(data.files)
        else reject(new Error('Unable to open this document. ' + (data.error || 'Try a fresh export.')))
      }
      worker.postMessage({ file, only })
    })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (cancel) options.signal?.removeEventListener('abort', cancel)
    worker.terminate()
  }
}

function member(files: Files, path: string) {
  if (!Object.hasOwn(files, path) || !files[path]) throw new Error('Missing document section. Please try a fresh, unencrypted copy.')
  return decode(files[path]!)
}

/** Resolve a package reference against its own archive, never the page URL. */
function relative(base: string, href: string | null | undefined) {
  if (!href || href.startsWith('//') || /^[a-z][\w+.-]*:/i.test(href)) return ''
  const stack = href.startsWith('/') ? [] : base.split('/').slice(0, -1)
  const part = href.split(/[?#]/, 1)[0]!
  let decoded = part
  try { decoded = decodeURIComponent(part) } catch { /* Literal percent in a local path. */ }
  for (const segment of decoded.split('/')) {
    if (segment === '.' || !segment) continue
    if (segment === '..') {
      if (!stack.length) return ''
      stack.pop()
    } else if (/[:\\\x00-\x1f]/.test(segment)) return ''
    else stack.push(segment)
  }
  return stack.join('/')
}

function imageBlob(bytes?: Uint8Array<ArrayBuffer>) {
  if (!bytes || bytes.length < 12 || bytes.length > 4 * 1024 * 1024) return
  let type: string
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) type = 'image/jpeg'
  else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) type = 'image/png'
  else if (bytes[0] === 0x52 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) type = 'image/webp'
  else return
  return new Blob([bytes], { type })
}

function metadata(files: Files) {
  const path = 'docProps/core.xml'
  const doc = files[path] && parseXML(member(files, path), 'document properties')
  return {
    title: doc && field(doc, 'title'),
    language: doc && field(doc, 'language'),
    author: doc && field(doc, 'creator'),
    cover: imageBlob(files['docProps/thumbnail.jpeg'] || files['docProps/thumbnail.png']),
  }
}

async function epub(files: Files, file: File, options: ImportOptions) {
  const container = parseXML(member(files, 'META-INF/container.xml'), 'the EPUB container')
  const path = relative('', element(container, 'rootfile')?.getAttribute('full-path'))
  const opf = parseXML(member(files, path), 'the EPUB manifest')
  const manifest = new Map(elements(opf, 'item').map(item => [item.getAttribute('id'), item] as const))
  const encrypted = new Set<string>()
  if (files['META-INF/encryption.xml']) {
    const encryption = parseXML(member(files, 'META-INF/encryption.xml'), 'EPUB encryption metadata')
    for (const element of elements(encryption, 'CipherReference')) encrypted.add(relative('', element.getAttribute('URI')))
  }
  const references = elements(opf, 'itemref').filter(ref => ref.getAttribute('linear') !== 'no')
  const title = field(opf, 'title') || fileTitle(file)
  const chapters: Chapter[] = []
  const seen = new Set<string>()
  let skipped = 0

  for (const [index, ref] of references.entries()) {
    progress(options, 'Reading section ' + (index + 1) + ' of ' + references.length, 0.15 + 0.8 * index / references.length)
    if (index % 8 === 7) await new Promise(resolve => setTimeout(resolve, 0))
    const item = manifest.get(ref.getAttribute('idref'))
    if (!item || item.getAttribute('properties')?.split(/\s+/).includes('nav')) continue
    const key = relative(path, item.getAttribute('href'))
    if (encrypted.has(key)) throw new Error('This EPUB contains protected chapters. Choose a DRM-free publication.')
    if (!key || !Object.hasOwn(files, key)) { skipped++; continue }
    if (seen.has(key)) continue
    seen.add(key)
    const { blocks, title: sectionTitle } = markupBlocks(member(files, key))
    if (!blocks.length) continue
    const sections = new Sections(sectionTitle || 'Section ' + (index + 1))
    for (const block of blocks) sections.add(block.text, block.heading)
    const extracted = sections.done()
    if (extracted.length && chapters.length && !blocks[0]!.heading && blocks.some(b => b.heading)) {
      // Book generators sometimes split an XHTML resource mid-chapter.
      chapters[chapters.length - 1]!.paragraphs.push(...extracted.shift()!.paragraphs)
    }
    chapters.push(...extracted)
  }

  const coverID = elements(opf, 'meta').find(el => el.getAttribute('name') === 'cover')?.getAttribute('content')
  const coverItem = elements(opf, 'item').find(el => el.getAttribute('properties')?.split(/\s+/).includes('cover-image')) || manifest.get(coverID || '')
  const coverPath = relative(path, coverItem?.getAttribute('href'))
  let cover: Blob | undefined
  if (coverPath && !encrypted.has(coverPath) && /\.(?:png|jpe?g|webp)$/i.test(coverPath)) {
    const source = files[coverPath] || (await unpack(file, options, coverPath))[coverPath]
    cover = imageBlob(source)
  }
  return finish({
    title, format: 'EPUB', source: file, chapters, cover, author: field(opf, 'creator'),
    language: field(opf, 'language'),
    warnings: skipped ? ['Skipped ' + skipped + ' unavailable or unsupported spine items.'] : undefined,
  })
}

function attr(el: Element | undefined, name: string) {
  if (!el) return ''
  return Array.from(el.attributes).find(item => item.localName === name)?.value || ''
}

function runText(paragraph: Element) {
  for (let parent = paragraph.parentElement; parent; parent = parent.parentElement) {
    if (['del', 'moveFrom', 'Fallback'].includes(parent.localName)) return ''
  }
  let value = ''
  const stack = Array.from(paragraph.children).reverse()
  while (stack.length) {
    const node = stack.pop()!
    // Avoid deleted revisions, hidden runs, formatting metadata and nested
    // paragraphs. Text-box paragraphs are visited once in document order.
    if (['p', 'pPr', 'rPr', 'del', 'moveFrom', 'Fallback', 'instrText', 'delText'].includes(node.localName)) continue
    if (node.localName === 'r') {
      const hidden = element(node, 'vanish')
      if (hidden && !/^(?:false|0|off)$/i.test(attr(hidden, 'val'))) continue
    }
    if (node.localName === 't') value += node.textContent || ''
    else if (node.localName === 'tab' || node.localName === 'br' || node.localName === 'cr') value += ' '
    else if (node.localName === 'noBreakHyphen') value += '‑'
    else for (let child = node.lastElementChild; child; child = child.previousElementSibling) stack.push(child)
  }
  return clean(value)
}

function docx(files: Files, file: File) {
  const info = metadata(files)
  const doc = parseXML(member(files, 'word/document.xml'), 'the Word document')
  const styles = new Map<string, string>()
  if (files['word/styles.xml']) {
    const css = parseXML(member(files, 'word/styles.xml'), 'the Word styles')
    for (const style of elements(css, 'style')) styles.set(attr(style, 'styleId'), attr(element(style, 'name'), 'val'))
  }
  let title = info.title
  const sections = new Sections(title || fileTitle(file))
  for (const paragraph of elements(doc, 'p')) {
    const id = attr(element(paragraph, 'pStyle'), 'val')
    const style = styles.get(id) || id
    if (/^(?:TOC|Table of Contents|footer|header|page number)\s*\d*$/i.test(style)) continue
    const text = runText(paragraph)
    if (!text) continue
    if (!title && /^title$/i.test(style)) title = text
    const outline = attr(element(paragraph, 'outlineLvl'), 'val')
    const heading = /^(?:heading|chapter|title|überschrift|titre)\s*[1-3]?$/i.test(style) || (outline !== '' && Number(outline) <= 2)
    sections.add(text, heading)
  }
  return finish({ ...info, title: title || fileTitle(file), source: file, format: 'DOCX', chapters: sections.done() })
}

function related(files: Files, path: string) {
  const parts = path.split('/')
  const name = parts.pop()!
  const rel = [...parts, '_rels', name + '.rels'].join('/')
  if (!files[rel]) return []
  const rels = parseXML(member(files, rel), 'presentation relationships')
  return elements(rels, 'Relationship')
    .filter(el => el.getAttribute('TargetMode') !== 'External')
    .map(el => ({ id: el.getAttribute('Id'), target: relative(path, el.getAttribute('Target')) }))
}

function pptx(files: Files, file: File) {
  const info = metadata(files)
  const path = 'ppt/presentation.xml'
  const doc = parseXML(member(files, path), 'the slide list')
  const rels = new Map(related(files, path).map(item => [item.id, item.target]))
  const order = elements(doc, 'sldId').map(el => {
    const ref = Array.from(el.attributes).find(a => a.localName === 'id' && a.prefix)
    return ref && rels.get(ref.value)
  }).filter((name): name is string => !!name && !!files[name])
  if (!order.length) {
    order.push(...Object.keys(files).filter(key => /^ppt\/slides\/slide\d+\.xml$/.test(key))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
  }
  const chapters: Chapter[] = []
  let empty = 0
  for (const [index, key] of order.entries()) {
    const slide = parseXML(member(files, key), 'slide ' + (index + 1))
    if (slide.documentElement.getAttribute('show') === '0') continue
    const paragraphs: string[] = []
    let title = ''
    function addParts(xml: XMLDocument, notes = false) {
      for (const shape of Array.from(xml.getElementsByTagName('*'))) {
        if (shape.localName !== 'sp' && shape.localName !== 'graphicFrame') continue
        const kind = attr(element(shape, 'ph'), 'type')
        if (/^(sldNum|sldImg|dt|hdr|ftr)$/.test(kind) || (notes && kind !== 'body')) continue
        const text = elements(shape, 'p').map(runText).filter(Boolean)
        if (!title && !notes && /^(?:title|ctrTitle)$/.test(kind)) title = text.join(' ')
        else paragraphs.push(...text)
      }
    }
    addParts(slide)
    const notesPath = related(files, key).find(r => /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(r.target))?.target
    if (notesPath && files[notesPath]) addParts(parseXML(member(files, notesPath), 'speaker notes'), true)
    if (!paragraphs.length && title) paragraphs.push(title)
    if (paragraphs.length) chapters.push({ title: title || 'Slide ' + (index + 1), paragraphs })
    else empty++
  }
  return finish({
    ...info, title: info.title || fileTitle(file), source: file, format: 'PPTX', chapters,
    warnings: empty ? ['Skipped ' + empty + ' slides with no text. Export image-only slides to PDF for OCR.'] : undefined,
  })
}

export async function importArchive(file: File, ext: string, options: ImportOptions): Promise<ImportedDocument> {
  progress(options, 'Opening document', 0.04)
  const files = await unpack(file, options)
  progress(options, 'Finding chapters', 0.15)
  if (ext === 'epub') return epub(files, file, options)
  return ext === 'docx' ? docx(files, file) : pptx(files, file)
}
