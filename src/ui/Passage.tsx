import {memo,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties} from 'react'
import {ArrowDown,ArrowUp,BookOpen,Check,ChevronLeft,ChevronRight,Download,ExternalLink,Headphones,Play,FileText,Volume2,X} from 'lucide-react'
import {type Reading,type Span,atTime,textBetween} from '../core/document'
import {type Player} from '../core/player'
import {pivot,clamp,clockText} from '../core/rsvp'
import type {Book} from '../storage/library'
import {fullText,saveBlob,saveText} from '../storage/library'
import type {ImportedDocument,PDFPreview} from '../ingest/types'
import {Cover,IconButton,ErrorMessage,External,useObjectUrl} from './common'

export function FocalWord({player,mini=false}:{player:Player;mini?:boolean}){
  const {reading,settings,timing,snapshot}=player
  const index=snapshot.index
  const beat=timing.forWord(index)
  const start=Math.max(beat.word,player.current.sentence===reading.tokens[beat.word].sentence?beat.word:index)
  const first=reading.tokens[start]
  const before=reading.tokens[start-1],after=reading.tokens[beat.until]
  const {left,middle,right}=pivot(first.text)
  const end=right+(beat.until>start+1?' '+textBetween(reading,start+1,beat.until):'')
  const word=left+middle+end
  const zone=useRef<HTMLDivElement>(null)
  const [width,measure]=useState(0)
  useLayoutEffect(()=>{
    if(!zone.current)return
    const ref=zone.current
    measure(ref.clientWidth)
    const obs=new ResizeObserver(([entry])=>measure(entry.contentRect.width))
    obs.observe(ref)
    return ()=>obs.disconnect()
  },[])
  const frame=useRef<HTMLSpanElement>(null)
  useLayoutEffect(()=>{
    // All three parts are one grid. The middle column is always centered, even for curly quotes and emoji.
    const el=frame.current
    if(!el||!width)return
    el.style.transform='none'
    const [prefix,focus,suffix]=Array.from(el.children) as HTMLElement[]
    const half=Math.max(prefix.scrollWidth,suffix.scrollWidth)+focus.offsetWidth/2
    const scale=Math.min(1,(width/2-12)/Math.max(1,half))
    if(scale<1)el.style.transform='scale('+scale+')'
  },[word,width,settings.focusSize,settings.family,settings.weight,settings.tracking])
  return <div className={'word-zone'+(mini?' mini':'')} ref={zone} data-testid="rsvp" data-word-index={index}>
    <div className="word-axis">
      <span className="word-grid" ref={frame} aria-label={word} lang={player.doc.language}>
        <span>{left}</span><b data-testid="pivot">{middle}</b><span>{end}</span>
      </span>
    </div>
    {settings.preview&&<div className="periphery" aria-hidden="true"><span>{before?.text}</span><span>{after?.text}</span></div>}
  </div>
}

type PageSpan=Span & {chapter:number}
function pages(reading:Reading){
  const result:PageSpan[]=[]
  for(const chapter of reading.chapters){
    let start=chapter.start
    while(start<chapter.end){
      let end=Math.min(chapter.end,start+1000)
      if(end<chapter.end){
        const boundary=reading.paragraphs[reading.tokens[end].paragraph].start
        if(boundary-start>450)end=boundary
        else {
          const sentence=reading.sentences[reading.tokens[end].sentence].start
          if(sentence-start>450)end=sentence
        }
      }
      result.push({start,end,chapter:reading.tokens[start].chapter})
      start=end
    }
  }
  return result
}
const TextBlock=memo(function TextBlock({reading,page,notes}:{reading:Reading;page:PageSpan;notes:Book['annotations']}){
  const first=reading.tokens[page.start].paragraph
  const last=reading.tokens[page.end-1].paragraph
  const highlights=notes.filter(a=>a.kind!=='bookmark'&&a.end>page.start&&a.at<page.end)
  return <>{reading.paragraphs.slice(first,last+1).map((para,i)=>{
    const start=Math.max(page.start,para.start),end=Math.min(page.end,para.end)
    return <p key={first+i} data-paragraph={first+i} dir="auto">
      {reading.tokens.slice(start,end).map(t=>{
        const mark=highlights.find(a=>t.index>=a.at && t.index<a.end)
        return <span key={t.index} data-index={t.index} data-sentence={t.sentence} style={mark?{'--note':mark.color} as CSSProperties:undefined} title={mark?.note||undefined}>
          {t.index!==start&&t.space?' ':''}<span className={mark?'annotated':''}>{t.text}</span>
        </span>
      })}
    </p>
  })}</>
})

