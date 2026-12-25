import {prepare,type Reading} from './document'
import type {ImportedDocument} from '../ingest/types'

export async function prepareAsync(doc:ImportedDocument,dictionary:Record<string,string>,signal:AbortSignal):Promise<Reading>{
  const size=doc.chapters.reduce((n,c)=>n+c.paragraphs.reduce((m,p)=>m+p.length,0),0)
  signal.throwIfAborted()
  if(size<52000||typeof Worker==='undefined')return prepare(doc,dictionary)
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./prepare.worker.ts',import.meta.url),{type:'module'})
    const done=()=>{signal.removeEventListener('abort',onAbort);worker.terminate()}
    function onAbort(){done();reject(new DOMException('Opening cancelled','AbortError'))}
    signal.addEventListener('abort',onAbort,{once:true})
    worker.onmessage=({data})=>{done();if(data.error)reject(Error(data.error));else resolve(data.reading)}
    worker.onerror=()=>{done();reject(Error('The book could not be prepared. Try a smaller document.'))}
    const {chapters,language,cues}=doc
    worker.postMessage({doc:{chapters,language,cues},dictionary})
  })
}
