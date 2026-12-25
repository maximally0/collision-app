import {useState,useRef,useEffect} from 'react'
import {Clipboard,File,FileAudio,FileText,Link,ShieldCheck,UploadCloud,X,Camera,Check,Globe,Trash2} from 'lucide-react'
import {ACCEPT,importFile,importText,importURL,importEpisode,isMediaFile,isSubtitleFile,isYouTubeURL,type ImportedDocument,type FeedItem,type ImportOptions} from '../ingest'
import {desktop,Busy,Dialog,ErrorMessage,IconButton,Segments,Switch} from './common'
import './importer.css'

export type SourceInput={files?:File[];url?:string;text?:string;title?:string;episode?:FeedItem}
export function Importer({initial,close,submit}:{initial:SourceInput;close:()=>void;submit:(docs:ImportedDocument[])=>Promise<void>}){
  const [tab,select]=useState<'file'|'text'|'url'>(initial.url||initial.episode?'url':initial.text?'text':'file')
  const [files,setFiles]=useState(initial.files||[]),fileInput=useRef<HTMLInputElement>(null)
  const [title,setTitle]=useState(initial.title||'')
  const [text,paste]=useState(initial.text||'')
  const [url,setUrl]=useState(initial.url||'')
  const [timed,sidecar]=useState<File>()
  const [busy,loading]=useState(false)
  const [progress,report]=useState({message:'',value:0})
  const [error,setError]=useState('')
  const [transcribe,permit]=useState(false)
  const [language,setLanguage]=useState('')
  const [dragging,drag]=useState(false)
  const ctrl=useRef<AbortController|null>(null)
  const youtube=isYouTubeURL(url.trim())
  const media=tab==='file'&&files.some(isMediaFile)
  const episode=tab==='url'?initial.episode:null
  const captions=timed||files.find(isSubtitleFile)
  const directAudio=tab==='url'&&/\.(mp3|wav|m4a|m4b|mp4|webm|ogg|oga|aac|opus|flac|mov|mkv)(?:$|[?#])/i.test(url)
  const auto=!!((media||directAudio||episode&&!episode.transcriptURL)&&!captions)
  useEffect(()=>()=>ctrl.current?.abort(),[])
  function choose(next:File[]){
    setFiles(next);sidecar(undefined);setError('');select('file')
  }
  function cancel(){ctrl.current?.abort();close()}
  async function run(){
    const controller=ctrl.current=new AbortController()
    loading(true);setError('');report({message:'Opening source…',value:0})
    const options:ImportOptions={
      signal:controller.signal,subtitles:media?captions:timed,
      language:language||undefined,allowModelDownload:transcribe,
      onProgress:(message,value)=>report({message,value})
    }
    try{
      const docs:ImportedDocument[]=[]
      if(tab==='file'){
        const input=media&&captions?files.filter(f=>f!==captions):files
        if(input.length>20)throw Error('Add up to 20 files in a batch.')
        if(media&&captions&&input.filter(isMediaFile).length>1)throw Error('Pair one recording and one subtitle file at a time.')
        if(media&&files.filter(isSubtitleFile).length>1)throw Error('Choose a single subtitle file for this recording.')
        for(const f of input){
          controller.signal.throwIfAborted()
          const fileOpts={...options,subtitles:isMediaFile(f)?captions:undefined}
          report({message:'Opening '+f.name,value:0})
          docs.push(await importFile(f,fileOpts))
        }
      }else if(tab==='text'){
        docs.push(importText(text,title.trim()||undefined))
      }else if(episode)docs.push(await importEpisode(episode,options))
      else docs.push(await importURL(url.trim(),{...options,transcript:youtube?text:undefined}))
      controller.signal.throwIfAborted()
      report({message:'Saving on this device…',value:1})
      await submit(docs)
    }catch(e){
      if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Import failed. Try a different source.');loading(false)}
    }
  }
  return <Dialog title={episode?'Import episode':'Add to library'} onClose={cancel} wide extra="import-modal">
    {busy?<div className="stack" aria-live="polite"><Busy>{progress.message}</Busy><progress aria-label="Import progress" max={1} value={progress.value}/><button className="btn line" onClick={cancel}>Cancel import</button></div>:
      <form className="stack" onSubmit={e=>{e.preventDefault();void run()}}>
       {!episode&&<Segments label="Import from" value={tab} onChange={v=>{select(v);setError('')}} options={[
         ['file',<><File/>Files</>],['text',<><Clipboard/>Paste text</>],['url',<><Link/>Link</>],
       ] as const}/>}
       {tab==='file'&&<>
         <input aria-label="Choose files" type="file" ref={fileInput} accept={ACCEPT} multiple hidden onChange={e=>{choose(Array.from(e.target.files||[]));e.target.value=''}}/>
         {!files.length?<button type="button" className={'drop-zone'+(dragging?' over':'')} onClick={()=>fileInput.current?.click()}
          onDragOver={e=>{e.preventDefault();drag(true)}} onDragLeave={()=>drag(false)} onDrop={e=>{e.preventDefault();e.stopPropagation();drag(false);choose(Array.from(e.dataTransfer.files))}}>
           <span><UploadCloud/></span><b>Drop files here or browse</b>
           <small>PDF, EPUB, Word, PowerPoint, text, Markdown, HTML, images, audio, video and subtitles</small>
         </button>:<div className="compact-stack">
           {files.map((file,i)=><div className="picked-file" key={i}><FileText/><span>{file.name}<small>{file.size<1024*1024?Math.ceil(file.size/1024)+' KB':(file.size/1024/1024).toFixed(1)+' MB'}</small></span><IconButton label={'Remove '+file.name} onClick={()=>choose(files.filter(f=>f!==file))}><X/></IconButton></div>)}
           <button type="button" className="text-link" onClick={()=>fileInput.current?.click()}>Choose different files</button>
         </div>}
         {!files.length&&<div className="help">Scans and screenshots use local English OCR. Pair a recording with its SRT or VTT file, or transcribe the audio on this device.</div>}
       </>}
       {tab==='text'&&<>
         <label className="field">Title (optional)<input value={title} onChange={e=>setTitle(e.target.value)} placeholder="Name this piece" maxLength={220}/></label>
         <label className="field">Reading text<textarea data-initial="" value={text} onChange={e=>paste(e.target.value)} rows={7} placeholder="Paste an article, your notes or a timestamped transcript…" required/></label>
       </>}
       {tab==='url'&&(episode?<div className="compact-stack"><h3>{episode.title}</h3><p className="help">This will retrieve the public recording and its available transcript from the podcast host.</p></div>:<>
         <label className="field">Public link<input data-initial="" aria-label="Public link" type="url" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://…" required/></label>
         {youtube?<><p className="help">Use YouTube’s Show transcript and paste a transcript you have permission to use. You can also attach your own caption file. Collision never downloads the video.</p>
          {!timed&&<textarea aria-label="Authorized YouTube transcript" value={text} rows={5} placeholder="Paste the transcript, with or without timestamps" onChange={e=>paste(e.target.value)}/>}</>:
         <p className="help">Enter a public article, Wikipedia page, RSS feed or YouTube link. Your browser contacts the source directly. If the site blocks access, save a copy locally or paste the text.</p>}
       </>)}
       {(media||directAudio||tab==='url'&&youtube)&&!files.find(isSubtitleFile)&&
          <label className="field">Subtitle file (optional)<input type="file" accept=".srt,.vtt,.sbv" onChange={e=>sidecar(e.target.files?.[0])}/></label>}
       {auto&&<><Switch label="Transcribe on this device" checked={transcribe} onChange={permit} note={desktop?"The included speech recognition model runs on this device. Review transcripts for errors.":"Downloads about 109 MB of offline speech recognition tools on first use. Your recording stays here. Automated transcripts can contain errors."}/>
       {transcribe&&<label className="field">Spoken language<select value={language} onChange={e=>setLanguage(e.target.value)}>{Object.entries({'':'Detect automatically',en:'English',es:'Spanish',pt:'Portuguese',de:'German',fr:'French',hi:'Hindi',it:'Italian',ja:'Japanese',zh:'Chinese',ko:'Korean',ar:'Arabic'}).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>}</>}
       {error&&<ErrorMessage>{error}</ErrorMessage>}
       <div className="import-end"><span className="help"><ShieldCheck/>Stored locally</span>
        <button className="btn solid" type="submit" disabled={tab==='text'?!text.trim():tab==='url'?!episode&&(!url||youtube&&!timed&&!text.trim())||auto&&!transcribe:!files.length||auto&&!transcribe}>{files.length>1&&!media?'Add '+files.length+' files':'Add and open'}</button>
       </div>
      </form>}
  </Dialog>
}
