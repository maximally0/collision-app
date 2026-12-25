import { _electron as electron } from 'playwright-core'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'collision-menu-'))
let runtime
let page
try {
  // Resolve the development Electron installation from the same locked tree
  // as Playwright. Its normal loader waits for the controller before app.ready.
  runtime = await electron.launch({
    args: [join(desktop, 'test/menu-host.cjs')],
    chromiumSandbox: true,
    downloadsPath: profile,
    env: { ...process.env, COLLISION_MENU_PROFILE: profile },
    timeout: 40_000,
  })
  page = await runtime.firstWindow({ timeout: 15_000 })
  page.setDefaultTimeout(12_000)
  page.setDefaultNavigationTimeout(12_000)
  page.on('pageerror', error => console.error('Renderer error', error.message))
  page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
  await page.getByTestId('library').first().waitFor({ state: 'visible' })
  const input = page.locator('#collision-open-local')
  await input.waitFor({ state: 'attached' })
  const command = accelerator => runtime.evaluate(({ Menu }, accelerator) => {
    const menu = Menu.getApplicationMenu()
    const open = menu.items.flatMap(item => item.submenu?.items ?? [])
      .find(item => item.accelerator === accelerator)
    if (!open) throw new Error('Missing native menu command ' + accelerator)
    open.click()
  }, accelerator)
  await command('CmdOrCtrl+Shift+O')
  const modal = page.locator('dialog.import-modal[open]')
  await modal.waitFor({ state: 'visible', timeout: 5_000 })
  await modal.getByRole('button', { name: 'Close', exact: true }).click()
  await modal.waitFor({ state: 'detached' })
  await page.evaluate(() => {
    document.addEventListener('change', event => {
      if (event.target.id !== 'collision-open-local') return
      const file = event.target.files[0]
      window.collisionTestSelection = {
        count: event.target.files.length, name: file.name, type: file.type,
        exposesPath: 'path' in file, privileged: Boolean(window.require || window.process),
      }
    }, { capture: true, once: true })
  })

  // Trigger the real Electron application menu. Playwright handles the picker,
  // so this check has no dependency on a native file browser or external data.
  const choosing = page.waitForEvent('filechooser', { timeout: 8_000 })
  await command('CmdOrCtrl+O')
  const picker = await choosing
  assert.equal(picker.isMultiple(), false)
  const passage = 'The old town library stood at the end of a quiet street. Books lined the tall windows and filled the room with the smell of paper.\n\nA small red bicycle waited beside the door.'
  const file = { name: 'Collision menu test.txt', mimeType: 'text/plain', buffer: Buffer.from(passage) }
  await picker.setFiles(file)
  await page.waitForFunction(() => Boolean(window.collisionTestSelection))
  assert.deepEqual(await page.evaluate(() => window.collisionTestSelection), {
    count: 1, name: file.name, type: file.mimeType, exposesPath: false, privileged: false,
  })
  await modal.locator('.picked-file').filter({ hasText: file.name }).waitFor({ state: 'visible' })
  assert.equal(await input.inputValue(), '')
  await modal.getByRole('button', { name: 'Add and open' }).click()
  await page.waitForURL(url => url.hash.startsWith('#book/'))
  const selected = page.url()
  await page.reload()
  await page.waitForFunction(() => document.title.includes('Collision menu test'))
  assert.equal(page.url(), selected)
  assert.equal(new URL(page.url()).protocol, 'collision:')
  console.log('Native menus opened, imported and restored one local document without exposing its filesystem path.')
  if (process.argv.includes('--play')) await checkReader(page, file.buffer)
} catch (error) {
  if (page && !page.isClosed()) {
    console.error('Reader state', await page.evaluate(() => ({
      title: document.title, hash: location.hash, modal: document.querySelector('dialog[open] h2')?.textContent,
      errors: [...document.querySelectorAll('[role=alert]')].map(el => el.textContent),
    })).catch(() => 'Unavailable'))
  }
  throw error
} finally {
  await runtime?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}

