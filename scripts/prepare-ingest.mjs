/** Copy browser worker dependencies from the locked npm tree. No CDN fallback. */
import { createHash } from 'node:crypto'
import { cp, mkdir, readdir, stat, readFile, writeFile, unlink } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const modules = join(root, 'node_modules')
const output = join(root, 'public')

async function stage(from, to) {
  const source = join(modules, from)
  const dest = join(output, to)
  await mkdir(dirname(dest), { recursive: true })
  await cp(source, dest, { recursive: true, force: true, filter: path => !/quickjs-eval\./.test(path) })
  const info = await stat(dest)
  if (info.isFile() && !info.size) throw new Error('Empty dependency ' + source)
}

for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await stage('pdfjs-dist/' + directory, 'ingest/pdf/' + directory)
}
await stage('pdfjs-dist/build/pdf.worker.min.mjs', 'ingest/pdf/pdf.worker.min.mjs')
for (const name of ['worker.min.js', 'worker.min.js.LICENSE.txt']) {
  await stage('tesseract.js/dist/' + name, 'ingest/ocr/' + name)
}
for (const name of await readdir(join(modules, 'tesseract.js-core'))) {
  if (/^tesseract-core(?:-(?:relaxed)?simd)?-lstm\.wasm\.js$/.test(name)) {
    await stage('tesseract.js-core/' + name, 'ingest/ocr/' + name)
  }
}
await stage('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'ingest/ocr/eng.traineddata.gz')

// The WebGPU entry point uses asyncify with ORT 1.31. Older WebKit and the
// CPU-only runtime can also use the standard SIMD build.
for (const prefix of ['ort-wasm-simd-threaded', 'ort-wasm-simd-threaded.asyncify']) {
  await stage('onnxruntime-web/dist/'+prefix+'.mjs','ort/'+prefix+'.mjs')
  const filename=prefix+'.wasm'
  const wasm=await readFile(join(modules,'onnxruntime-web/dist',filename))
  const sha256=createHash('sha256').update(wasm).digest('hex')
  const parts=[]
  const size=8*1024*1024
  for(let offset=0;offset<wasm.length;offset+=size){
    const part=filename+'.'+sha256.slice(0,16)+'-'+parts.length+'.bin'
    await writeFile(join(output,'ort',part),wasm.subarray(offset,offset+size))
    parts.push(part)
  }
  await writeFile(join(output,'ort',filename+'.json'),JSON.stringify({size:wasm.length,sha256,parts}))
  const prior=join(output,'ort',filename)
  const old=await readFile(prior).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(old&&old.equals(wasm))await unlink(prior)
}

for (const [pkg, target] of [
  ['pdfjs-dist', 'ingest/pdf'],
  ['tesseract.js', 'ingest/ocr'],
  ['tesseract.js-core', 'ingest/ocr'],
  ['onnxruntime-web', 'ort'],
]) {
  for (const name of await readdir(join(modules, pkg))) {
    if (/^(LICENSE|NOTICE)(?:\..*)?$/i.test(name)) await stage(pkg + '/' + name, target + '/' + pkg + '-' + name)
  }
}
console.log('Prepared local PDF, OCR and ONNX Runtime assets.')
