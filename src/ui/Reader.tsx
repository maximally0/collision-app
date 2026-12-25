import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore,type CSSProperties,type ReactNode} from 'react'
import {
  ArrowLeft,ArrowRight,AudioLines,BookOpen,Bookmark,BookmarkCheck,Check,ChevronDown,ChevronLeft,ChevronRight,
  CircleHelp,Columns2,Download,Ellipsis,Focus,GraduationCap,Headphones,Highlighter,Keyboard,List,ListMusic,
  LoaderCircle,Maximize2,Minimize2,Moon,NotebookPen,PanelLeft,Pause,Play,Radio,RotateCcw,Search,SlidersHorizontal,
  Sparkles,SquarePen,StepBack,StepForward,Sun,Timer,Trash2,Type,Volume2,VolumeX,Waves,X,FileDown,Rss,
} from 'lucide-react'
import {type Player} from '../core/player'
import {type Span,textBetween} from '../core/document'
import {colors,families,type Settings,type View} from '../core/preferences'
import {clamp,clockText} from '../core/rsvp'
import {findVoice} from '../speech/voices'
import {saveText,saveBlob,fullText,type Book,type Annotation,type Activity} from '../storage/library'
import type {FeedItem} from '../ingest/types'
import {Dialog,IconButton,ErrorMessage,SearchBox,Segments,VoiceIcon} from './common'
import {Appearance,VoiceControls,PaceControls,Presets,MixControls,ExportSpeech} from './Controls'
import {PageView,FocalWord,Listening,SourcePanel} from './Passage'
import {Calibration,Study} from './Study'
import {NotesList} from './Library'
import './reader.css'

const panels={
  chapters:'Contents',appearance:'Appearance',speed:'Reading speed',voice:'Voices',mix:'Focus audio',presets:'My presets',
  annotate:'Save passage',notes:'Notes and bookmarks',more:'Reading tools',keys:'Keyboard shortcuts',study:'Study',calibrate:'Find your pace',
  export:'Export narration',find:'Find in book',episodes:'Feed items',
}
type Panel=keyof typeof panels
type Props={
  book:Book;player:Player;edit:(b:Book,changes:Partial<Book>)=>void;close:()=>void;notice:(message:string)=>void
  update:(settings:Settings)=>void;next?:(()=>void);episode:(item:FeedItem)=>void
}
const shortcuts=[
  ['Space','Play or pause'],['← / →','Previous or next sentence'],['Shift ← / →','Previous or next word'],
  ['[ / ]','Previous or next chapter'],['R','Replay sentence'],['+ / −','Change speed'],
  ['1 / 2 / 3 / 4','Read, Focus, Listen, Split'],['B','Bookmark this word'],['V','Voices'],
  ['A','Focus audio'],['T','Appearance'],['F','Full screen'],['Ctrl / ⌘ F','Find in book'],['?','Show shortcuts'],['Esc','Exit full screen or return'],
]

