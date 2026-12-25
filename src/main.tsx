import {createRoot} from 'react-dom/client'
import {Component,lazy,Suspense,useCallback,useEffect,useRef,useState,type ReactNode} from 'react'
import {X} from 'lucide-react'
import {type Settings,preferences,uiKey} from './core/preferences'
import {Player} from './core/player'
import {prepareAsync} from './core/open'
import {voiceForLanguage} from './speech/voices'
import {ACCEPT,type ImportedDocument} from './ingest'
import {initLibrary,initialBooks,insertDocument,getBookDocument,getOption,saveOption,removeBook,updateBook,type Book} from './storage/library'
import './ui/base.css'
import {Busy,Dialog,ErrorMessage,IconButton,Toast} from './ui/common'
import Library,{type Section} from './ui/Library'
import {Importer,type SourceInput} from './ui/Importer'
import {register} from './ui/pwa'

const Reader=lazy(()=>import('./ui/Reader'))
const Preferences=lazy(()=>import('./ui/Preferences'))
type Session={id:string;player:Player}
const err=(e:unknown)=>e instanceof Error?e.message:'This action could not be completed.'
class Boundary extends Component<{children:ReactNode},{message:string}>{
  state={message:''}
  static getDerivedStateFromError(error:unknown){return {message:err(error)}}
  render(){return this.state.message?<main style={{maxWidth:550,padding:30,margin:'12vh auto'}} className="stack">
    <h1>Collision couldn’t open this view</h1><ErrorMessage>{this.state.message}</ErrorMessage><a className="btn solid" href="/app/">Return to library</a>
  </main>:this.props.children}
}

