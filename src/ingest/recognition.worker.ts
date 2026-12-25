import {
  AutomaticSpeechRecognitionPipeline, env, WhisperForConditionalGeneration, WhisperProcessor,
  Tensor, WhisperTokenizer, WhisperFeatureExtractor,
  type ProgressInfo,
} from '@huggingface/transformers'
import { recognizeWindow } from './recognition-quality'

// Set these in a dedicated worker. A reader's speech provider can have its
// own runtime options, and a transcript must never be sent to an external API.
env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = '/ingest/asr/'
env.useWasmCache = false
if (!/^https?:$/.test(self.location.protocol)) env.useBrowserCache = false
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = new URL('/ort/', self.location.href).href
  env.backends.onnx.wasm.numThreads = globalThis.crossOriginIsolated ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1
  env.backends.onnx.wasm.proxy = false
}

async function load() {
  // Avoid remote model discovery. The bundled files and model class are
  // known ahead of time, including the processor and tokenizer.
  const options = {
    local_files_only: true,
    progress_callback: (event: ProgressInfo) => {
      if (event.status === 'progress') self.postMessage({ kind: 'progress', file: event.file, bytes: event.loaded })
    },
  }
  async function json(name: string) {
    const response = await fetch('/ingest/asr/whisper-tiny/' + name, { credentials: 'omit' })
    if (!response.ok) throw new Error('Missing transcription pack. Load it online before using it offline.')
    return response.json()
  }
  const [model, vocabulary, config, extraction] = await Promise.all([
    WhisperForConditionalGeneration.from_pretrained('whisper-tiny', { ...options, device: 'wasm', dtype: 'q8' }),
    json('tokenizer.json'), json('tokenizer_config.json'), json('preprocessor_config.json'),
  ])
  const tokenizer = new WhisperTokenizer(vocabulary, config)
  const processor = new WhisperProcessor({}, { tokenizer, feature_extractor: new WhisperFeatureExtractor(extraction) }, null)
  const pipeline = new AutomaticSpeechRecognitionPipeline({
    task: 'automatic-speech-recognition', model, processor, tokenizer,
  })
  // Transformers.js 4.3 defaults to English when no language is provided.
  // Follow Whisper's detect_language step once per recording. Run just the
  // start-of-transcript token and compare only the language token scores.
  async function detectLanguage(samples: Float32Array) {
    const config = model.generation_config as unknown as {
      decoder_start_token_id: number
      lang_to_id: Record<string, number>
    }
    const { input_features } = await processor(samples)
    const decoder_input_ids = new Tensor('int64', BigInt64Array.of(BigInt(config.decoder_start_token_id)), [1, 1])
    const output = await model.forward({ input_features, decoder_input_ids })
    try {
      const logits = output.logits.data as Float32Array
      let language = ''
      let best = -Infinity
      for (const [key, token] of Object.entries(config.lang_to_id)) {
        if (logits[token]! > best) {
          language = key.slice(2, -2)
          best = logits[token]!
        }
      }
      if (!language) throw new Error('Choose a spoken language for this recording.')
      return language
    } finally {
      input_features.dispose()
      decoder_input_ids.dispose()
      for (const tensor of Object.values(output)) if (tensor instanceof Tensor) tensor.dispose()
    }
  }
  return { pipeline, detectLanguage }
}

let recognizer: Awaited<ReturnType<typeof load>> | undefined
let language: string | undefined
self.onmessage = async ({ data }: MessageEvent<{ samples: Float32Array; language?: string }>) => {
  try {
    if (!recognizer) recognizer = await load()
    self.postMessage({ kind: 'working' })
    language ||= data.language && data.language !== 'auto'
      ? data.language.split('-')[0] : await recognizer.detectLanguage(data.samples)
    const { pipeline } = recognizer
    const output = await recognizeWindow(data.samples, async samples => {
      const result = await pipeline(samples, {
        return_timestamps: 'word', task: 'transcribe', language,
      })
      return result.chunks || []
    })
    self.postMessage({ kind: 'done', chunks: output.words, uncertain: output.uncertain, language })
  } catch (error) {
    self.postMessage({ kind: 'error', message: error instanceof Error ? error.message : 'Could not transcribe recording.' })
  }
}
