import {createHash} from 'node:crypto'
import {readdir,readFile,writeFile,unlink} from 'node:fs/promises'
const hash=createHash('sha256')
// Rolldown also emits fallback ORT binaries. Our workers use the verified
// chunks from /ort/. Drop only exact, hash-checked duplicates from this build.
for(const file of await readdir('dist/assets')){
  const found=file.match(/^(ort-wasm-simd-threaded(?:\.asyncify)?)-[\w-]+\.wasm$/)
  if(!found)continue
  const index=JSON.parse(await readFile('dist/ort/'+found[1]+'.wasm.json','utf8'))
  const duplicate='dist/assets/'+file
  if(createHash('sha256').update(await readFile(duplicate)).digest('hex')!==index.sha256)throw Error('WASM build mismatch '+file)
  await unlink(duplicate)
}
const files=(await readdir('dist',{recursive:true,withFileTypes:true})).filter(entry=>entry.isFile()).map(entry=>entry.parentPath.replaceAll('\\','/').split('dist').at(-1)+'/'+entry.name).sort()
const shell=[],tools=[]
for(const name of files){
  if(name==='/_headers'||name==='/_redirects'||name==='/sw.js'||name==='/offline-index.json'||name.endsWith('.map'))continue
  if(name.startsWith('/speech/')&&!name.startsWith('/speech/phonemes/')) continue
  if((name.startsWith('/demo/')&&!name.endsWith('.webp'))||name.startsWith('/downloads/')||name.startsWith('/licenses/')||name.includes('third-party-licenses'))continue
  hash.update(name).update(await readFile('dist'+name))
  if(name.startsWith('/ingest/')||name.startsWith('/ort/')&&name.includes('asyncify')||name.endsWith('.wasm')&&!name.startsWith('/speech/phonemes/')&&!name.startsWith('/ort/'))tools.push(name)
  else shell.push(name.replace(/index\.html$/,''))
}
const template=await readFile('scripts/sw-template.js','utf8')
const version=hash.update(template).digest('hex').slice(0,16)
await writeFile('dist/sw.js',template.replace('__BUILD__',version).replace('/*__PRECACHE__*/',JSON.stringify(shell)))
await writeFile('dist/offline-index.json',JSON.stringify({version,tools,shell}))
console.log('Offline build',version,shell.length,'shell files +',tools.length,'on-demand assets')
