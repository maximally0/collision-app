import { checkAbort, checkLength, DOCUMENT_LIMIT, MEDIA_LIMIT, progress, readText, TEXT_LIMIT } from './common'
import { importHTML } from './markup'
import { parseCaptions, parseTranscript, timedDocument } from './captions'
import { importFile, isMediaFile } from './files'
import { importFeed } from './feed'
import { publicURL, isYouTubeURL } from './links'
import { importText } from './text'
import type { FeedItem, ImportedDocument, ImportOptions } from './types'

function contentExtension(type: string, url: URL) {
  const known: Record<string, string> = {
    'text/html': 'html', 'application/xhtml+xml': 'html', 'text/plain': 'txt', 'text/markdown': 'md',
    'application/pdf': 'pdf', 'application/epub+zip': 'epub', 'application/atom+xml': 'atom',
    'application/rss+xml': 'rss', 'application/xml': 'xml', 'text/xml': 'xml',
    'text/vtt': 'vtt', 'application/x-subrip': 'srt', 'application/srt': 'srt',
    'audio/mpeg': 'mp3', 'audio/x-wav': 'wav', 'audio/wav': 'wav', 'audio/mp4': 'm4a',
    'audio/ogg': 'ogg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/webm': 'webm',
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  }
  const ext = /\.([a-z0-9]{1,8})$/i.exec(url.pathname)?.[1]?.toLowerCase()
  if (type === 'text/plain' && ext && /^(?:srt|vtt|md|rss|atom|xml)$/.test(ext)) return ext
  return known[type] || ext || 'html'
}

async function download(url: URL, options: ImportOptions, forceMedia = false) {
  checkAbort(options)
  progress(options, 'Opening ' + url.hostname, 0.02)
  const timer = new AbortController()
  const cancel = () => timer.abort()
  options.signal?.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, forceMedia ? 300_000 : 90_000)
  try {
    const response = await fetch(url.href, {
      mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      cache: 'no-store', signal: timer.signal,
    })
    if (!response.ok) throw new Error('Source returned HTTP ' + response.status + '. Save an accessible copy or paste the text.')
    const resolved = publicURL(response.url || url.href)
    const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() || ''
    const extension = contentExtension(type, resolved)
    const media = /^(audio|video)\//.test(type) || /^(?:mp3|m4a|wav|mp4|webm|ogg|mov|flac)$/.test(extension)
    if (media && !options.allowModelDownload && !options.subtitles && !forceMedia) {
      throw new Error('This link points to a recording. Enable local transcription or add a subtitle file to continue.')
    }
    const limit = media || forceMedia ? MEDIA_LIMIT : /^(?:pdf|epub|docx|pptx|png|jpg|webp)$/.test(extension) ? DOCUMENT_LIMIT : TEXT_LIMIT
    const expected = Number(response.headers.get('content-length') || 0)
    checkLength(expected, limit)
    if (!response.body) throw new Error('The source did not return content. Try importing a saved copy.')
    const reader = response.body.getReader()
    const chunks: BlobPart[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        checkLength(size, limit)
        chunks.push(value as Uint8Array<ArrayBuffer>)
        progress(options, 'Downloading ' + url.hostname, expected ? 0.02 + 0.25 * Math.min(size / expected, 1) : 0.15)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
    const pathName = resolved.pathname.split('/').filter(Boolean).pop() || url.hostname
    const basename = pathName.replace(/\.[a-z0-9]{1,8}$/i, '')
    return new File(chunks, basename + '.' + extension, { type })
  } catch (error) {
    checkAbort(options)
    if (timer.signal.aborted) throw new Error('The request timed out. Try a smaller file or save it locally first.')
    if (error instanceof TypeError) throw new Error('This site did not allow a direct read. Save the page as HTML, or paste the article text.')
    throw error
  } finally {
    timer.abort()
    clearTimeout(timeout)
    options.signal?.removeEventListener('abort', cancel)
  }
}

