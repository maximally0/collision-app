import { openDB, type DBSchema } from 'idb'
import type { ImportedDocument } from '../ingest/types'
import type { Preset, View, Channel } from '../core/preferences'
import catalogue from '../content/catalogue.json'
import { sample } from '../content/sample'

export interface Annotation {
  id:string; kind:'bookmark'|'highlight'|'note'; at:number; end:number
  chapter:string; quote:string; note:string; color:string; created:number
}
export interface Activity {time:number;index:number;mode:Channel;view:View}
export interface Book {
  id:string;title:string;author:string;format:string;language:string;words:number
  excerpt:string;cover?:Blob;art?:string;builtIn:boolean
  opened:number;imported:number;modified:number;index:number;completed:boolean
  tags:string[];shelves:string[];favorite:boolean;queued:number
  annotations:Annotation[];history:Activity[];positionMode?:Channel
}
interface Database extends DBSchema{
  books:{key:string;value:Book}
  docs:{key:string;value:ImportedDocument}
  config:{key:string;value:unknown}
  removed:{key:string;value:number}
}
const database=()=>openDB<Database>('collision-library',1,{
  upgrade(db){
    db.createObjectStore('books',{keyPath:'id'})
    db.createObjectStore('docs')
    db.createObjectStore('config')
    db.createObjectStore('removed')
  },
  blocking(_,__,event){(event.target as IDBDatabase).close()},
})
let instance:ReturnType<typeof database>|null=null
export const connect=()=>instance??=database()
export const initialBooks:Book[]=[{id:'north',title:sample.title,author:sample.author!,words:485,excerpt:sample.chapters[0].paragraphs[0]},...catalogue].map((entry,i)=>({
  ...entry,art:entry.id,language:'en',format:i?'Book':'Story',builtIn:true,opened:0,imported:0,modified:0,index:0,completed:false,
  tags:[],shelves:[],favorite:false,queued:0,annotations:[],history:[],
}))
export async function initLibrary() {
  const db=await connect()
  const tx=db.transaction(['books','config'],'readwrite')
  const store=tx.objectStore('config'), books=tx.objectStore('books')
  if(!await store.get('initialized')){
    await Promise.all(initialBooks.map(book=>books.put(book)))
    await store.put(true,'initialized')
  }
  const result=await books.getAll()
  await tx.done
  return result
}
export async function restoreSamples(){
  const db=await connect()
  const tx=db.transaction(['books','removed'],'readwrite')
  for(const item of initialBooks){
    if(!await tx.objectStore('books').getKey(item.id)){
      await tx.objectStore('books').put({...item,modified:Date.now()})
      await tx.objectStore('removed').delete(item.id)
    }
  }
  await tx.done
}
export async function getBookDocument(book:Book):Promise<ImportedDocument>{
  if(book.id==='north')return {...sample,title:book.title,author:book.author}
  if(book.builtIn){
    if(!catalogue.some(item=>item.id===book.id))throw Error('This edition is unavailable.')
    const response=await fetch('/books/'+book.id+'.json')
    if(!response.ok)throw Error('This book could not be opened. Reconnect to save it offline.')
    return {...await response.json(),title:book.title,author:book.author}
  }
  const doc=await (await connect()).get('docs',book.id)
  if(!doc)throw Error('This document has been removed.')
  return {...doc,title:book.title,author:book.author}
}
export async function fingerprint(doc:ImportedDocument) {
  const normalized=doc.chapters.flatMap(c=>c.paragraphs).join(' ').normalize('NFKC').replace(/\s+/gu,' ').trim()
  const digest=async (input:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',input)),n=>n.toString(16).padStart(2,'0')).join('')
  if(!doc.media)return digest(new TextEncoder().encode(normalized).buffer)
  // Compare every media byte, in bounded slices so a long recording need not
  // fit in memory at once. Equal transcript text alone does not imply equal sound.
  const chunks:string[]=[]
  const size=4*1024*1024
  for(let at=0;at<doc.media.size;at+=size)chunks.push(await digest(await doc.media.slice(at,at+size).arrayBuffer()))
  return digest(new TextEncoder().encode(JSON.stringify([normalized,doc.media.size,chunks])).buffer)
}
export async function insertDocument(doc:ImportedDocument,words?:number){
  const id=await fingerprint(doc)
  const db=await connect()
  const tx=db.transaction(['books','docs','removed'],'readwrite')
  const existing=await tx.objectStore('books').get(id)
  if(existing){await tx.done;return {book:existing,duplicate:true}}
  const now=Date.now()
  const book:Book={
    id,title:doc.title,author:doc.author||'',format:doc.format,language:doc.language,
    words:words??doc.chapters.reduce((n,c)=>n+c.paragraphs.reduce((m,p)=>m+p.split(/\s+/).length,0),0),
    cover:doc.cover,excerpt:doc.chapters[0].paragraphs[0].slice(0,160),builtIn:false,
    opened:0,imported:now,modified:now,index:0,completed:false,tags:[],shelves:[],favorite:false,queued:0,annotations:[],history:[],
  }
  await Promise.all([tx.objectStore('books').add(book),tx.objectStore('docs').add(doc,id),tx.objectStore('removed').delete(id),tx.done])
  return {book,duplicate:false}
}
export async function updateBook(id:string,changes:Partial<Book>) {
  const db=await connect()
  const tx=db.transaction('books','readwrite')
  const current=await tx.store.get(id)
  if(!current)return
  const next={...current,...changes,id,modified:Date.now()}
  await tx.store.put(next)
  await tx.done
  return next
}
export async function removeBook(id:string) {
  const tx=(await connect()).transaction(['books','docs','removed'],'readwrite')
  await Promise.all([tx.objectStore('books').delete(id),tx.objectStore('docs').delete(id),tx.objectStore('removed').put(Date.now(),id),tx.done])
}
export async function getOption<T>(key:string,fallback:T):Promise<T> {
  return (await (await connect()).get('config',key) as T|undefined)??fallback
}
export async function saveOption(key:string,value:unknown) {await (await connect()).put('config',value,key)}
export async function getPresets(){return getOption<Preset[]>('presets',[])}
export async function eraseLibrary(){
  const db=await connect()
  const tx=db.transaction(['books','docs','removed','config'],'readwrite')
  const books=await tx.objectStore('books').getAllKeys()
  const time=Date.now()
  await Promise.all(books.map(id=>tx.objectStore('removed').put(time,id)))
  await Promise.all([tx.objectStore('books').clear(),tx.objectStore('docs').clear(),tx.objectStore('config').clear()])
  await tx.objectStore('config').put(true,'initialized')
  await tx.done
}
export function saveBlob(blob:Blob,filename:string){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(blob)
  link.download=filename.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,180)
  document.body.append(link);link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),30000)
}
export function saveText(content:string,filename:string){
  saveBlob(new Blob([content],{type:'text/plain;charset=utf-8'}),filename)
}
export function fullText(doc:ImportedDocument){
  return doc.chapters.map(c=>[c.title,...c.paragraphs].join('\n\n')).join('\n\n\n')
}
export async function searchLibrary(books:Book[],query:string,signal:AbortSignal){
  const find=query.toLocaleLowerCase().trim()
  const matches:Record<string,string>={}
  if(find.length<2)return matches
  for(const book of books){
    if(signal.aborted)break
    const doc=await getBookDocument(book).catch(()=>null)
    if(!doc)continue
    outer:for(const chapter of doc.chapters){
      for(const p of chapter.paragraphs){
        const pos=p.toLocaleLowerCase().indexOf(find)
        if(pos<0)continue
        matches[book.id]=(pos>35?'…':'')+p.slice(Math.max(0,pos-35),pos+find.length+64)+(p.length>pos+find.length+64?'…':'')
        break outer
      }
    }
  }
  return matches
}
