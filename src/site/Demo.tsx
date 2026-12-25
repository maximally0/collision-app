import {useState,useEffect,useSyncExternalStore} from 'react'
import {ArrowUpRight,AudioLines,BookOpen,Check,Focus,Headphones,LoaderCircle,Maximize2,Pause,Play,RotateCcw,StepBack,StepForward,Volume2,VolumeX,Waves} from 'lucide-react'
import {Player} from '../core/player'
import {sample} from '../content/sample'
import {defaults} from '../core/preferences'
import {FocalWord} from '../ui/Passage'
import {ErrorMessage,IconButton,Segments} from '../ui/common'
import {type Token} from '../core/document'
import '../ui/reader.css'

const first=sample.chapters[0]
const demo={...sample,chapters:[{...first,paragraphs:first.paragraphs.slice(0,4)}]}
export default function Demo(){
  const [player]=useState(()=>new Player(demo,{...defaults,view:'focus',ambient:'Off',wpm:350,ambienceGain:.44,beatGain:.18}))
  const session=useSyncExternalStore(player.subscribe,player.getSnapshot)
  const [page,set]=useState(false)
  const {reading,settings:s}=player
  const audible=!player.silent
  const current=player.current
  const paragraph=reading.paragraphs[current.paragraph]
  const title='The Light at North Point'
  useEffect(()=>player.mount(),[player])
  useEffect(()=>{
    const stop=()=>player.pause()
    window.addEventListener('collision-preview',stop)
    return ()=>window.removeEventListener('collision-preview',stop)
  },[player])
  const playing=player.active
  const action=session.phase==='loading'?'Cancel demo':playing?'Pause demo':session.phase==='ended'?'Replay demo':'Play demo'
  const speed=audible?Number(s.rate.toFixed(2))+'×':s.wpm+' WPM'
  const max=audible?3:1500,min=audible?.5:50,amount=audible?s.rate:s.wpm
  function toggle(){
    window.dispatchEvent(new Event('collision-stop-preview'))
    player.toggle()
  }
  return <section id="demo" className="demo-shell" data-phase={session.phase} aria-label="Interactive reading demo">
    <div className="demo-print">
      <img src="/art/north.webp" alt="Illustration of sunset at the lighthouse on North Point" fetchPriority="high" width="1944" height="810"/>
      <a className="demo-expand" aria-label="Open this passage in the reader" href={'/app/?at='+session.index+'&view='+(page?'page':'focus')+'#book/north'}><Maximize2/></a>
    </div>
    <div className="demo-paper">
     <div className="demo-byline"><span>{title}</span>
       <div className="demo-view" role="group" aria-label="Demo view"><IconButton label="Show one word" active={!page} onClick={()=>set(false)}><Focus/></IconButton>
         <IconButton label="Show passage" active={page} onClick={()=>set(true)}><BookOpen/></IconButton></div>
     </div>
     <div className="demo-window">
       {page?<p className="demo-sample">{reading.tokens.slice(paragraph.start,paragraph.end).map(t=><span key={t.index}>{t.space?' ':''}<button onClick={()=>player.seek(t.index,true)} aria-current={session.index===t.index}>{t.text}</button></span>)}</p>:
        <FocalWord player={player} mini/>}
     </div>
     {session.error&&<ErrorMessage clear={()=>player.clearMessage()}>{session.error}</ErrorMessage>}
     <input aria-label="Demo position" className="demo-progress" type="range" style={{'--fill':player.progress*100+'%'} as React.CSSProperties} min={0} max={player.count-1} value={session.index} onChange={e=>player.seek(+e.target.value)}/>
     <div className="demo-deck">
       <div className="demo-buttons">
         <IconButton label="Previous demo sentence" onClick={()=>player.sentence(-1)}><StepBack/></IconButton>
         <button className="play-button" onClick={toggle} aria-label={action} title={action} data-testid="demo-play">
           {session.phase==='loading'?<LoaderCircle className="spin"/>:playing?<Pause fill="currentColor"/>:session.phase==='ended'?<RotateCcw/>:<Play fill="currentColor"/>}
         </button>
         <IconButton label="Next demo sentence" onClick={()=>player.sentence(1)}><StepForward/></IconButton>
       </div>
       <label className="demo-rate"><span>Speed</span><input type="range" aria-label="Demo speed" min={min} max={max} step={audible?.05:10} value={amount} style={{'--fill':100*(amount-min)/(max-min)+'%'} as React.CSSProperties}
          onChange={e=>player.configure(audible?{rate:+e.target.value}:{wpm:+e.target.value})}/><strong>{speed}</strong></label>
     </div>
    </div>
    <div className="demo-switches">
      <button aria-label="Narration" aria-pressed={audible} onClick={()=>player.configure({channel:audible?'silent':'voice'})}>{audible?<Volume2/>:<VolumeX/>}Narration <i/></button>
      <button aria-label="Focus audio" aria-pressed={s.beats} onClick={()=>player.configure({beats:!s.beats,ambient:s.beats?'Off':'Ocean'})}><Waves/>Focus audio <i/></button>
    </div>
    {s.beats&&<p className="demo-note">Ocean + 10 Hz binaural tones. Use stereo headphones. Experiences vary.</p>}
    {!audible&&<p className="demo-note">Silent reading · 50 to 1,500 words per minute.</p>}
  </section>
}
