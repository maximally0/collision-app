/* Executed in Chromium's isolated world, only after the user invokes the action. */
(() => {
  if (!['http:', 'https:'].includes(location.protocol)) return null
  const compact = value => (value || '').replace(/\s+/g, ' ').trim()
  const excluded = [
    'script', 'style', 'link', 'meta', 'video', 'audio', 'canvas', 'svg', 'iframe', 'embed', 'object',
    'nav', 'aside', 'footer', 'button', 'input', 'textarea', 'select', 'form', 'dialog', 'noscript',
    '[contenteditable]:not([contenteditable="false"])', '[hidden]', '[inert]', '[aria-hidden="true"]',
    '[role="navigation"]', '[role="dialog"]', '[role="banner"]', '[role="complementary"]',
    '[role="toolbar"]', '[role="textbox"]', '.advertisement', '.sidebar', '.related-posts',
    '.social-share', '.mw-editsection', '.pagenum', '.cookie-banner', '.newsletter', '.comments',
  ].join(',')
  if (!document.body) return null
  const candidates = Array.from(document.querySelectorAll('article,main,[role="main"],[itemprop="articleBody"]')).slice(0, 60)
  // Prefer a real article to its surrounding list or page.
  const articles = candidates.filter(node => node.matches('article,[itemprop="articleBody"]'))
  const roots = articles.length ? articles : candidates
  let root = document.body
  let score = 0
  for (const node of roots) {
    if (!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || node.closest(excluded)) continue
    const size = node.innerText.length
    if (size > score) { score = size; root = node }
  }
  function collect(scope, range) {
    const blocks = []
    let buffer = ''
    let type = 'p'
    let count = 0
    let size = 0
    let overflow = false
    function flush() {
      const text = compact(buffer)
      buffer = ''
      if (!text) return
      size += text.length
      if (size > 1_500_000 || blocks.length >= 25_000) { overflow = true; return }
      blocks.push({ type, text })
    }
    function visit(node, depth) {
      if (overflow || depth > 160) return
      if (++count > 150_000) { overflow = true; return }
      if (range && !range.intersectsNode(node)) return
      if (node.nodeType === Node.TEXT_NODE) {
        const from = range?.startContainer === node ? range.startOffset : 0
        const to = range?.endContainer === node ? range.endOffset : node.length
        buffer += node.data.slice(from, to)
        return
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches(excluded)) return
      const css = getComputedStyle(node)
      if (css.display === 'none' || css.visibility === 'hidden' || css.opacity === '0' || css.contentVisibility === 'hidden') return
      if (node.tagName === 'DETAILS' && !node.open) return
      if (node.tagName === 'BR') { flush(); return }
      const prior = type
      const block = ['block', 'list-item', 'flex', 'grid', 'table-row', 'table', 'flow-root'].includes(css.display)
      if (block) {
        flush()
        type = /^H[1-3]$/.test(node.tagName) ? node.tagName.toLowerCase() : 'p'
      }
      if (css.display === 'table-cell') buffer += ' '
      for (let child = node.firstChild; child && !overflow; child = child.nextSibling) visit(child, depth + 1)
      if (block) { flush(); type = prior }
    }
    visit(scope, 0)
    flush()
    return { blocks: overflow ? [] : blocks, overflow }
  }

  const selection = window.getSelection()
  const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : null
  const { blocks, overflow } = collect(root)
  // Selection.toString() can include text from forms, hidden elements or
  // editing surfaces. Walk the selection through the same block filter.
  const excerpt = range ? collect(document.body, range) : undefined
  if (excerpt?.overflow) return { blocks: [], selected: [], overflow: true }
  const selected = excerpt?.blocks || []
  const title = compact(blocks.find(block => block.type === 'h1')?.text || document.title || location.hostname).slice(0, 200)
  const byline = compact(document.querySelector('meta[name="author" i]')?.content).slice(0, 160)
  // Strip query parameters, credentials and fragments before any metadata
  // leaves this tab. Exporting even the remaining link is optional.
  const url = location.origin + location.pathname
  const lang = document.documentElement.lang
  return {
    title, byline, domain: location.hostname, url,
    language: /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i.test(lang) ? lang : '',
    blocks, selected, overflow,
  }
})()
