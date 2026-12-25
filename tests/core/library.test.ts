import 'fake-indexeddb/auto'
import {it,expect,vi,describe,beforeEach,afterEach} from 'vitest'
import {connect,initialBooks,initLibrary,restoreSamples,insertDocument,removeBook,fingerprint,getBookDocument,updateBook,saveOption,getOption,eraseLibrary,searchLibrary} from '../../src/storage/library'
import {encryptBuffer,decryptBuffer,backup,restore,syncDav} from '../../src/storage/vault'
import {sample} from '../../src/content/sample'
import type {ImportedDocument} from '../../src/ingest/types'
const secret='fictional test phrase only'
const doc:ImportedDocument={title:'Private manuscript',language:'en',format:'TXT',chapters:[{title:'Opening',paragraphs:['These are entirely invented words.']}],source:new Blob(['Original document']),cover:new Blob(['cover'],{type:'image/png'})}
const clear=async()=>{const db=await connect();await Promise.all((['books','docs','config','removed'] as const).map(name=>db.clear(name)))}
beforeEach(async()=>{await clear();await initLibrary()})
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks()})
describe('local library',()=>{
 it('creates starter books once and restores removed samples only on request',async()=>{
   expect(await initLibrary()).toHaveLength(initialBooks.length)
   await removeBook('north')
   expect(await initLibrary()).toHaveLength(initialBooks.length-1)
   await restoreSamples()
   const book=(await initLibrary()).find(b=>b.id==='north')!
   expect((await getBookDocument(book)).title).toBe(sample.title)
 })
 it('deduplicates Unicode-normalized and whitespace-equivalent clippings while preserving originals',async()=>{
   const entries=await Promise.all([insertDocument(doc),insertDocument({...doc,chapters:[{title:'Other',paragraphs:['These  are entirely\ninvented   words.']}]})])
   expect(entries.filter(e=>e.duplicate)).toHaveLength(1)
   expect(entries[0].book.id).toBe(entries[1].book.id)
   const saved=await getBookDocument(entries[0].book)
   expect(await saved.source?.text()).toBe('Original document')
 })
 it('distinguishes equal-size recordings of the same text by their actual bytes',async()=>{
   const a=await fingerprint({...doc,media:new Blob(['recording A'])})
   const b=await fingerprint({...doc,media:new Blob(['recording B'])})
   expect(a).not.toBe(b)
   expect(a).toBe(await fingerprint({...doc,media:new Blob(['recording A'])}))
 })
 it('persists navigation and metadata changes across competing updates',async()=>{
   const {book}=await insertDocument(doc)
   await Promise.all([updateBook(book.id,{index:3}),updateBook(book.id,{tags:['wildlife'],shelves:['Essays'],favorite:true,queued:7})])
   expect(await (await connect()).get('books',book.id)).toMatchObject({index:3,shelves:['Essays'],favorite:true,queued:7})
   const matches=await searchLibrary([book],'ENTIRELY',new AbortController().signal)
   expect(matches[book.id]).toContain('entirely invented')
   expect(await searchLibrary([book],'ENTIRELY',AbortSignal.abort())).toEqual({})
 })
 it('removes originals and reading preferences and never silently reseeds after a local erase',async()=>{
   const {book}=await insertDocument(doc)
   await saveOption('shelves',['A'])
   await eraseLibrary()
   expect(await initLibrary()).toEqual([])
   expect(await getOption('shelves',[])).toEqual([])
   await expect(getBookDocument(book)).rejects.toThrow(/removed/)
 })
})
describe('portable library and remote merge',()=>{
 it('requires a passphrase and rejects corrupt or incorrectly unlocked snapshots',async()=>{
   const bytes=await new Blob(['local study notes']).arrayBuffer()
   await expect(encryptBuffer(bytes,'short')).rejects.toThrow(/10 characters/)
   const one=await encryptBuffer(bytes,secret),two=await encryptBuffer(bytes,secret)
   expect(new Uint8Array(await one.arrayBuffer())).not.toEqual(new Uint8Array(await two.arrayBuffer()))
   await expect(decryptBuffer(one,secret+' wrong')).rejects.toThrow(/unlock/)
   const bad=new Uint8Array(await one.arrayBuffer());bad[bad.length-2]^=3
   await expect(decryptBuffer(new Blob([bad]),secret)).rejects.toThrow(/unlock/)
   expect(new TextDecoder().decode(await decryptBuffer(one,secret))).toBe('local study notes')
 })
 it('round trips originals, annotations and shelves between clean devices, excluding credentials and settings',async()=>{
   const {book}=await insertDocument(doc)
   await updateBook(book.id,{annotations:[{id:'123',kind:'note',at:0,end:2,quote:'These are',chapter:'Opening',created:1,color:'#eff6ee',note:'Remark'}],index:2})
   await saveOption('shelves',['New'])
   await saveOption('incidental','exclude from backup')
   const file=await backup(secret)
   expect(await file.text()).not.toContain(doc.title)
   await clear()
   await saveOption('initialized',true)
   expect(await restore(file,secret)).toEqual({imported:6,deleted:0})
   const found=(await initLibrary()).find(b=>b.id===book.id)!
   expect(found.annotations[0].note).toBe('Remark')
   expect(await (await getBookDocument(found)).source?.text()).toBe('Original document')
   expect(await found.cover?.text()).toBe('cover')
   expect(await getOption('incidental',null)).toBeNull()
   expect(await getOption('shelves',[])).toEqual(['New'])
   expect(await restore(file,secret)).toEqual({imported:0,deleted:0})
 })
 it('gives newer deletions priority and supports deliberate file recovery',async()=>{
   const {book}=await insertDocument(doc)
   const before=await backup(secret)
   await removeBook(book.id)
   expect((await restore(before,secret)).imported).toBe(0)
   expect((await restore(before,secret,true)).imported).toBe(1)
   expect((await getBookDocument(book)).title).toBe(doc.title)
 })
 it('validates all records before the first change, including note fields',async()=>{
   const header={format:1,items:[{book:{...initialBooks[0],title:'Would be a change',modified:Date.now()}},{book:{...initialBooks[1],annotations:[{kind:'note'}]}}],shelves:[],removed:{}}
   const data=new TextEncoder().encode(JSON.stringify(header))
   const headerSize=new Uint8Array(4);new DataView(headerSize.buffer).setUint32(0,data.length)
   const invalid=await encryptBuffer(await new Blob([headerSize,data]).arrayBuffer(),secret)
   await expect(restore(invalid,secret)).rejects.toThrow(/annotations/)
   expect((await (await connect()).get('books','north'))?.title).toBe(sample.title)
 })
 it('sends a private conditional create, then updates only the same strong revision',async()=>{
   let remote:Blob|undefined
   const writes:string[]=[]
   const url='https://dav.example.org/books.collision'
   const mock=vi.fn(async (uri:URL,options:RequestInit)=>{
     expect(String(uri)).toBe(url);expect(options.credentials).toBe('omit');expect(options.redirect).toBe('error')
     const headers=new Headers(options.headers)
     if(options.method==='PUT'){
       writes.push(headers.get('If-Match')||headers.get('If-None-Match')||'missing')
       remote=options.body as Blob
       return new Response(null,{status:201})
     }
     return remote?new Response(remote,{headers:{ETag:'"abc"'}}):new Response(null,{status:404})
   })
   vi.stubGlobal('fetch',mock)
   const {book}=await insertDocument(doc)
   await syncDav(url,secret,'reader','temporary fixture')
   expect(await remote?.text()).not.toContain('invented')
   await clear()
   expect((await syncDav(url,secret,'reader','temporary fixture')).imported).toBe(6)
   expect((await getBookDocument(book)).title).toBe(doc.title)
   expect(writes).toEqual(['*','"abc"'])
 })
 it('rejects weak validators, insecure URLs and conflicts',async()=>{
   const mock=vi.fn().mockResolvedValueOnce(new Response(null,{headers:{ETag:'W/"abc"'}}))
    .mockResolvedValueOnce(new Response(null,{status:404})).mockResolvedValueOnce(new Response(null,{status:412}))
   vi.stubGlobal('fetch',mock)
   await expect(syncDav('http://dav.example.org/untrusted.collision',secret,'','')).rejects.toThrow(/HTTPS/)
   await expect(syncDav('https://dav.example.org/a.collision',secret,'','')).rejects.toThrow(/strong ETag/)
   await expect(syncDav('https://dav.example.org/a.collision',secret,'','')).rejects.toThrow(/changed/)
   expect(mock).toHaveBeenCalledTimes(3)
 })
})
