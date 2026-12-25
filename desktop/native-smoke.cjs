const { app } = require('electron')
const { HOME, ORIGIN } = require('./protocol.cjs')
const fs = require('node:fs')
const path = require('node:path')

// This function runs inside Chromium, in a disposable profile with all network
// access blocked. Its inputs are fixed in code and never supplied by a document.
async function checkRenderer() {
  const started = performance.now()
  const find = name => document.querySelector('[data-testid="' + name + '"]')
  while (!(find('library') && find('import')) && performance.now() - started < 18_000) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const speech = '/speech/phonemes/espeak-ng.wasm'
  const input = document.getElementById('collision-open-local')
  const wasm = await fetch(speech)
  const bytes = await wasm.arrayBuffer()
  const ocr = new Uint8Array(await (await fetch('/ingest/ocr/eng.traineddata.gz')).arrayBuffer())
  // Decode an actual local narration sample without playing through the host speakers.
  const voice = await fetch('/narration/preview-af_msa.flac')
  const decoder = new OfflineAudioContext(1, 1, 24000)
  const clip = await decoder.decodeAudioData(await voice.arrayBuffer())
  const slice = await fetch(speech, { headers: { Range: 'bytes=0-3' } })
  const prefix = [...new Uint8Array(await slice.arrayBuffer())].join(',')
  // Exercise the installed assets through the private origin in addition to
  // the exhaustive build-time digest verification of all packaged parts.
  const runtime = await (await fetch('/ort/ort-wasm-simd-threaded.wasm.json')).json()
  const runtimePart = await fetch('/ort/' + runtime.parts[0], { headers: { Range: 'bytes=0-3' } })
  const runtimePrefix = [...new Uint8Array(await runtimePart.arrayBuffer())].join(',')
  const asr = await (await fetch('/ingest/asr/manifest.json')).json()
  const modelPart = asr.files['onnx/encoder_model_quantized.onnx'].parts[0]
  const fragment = await (await fetch('/ingest/asr/' + modelPart)).arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', fragment)
  const shardHash = [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('')
  const denied = await fetch('/__collision_missing_asset__')
  const marker = 'collision-release-test'
  localStorage.setItem(marker, 'ok')
  await new Promise((resolve, reject) => {
    const db = indexedDB.open(marker, 1)
    db.onerror = () => reject(db.error)
    db.onsuccess = () => { db.result.close(); resolve() }
  })
  const workerUrl = URL.createObjectURL(new Blob(['self.postMessage("ready")'], { type: 'text/javascript' }))
  const worker = new Worker(workerUrl)
  const workerOk = await new Promise(resolve => {
    worker.addEventListener('message', e => resolve(e.data === 'ready'))
    worker.addEventListener('error', () => resolve(false))
    setTimeout(() => resolve(false), 5_000)
  })
  worker.terminate()
  URL.revokeObjectURL(workerUrl)
  find('import')?.click()
  const modalStart = performance.now()
  while (!document.querySelector('dialog.import-modal[open]') && performance.now() - modalStart < 4_000) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const modal = document.querySelector('dialog.import-modal[open]')
  const importer = Boolean(modal?.querySelector('input[type=file][multiple]'))
  modal?.querySelector('button[aria-label="Close"]')?.click()
  return {
    secure: window.isSecureContext,
    crossOriginIsolated: window.crossOriginIsolated && typeof SharedArrayBuffer === 'function',
    library: Boolean(find('library')?.getBoundingClientRect().width),
    import: Boolean(find('import') && !find('import').disabled),
    importer,
    filePicker: input instanceof HTMLInputElement && input.type === 'file' &&
      !input.multiple && !input.webkitdirectory && input.accept.includes('.epub') && input.accept.includes('.pdf'),
    isolated: typeof window.require === 'undefined' && typeof window.process === 'undefined',
    storage: localStorage.getItem(marker) === 'ok' && (await indexedDB.databases()).some(db => db.name === marker),
    noServiceWorker: !navigator.serviceWorker?.controller,
    audio: typeof AudioContext === 'function' && typeof AudioWorkletNode === 'function',
    narration: voice.headers.get('content-type') === 'audio/flac' && clip.duration > 1 &&
      clip.getChannelData(0).some(sample => Math.abs(sample) > 0.01),
    wasm: wasm.ok && wasm.headers.get('content-type') === 'application/wasm' && WebAssembly.validate(bytes),
    runtime: runtimePart.status === 206 && runtimePrefix === '0,97,115,109',
    model: modelPart === shardHash + '-0.bin',
    range: slice.status === 206 && prefix === '0,97,115,109',
    streamed: ocr.length > 2 * 1024 * 1024 && ocr[0] === 31 && ocr[1] === 139,
    missing: denied.status === 404,
    worker: workerOk,
    origin: location.origin,
  }
}

async function run(win) {
  const output = path.join(app.getPath('userData'), 'native-smoke.json')
  const result = {
    version: app.getVersion(), platform: process.platform, arch: process.arch,
    electron: process.versions.electron, chromium: process.versions.chrome,
    packaged: app.isPackaged, outgoingRequests: 0, errors: [],
  }
  let finished = false
  function finish(success, error) {
    if (finished) return
    finished = true
    if (error) result.errors.push(String(error))
    result.ok = success
    fs.writeFileSync(output, JSON.stringify(result, null, 2))
    app.exit(success ? 0 : 1)
  }
  setTimeout(() => finish(false, 'Startup timed out'), 45_000)
  const contents = win.webContents
  contents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_, done) => {
    result.outgoingRequests++
    done({ cancel: true })
  })
  contents.on('render-process-gone', (_, details) => finish(false, details.reason))
  contents.on('console-message', event => {
    if (event.level === 'error' && result.errors.length < 8) result.errors.push(event.message.slice(0, 300))
  })
  try {
    await win.loadURL(HOME)
    const { origin, ...checks } = await contents.executeJavaScript('(' + checkRenderer.toString() + ')()')
    result.checks = { ...checks, origin: origin === ORIGIN }
    finish(Object.values(result.checks).every(Boolean) && result.outgoingRequests === 0 && !result.errors.length)
  } catch (error) { finish(false, error.message) }
}

module.exports = { run }
