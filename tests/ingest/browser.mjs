/**
 * Build only the ingestion API with the real Vite worker pipeline. Run locally
 * with "node tests/ingest/browser.mjs" after preparing assets and fixtures.
 */
import { build } from 'vite'
import { chromium, firefox, webkit } from '@playwright/test'
import { createServer } from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cache = resolve(root, '.cache/ingest')
const dist = resolve(cache, 'dist')
const assets = resolve(root, 'public')
const html = 'tests/ingest/harness.html'
const network = process.argv.includes('--network')
const full = process.argv.includes('--full')
const extra = process.argv.filter(arg => arg.startsWith('--sample=')).map(arg => arg.slice(9))
const language = process.argv.find(arg => arg.startsWith('--language='))?.slice(11)
const libri = process.argv.includes('--librispeech')
const compareTiny = process.argv.includes('--tiny')
const offline = process.argv.includes('--offline')
const asr = process.argv.includes('--asr') || extra.length > 0 || libri || offline
const documents = process.argv.includes('--documents')
const channel = process.env.COLLISION_TEST_BROWSER || (process.platform === 'win32' ? 'chrome' : 'chromium')
const engine = { firefox, webkit }[channel] || chromium
function score(reference, hypothesis) {
  // Equal-cost word substitutions, deletions and insertions. Ignore case
  // and punctuation except for apostrophes inside contractions.
  const words = s => s.toLowerCase().replaceAll('’', "'").match(/[\p{L}\d]+(?:'[\p{L}\d]+)*/gu) || []
  const source = words(reference)
  const heard = words(hypothesis)
  let prev = Array.from({ length: heard.length + 1 }, (_, i) => i)
  for (let i = 0; i < source.length; i++) {
    const next = [i + 1]
    for (let j = 0; j < heard.length; j++) {
      next[j + 1] = Math.min(prev[j + 1] + 1, next[j] + 1, prev[j] + Number(source[i] !== heard[j]))
    }
    prev = next
  }
  return { errors: prev.at(-1), referenceWords: source.length, wer: prev.at(-1) / source.length }
}
let worker
if (offline || !process.argv.includes('--reuse')) {
  const bundles = await build({
    configFile: false, root, publicDir: false, worker: { format: 'es' }, logLevel: 'warn',
    build: { target: 'es2022', outDir: dist, emptyOutDir: false, chunkSizeWarningLimit: 1600,
      rolldownOptions: { input: resolve(root, html) } },
  })
  if (offline) {
    const shell = [bundles].flat().flatMap(bundle => bundle.output)
      .map(item => '/' + item.fileName).filter(name => !name.endsWith('.wasm'))
    const template = await readFile(resolve(root, 'scripts/sw-template.js'), 'utf8')
    worker = template.replace('__BUILD__', 'ingestion-test').replace('/*__PRECACHE__*/', JSON.stringify(shell))
  }
}
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' }
let disconnected = false
const offlineRequests = []
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (disconnected) {
      if (path !== '/favicon.ico' && path !== '/sw.js') offlineRequests.push(path)
      return res.writeHead(503).end()
    }
    if (worker && path === '/sw.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(worker)
    if (path.startsWith('/assets/') && path.endsWith('.wasm')) return res.writeHead(404).end()
    const model = '/ingest/asr'
    const override = compareTiny && path.startsWith(model + '/')
    const base = override ? resolve(cache, 'pack-tiny') : /^\/(?:ingest|ort)\//.test(path) ? assets : dist
    const file = resolve(base, '.' + (override ? path.slice(model.length) : path))
    if (!file.startsWith(base + sep)) throw new Error('invalid path')
    const { size } = await stat(file)
    res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream')
    res.setHeader('Content-Length', String(size))
    createReadStream(file).pipe(res)
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = 'http://127.0.0.1:' + server.address().port
const report = { engine: channel, browser: '', model: compareTiny ? 'tiny' : 'base', date: new Date().toISOString(), measurements: [], errors: [], external: [] }
let browser
try {
  browser = await engine.launch(engine === chromium
    ? { channel, headless: true, args: ['--enable-precise-memory-info'] }
    : { headless: true })
  report.browser = browser.version()
  const page = await browser.newPage()
  const served = []
  const intercepted = []
  const article = '<html lang="en"><head><meta name="author" content="Journeys"><title>Site</title></head>' +
    '<body><nav>Skip navigation</nav><article><h1>At the shore</h1><p>A <em>king</em>fisher sees the sea.</p>' +
    '<img src="https://blocked.example/pixel"><iframe src="https://blocked.example/"></iframe>' +
    '<style>@import "https://blocked.example/style"</style><script>window.badImport=true</script>' +
    '<p style="display: none">Invisible</p><h2>Return</h2><p>The tide is turning.</p></article></body></html>'
  const rss = '<?xml version="1.0"?><rss xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel>' +
    '<title>Radio Shore</title><item><title>Morning</title><description><![CDATA[<p>Good morning.</p>]]></description>' +
    '<enclosure url="https://media.example/recording.wav" type="audio/wav"/>' +
    '<podcast:transcript url="https://media.example/words.vtt" type="text/vtt"/></item></channel></rss>'
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      served.push(url.pathname)
      if (asr && !url.pathname.startsWith('/assets/')) console.log('GET', url.pathname)
      return route.continue()
    }
    const headers = { 'access-control-allow-origin': '*' }
    if (url.hostname === 'articles.example') {
      intercepted.push(url.href)
      if (url.pathname === '/rss') return route.fulfill({ headers, body: rss, contentType: 'application/rss+xml' })
      if (url.pathname === '/no-cors') return route.fulfill({ headers: { 'access-control-allow-origin': 'https://other.example' }, body: article, contentType: 'text/html' })
      return route.fulfill({ headers, body: article, contentType: 'text/html' })
    }
    if (url.hostname === 'media.example') {
      intercepted.push(url.href)
      if (url.pathname === '/words.vtt') return route.fulfill({ headers, path: resolve(cache, 'speech.vtt'), contentType: 'text/vtt' })
      return route.fulfill({ headers, path: resolve(cache, 'speech.wav'), contentType: 'audio/wav' })
    }
    if (url.hostname === 'en.wikipedia.org') {
      if (network) return route.continue()
      const body = JSON.stringify({ parse: { title: 'River', text: '<p>A river flows toward the sea.</p><h2>History</h2><p>History of rivers.</p>' } })
      return route.fulfill({ headers, body, contentType: 'application/json' })
    }
    report.external.push(url.href)
    return route.abort()
  })
  page.on('pageerror', error => console.warn('Page error', error.message))
  page.on('console', message => {
    if (message.type() === 'error' || message.type() === 'warning') console.warn('Console', message.text().slice(0, 320))
  })
  page.on('response', response => { if (!response.ok()) console.warn('HTTP', response.status(), response.url()) })
  await page.goto(origin + '/' + html)
  await page.waitForFunction(() => !!globalThis.ingest)
  async function check(name, test) {
    const start = Date.now()
    try {
      const detail = await test()
      const entry = { name, elapsedMs: Date.now() - start, ...detail }
      report.measurements.push(entry)
      console.log('PASS', JSON.stringify(entry))
    } catch (error) {
      report.errors.push({ name, message: error.message.slice(0, 750) })
      console.error('FAIL', name, error.message.slice(0, 750))
    }
  }
  async function file(filename, opts = {}) {
    await page.locator('#file').setInputFiles(resolve(cache, filename))
    await page.locator('#sidecar').setInputFiles(opts.sidecar ? resolve(cache, opts.sidecar) : [])
    return page.evaluate(async options => {
      const source = document.getElementById('file').files[0]
      const subtitles = document.getElementById('sidecar').files[0]
      const before = performance.memory?.usedJSHeapSize || 0
      const start = performance.now()
      const progress = []
      const imported = await globalThis.ingest.importFile(source, {
        subtitles, allowModelDownload: !!options.asr, language: options.language,
        onProgress: (label, fraction) => progress.push([label, fraction]),
      })
      const importMs = Math.round(performance.now() - start)
      const body = imported.chapters.flatMap(c => c.paragraphs).join('\n')
      const reading = globalThis.prepare(imported)
      const marks = reading.sourceMarks || []
      return {
        hypothesis: options.score ? body : undefined,
        tightestStarts: options.score ? marks.filter((m, i) => i > 0 && m.start - marks[i - 1].start < 0.04).length : undefined,
        importMs, totalMs: Math.round(performance.now() - start),
        heapDeltaMiB: Math.round(((performance.memory?.usedJSHeapSize || 0) - before) / 1048576 * 10) / 10,
        title: imported.title, author: imported.author, format: imported.format, language: imported.language,
        sourceURL: imported.sourceURL,
        count: reading.tokens.length, sections: imported.chapters.length, firstTitle: imported.chapters[0]?.title,
        lastTitle: imported.chapters.at(-1)?.title, first: body.slice(0, 155), last: body.slice(-100),
        retained: source.size === imported.source?.size || source.size === imported.media?.size,
        coverBytes: imported.cover?.size || 0, mediaBytes: imported.media?.size || 0,
        marks: marks.length, firstMark: marks[0]?.start, lastMark: marks.at(-1)?.end,
        valid: marks.every((mark, i) => mark.start <= mark.end && (!i || marks[i - 1].start <= mark.start)),
        warnings: imported.warnings, status: progress.at(-1), unwanted: /DAILY RIVER JOURNAL|Page \d+ of 240|Do not read this|Not in the reading order/.test(body),
      }
    }, opts)
  }
  async function verify(filename, condition, opts) {
    return check(filename + (opts?.asr ? ' ASR' : ''), async () => {
      const data = await file(filename, opts)
      assert.ok(data.retained && data.count > 0 && !data.unwanted && data.status?.[1] === 1 && data.valid && condition(data), JSON.stringify(data))
      return data
    })
  }
  const available = name => existsSync(resolve(cache, name))
  if (!asr) {
  await check('Publisher disallows CORS', async () => {
    await assert.rejects(page.evaluate(() => globalThis.ingest.importURL('https://articles.example/no-cors')), /did not allow/)
  })
  await check('Markup stays inert, CORS fetch and section order', async () => {
    const result = await page.evaluate(async () => {
      const doc = await globalThis.ingest.importURL('https://articles.example/story')
      return { title: doc.title, author: doc.author, chapters: doc.chapters, injected: !!window.badImport }
    })
    assert.equal(result.title, 'At the shore')
    assert.equal(result.author, 'Journeys')
    assert.deepEqual(result.chapters.map(c => c.paragraphs.join(' ')), ['A kingfisher sees the sea.', 'The tide is turning.'])
    assert.equal(result.injected, false)
    assert.deepEqual(report.external, [])
  })
  await check('Markdown, Atom and YouTube paste', async () => {
    const result = await page.evaluate(async () => {
      const md = await globalThis.ingest.importFile(new File(['# A story\n\nA **blue** bird.\n\n## Later\n\nAnother [bird](https://blocked.example).'], 'story.md'))
      const atom = await globalThis.ingest.importFile(new File(['<feed xmlns="http://www.w3.org/2005/Atom"><title>Birds</title><entry><title>Update</title><summary>Flight.</summary><link href="https://articles.example/story" /></entry></feed>'], 'birds.atom'))
      const yt = await globalThis.ingest.importURL('https://youtu.be/example', { transcript: '0:00\nA blue bird.\n0:03\nAnother bird.' })
      return [md.chapters.flatMap(c => c.paragraphs), atom.feed[0].url, yt.cues.length, yt.cues[1].start]
    })
    assert.deepEqual(result, [['A blue bird.', 'Another bird.'], 'https://articles.example/story', 2, 3])
  })
  await check('Wikipedia ' + (network ? 'live' : 'fixture'), async () => {
    const result = await page.evaluate(async () => {
      const doc = await globalThis.ingest.importURL('https://en.wikipedia.org/wiki/River')
      return { title: doc.title, sections: doc.chapters.length, language: doc.language }
    })
    assert.equal(result.title, 'River')
    assert.ok(result.sections >= 2)
    return result
  })
  await check('RSS enclosures remain private until selected', async () => {
    const result = await page.evaluate(async () => {
      const doc = await globalThis.ingest.importURL('https://articles.example/rss')
      globalThis.feedItem = doc.feed[0]
      return [doc.title, doc.chapters[0].paragraphs[0], doc.feed[0].mediaURL]
    })
    assert.deepEqual(result, ['Radio Shore', 'Good morning.', 'https://media.example/recording.wav'])
    assert.ok(!intercepted.some(v => v.includes('media.example')))
  })
  if (!documents && available('speech.wav')) await check('Podcast with a timed sidecar', async () => {
    const result = await page.evaluate(async () => {
      const doc = await globalThis.ingest.importEpisode(globalThis.feedItem)
      return [doc.title, doc.media.size, doc.cues.length, globalThis.prepare(doc).sourceMarks.length]
    })
    assert.ok(result[0] === 'Morning' && result[1] > 100 && result[2] === 2 && result[3] > 8)
  })
  if (available('clipped.html')) await verify('clipped.html', data => data.author === 'Morgan Reed' &&
    data.sourceURL === 'https://article.example/the-tides' && data.first.includes('Every morning') && data.sections === 2)
  await verify('sample.docx', data => data.author === 'Test Author' && data.first.includes('intertidal') && data.sections === 2)
  await verify('workshop.pptx', data => data.firstTitle === 'Before' && data.first.includes('Before speaker note') && data.lastTitle === 'After')
  await verify('sample.epub', data => data.firstTitle === 'In the woods' && data.first.includes('kingfisher') && data.sections === 2)
  await verify('long.pdf', data => data.sections === 12 && data.count > 60000 && data.firstTitle === 'Crossing 1')
  await check('Cancel a running PDF import', async () => {
    const outcome = await page.evaluate(async () => {
      const source = document.getElementById('file').files[0]
      const controller = new AbortController()
      return globalThis.ingest.importFile(source, {
        signal: controller.signal,
        onProgress(label) { if (label.startsWith('Reading page 2 ')) controller.abort() },
      }).then(() => 'completed', error => error.name)
    })
    assert.equal(outcome, 'AbortError')
  })
  await verify('columns.pdf', data => data.first.startsWith('Left bank') && data.first.includes('Left bank observation number 2') &&
    !data.first.includes('Right bank') && data.last.includes('Right bank observation number 12'))
  await verify('scan.png', data => /quiet library/i.test(data.first))
  await verify('scan.pdf', data => /quiet library/i.test(data.first) && data.warnings[0].includes('OCR'))
  await verify('mixed.pdf', data => /first page/.test(data.first) && /library/.test(data.first) && /final page/.test(data.last))
  await check('PDF source preview, cancellation and concurrent page changes', async () => {
    const stats = await page.evaluate(async () => {
      const source = document.getElementById('file').files[0]
      const canvas = document.createElement('canvas')
      const preview = await globalThis.ingest.openPDFPreview(source)
      try {
        await preview.render(1, canvas, 300)
        const firstWidth = canvas.width
        await preview.render(2, canvas, 420, AbortSignal.abort())
        const cancelledWidth = canvas.width
        await Promise.all([preview.render(1, canvas, 380), preview.render(3, canvas, 480), preview.render(2, canvas, 640)])
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
        return { pages: preview.pages, firstWidth, cancelledWidth, width: canvas.width, visible: pixels.some(v => v < 180) }
      } finally {
        await preview.close()
        await preview.close()
      }
    })
    assert.deepEqual(stats, { pages: 3, firstWidth: 300, cancelledWidth: 300, width: 640, visible: true })
    return stats
  })
  await verify('speech.vtt', data => data.marks === data.count && data.lastMark === 6.1)
  for (const [name, reason] of [['invalid-path.docx', /Unsafe path/], ['protected.epub', /protected chapters/]]) {
    await check('Reject ' + name, () => assert.rejects(file(name), reason))
  }
  await check('Cancel before import', async () => {
    await assert.rejects(page.evaluate(() => globalThis.ingest.importFile(new File(['hello'], 'a.txt'), { signal: AbortSignal.abort() })), /cancelled/)
  })
  if (available('austen.epub')) await verify('austen.epub', d => d.coverBytes && d.count > 100000 && d.sections > 50)
  if (available('melville.txt')) await verify('melville.txt', d => d.author === 'Herman Melville' && d.count > 195000 && d.sections > 130)
  }
  if (offline) {
    await check('Install current service worker with isolated test shell', async () => {
      await page.evaluate(async () => {
        await navigator.serviceWorker.register('/sw.js', { scope: '/' })
        await navigator.serviceWorker.ready
      })
      await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    })
    const verifyOfflineFixtures = async () => {
      await verify('scan.pdf', d => d.count === 19 && /library/i.test(d.first))
      await verify('speech.wav', d => d.marks === d.count && d.language === 'en' && /library/i.test(d.first), { asr: true })
    }
    await verifyOfflineFixtures()
    await check('Cache contains static resources only', async () => {
      const paths = await page.evaluate(async () => {
        const names = await caches.keys()
        return (await Promise.all(names.map(async name => (await (await caches.open(name)).keys()).map(req => new URL(req.url).pathname)))).flat()
      })
      assert.ok(paths.includes('/ingest/asr/manifest.json'))
      assert.ok(paths.some(path => path.startsWith('/ort/') && path.endsWith('.bin')))
      assert.ok(paths.some(path => path.startsWith('/ingest/ocr/')))
      assert.ok(paths.every(path => path === '/' + html || /^\/(?:assets|ingest|ort)\//.test(path)))
      return { staticFiles: paths.length }
    })
    await check('Reload with browser offline and HTTP server unavailable', async () => {
      disconnected = true
      await page.context().setOffline(true)
      await page.reload()
      await page.waitForFunction(() => !!globalThis.ingest)
      assert.equal(await page.evaluate(() => navigator.onLine), false)
    })
    await verifyOfflineFixtures()
    assert.deepEqual(offlineRequests, [])
  } else if (libri) {
    const chapters = JSON.parse(await readFile(resolve(cache, 'librispeech.json'), 'utf8'))
    for (const { file: name, reference, seconds, segments } of chapters) {
      assert.match(name, /^chapter-\d+\.wav$/)
      await check(name + ' ASR', async () => {
        const measured = await file(name, { asr: true, score: true, language: 'en' })
        assert.ok(measured.marks === measured.count && measured.valid && measured.count > 0)
        const metrics = score(reference, measured.hypothesis)
        delete measured.hypothesis
        return { ...measured, ...metrics, seconds, segments, realTimeFactor: measured.importMs / (seconds * 1000) }
      })
    }
    const sum = key => report.measurements.reduce((total, item) => total + item[key], 0)
    report.totals = {
      seconds: sum('seconds'), segments: sum('segments'), referenceWords: sum('referenceWords'), errors: sum('errors'),
      wer: sum('errors') / sum('referenceWords'), realTimeFactor: sum('importMs') / (1000 * sum('seconds')),
    }
    console.log('LibriSpeech', report.totals)
  } else if (extra.length) {
    for (const sample of extra) {
      if (sample.includes('/') || sample.includes('\\')) throw new Error('Place each sample in .cache/ingest/.')
      await verify(sample, d => d.marks === d.count, { asr: true, language })
    }
  } else if (!documents && available('speech.wav')) {
    if (!asr) for (const ext of ['wav', 'mp3', 'm4a', 'mp4', 'ogg']) {
      if (available('speech.' + ext)) await verify('speech.' + ext, d => d.marks === d.count && d.mediaBytes > 0, { sidecar: 'speech.vtt' })
    }
    assert.ok(!served.some(url => url.includes('/ingest/asr/')), 'Sidecar flow unexpectedly fetched speech recognition assets.')
    await verify('speech.wav', d => d.language === 'en' && d.marks === d.count && /morning|library|book/i.test(d.first), { asr: true })
    if (full) {
      for (const [sample, language] of [['english.wav', 'en'], ['spanish.wav', 'es'], ['french.wav', 'fr']]) {
        if (available(sample)) await verify(sample, d => d.language === language && d.marks === d.count, { asr: true })
      }
      for (const name of ['speech.mp3', 'speech.m4a', 'speech.mp4', 'speech.ogg', 'long.wav']) {
        if (available(name)) await verify(name, d => d.marks === d.count && /morning|library|book/i.test(d.first), { asr: true, language: 'en' })
      }
    }
  }
  if (!documents && !offline && !libri && !extra.length && available('apollo.mp3')) await verify('apollo.mp3', d => d.marks === d.count && d.count >= 5, { asr: true, language: 'en' })
  if (full && !asr && available('apollo.pdf')) await verify('apollo.pdf', d => d.count > 10000)
  assert.deepEqual(report.external, [])
} finally {
  await browser?.close()
  server.close()
  const scope = offline ? 'offline' : libri ? 'libri' : extra.length ? 'samples' : documents ? 'documents' : asr ? 'asr' : full ? 'full' : 'browser'
  await writeFile(resolve(cache, 'report-' + channel + (compareTiny ? '-tiny-' : '-') + scope + '.json'), JSON.stringify(report, null, 2))
  console.log(report.measurements.length + ' passed, ' + report.errors.length + ' failed.')
  if (report.errors.length) process.exitCode = 1
}
