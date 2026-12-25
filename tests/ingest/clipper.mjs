/**
 * Exercise the actual MV3 popup from the generated zip using Chromium's
 * extension action test command. Only this isolated profile and a local
 * synthetic article are used. No user profile or OS clipboard access.
 */
import { chromium } from '@playwright/test'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cache = resolve(root, '.cache/ingest')
await mkdir(cache, { recursive: true })
const dir = await mkdtemp(resolve(cache, 'clipper-'))
const unpacked = resolve(dir, 'extension')
const downloads = resolve(dir, 'downloads')
await mkdir(unpacked)
await mkdir(downloads)
const files = unzipSync(await readFile(resolve(root, 'public/downloads/collision-clipper.zip')))
for (const [name, bytes] of Object.entries(files)) {
  assert.match(name, /^[a-zA-Z0-9-]+\.[a-z0-9]+$/)
  await writeFile(resolve(unpacked, name), bytes)
}
const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']))
assert.deepEqual(manifest.permissions, ['activeTab', 'scripting'])
assert.equal(manifest.host_permissions, undefined)
assert.equal(manifest.background, undefined)

async function until(callback, label, wait = 12_000) {
  const start = performance.now()
  while (performance.now() - start < wait) {
    const value = await callback()
    if (value) return value
    await pause(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

const context = await chromium.launchPersistentContext(resolve(dir, 'profile'), {
  headless: true, channel: 'chromium', downloadsPath: downloads, acceptDownloads: true,
  args: ['--enable-unsafe-extension-debugging', '--disable-extensions-except=' + unpacked, '--load-extension=' + unpacked],
})
try {
  const page = context.pages()[0] || await context.newPage()
  const browser = context.browser()
  const cdp = await browser.newBrowserCDPSession()
  console.log('Isolated Chrome for Testing', browser.version())
  const fixture = 'https://article.example/the-tides?fictional=test#top'
  const fragment = '<!doctype html><html lang="en"><head><meta name="author" content="Morgan Reed">' +
    '<title>The coast</title></head><body><nav>Site navigation</nav><article>' +
    '<h1>A map of the tides</h1><p id="excerpt">Every morning <span aria-hidden="true">Omit this</span>the water writes a new line in the sand.</p>' +
    '<p>The line tells you where the shore was, not where it will be.</p>' +
    '<input value="excluded"><div hidden>Invisible</div><form>Form field</form><aside>Related stories</aside>' +
    '<h2>Arrival</h2><p>A visible &lt;tag&gt; stays text &amp; remains readable.</p>' +
    '</article><footer>Footer</footer></body></html>'
  const unexpected = []
  await context.route('**/*', request => {
    const url = request.request().url()
    if (url.startsWith('https://article.example/the-tides')) return request.fulfill({ body: fragment, contentType: 'text/html' })
    if (url.includes('chrome-extension://') || url.startsWith('blob:')) return request.continue()
    if (!url.endsWith('favicon.ico')) unexpected.push(url)
    return request.abort()
  })
  await page.goto(fixture)
  await page.locator('#excerpt').evaluate(node => {
    const range = document.createRange()
    range.setStart(node.firstChild, 6)
    range.setEnd(node.lastChild, node.lastChild.length - 1)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
  })
  const { extensions } = await cdp.send('Extensions.getExtensions')
  const extension = extensions.find(item => item.name === manifest.name)
  assert.ok(extension?.enabled, 'The packaged extension did not load')
  const id = extension.id
  const targets = async () => (await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos
  const tab = await until(async () => (await targets()).find(t => t.type === 'tab' && t.url.includes('article.example')), 'test tab')
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true })
  await cdp.send('Extensions.triggerAction', { id, targetId: tab.targetId })
  const popup = await until(async () => (await targets()).find(t => t.url === 'chrome-extension://' + id + '/popup.html'), 'native toolbar popup')
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: popup.targetId, flatten: false })
  let index = 0
  async function popupCommand(method, params = {}) {
    const requestId = ++index
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cdp.off('Target.receivedMessageFromTarget', onMessage); reject(new Error('Timeout: ' + method)) }, 8000)
      function onMessage(event) {
        if (event.sessionId !== sessionId) return
        const message = JSON.parse(event.message)
        if (message.id !== requestId) return
        clearTimeout(timer)
        cdp.off('Target.receivedMessageFromTarget', onMessage)
        if (message.error) reject(new Error(message.error.message))
        else resolve(message.result)
      }
      cdp.on('Target.receivedMessageFromTarget', onMessage)
    })
    await cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: requestId, method, params }) })
    return response
  }
  async function read(expression) {
    const result = await popupCommand('Runtime.evaluate', { expression, userGesture: true, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception.description)
    return result.result.value
  }
  await until(() => read('document.querySelector("#preview")?.hidden === false'), 'article extraction')
  const query = selector => read('document.querySelector("' + selector + '").innerText')
  const selection = await query('#excerpt')
  assert.equal(selection, 'morning the water writes a new line in the sand')
  // Verify the text handed to the browser without touching the user's clipboard.
  await read('Object.defineProperty(navigator, "clipboard", {value:{writeText:async text => { window.testText=text }}}); true')
  await read('document.querySelector("#copy").click()')
  assert.equal(await read('window.testText'), selection)
  await read('document.querySelector("#article").click()')
  const title = await query('#title')
  const excerpt = await query('#excerpt')
  assert.equal(title, 'A map of the tides')
  assert.ok(excerpt.includes('The line tells you'))
  assert.doesNotMatch(excerpt, /excluded|Invisible|Omit this|Related stories|Form field|Footer|Site navigation/)
  assert.equal(await read('document.querySelector("#link").checked'), false)
  await read('document.fonts.ready.then(() => true)')
  const screenshot = await popupCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  await writeFile(resolve(cache, 'clipper.png'), Buffer.from(screenshot.data, 'base64'))
  await read('document.querySelector("#link").click(); document.querySelector("#save").click()')
  const name = await until(async () => (await readdir(downloads)).find(file => file.endsWith('.html')), 'native HTML download')
  const saved = await readFile(resolve(downloads, name), 'utf8')
  assert.ok(saved.includes('https://article.example/the-tides"'))
  assert.ok(saved.includes('Morgan Reed'))
  assert.ok(saved.includes('&lt;tag&gt;'))
  assert.doesNotMatch(saved, /<script|<input|<iframe|fictional=test|#top|Invisible|Omit this|Related stories|Form field|Footer|Site navigation/)
  await writeFile(resolve(cache, 'clipped.html'), saved)
  assert.deepEqual(unexpected, [])
  console.log(JSON.stringify({ title, articleWords: await query('#count'), selection, name, bytes: saved.length, externalRequests: unexpected.length }))
} finally {
  await context.close()
}
