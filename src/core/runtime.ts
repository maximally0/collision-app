/** Pinned WASM, divided into cacheable files to support hosts with smaller asset limits. */
interface RuntimeAsset {size:number;sha256:string;parts:string[]}
interface RuntimeTarget {wasmBinary?:ArrayBufferLike|Uint8Array}
const ready=new WeakMap<object,boolean>()

export async function prepareRuntime(target:RuntimeTarget,asyncify:boolean,signal?:AbortSignal){
  if(ready.get(target)===asyncify)return
  const file='ort-wasm-simd-threaded'+(asyncify?'.asyncify':'')+'.wasm'
  const base=new URL('/ort/',self.location.href)
  async function get(name:string){
    const res=await fetch(new URL(name,base),{signal,credentials:'omit',redirect:'error'})
    if(!res.ok)throw Error('Could not load the speech runtime. Reconnect and download offline tools.')
    return res
  }
  const {size,sha256,parts}:RuntimeAsset=await (await get(file+'.json')).json()
  if(!Number.isSafeInteger(size)||size<8||size>64000000||!Array.isArray(parts)||!parts.length||parts.length>12||
    !parts.every((name,i)=>name===file+'.'+sha256.slice(0,16)+'-'+i+'.bin'))throw Error('The local speech runtime index is invalid.')
  const pieces=await Promise.all(parts.map(async part=>new Uint8Array(await (await get(part)).arrayBuffer())))
  signal?.throwIfAborted()
  const bytes=new Uint8Array(size)
  let offset=0
  for(const piece of pieces){bytes.set(piece,offset);offset+=piece.byteLength}
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  if(offset!==size||hash!==sha256)throw Error('The local speech runtime is incomplete. Reconnect and reload Collision.')
  target.wasmBinary=bytes
  ready.set(target,asyncify)
}
