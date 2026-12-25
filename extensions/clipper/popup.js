const byId = id => document.getElementById(id)
const help = 'Open the saved HTML file in Collision or paste the copied text.'
const escape = input => input.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])

function filename(title) {
  const stem = title.replace(/[<>:"/\\|?*\x00-\x1F\u202A-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 96).replace(/^\.+|[. ]+$/g, '') || 'Article'
  return 'Collision - ' + stem + '.html'
}

function show(capture) {
  const ready = byId('preview')
  const status = byId('states')
  if (!capture || (!capture.blocks.length && !capture.selected.length)) {
    status.textContent = capture?.overflow
      ? 'This page is too long to clip at once. Select a passage and try again.'
      : 'No readable article found. Select some visible text on a web page and try again.'
    return
  }
  let selection = !!capture.selected.length
  const blocks = () => selection ? capture.selected : capture.blocks
  const body = () => blocks().filter((block, index) => index || block.type !== 'h1' || block.text !== capture.title)
  const original = () => byId('link').checked ? capture.url : ''
  const render = () => {
    byId('scope').hidden = !capture.selected.length || !capture.blocks.length
    byId('article').setAttribute('aria-pressed', String(!selection))
    byId('selection').setAttribute('aria-pressed', String(selection))
    byId('source').textContent = [capture.domain, capture.byline].filter(Boolean).join(' · ')
    byId('title').textContent = capture.title
    const text = body().map(block => block.text).join(' ')
    byId('excerpt').textContent = text.slice(0, 415)
    let count = 0
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
    for (const part of segmenter.segment(text)) if (part.isWordLike) count++
    byId('count').textContent = count.toLocaleString() + (count === 1 ? ' word' : ' words')
    byId('save').lastChild.textContent = selection ? ' Save selection' : ' Save article'
    byId('result').textContent = help
  }
  byId('article').onclick = () => { selection = false; render() }
  byId('selection').onclick = () => { selection = true; render() }
  byId('include').hidden = !capture.url.startsWith('https://')
  byId('link').title = 'Include ' + capture.url
  byId('copy').onclick = async () => {
    const heading = selection ? '' : '# ' + capture.title + '\n\n'
    const text = body().map(b => (b.type.startsWith('h') ? '## ' : '') + b.text).join('\n\n')
    try {
      await navigator.clipboard.writeText(heading + text + (original() ? '\n\n' + original() : ''))
      byId('result').textContent = 'Copied. Paste the text into Collision’s Add to library dialog.'
    } catch {
      byId('result').textContent = 'Your browser did not allow copying. Save the file instead.'
    }
  }
  byId('save').onclick = () => {
    // Construct a fresh, inert document from text nodes. No publisher HTML,
    // images, forms, event handlers, scripts or remote resources are included.
    const author = capture.byline ? '<meta name="author" content="' + escape(capture.byline) + '">' : ''
    const url = original() ? '<meta name="collision-source" content="' + escape(original()) + '">' : ''
    const title = escape(capture.title)
    const bodyHTML = body().map(block => {
      const tag = ['h1', 'h2', 'h3'].includes(block.type) ? 'h2' : 'p'
      return '<' + tag + ' dir="auto">' + escape(block.text) + '</' + tag + '>'
    }).join('\n')
    const html = '<!doctype html><html lang="' + escape(capture.language) + '"><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;;base-uri &apos;none&apos;;style-src &apos;unsafe-inline&apos;">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + title + '</title>' + author + url +
      '<style>body{max-width:38em;margin:auto;padding:2em 1em;font:1.2em/1.65 Georgia,serif;color:#202320;background:#fdfcf8;overflow-wrap:anywhere}h1,h2{line-height:1.18}footer{font:0.8em/1.4 system-ui;color:#60635d}</style>' +
      '</head><body><article><h1 dir="auto">' + title + '</h1>\n' + bodyHTML + '</article>' +
      '<footer>' + [capture.byline, original()].filter(Boolean).map(escape).join(' · ') + '</footer></body></html>'
    const objectURL = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.download = filename(capture.title)
    link.href = objectURL
    link.click()
    setTimeout(() => URL.revokeObjectURL(objectURL), 20_000)
    byId('result').textContent = 'Open the downloaded HTML file in Collision or drop it into your library.'
  }
  render()
  status.hidden = true
  ready.hidden = false
}

async function clipActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id || !/^https?:\/\//i.test(tab.url || '')) throw new Error('Unavailable tab')
  const [result] = await chrome.scripting.executeScript({
    target: { tabId: tab.id }, files: ['capture.js'], world: 'ISOLATED',
  })
  show(result?.result)
}

clipActiveTab().catch(() => {
  byId('states').textContent = 'This tab cannot be clipped. Open an accessible web article, then choose Collision again.'
})
