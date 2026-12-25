import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { HOME, ORIGIN, CSP, isReaderUrl, isRepositoryLink, resolveAsset, byteRange, makeHandler } from '../protocol.cjs'

test('only Collision reader pages are eligible for navigation and permissions', () => {
  for (const suffix of ['', '?id=abc', '#book', 'index.html']) assert.equal(isReaderUrl(HOME + suffix), true)
  for (const raw of ['not a url', ORIGIN, ORIGIN + '/other', 'file:///app/', 'https://app/app/', 'collision://other/app/']) {
    assert.equal(isReaderUrl(raw), false, raw)
  }
  assert.equal(isRepositoryLink('https://github.com/maximally0/collision-app/releases'), true)
  assert.equal(isRepositoryLink('https://github.com/maximally0/collision-app2'), false)
  assert.equal(isRepositoryLink('https://github.com.evil.example/maximally0/collision-app'), false)
  assert.equal(isRepositoryLink('http://github.com/maximally0/collision-app'), false)
})

test('the asset boundary handles invalid paths without exposing filesystem locations', () => {
  const root = join(tmpdir(), 'collision-assets')
  assert.equal(resolveAsset(root, HOME), join(root, 'app', 'index.html'))
  assert.equal(resolveAsset(root, ORIGIN + '/assets/my%20voice.wasm?v=2'), join(root, 'assets', 'my voice.wasm'))
  for (const raw of [
    'file:///app/index.html', 'https://app/fonts/a.otf', 'collision://x/app/index.html',
    'collision://app:8080/index.html', 'collision://a@app/index.html', ORIGIN + '/.env',
    ORIGIN + '/invalid%00', ORIGIN + '/bad%ZZ', ORIGIN + '/%2Fabsolute',
    ORIGIN + '/assets/%2e%2e%2Fsecret', ORIGIN + '/assets/%5csecret', ORIGIN + '/C%3A/profile',
  ]) assert.equal(resolveAsset(root, raw), null, raw)
  assert.doesNotMatch(CSP, /'unsafe-eval'/)
  assert.match(CSP, /frame-ancestors 'self'/)
  assert.match(CSP, /media-src 'self' blob: data:;/)
  assert.match(CSP, /object-src 'none'/)
})

test('audio seeking validates byte ranges and clamps final offsets', () => {
  assert.deepEqual(byteRange(null, 0), { start: 0, end: -1, partial: false })
  assert.deepEqual(byteRange('bytes=2-', 7), { start: 2, end: 6, partial: true })
  assert.deepEqual(byteRange('bytes=-3', 7), { start: 4, end: 6, partial: true })
  assert.deepEqual(byteRange('bytes=3-90', 7), { start: 3, end: 6, partial: true })
  assert.deepEqual(byteRange('bytes=-99', 7), { start: 0, end: 6, partial: true })
  for (const v of ['bytes=-', 'bytes=8-', 'bytes=4-3', 'bytes=-0', 'bytes=0-2,3-6', 'other=0-1']) {
    assert.equal(byteRange(v, 7), null)
  }
})

test('the private origin streams large files, keeps MIME types and rejects missing data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'collision-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const payload = Buffer.alloc(2 ** 22).fill('abcdef')
  await mkdir(join(root, 'app'))
  await Promise.all([
    writeFile(join(root, 'app/index.html'), 'reader'),
    writeFile(join(root, 'voice.wasm'), payload),
    writeFile(join(root, 'model.bin'), 'local'),
    writeFile(join(root, 'preview.flac'), 'sample'),
  ])
  const get = makeHandler(root)
  const load = (pathname, init) => get(new Request(ORIGIN + pathname, init))
  const page = await load('/app/')
  assert.equal(await page.text(), 'reader')
  assert.equal(page.headers.get('content-security-policy'), CSP)
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(page.headers.get('cross-origin-opener-policy'), 'same-origin')
  assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp')
  const full = await load('/voice.wasm')
  assert.equal(full.headers.get('content-type'), 'application/wasm')
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), payload)
  const partial = await load('/voice.wasm', { headers: { Range: 'bytes=2-6' } })
  assert.equal(partial.status, 206)
  assert.equal(partial.headers.get('content-range'), 'bytes 2-6/' + payload.length)
  assert.equal(await partial.text(), 'cdefa')
  const head = await load('/model.bin', { method: 'HEAD' })
  assert.equal(head.headers.get('content-length'), '5')
  assert.equal(head.body, null)
  const audio = await load('/preview.flac', { headers: { Range: 'bytes=-3' } })
  assert.equal(audio.headers.get('content-type'), 'audio/flac')
  assert.equal(await audio.text(), 'ple')
  assert.equal((await load('/model.bin', { headers: { Range: 'bytes=9-' } })).status, 416)
  assert.equal((await load('/model.bin', { method: 'POST' })).status, 405)
  assert.equal((await load('/missing')).status, 404)
})
