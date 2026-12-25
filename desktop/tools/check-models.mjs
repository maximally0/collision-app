/** Rehash the models that the running web server actually sends to clients. */
import { createRequire } from 'node:module'
import { checkModels } from './model-checks.mjs'

const origin = new URL(process.argv[2] || 'http://127.0.0.1:8080')
const speech = createRequire(import.meta.url)('../../src/speech/assets.json')
const stats = await checkModels(async path => {
  const url = new URL('/' + path, origin)
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + path)
  return new Uint8Array(await response.arrayBuffer())
}, speech)
console.log('Verified the served model bytes', stats)
