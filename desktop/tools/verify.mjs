import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { inventory, verify } from './artifacts.mjs'

const desktop = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(desktop, 'package.json'), 'utf8'))
const [target = 'all', folder] = process.argv.slice(2)
const groups = inventory(version)
const names = target === 'all' ? Object.values(groups).flat() : groups[target]
if (!Array.isArray(names)) throw new Error('Unknown platform ' + target)
const location = resolve(folder || join(desktop, '../artifacts', target === 'all' ? 'release' : 'desktop'))
if (target === 'all') {
  const extras = (await readdir(location)).filter(name => !names.includes(name) && name !== 'SHA256SUMS.txt')
  if (extras.length) throw new Error('Unexpected files in release directory: ' + extras.join(', '))
}

const rows = []
for (const file of names.sort()) {
  const asset = await verify(join(location, file))
  rows.push(asset.sha256 + '  ' + asset.name)
  console.log(asset.name + '  ' + asset.bytes + ' bytes  ' + asset.sha256)
}
if (target === 'all') await writeFile(join(location, 'SHA256SUMS.txt'), rows.join('\n') + '\n')
