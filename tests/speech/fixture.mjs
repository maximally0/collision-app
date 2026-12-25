/**
 * Production browser fixtures run on a private loopback server. Only selected
 * public assets and the isolated Vite build are available to the test page.
 */
import { createServer } from 'node:http'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { build } from 'vite'
import { chromium } from '@playwright/test'

export const measurements = resolve('.cache/speech/measurements')

export async function openFixture(name, { singleThread = false, pwa = false } = {}) {
  if (!['harness', 'playback'].includes(name)) throw Error('Unknown fixture')
  const outDir = resolve('.cache/speech/browser-' + name)
  const sourceAssets = resolve('public')
  await mkdir(measurements, { recursive: true })
  await build({
    configFile: false, publicDir: false, worker: { format: 'es' }, logLevel: 'warn',
    build: {
      target: 'es2022', outDir,
      rolldownOptions: { input: resolve('tests/speech/' + name + '.html') },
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
    '.wasm': 'application/wasm', '.json': 'application/json', '.flac': 'audio/flac', '.mp3': 'audio/mpeg',
  }
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    if (url.pathname === '/favicon.ico') return response.writeHead(204).end()
    // Release packaging removes redundant, unsharded ORT fallback binaries.
    if (/^\/assets\/ort-wasm-.*\.wasm$/.test(url.pathname)) return response.writeHead(404).end()
    const root = /^\/(ort|narration|speech|audio)\//.test(url.pathname) ? sourceAssets : outDir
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
  try {
    const browser = await chromium.launch({ channel: process.env.COLLISION_BROWSER_CHANNEL || 'chrome', headless: true })
    return { browser, root, server }
  } catch (error) {
    server.close()
    throw error
  }
}
