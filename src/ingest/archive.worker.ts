import { unzipSync } from 'fflate'

const MB = 1024 * 1024

self.onmessage = async (event: MessageEvent<{ file: File; only?: string }>) => {
  const { file, only } = event.data
  try {
    let total = 0
    let entries = 0
    const paths = new Set<string>()
    const result = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter({ name, originalSize, size, compression }) {
        if (++entries > 12_000) throw new Error('Too many records inside this archive.')
        if (!name || name.length > 1024 || /(?:^|\/)\.\.(?:\/|$)|^[\\/]|[:\\\x00-\x1f]/.test(name)) {
          throw new Error('Unsafe path in the document archive.')
        }
        if (name.endsWith('/')) return false
        if (paths.has(name)) throw new Error('Duplicate filenames inside this document.')
        paths.add(name)
        const wanted = only ? name === only : (
          /^(?:META-INF\/(?:container|encryption)\.xml|docProps\/core\.xml|word\/(?:document|styles)\.xml|ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|slides\/(?:slide\d+\.xml|_rels\/slide\d+\.xml\.rels)|notesSlides\/notesSlide\d+\.xml))$/i.test(name)
          || /\.(?:x?html?|xht|opf|ncx)$/i.test(name)
          || /(?:cover|thumbnail)[^/]{0,128}\.(?:jpe?g|png|webp)$/i.test(name)
        )
        if (!wanted) return false
        const picture = /\.(?:jpe?g|png|webp)$/i.test(name)
        if (picture && originalSize > 4 * MB) return false
        if (compression !== 0 && compression !== 8) throw new Error('Unsupported document compression.')
        if (compression === 0 && originalSize !== size) throw new Error('Invalid stored entry length.')
        total += originalSize
        if (!Number.isSafeInteger(total) || originalSize > 24 * MB || total > 56 * MB) {
          throw new Error('The expanded document exceeds the import safety limit. Try a smaller export.')
        }
        return true
      },
    })
    const buffers = Array.from(new Set(Object.values(result).map(value => value.buffer)))
    self.postMessage({ files: result }, { transfer: buffers })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Invalid archive.' })
  }
}