async function readExport(extension) {
  const path = join(profile, 'export' + extension)
  const deadline = performance.now() + 35_000
  while (performance.now() < deadline) {
    const file = await readFile(path).catch(() => null)
    if (file?.length) return file
    await wait(120)
  }
  throw new Error('Missing native export ' + extension)
}

async function checkReader(page, source) {
  const reader = page.getByTestId('reader')
  const play = page.getByTestId('play').first()
  const index = async () => Number(await reader.getAttribute('data-word-index'))
  const advanced = from => page.waitForFunction(start => {
    const alert = document.querySelector('.read-message [role="alert"]')
    if (alert) throw new Error(alert.textContent)
    const state = document.querySelector('[data-testid="reader"]')?.dataset
    return state?.phase === 'playing' && Number(state.wordIndex) >= start + 2
  }, from, { timeout: 60_000, polling: 60 })
  await reader.waitFor({ state: 'visible' })
  assert.equal(await reader.getAttribute('data-channel'), 'voice')
  assert.equal(await index(), 0)
  await page.keyboard.press('2')
  const focal = page.getByTestId('rsvp')
  await focal.waitFor({ state: 'visible' })
  const started = performance.now()
  await play.click()
  await advanced(0)
  const delay = Math.round(performance.now() - started)
  await page.keyboard.press('=')
  assert.equal(await page.getByRole('button', { name: 'Reading speed' }).textContent(), '1.1×')
  await play.click()
  await page.locator('[data-testid="reader"][data-phase="paused"]').waitFor()
  const stopped = await index()
  assert.equal(Number(await focal.getAttribute('data-word-index')), stopped)
  await page.keyboard.press('Shift+ArrowRight')
  await page.waitForFunction(at => document.querySelector('[data-testid="reader"]')?.dataset.wordIndex === String(at),
    stopped + 1)
  for (const [key, view] of [['1', 'page'], ['3', 'listen'], ['4', 'split'], ['2', 'focus']]) {
    await page.keyboard.press(key)
    await page.locator('.reader.' + view).waitFor({ state: 'visible' })
    assert.equal(await index(), stopped + 1)
    if (view === 'split') {
      await page.getByRole('button', { name: 'Save original', exact: true }).click()
      assert.deepEqual(await readExport('.txt'), source)
    }
  }
  await play.click()
  await advanced(stopped + 1)
  await play.click()
  await page.locator('[data-testid="reader"][data-phase="paused"]').waitFor()
  const saved = await index()
  await page.waitForFunction(at => new Promise((resolve, reject) => {
    const request = indexedDB.open('collision-library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const record = db.transaction('books').objectStore('books').get(location.hash.split('/')[1])
      record.onsuccess = () => { db.close(); resolve(record.result?.index === at) }
      record.onerror = () => { db.close(); reject(record.error) }
    }
  }), saved)
  await page.reload()
  await reader.waitFor({ state: 'visible' })
  assert.equal(await index(), saved)
  console.log('Local speech reached word 3 in ' + delay + ' ms. Rate change, seek, four views, resume and reload preserved word ' + (saved + 1) + '.')
  await page.getByRole('button', { name: 'Choose voice' }).click()
  await page.locator('.voice-title').filter({ hasText: 'Instant · English' }).click()
  assert.equal(await index(), saved)
  await page.getByRole('button', { name: 'More reading tools' }).click()
  await page.getByRole('button', { name: 'Export narration', exact: true }).click()
  await page.getByRole('button', { name: 'Generate and save WAV' }).click()
  const audio = await readExport('.wav')
  assert.equal(audio.toString('ascii', 0, 4), 'RIFF')
  assert.equal(audio.toString('ascii', 8, 12), 'WAVE')
  assert.equal(audio.readUInt32LE(4), audio.byteLength - 8)
  assert.ok(audio.byteLength > 48_000)
  console.log('Verified original document bytes, local voice switching and a ' + audio.byteLength + '-byte WAV export.')
}
