import { open, lstat } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename } from 'node:path'

export function inventory(version) {
  const prefix = 'Collision-' + version + '-'
  const entries = {
    'windows-x64': ['exe', 'msi'], 'windows-arm64': ['exe'],
    'macos-x64': ['dmg'], 'macos-arm64': ['dmg'],
    'linux-x64': ['AppImage', 'deb', 'rpm'], 'docker-amd64': ['tar.gz'],
  }
  return Object.fromEntries(Object.entries(entries).map(([target, formats]) =>
    [target, formats.map(format => prefix + target + '.' + format)]))
}

function contains(bytes, signature, offset = 0) {
  const magic = Buffer.from(signature, 'hex')
  return bytes.subarray(offset, offset + magic.length).equals(magic)
}

export function identify(head, tail) {
  if (contains(head, '4d5a')) return 'exe'
  if (contains(head, 'd0cf11e0a1b11ae1')) return 'msi'
  if (contains(head, 'edabeedb')) return 'rpm'
  if (head.toString('ascii', 0, 21) === '!<arch>\ndebian-binary') return 'deb'
  if (contains(head, '7f454c4602') && contains(head, '414902', 8)) return 'AppImage'
  if (contains(tail, '6b6f6c79')) return 'dmg'
  if (contains(head, '1f8b08')) return 'tar.gz'
  return null
}

export async function verify(file) {
  const name = basename(file)
  const info = await lstat(file)
  if (!info.isFile() || info.size < 10 * 1024 ** 2) throw new Error('Invalid release size for ' + name)
  const handle = await open(file, 'r')
  try {
    const head = Buffer.alloc(64)
    const tail = Buffer.alloc(512)
    await handle.read(head, 0, head.length, 0)
    await handle.read(tail, 0, tail.length, info.size - tail.length)
    const type = identify(head, tail)
    if (!type || !name.endsWith('.' + type)) throw new Error('Invalid file type for ' + name)
  } finally { await handle.close() }

  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return { name, bytes: info.size, sha256: hash.digest('hex') }
}
