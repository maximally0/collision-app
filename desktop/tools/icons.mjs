/** Render native icon formats from Collision's single source of truth. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const out = join(root, '.cache/delivery/icons')
const base = await readFile(join(root, 'public/icon.svg'), 'utf8')
await mkdir(out, { recursive: true })
const png = new Map()
for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  const icon = new Resvg(base, { fitTo: { mode: 'width', value: size } }).render()
  if (icon.width !== size || icon.height !== size) throw new Error('Icon must have a square viewBox')
  png.set(size, icon.asPng())
}
await writeFile(join(out, 'icon.png'), png.get(512))

// A Windows icon directory followed by PNG frames. Zero encodes 256 px.
const frames = [16, 24, 32, 48, 64, 128, 256]
const header = Buffer.alloc(6 + 16 * frames.length)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(frames.length, 4)
let offset = header.length
for (const [i, size] of frames.entries()) {
  const at = 6 + 16 * i
  header[at] = header[at + 1] = size & 255
  header.writeUInt16LE(1, at + 4)
  header.writeUInt16LE(32, at + 6)
  header.writeUInt32LE(png.get(size).length, at + 8)
  header.writeUInt32LE(offset, at + 12)
  offset += png.get(size).length
}
await writeFile(join(out, 'icon.ico'), Buffer.concat([header, ...frames.map(n => png.get(n))]))

// Modern ICNS supports PNG representations for both 1x and Retina sizes.
function chunk(name, data) {
  const head = Buffer.alloc(8)
  head.write(name, 'ascii')
  head.writeUInt32BE(data.length + 8, 4)
  return Buffer.concat([head, data])
}
const representations = {
  icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
  ic11: 32, ic12: 64, ic13: 256, ic14: 512,
}
const records = Object.entries(representations).map(([type, size]) => chunk(type, png.get(size)))
await writeFile(join(out, 'icon.icns'), chunk('icns', Buffer.concat(records)))
console.log('Rendered native icons in ' + out)
