/** Package the opt-in extension without remote assets or store credentials. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zipSync, unzipSync } from 'fflate'
import sharp from 'sharp'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = resolve(root, 'extensions/clipper')
const destination = resolve(root, 'public/downloads')
const files = {}
for (const name of ['manifest.json', 'popup.html', 'popup.js', 'popup.css', 'capture.js']) {
  files[name] = Buffer.from((await readFile(resolve(source, name), 'utf8')).replaceAll('\r\n', '\n'))
}
const manifest = JSON.parse(files['manifest.json'])
if (manifest.permissions.join(',') !== 'activeTab,scripting' || manifest.host_permissions || manifest.content_scripts) {
  throw new Error('Clipper permissions changed. Review the requested permissions and update the documented privacy boundary.')
}
const icon = await readFile(resolve(root, 'public/icon.svg'))
for (const size of [16, 32, 48, 128]) {
  files['icon' + size + '.png'] = await sharp(icon).resize(size).png({ compressionLevel: 9 }).toBuffer()
}
for (const family of ['dm-sans', 'newsreader']) {
  const path = resolve(root, 'node_modules/@fontsource-variable/', family)
  files[family + '.woff2'] = await readFile(resolve(path, 'files/' + family + '-latin-wght-normal.woff2'))
  files[family + '-LICENSE.txt'] = await readFile(resolve(path, 'LICENSE'))
}
files['LICENSE.txt'] = Buffer.from((await readFile(resolve(root, 'LICENSE'), 'utf8')).replaceAll('\r\n', '\n'))
const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
const zip = zipSync(sorted, { level: 9, mtime: new Date(2001, 0, 1, 0, 0, 0) })
const verified = unzipSync(zip)
for (const [path, data] of Object.entries(files)) {
  if (!data.equals(verified[path])) throw new Error('Clipper package verification failed for ' + path)
}
await mkdir(destination, { recursive: true })
await writeFile(resolve(destination, 'collision-clipper.zip'), zip)
console.log('Collision Clipper ' + manifest.version + ', ' + zip.length + ' bytes, SHA-256 ' + createHash('sha256').update(zip).digest('hex'))
