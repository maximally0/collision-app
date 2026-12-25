import {connect,initialBooks, type Book} from './library'
import type { ImportedDocument } from '../ingest/types'

const MAGIC='COLLISION1'
const enc=new TextEncoder(),dec=new TextDecoder()
const cap=220*1024*1024
type Part={offset:number;length:number;type:string}
interface Item {book:Book;doc?:ImportedDocument;source?:Part;media?:Part;cover?:Part}
interface Header {format:1;items:Item[];removed:Record<string,number>;shelves:string[]}
const message='This library is too large for a single encrypted snapshot. Export large originals individually first.'
async function derive(password:string,salt:Uint8Array<ArrayBuffer>){
  if(password.length<10)throw Error('Use at least 10 characters for the backup passphrase.')
  const material=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},material,
    {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export async function encryptBuffer(input:ArrayBuffer,passphrase:string) {
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
  const key=await derive(passphrase,salt)
  const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(MAGIC)},key,input)
  return new Blob([MAGIC,salt,iv,ciphertext],{type:'application/octet-stream'})
}
export async function decryptBuffer(file:Blob,passphrase:string) {
  if(file.size>cap+128)throw Error(message)
  const start=MAGIC.length
  const bytes=new Uint8Array(await file.arrayBuffer())
  if(dec.decode(bytes.slice(0,start))!==MAGIC)throw Error('Select a Collision encrypted backup.')
  const key=await derive(passphrase,bytes.slice(start,start+16))
  try{
    return await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(start+16,start+28),additionalData:enc.encode(MAGIC)},key,bytes.slice(start+28))
  }catch{throw Error('Could not unlock this library. Check your passphrase and backup file.')}
}
export async function backup(password:string):Promise<Blob>{
  const db=await connect()
  const tx=db.transaction(['books','docs','removed','config'])
  const header:Header={format:1,items:[],removed:{},shelves:(await tx.objectStore('config').get('shelves') as string[])||[]}
  const objects:Blob[]=[]
  let offset=0
  const add=(blob?:Blob)=>{
    if(!blob)return
    const info:Part={offset,length:blob.size,type:blob.type}
    offset+=blob.size
    if(offset>cap)throw Error(message)
    objects.push(blob)
    return info
  }
  for(const id of await tx.objectStore('removed').getAllKeys())header.removed[id]=(await tx.objectStore('removed').get(id))!
  for(const book of await tx.objectStore('books').getAll()){
    const doc=await tx.objectStore('docs').get(book.id)
    const item:Item={book:{...book,cover:undefined},cover:add(book.cover)}
    if(doc){
      item.source=add(doc.source);item.media=add(doc.media)
      item.doc={...doc,cover:undefined,source:undefined,media:undefined}
    }
    header.items.push(item)
  }
  await tx.done
  const manifest=enc.encode(JSON.stringify(header))
  const size=new Uint8Array(4);new DataView(size.buffer).setUint32(0,manifest.length)
  const data=new Blob([size,manifest,...objects])
  if(data.size>cap)throw Error(message)
  return encryptBuffer(await data.arrayBuffer(),password)
}
function checkItem(item:Item){
  const {book:b,doc:d}=item
  const started=b.builtIn && initialBooks.some(v=>v.id===b.id)
  if(!(started||(/^[a-f0-9]{64}$/.test(b.id)&&!b.builtIn&&d?.chapters?.length))||
     typeof b.title!=='string'||typeof b.author!=='string'||!Number.isFinite(b.modified)||
     !Array.isArray(b.annotations)||!Array.isArray(b.history)||!Array.isArray(b.tags)||!Array.isArray(b.shelves)||
     !Number.isFinite(b.index)||!Number.isFinite(b.words)||b.words<=0)throw Error('Invalid document entry.')
  if(d){
    for(const c of d.chapters)if(typeof c.title!=='string'||!Array.isArray(c.paragraphs)||c.paragraphs.some(p=>typeof p!=='string'))throw Error('Invalid chapter data.')
    if(d.sourceURL&&!/^https?:\/\//i.test(d.sourceURL))delete d.sourceURL
  }
}
/** Last-modified wins per item, with tombstones. Everything commits atomically. */
export async function restore(file:Blob,password:string) {
  const raw=await decryptBuffer(file,password)
  const length=new DataView(raw).getUint32(0)
  if(length>raw.byteLength-4)throw Error('Invalid backup index.')
  const header=JSON.parse(dec.decode(new Uint8Array(raw,4,length))) as Header
  if(header.format!==1||!Array.isArray(header.items)||!Array.isArray(header.shelves)||!header.shelves.every(s=>typeof s==='string'))throw Error('Unsupported library version.')
  const data=new Blob([raw]).slice(length+4)
  const part=(p?:Part)=>{
    if(!p)return
    if(!Number.isSafeInteger(p.offset)||!Number.isSafeInteger(p.length)||p.offset<0||p.length<0||p.offset+p.length>data.size)throw Error('Invalid media index.')
    return data.slice(p.offset,p.offset+p.length,p.type)
  }
  for(const item of header.items){
    checkItem(item)
    item.book.cover=part(item.cover)
    if(item.doc){item.doc.source=part(item.source);item.doc.media=part(item.media);item.doc.cover=item.book.cover}
  }
  const db=await connect()
  const tx=db.transaction(['books','docs','removed','config'],'readwrite')
  const books=tx.objectStore('books'),docs=tx.objectStore('docs'),removed=tx.objectStore('removed')
  const shelves=await tx.objectStore('config').get('shelves') as string[]||[]
  await tx.objectStore('config').put([...new Set([...shelves,...header.shelves])],'shelves')
  let imported=0,deleted=0
  for(const [id,when] of Object.entries(header.removed||{})){
    if(!Number.isFinite(when))continue
    const current=await books.get(id)
    if(when<=Math.max(current?.modified||0,await removed.get(id)??0))continue
    await removed.put(when,id)
    if(current){await books.delete(id);await docs.delete(id);deleted++}
  }
  for(const {book,doc} of header.items){
    const local=await books.get(book.id)
    if(book.modified<=Math.max(local?.modified??-1,await removed.get(book.id)??-1))continue
    await removed.delete(book.id)
    await books.put(book)
    if(doc)await docs.put(doc,book.id)
    imported++
  }
  await tx.done
  return {imported,deleted}
}
export async function syncDav(endpoint:string,password:string,user:string,token:string){
  const url=new URL(endpoint)
  if(url.protocol!=='https:'||url.username||url.password||!url.pathname.endsWith('.collision'))throw Error('Use an HTTPS file URL ending in .collision, without embedded credentials.')
  const headers=new Headers()
  if(user&&token)headers.set('Authorization','Basic '+btoa(Array.from(enc.encode(user+':'+token),n=>String.fromCharCode(n)).join('')))
  const opts:RequestInit={headers,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(90000)}
  const response=await fetch(url,opts)
  let merged={imported:0,deleted:0}
  if(response.ok){
    const etag=response.headers.get('ETag')
    if(!etag||etag.startsWith('W/'))throw Error('The sync server must expose a strong ETag to avoid overwriting changes.')
    if(Number(response.headers.get('Content-Length'))>cap+128)throw Error(message)
    merged=await restore(await response.blob(),password)
    headers.set('If-Match',etag)
  }else if(response.status===404)headers.set('If-None-Match','*')
  else throw Error('Sync read failed ('+response.status+'). Check the file URL and credentials.')
  const body=await backup(password)
  const sent=await fetch(url,{...opts,method:'PUT',body,signal:AbortSignal.timeout(90000)})
  if(!sent.ok)throw Error(sent.status===412?'The remote library changed. Sync again to merge.':'Sync upload failed ('+sent.status+').')
  return merged
}