export function PlayButton({player,extra=''}:{player:Player;extra?:string}){
  const phase=player.snapshot.phase
  const label=phase==='loading'?'Cancel narration':phase==='playing'?'Pause':phase==='ended'?'Play again':'Play'
  return <button className={'play-button '+extra} type="button" data-testid="play" aria-label={label} title={label+' (Space)'} onClick={player.toggle}>
    {phase==='loading'?<LoaderCircle className="spin"/>:phase==='playing'?<Pause fill="currentColor"/>:phase==='ended'?<RotateCcw/>:<Play fill="currentColor"/>}
  </button>
}
export function Progress({player,label='Reading position'}:{player:Player;label?:string}){
  const drag=useRef(false)
  const resume=useRef(false)
  function end(){
    if(!drag.current)return
    drag.current=false
    if(resume.current)player.play()
  }
  return <input className="read-track" aria-label={label} type="range" min={0} max={Math.max(1,player.count-1)} value={player.snapshot.index}
    aria-valuetext={'Word '+(player.snapshot.index+1)+' of '+player.count} style={{'--fill':player.progress*100+'%'} as CSSProperties}
    onPointerDown={e=>{drag.current=true;resume.current=player.active;if(player.active)player.pause();e.currentTarget.setPointerCapture?.(e.pointerId)}}
    onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onBlur={end}
    onChange={e=>player.seek(e.target.valueAsNumber,drag.current?false:player.active)}/>
}
function Contents({player,close}:{player:Player;close:()=>void}){
  const [query,type]=useState('')
  return <div className="stack">
    {player.reading.chapters.length>9&&<SearchBox query={query} change={type} placeholder="Filter chapters"/>}
    <div className="chapter-list">{player.reading.chapters.map((c,i)=>c.title.toLowerCase().includes(query.toLowerCase())?
      <button key={i} className="chapter-option" onClick={()=>{player.chapter(i);close()}} aria-current={i===player.current.chapter?'location':undefined}>
        <small>{String(i+1).padStart(2,'0')}</small><span>{c.title}<small>{(c.end-c.start).toLocaleString()} words</small></span>{i===player.current.chapter&&<AudioLines/>}
      </button>:null)}</div>
  </div>
}
function Finder({player,close}:{player:Player;close:()=>void}){
  const [q,type]=useState('')
  const results=useMemo(()=>{
    const term=q.trim().toLocaleLowerCase()
    if(!term)return []
    const matches:{at:number;label:string}[]=[]
    for(const p of player.reading.paragraphs){
      const lower=p.text.toLocaleLowerCase()
      let pos=lower.indexOf(term)
      while(pos>=0){
        let at=p.start
        while(at+1<p.end&&player.reading.tokens[at+1].offset<=pos+p.offset)at++
        matches.push({at,label:(pos>38?'…':'')+p.text.slice(Math.max(0,pos-38),pos+term.length+70)+(p.text.length>pos+term.length+70?'…':'')})
        if(matches.length>=100)return matches
        pos=lower.indexOf(term,pos+term.length)
      }
    }
    return matches
  },[q,player])
  return <div className="stack">
    <SearchBox auto query={q} change={type} placeholder="Find a word or passage"/>
    {q&&<p className="help">{results.length===100?'Showing the first 100 matches':results.length+' matches'}</p>}
    {results.map((r,i)=><button key={i} className="extract" onClick={()=>{player.seek(r.at,false);close()}}><span>{player.reading.chapters[player.reading.tokens[r.at].chapter].title}</span>{r.label}</button>)}
  </div>
}

