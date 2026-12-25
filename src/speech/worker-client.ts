import type { LocalRequest, Narration, Progress, WorkerMessage } from './types'
import { findVoice, voiceModel } from './voices'

interface Waiting {
  status: Progress
  done: (result: Narration) => void
  fail: (reason: unknown) => void
}
let worker: Worker | undefined
let current = 0
let releaseTimer: ReturnType<typeof setTimeout> | undefined
let abandoned: string | undefined
const waiting = new Map<number, Waiting>()

function engineFor(id: string) {
  const voice = findVoice(id)
  return voice.provider === 'Kokoro' ? voiceModel(voice) : 'instant'
}

export function stopSpeechWorker(reason: unknown = new DOMException('Speech stopped', 'AbortError')) {
  clearTimeout(releaseTimer)
  worker?.terminate()
  worker = undefined
  abandoned = undefined
  for (const job of waiting.values()) job.fail(reason)
  waiting.clear()
  clearTimeout(releaseTimer)
}

function getWorker() {
  if (worker) return worker
  const next = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module', name: 'Collision narration' })
  next.onmessage = (event: MessageEvent<WorkerMessage>) => {
    const message = event.data
    const job = waiting.get(message.id)
    if (!job) return
    if ('status' in message) job.status(message.status)
    else if ('error' in message) job.fail(new Error(message.error))
    else job.done(message.result)
  }
  next.onerror = event => {
    event.preventDefault()
    if (worker === next) stopSpeechWorker(new Error('The local voice engine stopped. Try an Instant voice or reload Collision.'))
  }
  next.onmessageerror = () => {
    if (worker === next) stopSpeechWorker(new Error('The local voice engine returned unreadable data.'))
  }
  worker = next
  return next
}

export function renderLocal(request: Omit<LocalRequest, 'id'>, status: Progress, signal: AbortSignal) {
  signal.throwIfAborted()
  // A synchronous ONNX pass may hold the old worker's event loop for several
  // seconds. A switch to another model would discard its weights anyway.
  // Reuse warm weights for a same-model seek and respect any other listeners.
  if (!waiting.size && abandoned && abandoned !== engineFor(request.voice)) stopSpeechWorker()
  abandoned = undefined
  clearTimeout(releaseTimer)
  const target = getWorker()
  const id = ++current
  return new Promise<Narration>((resolve, reject) => {
    function finish() {
      waiting.delete(id)
      signal.removeEventListener('abort', abort)
      if (!waiting.size) releaseTimer = setTimeout(() => stopSpeechWorker(), 180_000)
    }
    function abort() {
      finish()
      if (!waiting.size && target === worker) abandoned = engineFor(request.voice)
      target.postMessage({ cancel: id })
      reject(signal.reason)
    }
    waiting.set(id, {
      status,
      done(value) { finish(); resolve(value) },
      fail(reason) { finish(); reject(reason) },
    })
    signal.addEventListener('abort', abort, { once: true })
    target.postMessage({ ...request, id })
  })
}
