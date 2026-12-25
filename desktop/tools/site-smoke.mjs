/**
 * Probe the real container or a deployed HTTPS origin with the root Playwright
 * dependency. This intentionally runs in a new profile without stored content.
 */
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { inventory } from './artifacts.mjs'

const base = new URL(process.argv[2] ?? 'http://localhost:8080')
const { homepage, version } = createRequire(import.meta.url)('../package.json')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /content security policy/i.test(message.text())) errors.push(message.text())
  })
  const home = await page.goto(base.href)
  assert.equal(home?.status(), 200)
  assert.match(await page.title(), /Collision/i)
  await page.locator('#downloads').waitFor({ state: 'attached' })
  const links = await page.locator('#downloads a').evaluateAll(items => items.map(item => item.href))
  const release = homepage + '/releases/download/v' + version + '/'
  const names = [...Object.values(inventory(version)).flat(), 'SHA256SUMS.txt']
  for (const name of names) assert.ok(links.includes(release + name), 'Missing release link for ' + name)
  const reader = await page.goto(new URL('/app/', base).href)
  assert.equal(reader?.status(), 200)
  await page.getByTestId('library').first().waitFor({ state: 'visible' })
  await page.getByTestId('import').first().waitFor({ state: 'visible' })
  await page.getByTestId('import').first().click()
  await page.locator('dialog.import-modal[open]').waitFor({ state: 'visible' })
  await page.keyboard.press('Escape')
  await page.locator('dialog.import-modal[open]').waitFor({ state: 'detached' })
  const assets = await page.evaluate(async () => {
    const result = await fetch('/speech/phonemes/espeak-ng.wasm')
    // Seek a fresh audio URL. Unlike media files, a dynamically compressed
    // WASM representation may legitimately be returned in full by Nginx.
    const range = await fetch('/narration/preview-af_msa.flac?seek=1', {
      headers: { Range: 'bytes=0-3' }, cache: 'no-store',
    })
    const registration = document.querySelector('link[rel="manifest"]')
    if (!registration) throw new Error('Missing web app manifest')
    const manifest = await fetch(registration.href).then(r => r.json())
    return {
      secure: isSecureContext, crossOriginIsolated, wasm: WebAssembly.validate(await result.arrayBuffer()),
      audioRange: { status: range.status, header: await range.text().then(text => text.slice(0, 4)) },
      start: manifest.start_url,
    }
  })
  assert.equal(assets.secure, true)
  assert.equal(assets.crossOriginIsolated, true)
  assert.equal(assets.wasm, true)
  assert.deepEqual(assets.audioRange, { status: 206, header: 'fLaC' })
  assert.ok(assets.start, 'Missing start URL')
  await page.waitForFunction(() => navigator.serviceWorker?.controller?.state === 'activated', undefined, {
    timeout: 120_000, polling: 150,
  })
  const cached = await page.evaluate(async () => {
    const { version, shell } = await fetch('/offline-index.json').then(r => r.json())
    const cache = await caches.open('collision-shell-' + version)
    const paths = new Set((await cache.keys()).map(request => new URL(request.url).pathname))
    return { count: paths.size, missing: shell.filter(path => !paths.has(path)) }
  })
  assert.deepEqual(cached.missing, [], 'Incomplete offline app shell')
  await context.setOffline(true)
  const restored = await page.reload({ waitUntil: 'domcontentloaded' })
  assert.equal(restored?.fromServiceWorker(), true)
  await page.getByTestId('library').first().waitFor({ state: 'visible' })
  assert.equal(await page.evaluate(async () => {
    const voice = await fetch('/narration/preview-af_msa.flac')
    return voice.ok && (await voice.arrayBuffer()).byteLength > 1_000
  }), true)
  assert.deepEqual(errors, [])
  console.log('Checked release URLs, marketing site, importer, WASM and offline reload in Chrome', assets, cached)
} finally { await browser.close() }
