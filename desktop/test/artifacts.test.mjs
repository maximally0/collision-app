import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { identify, inventory, verify } from '../tools/artifacts.mjs'

test('the release contract covers all 8 native packages and the Docker image exactly once', () => {
  const outputs = Object.values(inventory('1.0.0')).flat()
  assert.equal(new Set(outputs).size, 9)
  assert.ok(outputs.includes('Collision-1.0.0-windows-arm64.exe'))
  assert.ok(outputs.includes('Collision-1.0.0-macos-x64.dmg'))
  assert.ok(outputs.includes('Collision-1.0.0-linux-x64.AppImage'))
  assert.ok(outputs.includes('Collision-1.0.0-docker-amd64.tar.gz'))
})

test('identify release signatures and reject ordinary web pages', () => {
  const empty = Buffer.alloc(512)
  const starts = {
    exe: '4d5a', msi: 'd0cf11e0a1b11ae1', rpm: 'edabeedb',
    AppImage: '7f454c4602010100414902', 'tar.gz': '1f8b08',
  }
  for (const [name, magic] of Object.entries(starts)) {
    assert.equal(identify(Buffer.from(magic, 'hex'), empty), name)
  }
  assert.equal(identify(empty, Buffer.from('koly')), 'dmg')
  assert.equal(identify(Buffer.from('!<arch>\ndebian-binary   '), empty), 'deb')
  assert.equal(identify(Buffer.from('<!doctype html>'), empty), null)
})

test('release checksum covers all bytes and rejects truncation and mismatched extensions', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'collision-digest-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const source = join(folder, 'digest-test.tar.gz')
  const wrong = join(folder, 'digest-test.rpm')
  const data = Buffer.alloc(10 * 1024 * 1024 + 9, 0x67)
  data.set([0x1f, 0x8b, 0x08])
  await writeFile(source, data.subarray(0, 30))
  await assert.rejects(verify(source), /Invalid release size/)
  await writeFile(source, data)
  const result = await verify(source)
  assert.equal(result.bytes, data.length)
  assert.equal(result.name, 'digest-test.tar.gz')
  assert.equal(result.sha256, createHash('sha256').update(data).digest('hex'))
  await rename(source, wrong)
  await assert.rejects(verify(wrong), /Invalid file type/)
})