function wikiEndpoint(url: URL) {
  const match = /^([a-z-]{2,20})(?:\.m)?\.wikipedia\.org$/i.exec(url.hostname)
  if (!match) return
  let title: string | null
  try {
    title = url.pathname.startsWith('/wiki/') ? decodeURIComponent(url.pathname.slice(6)) : url.searchParams.get('title')
  } catch { return }
  if (!title) return
  const api = new URL('https://' + match[1] + '.wikipedia.org/w/api.php')
  api.search = new URLSearchParams({
    action: 'parse', page: title, prop: 'text', redirects: '1', format: 'json', formatversion: '2', origin: '*',
  }).toString()
  return { api, language: match[1] }
}

async function youtubeTranscript(url: URL, options: ImportOptions): Promise<ImportedDocument> {
  const text = options.subtitles ? await readText(options.subtitles) : options.transcript?.trim()
  if (!text) throw new Error('Use “Show transcript” on YouTube and paste an authorized copy, or select an SRT or WebVTT file. A video link alone cannot supply captions.')
  const result = importText(text)
  return { ...result, format: 'YouTube', sourceURL: url.href, source: options.subtitles || result.source }
}

export async function importURL(raw: string, options: ImportOptions = {}): Promise<ImportedDocument> {
  const url = publicURL(raw)
  checkAbort(options)
  if (isYouTubeURL(url.href)) return youtubeTranscript(url, options)
  const wiki = wikiEndpoint(url)
  if (wiki) {
    const response = await download(wiki.api, options)
    const data = JSON.parse(await readText(response)) as { parse?: { title?: string; text?: string } }
    if (!data.parse?.text) throw new Error('Wikipedia could not return this article. Check its title and language.')
    const imported = importHTML(data.parse.text, data.parse.title || 'Wikipedia', 'Wikipedia')
    return { ...imported, sourceURL: url.href, language: wiki.language || imported.language, author: 'Wikipedia contributors' }
  }
  const file = await download(url, options)
  if (/\.(?:rss|atom|xml)$/i.test(file.name)) return importFeed(await readText(file), url.hostname, file, url.href)
  if (/\.(?:html|htm|xhtml)$/i.test(file.name)) {
    const body = await readText(file)
    if (/<(?:rss|feed)\b/i.test(body.slice(0, 1024))) return importFeed(body, url.hostname, file, url.href)
    return { ...importHTML(body, url.hostname, 'Web', file), sourceURL: url.href }
  }
  return { ...await importFile(file, options), sourceURL: url.href }
}

/** Select explicitly from feed metadata. Never resolve every enclosure on import. */
export async function importEpisode(item: FeedItem, options: ImportOptions = {}): Promise<ImportedDocument> {
  if (item.transcriptURL && !options.subtitles) {
    const transcript = await download(publicURL(item.transcriptURL), options)
    const raw = await readText(transcript)
    const captions = parseCaptions(raw)
    const cues = captions.length ? captions : parseTranscript(raw)
    if (cues.length) {
      const sourceURL = item.url || item.transcriptURL
      if (item.mediaURL) {
        try {
          const recording = await download(publicURL(item.mediaURL), options, true)
          if (!isMediaFile(recording)) throw new Error('Missing recording')
          const result = await importFile(recording, { ...options, subtitles: transcript })
          return { ...result, format: 'Podcast', title: item.title, author: item.author || result.author, sourceURL }
        } catch {
          checkAbort(options)
        }
      }
      const result = timedDocument(cues, item.title, 'Podcast', transcript)
      if (item.mediaURL) result.warnings = [...(result.warnings || []), 'The episode audio was unavailable or incompatible. Imported the transcript alone.']
      return { ...result, author: item.author, sourceURL }
    }
    const result = /\.html$/i.test(transcript.name) ? importHTML(raw, item.title, 'HTML', transcript) : importText(raw, item.title)
    return { ...result, title: item.title, author: item.author || result.author, sourceURL: item.url || item.transcriptURL }
  }
  if (item.mediaURL) {
    const result = await importURL(item.mediaURL, options)
    return { ...result, title: item.title, author: item.author || result.author, sourceURL: item.url || item.mediaURL }
  }
  if (item.url) return importURL(item.url, options)
  return importText(item.description || item.title, item.title)
}
