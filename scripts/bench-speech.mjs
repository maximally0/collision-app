/**
 * Runs real local inference in an isolated build of the browser speech module.
 * node scripts/bench-speech.mjs [--languages] [--stress] [--gpu] [--single-thread] [--pwa]
 * Optional COLLISION_BROWSER_CHANNEL names an installed Playwright channel.
 * All results stay in the project cache. No cloud credentials are read.
 */
import { createServer } from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { extname, resolve, sep } from 'node:path'
import { build } from 'vite'
import { chromium } from '@playwright/test'

const outDir = resolve('.cache/speech/browser')
const measurements = resolve('.cache/speech/measurements')
const sourceAssets = resolve('public')
const flags = new Set(process.argv.slice(2))
const singleThread = flags.has('--single-thread')
const gpu = flags.has('--gpu')
const withLanguages = flags.has('--languages')
const stress = flags.has('--stress')
const pwa = flags.has('--pwa')
await mkdir(measurements, { recursive: true })
await build({
  configFile: false, publicDir: false, worker: { format: 'es' }, logLevel: 'warn',
  build: {
    target: 'es2022', outDir,
    rolldownOptions: { input: resolve('tests/speech/harness.html') },
  },
})
// Exercise the same service worker as the application, using just the
// production speech build and its dependencies as the install manifest.
if (pwa) {
  const paths = async (base, dir = '') => {
    const files = await readdir(resolve(base, dir), { recursive: true, withFileTypes: true })
    return files.filter(file => file.isFile()).map(file =>
      '/' + resolve(file.parentPath, file.name).slice(base.length + 1).split(sep).join('/'))
  }
  const shell = [
    ...(await paths(outDir)).filter(url => !url.endsWith('.wasm')),
    ...await paths(sourceAssets, 'narration'),
    ...await paths(sourceAssets, 'speech/phonemes'),
    ...(await paths(sourceAssets, 'ort')).filter(url => !url.includes('asyncify')),
  ]
  const template = await readFile('scripts/sw-template.js', 'utf8')
  await writeFile(resolve(outDir, 'sw.js'),
    template.replace('__BUILD__', 'speech-test').replace('/*__PRECACHE__*/', JSON.stringify(shell)))
}
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json', '.flac': 'audio/flac',
}
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  const root = /^\/(ort|narration|speech)\//.test(url.pathname) ? sourceAssets : outDir
  const file = resolve(root, '.' + url.pathname)
  if (!file.startsWith(root + sep) || !existsSync(file) || file.endsWith(sep)) {
    response.writeHead(404).end()
    return
  }
  if (!singleThread) {
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  }
  response.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream')
  response.setHeader('Content-Security-Policy', "default-src 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval' blob:; media-src 'self' blob:")
  createReadStream(file).on('error', () => response.destroy()).pipe(response)
})
await new Promise(resolveReady => server.listen(0, '127.0.0.1', resolveReady))
const root = 'http://127.0.0.1:' + server.address().port
const browser = await chromium.launch({ channel: process.env.COLLISION_BROWSER_CHANNEL || 'chrome', headless: true })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  const external = []
  const runtimes = new Set()
  const warnings = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', event => {
    // ORT writes severity W diagnostics to stderr. Keep the known mixed-node
    // placement warning in the report without classifying it as an exception.
    if (event.text().includes('[W:onnxruntime:') && event.text().includes('VerifyEachNodeIsAssignedToAnEp]')) {
      const warning = event.text().split('VerifyEachNodeIsAssignedToAnEp] ').at(-1).replace(/\x1b\[[0-9;]*m/g, '')
      if (!warnings.includes(warning)) warnings.push(warning)
      return
    }
    if (event.type() === 'error' && !/Failed to load resource/.test(event.text())) errors.push(event.text())
    if (event.type() === 'log') console.log(event.text())
  })
  page.on('request', request => {
    if (/^https?:/.test(request.url()) && !request.url().startsWith(root + '/')) external.push(request.url())
    if (/\.(wasm|mjs)$/.test(request.url())) runtimes.add(request.url().replace(root, ''))
  })
  await page.goto(root + '/tests/speech/harness.html')
  await page.waitForFunction(() => window.harness)
  await page.getByRole('button').click()
  const config = await page.evaluate(() => ({
    isolated: window.crossOriginIsolated, cores: navigator.hardwareConcurrency,
    webgpu: !!navigator.gpu, wasm: !!window.WebAssembly,
  }))
  const results = { browser: browser.version(), cpu: cpus()[0]?.model, config, gpuRequested: gpu, runs: [] }
  if (pwa) {
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
      await window.harness.speech.downloadVoice('af_msa')
    })
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await context.setOffline(true)
    const response = await page.reload()
    if (!response?.fromServiceWorker()) throw Error('The offline speech fixture did not come from the worker.')
    await page.waitForFunction(() => window.harness)
    await page.getByRole('button').click()
    results.offlineLaunch = await page.evaluate(async () => {
      const { speech } = window.harness
      const cacheNames = await caches.keys()
      const shell = await caches.open(cacheNames.find(key => key.startsWith('collision-shell-')))
      const saved = await speech.isVoiceDownloaded('af_msa')
      if (!saved || navigator.onLine || !navigator.serviceWorker.controller) throw Error('Offline setup failed')
      return { online: navigator.onLine, shellFiles: (await shell.keys()).length, saved }
    })
    console.log('Fresh offline navigation', JSON.stringify(results.offlineLaunch))
  }

  // Previews, including pitch changes, must not download neural weights.
  results.previews = await page.evaluate(async () => {
    const { speech } = window.harness
    const local = speech.voices.filter(voice => !voice.cloud)
    const decoder = new OfflineAudioContext(1, 1, 24000)
    let seconds = 0
    for (const voice of local) {
      const clip = await speech.previewVoice(voice.id)
      if (clip.cache !== 'bundled') throw Error('Preview missing for ' + voice.id)
      const decoded = await decoder.decodeAudioData(await clip.blob.arrayBuffer())
      if (Math.abs(decoded.duration - clip.duration) > 0.001) throw Error('Preview mismatch for ' + voice.id)
      seconds += decoded.duration
    }
    const shifted = await speech.previewVoice('af_heart', { pitch: 3 })
    const wav = await decoder.decodeAudioData(await shifted.blob.arrayBuffer())
    if (shifted.cache !== 'bundled' || Math.abs(wav.duration - shifted.duration) > 0.001) throw Error('Pitch preview failed')
    if (await speech.isVoiceDownloaded('af_heart')) throw Error('Preview downloaded a voice')
    return { count: local.length, seconds, pitchSeconds: wav.duration }
  })
  console.log('Verified local previews', JSON.stringify(results.previews))

  // Verify a committed FLAC, the real audio playback clock and a timed seek.
  results.bundled = await page.evaluate(async () => {
    const { speech, sample, atTime } = window.harness
    const { start, end } = sample.chunks[0]
    const clip = await speech.synthesize(sample.tokens.slice(start, end), { voice: speech.defaultVoice })
    if (clip.cache !== 'bundled') throw Error('The bundled starter story did not match the player chunk.')
    const url = URL.createObjectURL(clip.blob)
    const player = new Audio(url)
    try {
      await new Promise((resolve, reject) => {
        player.addEventListener('loadedmetadata', resolve, { once: true })
        player.addEventListener('error', () => reject(Error('FLAC decode failed')), { once: true })
      })
      const durationErrorMs = Math.abs(player.duration - clip.duration) * 1000
      if (durationErrorMs > 1) throw Error('FLAC metadata duration mismatch')
      const seekErrors = []
      for (const i of [5, 21, 13, 1, 0]) {
        const offset = clip.marks[i].start
        await new Promise(resolve => {
          player.addEventListener('seeked', resolve, { once: true })
          player.currentTime = offset
        })
        seekErrors.push(Math.abs(player.currentTime - offset) * 1000)
      }
      player.preservesPitch = true
      const output = document.querySelector('output')
      let last = 0
      const lag = []
      await player.play()
      await new Promise(resolve => {
        function update() {
          const t = player.currentTime
          const i = atTime(clip.marks, t)
          if (i > last) {
            output.textContent = sample.tokens[i].text
            lag.push((t - clip.marks[i].start) * 1000 / player.playbackRate)
            last = i
            if (i === 8) player.playbackRate = 1.5
            if (i === 20) player.playbackRate = 0.9
          }
          if (player.ended) resolve()
          else requestAnimationFrame(update)
        }
        requestAnimationFrame(update)
      })
      lag.sort((a, b) => a - b)
      return {
        source: clip.cache, durationErrorMs, maxSeekErrorMs: Math.max(...seekErrors),
        words: clip.marks.length, observedTransitions: lag.length,
        medianClockLagMs: lag[Math.floor(lag.length * 0.5)],
        p95ClockLagMs: lag[Math.ceil(lag.length * 0.95) - 1], maxClockLagMs: Math.max(...lag),
      }
    } finally {
      player.pause()
      URL.revokeObjectURL(url)
    }
  })
  console.log('Starter story', JSON.stringify(results.bundled))

  const benchmark = async (voice, line, language, tag, extra = {}) => {
    const row = await page.evaluate(async ({ voice, line, language, tag, gpu, extra }) => {
      const { speech, prepare } = window.harness
      const words = prepare({ language, chapters: [{ title: '', paragraphs: [line] }] }).tokens
      const options = { voice, gpu, documentId: tag, ...extra }
      const before = performance.now()
      const clip = await speech.synthesize(words, options)
      const elapsed = performance.now() - before
      if (clip.marks.length !== words.length || !clip.marks.every((mark, i) =>
        mark.end >= mark.start && (!i || mark.start === clip.marks[i - 1].end))) throw Error('Word ownership error')
      const context = new OfflineAudioContext(1, 1, 24000)
      const decoded = await context.decodeAudioData(await clip.blob.arrayBuffer())
      if (Math.abs(decoded.duration - clip.duration) > 0.001) throw Error('Decoded waveform duration mismatch')
      const peak = decoded.getChannelData(0).reduce((n, v) => Math.max(n, Math.abs(v)), 0)
      if (peak < 0.005 || peak > 0.881) throw Error('Invalid signal range')
      const cachedStart = performance.now()
      const again = await speech.synthesize(words, options)
      const cachedMs = performance.now() - cachedStart
      if (again.cache !== 'saved' || again.duration !== clip.duration) throw Error('Audio cache miss')
      const timing = {}
      if (tag.startsWith('voice-')) {
        const url = URL.createObjectURL(clip.blob)
        const player = new Audio(url)
        const lag = [], relative = []
        let last = 0
        try {
          await player.play()
          await new Promise(resolve => {
            function update() {
              const now = player.currentTime
              const index = window.harness.atTime(clip.marks, now)
              if (index > last) {
                const mark = clip.marks[index]
                document.querySelector('output').textContent = words[index].text
                lag.push((now - mark.start) * 1000)
                relative.push((now - mark.start) / (mark.end - mark.start))
                last = index
              }
              if (player.ended) resolve()
              else requestAnimationFrame(update)
            }
            requestAnimationFrame(update)
          })
          if (!lag.length) throw Error('No word updates observed')
          const quantile = (values, q) => Number(values.sort((a, b) => a - b)[Math.ceil(values.length * q) - 1].toFixed(4))
          timing.observedTransitions = lag.length
          timing.medianClockLagMs = quantile(lag, 0.5)
          timing.p95ClockLagMs = quantile(lag, 0.95)
          timing.p95FractionOfWord = quantile(relative, 0.95)
        } finally {
          player.pause()
          URL.revokeObjectURL(url)
        }
      }
      return {
        tag, voice, language, generated: clip.cache, source: clip.source, backend: clip.backend,
        ms: Math.round(elapsed), audioSeconds: Number(clip.duration.toFixed(4)),
        rtf: Number((elapsed / (1000 * clip.duration)).toFixed(4)),
        cacheHitMs: Math.round(cachedMs), words: words.length,
        nativeMarks: clip.marks.filter(mark => mark.confidence === 1).length, peak: Number(peak.toFixed(3)), ...timing,
      }
    }, { voice, line, language, tag, gpu, extra })
    results.runs.push(row)
    console.log(JSON.stringify(row))
  }
  await benchmark('instant-en', 'A small red boat was waiting.', 'en', 'instant')
  await benchmark('af_msa', 'The old train left the station just before the sun came up.', 'en', 'cold')
  await benchmark('af_msa', 'Much later, we walked along the old road together.', 'en', 'warm')
  await context.setOffline(true)
  await benchmark('af_msa', 'You can read this sentence without a connection.', 'en', 'offline')
  await context.setOffline(false)
  await benchmark('af_msa', 'A warm light filled the room.', 'en', 'transpose', { pitch: 3 })
  if (stress) {
    await benchmark('af_msa', 'Dr. Ana Reyes paid $12.50 for 3 books. The U.S. price rose 5% in 2024.', 'en', 'expansions')
    await benchmark('af_msa', Array(9).fill('They could see the distant hills through the open window.').join(' '), 'en', 'long')
  }

  results.lifecycle = await page.evaluate(async () => {
    const { speech } = window.harness
    if (!await speech.isVoiceDownloaded('af_msa')) throw Error('Downloaded model unavailable')
    const words = 'A small book can change a life.'.split(' ').map(text => ({ text, spoken: text }))
    const controller = new AbortController()
    const options = { voice: 'instant-en', documentId: 'private' }
    const work = speech.synthesize(words, options)
    const second = speech.synthesize(words, { ...options, signal: controller.signal })
    controller.abort()
    const aborted = await second.catch(error => error.name)
    await work
    if (aborted !== 'AbortError') throw Error('Cancellation failed')
    const many = Array.from({ length: 12 }, () => words).flat()
    const file = await speech.exportSpeech(many, options)
    const wav = await file.arrayBuffer()
    if (new DataView(wav).getUint32(40, true) + 44 !== file.size) throw Error('Malformed export')
    const decoded = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(wav)
    const chapter = window.harness.sample.chapters[0]
    const slices = window.harness.sample.tokens.slice(chapter.start, chapter.end)
    const chapterWav = await speech.exportSpeech(slices, { voice: speech.defaultVoice })
    const chapterAudio = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await chapterWav.arrayBuffer())
    let chapterSeconds = 0
    for await (const { clip } of speech.streamSpeech(slices, { voice: speech.defaultVoice })) {
      if (clip.cache !== 'bundled') throw Error('Chapter export missed the bundled clip')
      chapterSeconds += clip.duration
    }
    if (Math.abs(chapterAudio.duration - chapterSeconds) > 0.001) throw Error('Chapter export length mismatch')
    const before = (await speech.speechCacheUsage()).clips
    await speech.clearDocumentSpeech('private')
    const after = (await speech.speechCacheUsage()).clips
    if (before <= after || after === 0) throw Error('Scope deletion failed')
    await speech.removeVoice('af_msa')
    if (await speech.isVoiceDownloaded('af_msa')) throw Error('Voice removal failed')
    return { aborted, exportBytes: file.size, exportSeconds: decoded.duration, chapterSeconds, before, after }
  })
  if (withLanguages) {
    for (const [voice, line, lang] of [
      ['af_heart', 'The train left the station.', 'en'],
      ['bm_george', 'A bell rang across the river.', 'en'],
      ['ef_dora', 'La casa tiene una puerta azul.', 'es'],
      ['ff_siwis', 'Le jardin est en fleurs.', 'fr'],
      ['if_sara', 'La porta della casa è verde.', 'it'],
      ['pf_dora', 'A porta da casa está aberta.', 'pt'],
      ['hf_alpha', 'आज मौसम बहुत अच्छा है।', 'hi'],
    ]) await benchmark(voice, line, lang, 'voice-' + voice)
    await page.evaluate(async () => {
      const { speech } = window.harness
      await speech.removeVoice('af_heart')
      if (!await speech.isVoiceDownloaded('ff_siwis')) throw Error('Shared model removed too early')
    })
  }
  await page.evaluate(async () => {
    const { speech } = window.harness
    await speech.clearSpeechCache()
    await speech.removeAllVoices()
    if ((await speech.speechCacheUsage()).clips !== 0) throw Error('Cache clear failed')
  })
  if (errors.length || external.length) throw Error(JSON.stringify({ errors, external }))
  results.runtimes = [...runtimes]
  results.warnings = warnings
  const readings = [results.bundled, ...results.runs.filter(row => 'observedTransitions' in row)]
  results.timingTarget = {
    observed: readings.reduce((n, row) => n + row.observedTransitions, 0),
    expected: readings.reduce((n, row) => n + row.words - 1, 0),
    misses: readings.filter(row => row.observedTransitions !== row.words - 1 || !(row.p95ClockLagMs < 50))
      .map(row => row.tag || 'starter'),
  }
  const name = pwa ? 'pwa' : gpu ? 'gpu' : singleThread ? 'single' : withLanguages ? 'languages' : stress ? 'stress' : 'isolated'
  await writeFile(resolve(measurements, name + '.json'), JSON.stringify(results, null, 2))
  console.log('Browser narration functional checks passed. No external requests.')
  if (results.timingTarget.misses.length) {
    console.warn('Playback missed transitions or the 50 ms p95 target', JSON.stringify(results.timingTarget))
    process.exitCode = 1
  } else console.log('Observed all transitions. Per-clip p95 stayed below 50 ms.', JSON.stringify(results.timingTarget))
} finally {
  await browser.close()
  server.close()
}
