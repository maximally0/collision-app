import { Readability } from '@mozilla/readability'
import { checkLength, clean, finish, Sections, shortTitle, TEXT_LIMIT } from './common'
import { safeLink } from './links'
import type { ImportedDocument } from './types'

const NODE_LIMIT = 185_000
const discarded = [
  'script', 'style', 'noscript', 'iframe', 'frame', 'embed', 'object', 'link', 'base', 'template',
  'form', 'input', 'button', 'select', 'textarea', 'svg', 'canvas', 'video', 'audio', 'source',
  'picture', 'img', 'map', 'area', 'portal', 'track', 'nav', 'footer', '[hidden]', '[aria-hidden="true"]',
  '[role="navigation"]', '[role="banner"]', '[role="toolbar"]', '[role="contentinfo"]', '[role="dialog"]',
  '#pg-header', '#pg-footer', '.pg-boilerplate', '.pagenum', '.page-number', '.footnote-backref',
  '.mw-editsection', '.mw-jump-link', '.mw-empty-elt', '.navbox', '.infobox', '.metadata', '.reflist',
  '.noprint', '.toc', '.reference', '.references', '.hatnote', '.sidebar', '.advertisement',
  '.cookie-banner', '.social-share', '.newsletter', '.related-posts', '.skip-link', 'sup[id^="cite_ref"]',
].join(',')
const safeAttributes = new Set(['lang', 'dir', 'class', 'id', 'role', 'itemprop', 'rel', 'title'])
const blockNames = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'CAPTION', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION',
  'FIGURE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'OL', 'P', 'PRE',
  'SECTION', 'SUMMARY', 'TABLE', 'TR', 'UL',
])

interface Block { text: string; heading: boolean }

function checkedSize(root: Document | DocumentFragment) {
  if (root.querySelectorAll('*').length > NODE_LIMIT) throw new Error('This document is too complex. Import smaller sections.')
}

/**
 * Parse in an inert template owned by a separate document. In particular, an
 * ordinary DOMParser(text/html) can request resources simply while parsing.
 * Nothing from this tree is returned to the application as live markup.
 */
function parseInert(markup: string) {
  checkLength(markup.length, TEXT_LIMIT)
  const doc = document.implementation.createHTMLDocument('')
  const template = doc.createElement('template')
  template.innerHTML = markup
  const fragment = template.content
  checkedSize(fragment)
  const title = clean(fragment.querySelector('meta[property="og:title"]')?.getAttribute('content'))
    || clean(fragment.querySelector('title')?.textContent)
  const author = clean(fragment.querySelector('meta[name="author" i],meta[property="article:author" i]')?.getAttribute('content'))
    || clean(fragment.querySelector('[rel="author"],[itemprop="author"],.byline')?.textContent)
  const sourceURL = safeLink(fragment.querySelector('meta[name="collision-source"]')?.getAttribute('content'))
  const language = /<html\b[^>]{0,512}?\slang\s*=\s*['"]?([a-zA-Z-]{2,35})/i.exec(markup)?.[1]
    || fragment.querySelector('[lang]')?.getAttribute('lang') || undefined

  for (const node of fragment.querySelectorAll(discarded + ',title,meta')) node.remove()
  for (const node of fragment.querySelectorAll('*')) {
    if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(node.getAttribute('style') || '')) {
      node.remove()
      continue
    }
    for (const { name } of Array.from(node.attributes)) {
      if (!safeAttributes.has(name)) node.removeAttribute(name)
    }
  }
  doc.body.append(fragment)
  doc.title = title
  if (language) doc.documentElement.lang = language
  return { doc, title, author, language, sourceURL }
}

/** Keep inline runs touching where the source split a word across formatting. */
function blocksFrom(root: Node): Block[] {
  const blocks: Block[] = []
  let buffer = ''
  let heading = false
  function flush() {
    const text = clean(buffer)
    if (text) blocks.push({ text, heading: heading && text.length < 220 })
    buffer = ''
  }
  function walk(node: Node, depth: number) {
    if (depth > 240) throw new Error('This page contains too many nested elements. Paste the article text instead.')
    if (node.nodeType === Node.TEXT_NODE) {
      buffer += node.nodeValue || ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE && node !== root) return
    const type = node.nodeName
    const block = blockNames.has(type)
    const previous = heading
    if (block) {
      flush()
      heading = /^H[1-3]$/.test(type)
    }
    if (type === 'BR' && node.previousSibling?.nodeName === 'BR') flush()
    else if (type === 'BR' || type === 'TD' || type === 'TH') buffer += ' '
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child, depth + 1)
    if (block) {
      flush()
      heading = previous
    }
  }
  walk(root, 0)
  flush()
  return blocks
}

export function markupBlocks(markup: string) {
  const { doc, title, author, language } = parseInert(markup)
  return { blocks: blocksFrom(doc.body), title, author, language }
}

export function importHTML(markup: string, fallback: string, format = 'HTML', source?: Blob): ImportedDocument {
  const parsed = parseInert(markup)
  const { doc } = parsed
  let title = parsed.title
  let author = parsed.author
  let language = parsed.language
  let root: Node = doc.body
  if (format === 'HTML' || format === 'Web') {
    const explicit = doc.querySelector('article,[itemprop="articleBody"],[role="main"],main')
    if (explicit && clean(explicit.textContent)) {
      root = explicit
      title = clean(explicit.querySelector('h1')?.textContent) || title
    } else {
      doc.querySelectorAll('body > header,aside').forEach(node => node.remove())
      try {
        const article = new Readability<Node>(doc.cloneNode(true) as Document, {
          charThreshold: 100, maxElemsToParse: NODE_LIMIT,
          disableJSONLD: true, serializer: node => node,
        }).parse()
        if (article?.content && (article.length || 0) >= 100) {
          root = article.content
          title = clean(article.title) || title
          author = author || clean(article.byline)
          language = article.lang || language
        }
      } catch { /* Keep usable content from poorly formed pages. */ }
    }
  }
  const blocks = blocksFrom(root)
  const name = title || (blocks[0]?.heading ? blocks[0].text : '') || fallback || shortTitle(blocks[0]?.text || '')
  const sections = new Sections(name)
  for (const block of blocks) sections.add(block.text, block.heading)
  return finish({
    title: name, author, language, format, chapters: sections.done(), sourceURL: parsed.sourceURL,
    source: source || new Blob([markup], { type: 'text/html' }),
  })
}

export async function importMarkdown(markdown: string, fallback: string, source: Blob) {
  const { marked } = await import('marked')
  const markdownBody = markdown.replace(/^---\s*\r?\n[\s\S]{0,8192}?\r?\n---(?:\r?\n|$)/, '')
  const html = marked.parse(markdownBody, { async: false, gfm: true })
  return importHTML(html, fallback, 'Markdown', source)
}

export function parseXML(input: string, kind: string) {
  checkLength(input.length, TEXT_LIMIT * 2)
  if (/<!DOCTYPE|<!ENTITY/i.test(input)) throw new Error('Unsupported document type declarations in ' + kind + '.')
  const xml = new DOMParser().parseFromString(input, 'application/xml')
  if (xml.getElementsByTagName('parsererror').length) throw new Error('Unable to read the XML in ' + kind + '. Try a fresh export.')
  checkedSize(xml)
  return xml
}

export function elements(root: Element | XMLDocument, name: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', name))
}

export function element(root: Element | XMLDocument, name: string): Element | undefined {
  return root.getElementsByTagNameNS('*', name)[0]
}

export function field(root: Element | XMLDocument, name: string) {
  return clean(element(root, name)?.textContent)
}