function App(){
  const [books,setBooks]=useState<Book[]>([])
  const [settings,setSettings]=useState<Settings>(preferences)
  const [section,setSection]=useState<Section>('Library')
  const [shelves,setShelves]=useState<string[]>([])
  const [session,setSession]=useState<Session>()
  const [source,setSource]=useState<SourceInput>()
  const [prefs,showPrefs]=useState(false)
  const [message,notice]=useState(''),[error,fail]=useState('')
  const [offline,setOffline]=useState(!navigator.onLine),[ready,setReady]=useState(false)
  const [opening,setOpening]=useState(''),active=useRef<AbortController|null>(null)
  const [over,drag]=useState(false)
  const current=books.find(b=>b.id===session?.id)
  const loaded=useRef(false)
  const dismiss=useCallback(()=>notice(''),[])
  const update=useCallback((next:Settings)=>{
    setSettings(next)
    try{localStorage.setItem(uiKey,JSON.stringify(next))}catch{fail('Preferences could not be saved. Check device storage.')}
  },[])
  async function reload(){
    try{
      const [list,collections]=await Promise.all([initLibrary(),getOption<string[]>('shelves',[])])
      setBooks(list);setShelves(collections);setReady(true)
      return list
    }catch{
      setBooks(initialBooks);setReady(false);fail('Local storage is unavailable. You can try the sample library, but changes will not be saved.')
      return initialBooks
    }
  }
  const edit=useCallback((book:Book,change:Partial<Book>)=>{
    setBooks(list=>list.map(b=>b.id===book.id?{...b,...change}:b))
    void updateBook(book.id,change).catch(e=>fail('Could not save changes. '+err(e)))
  },[])
  async function open(book:Book,at?:number,play=false,doc?:ImportedDocument){
    active.current?.abort()
    const controller=active.current=new AbortController()
    const requestedView=new URLSearchParams(location.search).get('view')
    fail('');setOpening(book.title)
    try{
      const content=doc||await getBookDocument(book)
      const reading=await prepareAsync(content,settings.dictionary,controller.signal)
      controller.signal.throwIfAborted()
      const pref={...settings,voice:settings.voice==='elevenlabs'?preferences().voice:settings.voice}
      if(content.media&&reading.sourceMarks){
        pref.channel=play&&book.positionMode==='silent'?'original':book.positionMode||'original'
        if(!book.opened)pref.view='page'
      }
      else if(pref.channel==='original'||play)pref.channel='voice'
      if(play)pref.view='listen'
      if(requestedView==='page'||requestedView==='focus')pref.view=requestedView
      pref.voice=voiceForLanguage(content.language,pref.voice)
      const player=new Player(content,pref,at??(book.completed?0:book.index),undefined,reading)
      player.documentId=book.id
      const now=Date.now()
      edit(book,{index:player.snapshot.index,opened:now,words:reading.tokens.length})
      setSession({id:book.id,player})
      const hash='#book/'+book.id
      if(location.hash!==hash)window.history.pushState(null,'',hash)
      if(play)player.play()
      if(content.warnings?.length)notice(content.warnings.join(' '))
    }catch(e){if(!controller.signal.aborted)fail(err(e))}
    finally{if(!controller.signal.aborted)setOpening('')}
  }
  function closeBook(){
    active.current?.abort()
    setOpening('')
    session?.player.pause()
    setSession(undefined)
    if(location.hash)window.history.replaceState(null,'',location.pathname)
  }
  useEffect(()=>{
    const root=document.documentElement
    root.dataset.dark=String(settings.dark);root.dataset.reduced=String(settings.reduced)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',settings.dark?'#191b1b':'#fdfcf8')
  },[settings.dark,settings.reduced])
  useEffect(()=>{
    document.title=(current?.title||section.replace('shelf:',''))+' · Collision'
  },[current?.title,section])
  useEffect(()=>{
    if(loaded.current)return
    loaded.current=true
    void reload().then(list=>{
      const params=new URLSearchParams(location.search)
      const hash=location.hash.split('/')[1]
      const previous=list.slice().sort((a,b)=>b.opened-a.opened)[0]
      const selected=params.has('continue')?previous:list.find(b=>b.id===hash)
      const incoming=params.get('text')||params.get('url')
      if(location.hash.startsWith('#share/')&&/^[a-f0-9-]{36}$/.test(hash||'')&&'caches' in window){
        window.history.replaceState(null,'',location.pathname)
        void caches.open('collision-local-shares').then(async cache=>{
          const uri='/app/share/'+hash
          const record=await cache.match(uri)
          if(record)await cache.delete(uri)
          if(!record||Date.now()-Number(record.headers.get('X-Received'))>300000)throw Error('This shared item expired. Share it again.')
          const {title,text}=await record.json()
          setSource(/^https?:\/\/\S+$/.test(text)?{url:text,title}:{text,title})
        }).catch(e=>fail(err(e)))
      }else if(incoming){
        const title=params.get('title')||''
        setSource(/^https?:\/\/\S+$/.test(incoming)?{url:incoming,title}:{text:incoming,title})
      }else if(params.has('add'))setSource({})
      else if(selected)void open(selected,params.has('at')?Number(params.get('at')):undefined)
      if(location.search)window.history.replaceState(null,'',location.pathname+location.hash)
    })
    const queue=(window as unknown as {launchQueue?:{setConsumer:(f:(p:{files:FileSystemFileHandle[]})=>void)=>void}}).launchQueue
    queue?.setConsumer(p=>{if(p.files.length)void Promise.all(p.files.map(f=>f.getFile())).then(files=>setSource({files})).catch(e=>fail(err(e)))})
  },[])
  useEffect(()=>{
    const online=()=>setOffline(!navigator.onLine)
    const history=()=>{
      const book=books.find(b=>location.hash==='#book/'+b.id)
      if(!book)closeBook()
      else if(book.id!==current?.id)void open(book)
    }
    const desktopOpen=()=>{session?.player.pause();setSource({})}
    const shortcut=(e:KeyboardEvent)=>{
      if(location.protocol==='collision:')return
      if(document.querySelector('dialog[open]'))return
      if(e.key.toLowerCase()==='o'&&(e.metaKey||e.ctrlKey)){e.preventDefault();session?.player.pause();setSource({})}
    }
    const paste=(e:ClipboardEvent)=>{
      if(current||document.querySelector('dialog[open]')||/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName))return
      const text=e.clipboardData?.getData('text/plain')
      if(e.clipboardData?.files.length){setSource({files:Array.from(e.clipboardData.files)})}
      else if(text){e.preventDefault();setSource(/^https?:\/\/\S+$/.test(text)?{url:text}:{text})}
    }
    const dragover=(e:DragEvent)=>{
      if(e.dataTransfer?.types.includes('Files')){e.preventDefault();if(!document.querySelector('dialog[open]'))drag(true)}
    }
    const leave=(e:DragEvent)=>{if(!e.relatedTarget)drag(false)}
    const drop=(e:DragEvent)=>{
      e.preventDefault();drag(false)
      if(e.dataTransfer?.files.length&&!document.querySelector('dialog[open]')){session?.player.pause();setSource({files:Array.from(e.dataTransfer.files)})}
    }
    const onFail=()=>fail('Offline installation failed. Check available browser storage and reconnect.')
    window.addEventListener('collision:import',desktopOpen)
    window.addEventListener('popstate',history);window.addEventListener('keydown',shortcut)
    window.addEventListener('online',online);window.addEventListener('offline',online)
    window.addEventListener('dragover',dragover);window.addEventListener('dragleave',leave)
    window.addEventListener('drop',drop);window.addEventListener('paste',paste)
    window.addEventListener('collision-offline-failed',onFail)
    return ()=>{
      window.removeEventListener('collision:import',desktopOpen)
      window.removeEventListener('popstate',history);window.removeEventListener('keydown',shortcut)
      window.removeEventListener('online',online);window.removeEventListener('offline',online)
      window.removeEventListener('dragover',dragover);window.removeEventListener('dragleave',leave)
      window.removeEventListener('drop',drop);window.removeEventListener('paste',paste)
      window.removeEventListener('collision-offline-failed',onFail)
    }
  })
  async function add(docs:ImportedDocument[]){
    let single:Book|undefined,duplicates=0
    const added:Book[]=[]
    for(const doc of docs){
      const {book,duplicate}=await insertDocument(doc)
      if(duplicate)duplicates++
      single=book;added.push(book)
    }
    await reload()
    setSource(undefined)
    setSection('Library')
    if(duplicates)notice(duplicates===1?'Already in your library. Kept your existing copy.':duplicates+' duplicates skipped.')
    if(single&&docs.length===1)await open(single,undefined,false,duplicates?undefined:docs[0])
    else{closeBook();notice(added.length-duplicates+' items added. '+(duplicates?duplicates+' already saved.':''))}
  }
  async function remove(b:Book){
    try{
      await removeBook(b.id)
      setBooks(list=>list.filter(item=>item.id!==b.id))
      await (await import('./speech')).clearDocumentSpeech(b.id)
      notice('Removed from this library.')
    }catch(e){fail(err(e))}
  }
  function setCollections(next:string[]){setShelves(next);void saveOption('shelves',next).catch(e=>fail(err(e)))}
  const next=books.filter(b=>b.queued&&b.id!==session?.id&&!b.completed).sort((a,b)=>a.queued-b.queued)[0]
  return <>
    <input id="collision-open-local" aria-label="Open local document" type="file" hidden accept={ACCEPT}
      onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file){session?.player.pause();setSource({files:[file]})}}}/>
    {session&&current?<Suspense fallback={<div className="start-wait"><Busy>Opening reader…</Busy></div>}>
      <Reader key={current.id+'-'+current.opened} player={session.player} book={current} update={update} edit={edit} close={closeBook} notice={notice}
        next={next?()=>void open(next,undefined,true):undefined} episode={episode=>setSource({episode})}/>
    </Suspense>:<Library books={books} section={section} setSection={setSection} shelves={shelves} setShelves={setCollections}
      ready={ready} open={open} edit={edit} notice={notice} importDoc={()=>setSource({})} deleteBook={remove}
      preferences={()=>showPrefs(true)} help={()=>showPrefs(true)} offline={offline} dark={settings.dark}
      toggleDark={()=>update({...settings,dark:!settings.dark,theme:settings.dark?'Paper':'Midnight'})}/>}
    {source&&<Importer initial={source} close={()=>setSource(undefined)} submit={add}/>}
    {prefs&&<Suspense fallback={<Busy>Opening settings…</Busy>}><Preferences close={()=>showPrefs(false)} refresh={async()=>{await reload();setSection('Library')}} settings={settings} update={update}/></Suspense>}
    {message&&!error&&<Toast message={message} onDismiss={dismiss}/>}
    {opening&&<div className="toast"><Busy>Opening {opening}<IconButton label="Cancel opening" onClick={()=>{active.current?.abort();setOpening('')}}><X/></IconButton></Busy></div>}
    {error&&<div className="toast"><ErrorMessage clear={()=>fail('')}>{error}</ErrorMessage></div>}
    {over&&<div className="drop-overlay">Drop to add to your library</div>}
  </>
}
createRoot(document.getElementById('root')!).render(<Boundary><App/></Boundary>)
register()