function rangeFromSelection(holder:HTMLElement){
  const selection=window.getSelection()
  if(!selection||selection.isCollapsed||!selection.anchorNode||!selection.focusNode)return
  if(!holder.contains(selection.anchorNode)||!holder.contains(selection.focusNode))return
  const element=(n:Node)=>(n.nodeType===Node.ELEMENT_NODE?n as Element:n.parentElement)?.closest<HTMLElement>('[data-index]')
  const a=element(selection.anchorNode),b=element(selection.focusNode)
  if(!a||!b)return
  const one=Number(a.dataset.index),two=Number(b.dataset.index)
  return {start:Math.min(one,two),end:Math.max(one,two)+1}
}
export function PageView({player,book,onSelect,chapters}:{player:Player;book:Book;onSelect:(r:Span)=>void;chapters:()=>void}){
  const {settings,reading}=player
  const index=player.snapshot.index
  const leafs=useMemo(()=>pages(reading),[reading])
  const pageId=atTime(leafs,index),page=leafs[pageId],chapter=reading.chapters[page.chapter]
  const holder=useRef<HTMLDivElement>(null)
  const prior=useRef<HTMLSpanElement|null>(null)
  const priorSentence=useRef<number>(-1)
  const follow=useRef(true)
  const [displaced,setDisplaced]=useState(false)
  function recenter(instant=false){
    const parent=holder.current,node=prior.current
    if(!node||!parent||!node.isConnected)return
    const top=node.getBoundingClientRect().top-parent.getBoundingClientRect().top
    if(instant||top>parent.clientHeight*.69||top<18){
      parent.scrollTo({top:Math.max(0,parent.scrollTop+top-parent.clientHeight*.34),behavior:instant||settings.reduced?'instant':'smooth'})
    }
  }
  useLayoutEffect(()=>{follow.current=true;setDisplaced(false);holder.current!.scrollTop=0;priorSentence.current=-1},[pageId])
  useLayoutEffect(()=>{
    const container=holder.current!
    prior.current?.removeAttribute('aria-current')
    const now=container.querySelector<HTMLSpanElement>('[data-index="'+index+'"]')
    if(!now)return
    prior.current=now
    now.setAttribute('aria-current','true')
    if(priorSentence.current!==player.current.sentence){
      container.querySelectorAll('.in-sentence').forEach(el=>el.classList.remove('in-sentence'))
      container.querySelectorAll('[data-sentence="'+player.current.sentence+'"]').forEach(el=>el.classList.add('in-sentence'))
      priorSentence.current=player.current.sentence
    }
    if(follow.current&&(settings.autoscroll||!player.active))recenter(!player.active)
  },[index,settings.autoscroll,settings.view,pageId,reading])
  useEffect(()=>{
    const el=holder.current!
    function manual(){
      if(!player.active)return
      follow.current=false;setDisplaced(true)
    }
    el.addEventListener('wheel',manual,{passive:true})
    el.addEventListener('touchmove',manual,{passive:true})
    return ()=>{el.removeEventListener('wheel',manual);el.removeEventListener('touchmove',manual)}
  },[player])
  function select(){
    const range=rangeFromSelection(holder.current!)
    if(range){player.pause();onSelect(range)}
  }
  function turn(where:number){follow.current=true;setDisplaced(false);player.seek(where,false)}
  return <div className="page-frame">
    <div className="page-scroll" ref={holder} tabIndex={0} aria-label="Reading text">
      <article className="passage" lang={player.doc.language} onMouseUp={select} onTouchEnd={()=>setTimeout(()=>{if(holder.current)select()},180)}
        onClick={e=>{
          if(!window.getSelection()?.isCollapsed)return
          const target=(e.target as HTMLElement).closest<HTMLElement>('[data-index]')
          if(!target)return
          follow.current=true;setDisplaced(false);player.seek(Number(target.dataset.index),true)
        }}>
        {page.start===chapter.start?<header>
           <button className="chapter-label" onClick={chapters}>{reading.chapters.length>1?'Chapter '+(page.chapter+1)+' of '+reading.chapters.length:book.format}<ChevronRight/></button>
           <h1>{chapter.title}</h1>
        </header>:<button className="text-turn" onClick={()=>turn(leafs[pageId-1].start)}><ArrowUp/>Previous page</button>}
        <TextBlock reading={reading} page={page} notes={book.annotations}/>
        {pageId+1<leafs.length&&<button className="text-turn" onClick={()=>turn(leafs[pageId+1].start)}>
          {page.end===chapter.end?'Next chapter · '+reading.chapters[page.chapter+1].title:'Next page'}<ArrowDown/>
        </button>}
      </article>
    </div>
    {displaced&&<button className="follow-btn btn solid small" onClick={()=>{follow.current=true;setDisplaced(false);recenter(true)}}>Back to current word</button>}
  </div>
}
export function Listening({player,book}:{player:Player;book:Book}){
  const {reading,current}=player
  const sentence=reading.sentences[current.sentence]
  return <div className="listen-view"><Cover book={book}/><div className="listen-copy"><div className="eyebrow">{book.author||book.format}</div><h1>{book.title}</h1>
    <p>{reading.chapters[current.chapter].title}</p>
    <div className="current-line" lang={player.doc.language}>
      {reading.tokens.slice(Math.max(sentence.start,current.index-14),Math.min(sentence.end,current.index+15)).map(t=><span key={t.index}>{t.space?' ':''}<span aria-current={t.index===current.index?'true':undefined}>{t.text}</span></span>)}
    </div></div></div>
}
function PdfSource({doc,paragraph,active}:{doc:ImportedDocument;paragraph:number;active:boolean}){
  const ref=useRef<HTMLCanvasElement>(null)
  const [preview,setPreview]=useState<PDFPreview>()
  const [page,setPage]=useState(1),[error,fail]=useState('')
  const [following,follow]=useState(true)
  const match=useMemo(()=>doc.pageStarts?.filter(m=>m.paragraph<=paragraph).at(-1)?.page,[doc,paragraph])
  useEffect(()=>{
    const ctrl=new AbortController()
    let viewer:PDFPreview|undefined
    import('../ingest').then(m=>m.openPDFPreview(doc.source!,ctrl.signal)).then(next=>{
      if(ctrl.signal.aborted){void next.close();return}
      viewer=next;setPreview(next)
    }).catch(e=>{if(!ctrl.signal.aborted)fail(e.message)})
    return ()=>{ctrl.abort();void viewer?.close()}
  },[doc])
  useEffect(()=>{if(match&&following)setPage(match)},[match,following])
  useEffect(()=>{
    const ctrl=new AbortController()
    const canvas=ref.current
    if(preview&&canvas){
      fail('')
      void preview.render(page,canvas,Math.max(560,canvas.clientWidth),ctrl.signal).catch(e=>{if(!ctrl.signal.aborted)fail(e.message)})
    }
    return ()=>ctrl.abort()
  },[page,preview])
  return <div className="source-pdf"><div className="source-tools">
    <IconButton label="Previous source page" disabled={page<=1} onClick={()=>{follow(false);setPage(page-1)}}><ChevronLeft/></IconButton>
    <span>Page {page} / {preview?.pages||'…'}</span>
    <IconButton label="Next source page" disabled={!preview||page>=preview.pages} onClick={()=>{follow(false);setPage(page+1)}}><ChevronRight/></IconButton>
    {match&&<button className="pill" aria-pressed={following} onClick={()=>follow(!following)}>Follow</button>}
  </div>
  {error?<ErrorMessage>{error}</ErrorMessage>:<canvas ref={ref} aria-label={'Original PDF page '+page}/>}</div>
}
function VideoSource({player}:{player:Player}){
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const parent=root.current!
    const video=player.media
    parent.appendChild(video)
    return ()=>video.remove()
  },[player])
  return <div className="source-video" ref={root}/>
}
export function SourcePanel({player,book}:{player:Player;book:Book}){
  const {doc,current,settings}=player
  const [raw,setRaw]=useState('')
  const image=doc.source?.type.startsWith('image/')&&!doc.source.type.includes('svg')
  const imageURL=useObjectUrl(image?doc.source:undefined)
  const original=settings.channel==='original'
  const pdf=!!doc.source&&doc.format.toLowerCase()==='pdf'
  useEffect(()=>{
    if(!doc.source||doc.source.size>2500000||!(doc.source.type.startsWith('text/')||/^(txt|html|md|text|markdown|srt|vtt|transcript)$/i.test(doc.format)))return
    void doc.source.text().then(setRaw)
  },[doc])
  const chapter=player.reading.chapters[current.chapter]
  const material=doc.source||doc.media
  const anchor=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!doc.cues||!anchor.current)return
    anchor.current.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'})
  },[doc,current.paragraph])
  return <aside className="source-panel" aria-label="Source">
    <div className="source-tools"><span className="eyebrow">{doc.media?'Recording':doc.source?'Source':'Book'}</span>
      {doc.sourceURL&&/^https?:\/\//.test(doc.sourceURL)&&<External href={doc.sourceURL}>Original link</External>}
      {material&&<IconButton label="Save original" onClick={()=>saveBlob(material,material instanceof File?material.name:book.title+'.'+book.format.toLowerCase())}><Download/></IconButton>}
    </div>
    {doc.media&&<div className="compact-stack">
      {original&&player.media.tagName==='VIDEO'&&<VideoSource player={player}/>}
      <button className="btn line" onClick={()=>player.configure({channel:original?'voice':'original'})} disabled={!player.canUseRecording}><Volume2/>{original?'Use generated narration':'Use recording'}</button>
      {original&&<p className="help">{clockText(player.media.currentTime)} · {player.reading.sourceMarks?.[current.index].confidence!<.5?'Estimated word intervals':'Transcript timing'}</p>}
    </div>}
    {pdf?<PdfSource doc={doc} paragraph={current.paragraph} active={player.active}/>:imageURL?<img src={imageURL} alt="Imported page"/>:doc.cues?<div className="cue-list" ref={anchor}>
      {doc.cues.slice(Math.max(0,atTime(doc.cues,player.reading.sourceMarks?.[current.index]?.start||0)-10),atTime(doc.cues,player.reading.sourceMarks?.[current.index]?.start||0)+40).map((cue,i)=>{
        const pos=player.reading.sourceMarks?atTime(player.reading.sourceMarks,cue.start):0
        const time=player.reading.sourceMarks?.[current.index]?.start||0
        return <button key={cue.start+'-'+i} onClick={()=>player.seek(pos,true)} aria-current={cue.start<=time&&time<cue.end}><span>{clockText(cue.start)}</span>{cue.text}</button>
      })}
    </div>:raw?<pre>{raw}</pre>:<div className="plain-original">
      <h2>{book.title}</h2><p className="help">Chapter text · {chapter.title}</p>
      {player.reading.paragraphs.slice(Math.max(chapter.firstParagraph,current.paragraph-4),Math.min(chapter.lastParagraph+1,current.paragraph+18)).map(p=>
        <button key={p.start} onClick={()=>player.seek(p.start,true)} aria-current={current.index>=p.start&&current.index<p.end}>{p.text}</button>)}
    </div>}
  </aside>
}
