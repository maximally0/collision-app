import { createEspeak, type Espeak } from '@spelling-creator/spellophone/browser'
import type { InferenceSession } from 'onnxruntime-web'
import { prepareRuntime } from '../core/runtime'
import { speechAsset } from './downloads'
import { renderInstant, renderKokoro, type KokoroContext } from './render'
import { dictionaryId, findVoice, voiceModel } from './voices'
import type { Lexicon } from './phonetics'
import type { LocalRequest, Progress, WorkerRequest, WorkerMessage } from './types'

let engine: Espeak | undefined
let model: { id: string; ort: KokoroContext['ort']; session: InferenceSession; gpu: boolean } | undefined
let dictionary: { id: string; data: Lexicon } | undefined
const styles = new Map<string, Float32Array>()
let gpuAvailable: boolean | undefined

async function canRunGpu() {
  if (gpuAvailable != null) return gpuAvailable
  // Avoid a large, slow shader compilation on headless/software adapters.
  type Adapter = { isFallbackAdapter?: boolean; info?: { isFallbackAdapter?: boolean } }
  const gpu = (navigator as { gpu?: { requestAdapter: () => Promise<Adapter | null> } }).gpu
  const adapter = await gpu?.requestAdapter().catch(() => null)
  gpuAvailable = !!adapter && !adapter.info?.isFallbackAdapter && !adapter.isFallbackAdapter
  return gpuAvailable
}

function emit(message: WorkerMessage) { self.postMessage(message) }

async function loadModel(id: string, gpu: boolean, status: Progress, signal: AbortSignal) {
  if (model?.id === id && model.gpu === gpu) return model
  if (model) {
    await model.session.release()
    model = undefined
  }
  const [buffer, ort] = await Promise.all([
    speechAsset(id, status, signal),
    gpu ? import('onnxruntime-web/webgpu') : import('onnxruntime-web/wasm'),
  ])
  signal.throwIfAborted()
  ort.env.wasm.wasmPaths = new URL('/ort/', self.location.href).href
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
  ort.env.logLevel = 'error'
  status(gpu ? 'Starting GPU narration' : 'Starting local narration')
  await prepareRuntime(ort.env.wasm, gpu, signal)
  signal.throwIfAborted()
  const session = await ort.InferenceSession.create(new Uint8Array(buffer), {
    executionProviders: gpu ? ['webgpu', 'wasm'] : ['wasm'],
    graphOptimizationLevel: 'all',
  })
  model = { id, ort, session, gpu }
  return model
}

async function generate(request: LocalRequest, signal: AbortSignal) {
  const { words, pitch, id } = request
  const status = (message: string) => emit({ id, status: message })
  const voice = findVoice(request.voice)
  signal.throwIfAborted()
  if (!engine) {
    status('Loading pronunciations')
    engine = await createEspeak({
      dataUrl: new URL('/speech/phonemes/', self.location.href),
      wasmUrl: new URL('/speech/phonemes/espeak-ng.wasm', self.location.href),
    })
  }
  await engine.loadLanguages([voice.language.split('-')[0]])
  signal.throwIfAborted()
  if (voice.provider === 'eSpeak NG') return renderInstant(words, voice, pitch, engine)

  const dict = dictionaryId(voice)
  if (dict && dict !== dictionary?.id) {
    const bytes = await speechAsset(dict, status, signal)
    dictionary = { id: dict, data: JSON.parse(new TextDecoder().decode(bytes)) }
  }
  if (!styles.has(voice.id)) {
    styles.set(voice.id, new Float32Array(await speechAsset(voice.id, status, signal)))
  }

  const localEngine = engine
  async function synthesizeWith(gpu: boolean) {
    const { ort, session } = await loadModel(voiceModel(voice), gpu, status, signal)
    const narration = await renderKokoro(words, voice, pitch, {
      engine: localEngine, lexicon: dict ? dictionary?.data : undefined,
      ort, session, styles: styles.get(voice.id)!, signal, onProgress: status,
    })
    narration.backend = gpu ? 'webgpu' : 'wasm'
    return narration
  }
  // Full Kokoro's mixed-precision graph is not portable to the WebGPU
  // execution provider. Avoid its expensive shader compilation and fallback.
  const compact = voiceModel(voice) === 'small'
  if (request.gpu && compact && await canRunGpu()) {
    try { return await synthesizeWith(true) } catch {
      signal.throwIfAborted()
      gpuAvailable = false
      status('GPU unavailable. Switching to CPU')
    }
  } else if (request.gpu) status(compact ? 'GPU unavailable. Using CPU' : 'Using CPU for this voice')
  return synthesizeWith(false)
}

// Model sessions and the pronunciation front end are stateful. A single lane
// prevents overlapping CPU jobs from competing with the player's media clock.
let queue = Promise.resolve()
const jobs = new Map<number, AbortController>()
self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data
  if ('cancel' in request) {
    jobs.get(request.cancel)?.abort()
    return
  }
  const { id } = request
  const job = new AbortController()
  jobs.set(id, job)
  queue = queue.then(async () => {
    try {
      const result = await generate(request, job.signal)
      if (!job.signal.aborted) emit({ id, result })
    } catch (error) {
      if (!job.signal.aborted) {
        const message = error instanceof Error ? error.message : 'Failed to generate narration.'
        emit({ id, error: message })
      }
    } finally {
      jobs.delete(id)
    }
  })
}