function SavePassage({selection,player,save,study}:{selection:Span;player:Player;save:(a:Annotation)=>void;study:()=>void}){
  const [note,type]=useState(''),[color,choose]=useState('#f6bc4e')
  const quote=textBetween(player.reading,selection.start,selection.end).slice(0,5000)
  return <div className="stack">
    <blockquote className="recall-prompt">{quote.slice(0,600)}{quote.length>600?'…':''}</blockquote>
    <div className="row"><span>Highlight</span><div className="flex">{['#f6bc4e','#ee847a','#9fc789','#75adeb','#bc97e6'].map(c=><button className="ink-swatch" key={c} style={{backgroundColor:c}} aria-label={'Use color '+c} aria-pressed={color===c} onClick={()=>choose(c)}/>)}</div></div>
    <label className="field">Add a note (optional)<textarea value={note} onChange={e=>type(e.target.value)} placeholder="Your thoughts on this passage…" maxLength={8000}/></label>
    <button className="btn solid" onClick={()=>save({id:crypto.randomUUID(),at:selection.start,end:selection.end,kind:note.trim()?'note':'highlight',chapter:player.reading.chapters[player.reading.tokens[selection.start].chapter].title,quote,note:note.trim(),created:Date.now(),color})}>
      <Highlighter/>{note.trim()?'Save note and highlight':'Save highlight'}</button>
    <button className="btn line" onClick={study}><GraduationCap/>Explain, define or translate</button>
  </div>
}
export default function Reader({book,player,edit,close,notice,update,next,episode}:Props){
  const state=useSyncExternalStore(player.subscribe,player.getSnapshot)
  const {current,reading,settings:s,doc}=player
  const [panel,show]=useState<Panel>()
  const [selection,setSelection]=useState<Span>()
  const [hidden,hide]=useState(false),[full,maximize]=useState(false)
  const timer=useRef<number>(undefined)
  const shell=useRef<HTMLDivElement>(null)
  const chapter=reading.chapters[current.chapter]
  const immersive=s.view==='focus'
  const mark=book.annotations.find(a=>a.at===state.index&&a.kind==='bookmark')
  const latest=useRef(book);latest.current=book
  const lastRecorded=useRef({index:state.index,phase:state.phase,mode:s.channel})
  const sessionStart=useRef(Date.now())
  const sessionHistory=useRef<Activity[]>(book.history)
  const lastMode=useRef('')
  const commit=useCallback((force=false)=>{
    const now=player.snapshot
    const previous=lastRecorded.current
    const changed=previous.index!==now.index||previous.phase!==now.phase||previous.mode!==player.settings.channel
    if(!changed&&!force)return
    lastRecorded.current={index:now.index,phase:now.phase,mode:player.settings.channel}
    const mode=player.settings.view==='page'&&now.phase==='paused'&&!player.active&&!lastMode.current?'silent':player.settings.channel
    if(now.phase==='playing'||(!lastMode.current&&now.phase==='paused')){
      const activity={time:Date.now(),index:now.index,mode,view:player.settings.view}
      const modeKey=mode+'-'+activity.view
      sessionHistory.current=[activity,...sessionHistory.current.slice(lastMode.current===modeKey?1:0,59)]
      lastMode.current=modeKey
    }
    edit(latest.current,{index:now.index,positionMode:player.settings.channel,completed:now.phase==='ended'||!!latest.current.completed&&now.index===player.count-1,
      history:sessionHistory.current,...now.phase==='ended'?{queued:0}:{}})
  },[edit,player])
  useEffect(()=>{
    window.scrollTo(0,0)
    const destroy=player.mount()
    commit(true)
    const id=window.setInterval(()=>commit(),1800)
    const flush=()=>commit(true)
    window.addEventListener('pagehide',flush)
    function visible(){if(document.hidden)flush()}
    document.addEventListener('visibilitychange',visible)
    return ()=>{
      window.clearInterval(id);clearTimeout(timer.current)
      window.removeEventListener('pagehide',flush)
      document.removeEventListener('visibilitychange',visible)
      commit(true);destroy()
    }
  },[player,commit])
  useEffect(()=>{if(state.phase!=='playing'&&state.phase!=='loading')commit()},[state.phase,state.index,commit])
  function apply(changes:Partial<Settings>){
    player.configure(changes)
    update({...player.settings})
  }
  function view(mode:View){
    apply({view:mode,...mode==='listen'&&s.channel==='silent'?{channel:player.canUseRecording?'original' as const:'voice' as const}:{}})
    hide(false)
  }
  const wake=useCallback(()=>{
    hide(false);clearTimeout(timer.current)
    if(player.settings.view==='focus'&&player.active&&!panel)timer.current=window.setTimeout(()=>hide(true),2600)
  },[player,panel])
  useEffect(()=>{wake()},[s.view,state.phase,panel,wake])
  useEffect(()=>{
    const onFull=()=>maximize(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange',onFull)
    return ()=>document.removeEventListener('fullscreenchange',onFull)
  },[])
  async function fullscreen(){
    try{
      if(document.fullscreenElement)await document.exitFullscreen()
      else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen()
      else{view('focus');maximize(!full)}
    }catch{view('focus');maximize(!full)}
  }
  function back(){if(document.fullscreenElement)void document.exitFullscreen().catch(()=>{});close()}
  function bookmark(){
    const part=reading.sentences[current.sentence]
    const annotations=mark?book.annotations.filter(a=>a.id!==mark.id):[...book.annotations,{
      id:crypto.randomUUID(),kind:'bookmark' as const,at:state.index,end:state.index+1,chapter:chapter.title,
      quote:textBetween(reading,part.start,part.end).slice(0,360),note:'',color:'#e95d31',created:Date.now(),
    }]
    edit(book,{annotations});notice(mark?'Bookmark removed':'Bookmark saved')
  }
  function adjust(by:number){
    if(player.silent)apply({wpm:clamp(Math.round(s.wpm+by*25),50,1500)})
    else if(s.rate>=3&&by>0)show('speed')
    else apply({rate:clamp(Math.round((s.rate+by*.1)*100)/100,.5,3)})
  }
  function openPanel(name:Panel){
    if(['study','notes','calibrate','annotate','find','export','episodes'].includes(name))player.pause()
    show(name)
  }
  function dismiss(){
    show(undefined);setSelection(undefined)
    window.getSelection()?.removeAllRanges()
  }
  useEffect(()=>{
    function keyboard(e:KeyboardEvent){
      if(panel||document.querySelector('dialog[open]')||/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName))return
      if(e.metaKey||e.ctrlKey||e.altKey){
        if((e.ctrlKey||e.metaKey)&&e.key==='f'){e.preventDefault();openPanel('find')}
        return
      }
      const key=e.key.toLowerCase()
      const map:Record<string,()=>void>={
        ' ':()=>player.toggle(),arrowleft:()=>e.shiftKey?player.seek(state.index-1):player.sentence(-1),
        arrowright:()=>e.shiftKey?player.seek(state.index+1):player.sentence(1),r:()=>{player.sentence(0);player.play()},
        '[':()=>player.chapter(current.chapter-1),']':()=>player.chapter(current.chapter+1),
        '1':()=>view('page'),'2':()=>view('focus'),'3':()=>view('listen'),'4':()=>view('split'),
        '+':()=>adjust(1),'=':()=>adjust(1),'-':()=>adjust(-1),b:bookmark,
        v:()=>show('voice'),a:()=>show('mix'),t:()=>show('appearance'),f:()=>void fullscreen(),
        '?':()=>show('keys'),escape:()=>{if(!full)back();else if(!document.fullscreenElement)maximize(false)},
      }
      if(!Object.hasOwn(map,key))return
      if(key===' '&&(e.target as HTMLElement)?.tagName==='BUTTON'&&(e.target as HTMLElement).matches(':focus-visible'))return
      e.preventDefault();wake();map[key]()
    }
    window.addEventListener('keydown',keyboard)
    return ()=>window.removeEventListener('keydown',keyboard)
  })
  const [bg,ink,accent,light]=colors[s.theme]
  const style={
    '--paper':s.theme==='Custom'?s.customPaper:bg,'--print':s.theme==='Custom'?s.customInk:ink,
    '--point':s.color||accent,'--mark':light,'--read-font':families[s.family],'--size':s.fontSize+'px',
    '--weight':s.weight,'--tracking':s.tracking+'em','--leading':s.leading,'--focal':s.focusSize+'px',
  } as CSSProperties
  const voice=s.channel==='original'?'Recording':player.silent?'Silent':findVoice(s.voice).name
  const speed=player.silent?s.wpm+' WPM':Number(s.rate.toFixed(2))+'×'
  const playing=state.phase==='playing'
  const controls={player,apply}
  const helper=(name:Panel,icon:ReactNode,label?:string)=><button key={name} className="menu-row" onClick={()=>openPanel(name)}>{icon}<span>{label||panels[name]}</span><ChevronRight/></button>
  const src=doc.source||doc.media
  const showTime=player.remaining
  return <div ref={shell} className={'reader '+s.view+(hidden&&playing&&immersive?' hiding':'')+(full?' fullscreen':'')} data-testid="reader" data-phase={state.phase} data-word-index={state.index} data-channel={s.channel} style={style}
    onPointerMove={wake} onPointerDown={wake} onFocus={wake}>
    <header className="read-header">
      <div className="reading-meta">
        <IconButton label="Back to library" onClick={back} className="back-btn"><ArrowLeft/></IconButton>
        <button className="document-title" onClick={()=>show('chapters')} title={book.title}><b>{book.title}</b><small>{chapter.title}</small></button>
      </div>
      <Segments label="Reading mode" extra="read-modes" value={s.view} onChange={view} options={[
        ['page',<><BookOpen/><span>Read</span></>],['focus',<><Focus/><span>Focus</span></>],
        ['listen',<><Headphones/><span>Listen</span></>],['split',<><Columns2/><span>Split</span></>],
      ]}/>
      <div className="reading-options">
        <IconButton label="Table of contents" className="toc-icon" onClick={()=>show('chapters')}><List/></IconButton>
        <IconButton label="Bookmark" active={!!mark} onClick={bookmark}>{mark?<BookmarkCheck/>:<Bookmark/>}</IconButton>
        <IconButton label="Appearance" onClick={()=>show('appearance')} className="type-icon"><Type/></IconButton>
        <IconButton label={full?'Exit full screen':'Full screen'} onClick={()=>void fullscreen()} className="fs-icon">{full?<Minimize2/>:<Maximize2/>}</IconButton>
        <IconButton label="More reading tools" onClick={()=>show('more')}><Ellipsis/></IconButton>
      </div>
    </header>
    <main className="reader-body">
      {s.view==='split'&&<SourcePanel player={player} book={book}/>}
      {(s.view==='page'||s.view==='split')&&<PageView player={player} book={book} chapters={()=>show('chapters')} onSelect={span=>{setSelection(span);openPanel('annotate')}}/>}
      {s.view==='listen'&&<Listening book={book} player={player}/>}
      {immersive&&<div className="focal-area">
        <button className="focal-play" aria-label={playing?'Pause focus reading':'Start focus reading'} onClick={player.toggle}><FocalWord player={player}/></button>
        <div className="focal-hint">{playing?'':state.phase==='loading'?'':state.phase==='ended'?'You’ve reached the end':'Tap the word or press Space to play'}</div>
      </div>}
      {(state.error||state.phase==='loading'||state.status.includes('complete')||state.phase==='ended')&&<div className="read-message">
        {state.error?<div className="compact-stack"><ErrorMessage clear={()=>player.clearMessage()}>{state.error}</ErrorMessage><button className="btn line small" onClick={()=>apply({channel:'silent',view:'focus'})}>Read silently</button></div>:
          state.phase==='ended'?<div className="flex">Finished · {book.title.slice(0,50)}{next&&<button className="btn small solid" onClick={next}>Play next<ArrowRight/></button>}</div>:
          <span role="status">{state.status}</span>}
      </div>}
    </main>
    <footer className="player-bar">
      <div className="scrub-row"><span>{Math.floor(player.progress*100)}%</span><Progress player={player}/><span>{clockText(showTime)} left</span></div>
      <div className="transport">
        <div className="transport-side left">
          <button className="voice-pick" aria-label="Choose voice" onClick={()=>show('voice')}>
            {player.silent?<span className="voice-badge"><VolumeX/></span>:<VoiceIcon name={voice}/>}
            <span><b>{voice}</b><small>{player.silent?'Text only':s.channel==='original'?'Source audio':findVoice(s.voice).accent}</small></span><ChevronDown/>
          </button>
          <IconButton label={player.silent?'Enable narration':'Read silently'} active={player.silent} className="muter" onClick={()=>apply({channel:player.silent?player.canUseRecording?'original':'voice':'silent',view:s.view==='listen'&&!player.silent?'focus':s.view})}>{player.silent?<VolumeX/>:<Volume2/>}</IconButton>
        </div>
        <div className="transport-center">
          <IconButton label="Replay sentence" className="replay" onClick={()=>{player.sentence(0);player.play()}}><RotateCcw/></IconButton>
          <IconButton label="Previous sentence" onClick={()=>player.sentence(-1)}><StepBack/></IconButton>
          <PlayButton player={player}/>
          <IconButton label="Next sentence" onClick={()=>player.sentence(1)}><StepForward/></IconButton>
          <button className="speed-button" aria-label="Reading speed" onClick={()=>show('speed')}>{speed}</button>
        </div>
        <div className="transport-side right">
          <button className="pill sound-btn" aria-label="Focus audio" aria-pressed={s.beats||s.ambient!=='Off'} onClick={()=>show('mix')}><Waves/><span>{s.minutes?clockText(Math.max(0,s.minutes*60-state.elapsed)):s.ambient==='Off'?'Focus audio':s.ambient}</span></button>
          <IconButton label="Study" className="study-button" onClick={()=>openPanel('study')}><GraduationCap/></IconButton>
          <IconButton label="Saved presets" className="preset-button" onClick={()=>show('presets')}><SlidersHorizontal/></IconButton>
        </div>
      </div>
    </footer>
    {immersive&&<div className="quiet-pace" aria-hidden="true">{player.silent?s.wpm+' WPM':speed+'  ·  '+player.playRate+' WPM'}</div>}
    {panel&&<Dialog title={panels[panel]} side={!['keys','annotate','calibrate','export'].includes(panel)} onClose={dismiss} extra="reader-panel">
      {panel==='chapters'&&<Contents player={player} close={dismiss}/>}
      {panel==='voice'&&<VoiceControls {...controls} close={dismiss}/>}
      {panel==='mix'&&<MixControls {...controls}/>}
      {panel==='appearance'&&<Appearance {...controls}/>}
      {panel==='speed'&&<PaceControls {...controls} calibrate={()=>openPanel('calibrate')}/>}
      {panel==='presets'&&<Presets {...controls} close={dismiss}/>}
      {panel==='export'&&<ExportSpeech player={player}/>}
      {panel==='study'&&<Study player={player} selection={selection} close={dismiss}/>}
      {panel==='calibrate'&&<Calibration apply={apply} close={dismiss}/>}
      {panel==='find'&&<Finder player={player} close={dismiss}/>}
      {panel==='annotate'&&<SavePassage player={player} selection={selection||reading.sentences[current.sentence]} study={()=>show('study')} save={annotation=>{edit(book,{annotations:[annotation,...book.annotations]});dismiss();notice('Passage saved')}}/>}
      {panel==='notes'&&<NotesList books={[book]} open={(_,at)=>{player.seek(at||0,false);dismiss()}} edit={edit}/>}
      {panel==='keys'&&<div className="shortcut-list">{shortcuts.map(([shortcut,label])=><div className="row" key={shortcut}><span>{label}</span><kbd>{shortcut}</kbd></div>)}</div>}
      {panel==='episodes'&&<div className="compact-stack">{doc.feed?.map((item,i)=>
        <div key={item.id+i} className="compact-stack episode"><h3>{item.title}</h3><p className="help">{item.description.slice(0,160)}</p>
          {item.mediaURL||item.transcriptURL?<button className="btn line" onClick={()=>{dismiss();episode(item)}}>Import episode</button>:<button className="btn line" onClick={()=>{player.chapter(i);dismiss()}}>Read in feed</button>}</div>)}</div>}
      {panel==='more'&&<div className="tool-menu">
        {helper('chapters',<List/>)}{helper('find',<Search/>)}
        {doc.feed?.length?helper('episodes',<Rss/>):null}
        {helper('annotate',<Highlighter/>,'Highlight current sentence')}{helper('notes',<NotebookPen/>)}
        {helper('study',<GraduationCap/>,'Study and practice')}{helper('calibrate',<Timer/>)}
        <hr className="divider"/>
        {helper('appearance',<Type/>)}{helper('presets',<SlidersHorizontal/>)}
        <button className="menu-row" onClick={()=>{void fullscreen();dismiss()}}><Maximize2/><span>{full?'Exit full screen':'Full screen'}</span></button>
        {helper('keys',<Keyboard/>)}
        <hr className="divider"/>
        {helper('export',<AudioLines/>)}
        <button className="menu-row" onClick={()=>saveText(fullText(doc),book.title+'.txt')}><FileDown/><span>Save text</span></button>
        {src&&<button className="menu-row" onClick={()=>saveBlob(src,src instanceof File?src.name:book.title+'.'+book.format.toLowerCase())}><Download/><span>Save original</span></button>}
        <div className="help">{book.words.toLocaleString()} words · {book.language.toUpperCase()} · {book.format}</div>
        {doc.warnings?.map((m,i)=><p className="help" key={i}>{m}</p>)}
      </div>}
    </Dialog>}
  </div>
}
