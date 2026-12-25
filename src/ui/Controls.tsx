import {useState,useEffect,useRef} from 'react'
import {AudioLines,Bookmark,Check,ChevronRight,Cloud,CloudDownload,Disc3,Download,Heart,Headphones,HelpCircle,Info,LoaderCircle,Moon,Pause,Play,Plus,RotateCcw,Save,SlidersHorizontal,Star,StopCircle,Trash2,Volume2,VolumeX,X} from 'lucide-react'
import {colors,beatPresets,families,sceneNames,type Palette,type Settings,type Preset,defaults,safeSettings} from '../core/preferences'
import {type Player} from '../core/player'
import {clamp,clockText} from '../core/rsvp'
import {findVoice,voices,type Voice,defaultVoice} from '../speech/voices'
import {getPresets,saveBlob,saveOption} from '../storage/library'
import {Busy,Dialog,ErrorMessage,IconButton,Notice,SearchBox,Segments,Select,Slider,Switch,VoiceIcon,desktop} from './common'
import './controls.css'

type Props={player:Player;apply:(change:Partial<Settings>)=>void}
export function PaceControls({player,apply,calibrate}:{calibrate:()=>void}&Props) {
  const s=player.settings
  const [speed,set]=useState(s.wpm)
  const spoken=s.channel!=='silent'
  const tooFast=speed>Math.min(500,player.snapshot.naturalWpm*3)
  const tooSlow=speed<player.snapshot.naturalWpm*.5
  return <div className="stack">
    <Segments label="Playback source" options={player.canUseRecording?[['voice','Voice'],['original','Original'],['silent','Silent']]:[['voice','Narration'],['silent','Silent']]} value={s.channel} onChange={channel=>apply({channel,...channel==='silent'&&s.view==='listen'?{view:'focus'}:{}})}/>
    {spoken&&<>
      <Slider label="Playback speed" value={s.rate} min={.5} max={3} step={.05} text={Number(s.rate.toFixed(2))+'×'} onChange={rate=>{apply({rate});set(Math.round(rate*player.snapshot.naturalWpm))}}/>
      <div className="flex">{[.8,1,1.2,1.5,1.75,2,2.5,3].map(rate=><button className="chip" key={rate} aria-pressed={Math.abs(s.rate-rate)<.01} onClick={()=>{apply({rate});set(Math.round(rate*player.snapshot.naturalWpm))}}>{rate}×</button>)}</div>
      <p className="help">About {player.playRate} words per minute for this passage. Playback uses the recording’s pitch-preserving speed control. Above 3×, use silent reading.</p>
      <hr className="divider"/>
    </>}
    <Slider label={spoken?'Target reading speed':'Reading speed'} min={50} max={1500} step={10} value={spoken?speed:s.wpm} text={(spoken?speed:s.wpm)+' WPM'} onChange={v=>{set(v);if(!spoken)apply({wpm:v})}}/>
    {spoken?<div className="compact-stack">
      {(tooFast||tooSlow)&&<p className="help">This is outside the clear narration range for the current voice. Silent Focus can keep your chosen pace.</p>}
      {!tooFast&&!tooSlow&&<button className="btn line" onClick={()=>apply({rate:clamp(speed/player.snapshot.naturalWpm,.5,3)})}>Match narration to about {speed} WPM</button>}
      <button className="btn solid" onClick={()=>apply({channel:'silent',view:'focus',wpm:speed})}>Read silently at {speed} WPM</button>
    </div>:<>
      <div className="flex">{[150,250,350,500,750,1000,1500].map(wpm=><button className="chip" key={wpm} aria-pressed={s.wpm===wpm} onClick={()=>apply({wpm})}>{wpm}</button>)}</div>
      <Switch label="Adaptive timing" checked={s.adaptive} onChange={adaptive=>apply({adaptive})} note="Give longer words and numbers more time while preserving your average pace."/>
      <Slider label="Punctuation pauses" value={s.punctuation} min={0} max={2} step={.1} text={s.punctuation===0?'Off':s.punctuation.toFixed(1)+'×'} onChange={punctuation=>apply({punctuation})}/>
    </>}
    <hr className="divider"/>
    <button className="btn line" onClick={calibrate}>Calibrate my reading speed<ChevronRight/></button>
  </div>
}
export function Appearance({player,apply}:Props){
  const s=player.settings
  return <div className="stack">
    <h3>Reading surface</h3>
    <div className="theme-tiles">{(Object.keys(colors) as Palette[]).map(theme=><button key={theme} onClick={()=>apply({theme,color:''})} aria-pressed={s.theme===theme}>
      <span style={{background:theme==='Custom'?s.customPaper:colors[theme][0],color:theme==='Custom'?s.customInk:colors[theme][1]}}>Aa</span>{theme}
    </button>)}</div>
    {s.theme==='Custom'&&<div className="row"><label className="flex">Paper <input type="color" value={s.customPaper} onChange={e=>apply({customPaper:e.target.value})}/></label>
      <label className="flex">Text <input type="color" value={s.customInk} onChange={e=>apply({customInk:e.target.value})}/></label></div>}
    <Select label="Typeface" value={s.family} options={Object.keys(families) as (keyof typeof families)[]} onChange={family=>apply({family})}/>
    <Slider label="Page text" min={15} max={44} value={s.fontSize} text={s.fontSize+' px'} onChange={fontSize=>apply({fontSize})}/>
    <Slider label="Font weight" min={300} max={800} step={50} value={s.weight} onChange={weight=>apply({weight})}/>
    <Slider label="Line height" min={1.2} max={2.6} step={.05} value={s.leading} text={s.leading.toFixed(2)} onChange={leading=>apply({leading})}/>
    <Slider label="Letter spacing" min={-.02} max={.12} step={.01} value={s.tracking} text={s.tracking.toFixed(2)+' em'} onChange={tracking=>apply({tracking})}/>
    <Switch label="Follow the active word" checked={s.autoscroll} onChange={autoscroll=>apply({autoscroll})}/>
    <hr className="divider"/>
    <h3>Focus reader</h3>
    <Segments label="Words shown" value={s.group} onChange={group=>apply({group})} options={[['single','1 word'],['pair','2 words'],['phrase','Phrases']]}/>
    <Slider label="Focus text" min={32} max={160} step={2} value={s.focusSize} text={s.focusSize+' px'} onChange={focusSize=>apply({focusSize})}/>
    <div className="row"><label className="field" htmlFor="focus-color">Recognition point</label><div className="flex">{['#dc461e','#047561','#3564ba','#b04f88'].map(color=><button className="ink-swatch" key={color} style={{backgroundColor:color}} aria-label={'Set highlight '+color} aria-pressed={color===s.color} onClick={()=>apply({color})}/>)}
      <input id="focus-color" type="color" value={s.color||colors[s.theme][2]} onChange={e=>apply({color:e.target.value})}/></div></div>
    <Switch label="Peripheral words" checked={s.preview} onChange={preview=>apply({preview})} note="Show the previous and next words below the focal line."/>
    <button className="btn line" onClick={()=>apply({theme:defaults.theme,customInk:defaults.customInk,customPaper:defaults.customPaper,tracking:0,color:'',family:defaults.family,group:'single',preview:false,fontSize:defaults.fontSize,focusSize:defaults.focusSize,weight:defaults.weight,leading:defaults.leading,autoscroll:true})}><RotateCcw/>Reset appearance</button>
  </div>
}
const gainLabel=(vol:number)=>Math.round(vol*100)+'%'
export function MixControls({player,apply}:Props){
  const s=player.settings
  const selected=Object.entries(beatPresets).find(([,a])=>a[0]===s.beatHz&&a[1]===s.carrier)?.[0]||'Custom'
  const [custom,showCustom]=useState(selected==='Custom')
  return <div className="stack">
    <div className="row"><h3>Session audio</h3><button className="btn solid small" onClick={player.toggle}>{player.active?<Pause/>:<Play/>}{player.active?'Pause':'Play'}</button></div>
    <Slider label="Narration" value={s.narrationGain} min={0} max={1} step={.01} text={gainLabel(s.narrationGain)} onChange={narrationGain=>apply({narrationGain})}/>
    <hr className="divider"/>
    <Switch label="Binaural beats" checked={s.beats} onChange={beats=>apply({beats})}/>
    <p className="help">Use stereo headphones so each ear hears a different tone. Start quietly. Individual experiences vary.</p>
    <div className="flex">{[...Object.keys(beatPresets),'Custom'].map(name=><button className="chip" aria-pressed={s.beats&&(custom?name==='Custom':selected===name)} key={name} onClick={()=>{
        showCustom(name==='Custom')
        if(name==='Custom')apply({beats:true})
        else{const [beatHz,carrier]=beatPresets[name as keyof typeof beatPresets];apply({beatHz,carrier,beats:true})}
    }}>{name}</button>)}</div>
    {s.beats&&<>
      <p className="help">{s.carrier-s.beatHz/2} Hz left · {s.carrier+s.beatHz/2} Hz right · {s.beatHz} Hz difference</p>
      {custom&&<><Slider label="Beat frequency" min={1} max={40} step={.5} value={s.beatHz} text={s.beatHz+' Hz'} onChange={beatHz=>apply({beatHz})}/>
      <Slider label="Carrier" min={80} max={500} step={5} value={s.carrier} text={s.carrier+' Hz'} onChange={carrier=>apply({carrier})}/></>}
      <Slider label="Beats volume" min={0} max={1} step={.01} value={s.beatGain} text={gainLabel(s.beatGain)} onChange={beatGain=>apply({beatGain})}/>
      <Slider label="Stereo balance" min={-1} max={1} step={.05} value={s.balance} text={s.balance===0?'Center':gainLabel(Math.abs(s.balance))+(s.balance<0?' L':' R')} onChange={balance=>apply({balance})}/>
    </>}
    <hr className="divider"/>
    <h3>Background sound</h3>
    <div className="flex">{sceneNames.map(name=><button className="chip" key={name} aria-pressed={s.ambient===name} onClick={()=>apply({ambient:name})}>{name}</button>)}</div>
    {s.ambient!=='Off'&&<Slider label="Background volume" min={0} max={1} step={.01} value={s.ambienceGain} text={gainLabel(s.ambienceGain)} onChange={ambienceGain=>apply({ambienceGain})}/>}
    <Switch label="Lower background during narration" checked={s.duck} onChange={duck=>apply({duck})}/>
    <Slider label="Session timer" min={0} max={180} step={5} value={s.minutes} text={s.minutes?s.minutes+' minutes':'Off'} onChange={minutes=>apply({minutes})}/>
    <p className="help">Both layers follow playback. The timer counts active listening or reading time. Low tide is an original instrumental loop.</p>
  </div>
}
export function Presets({player,apply,close}:{close:()=>void}&Props){
  const [name,rename]=useState('')
  const [all,set]=useState<Preset[]>([])
  const [error,fail]=useState('')
  useEffect(()=>{void getPresets().then(set).catch(e=>fail(e.message))},[])
  async function store(next:Preset[]){
    try{await saveOption('presets',next);set(next);rename('')}catch(e){fail(String(e))}
  }
  return <div className="stack">
    <p className="help">Keep voice, speed, reading mode, colors and sound together. Saved presets stay on this device. Cloud credentials are never saved.</p>
    <form className="compact-stack" onSubmit={e=>{e.preventDefault();if(name.trim())void store([{name:name.trim(),settings:safeSettings(player.settings)},...all.filter(p=>p.name!==name.trim())])}}>
      <label className="field">Preset name<input data-initial="" maxLength={48} placeholder="Sunday mornings" value={name} onChange={e=>rename(e.target.value)}/></label>
      <button className="btn solid" disabled={!name.trim()}><Save/>{all.some(p=>p.name===name.trim())?'Update preset':'Save current session'}</button>
    </form>
    {error&&<ErrorMessage>{error}</ErrorMessage>}
    {all.map(p=><div key={p.name} className="row saved-preset"><button className="choice" onClick={()=>{apply({...safeSettings(p.settings),dictionary:player.settings.dictionary,starred:player.settings.starred,dark:player.settings.dark});close()}}>
       <span><b>{p.name}</b><small>{p.settings.theme} · {p.settings.channel==='silent'?p.settings.wpm+' WPM':findVoice(p.settings.voice).name+' '+p.settings.rate+'×'} · {p.settings.ambient}</small></span>
    </button><IconButton label={'Delete '+p.name} onClick={()=>void store(all.filter(i=>i.name!==p.name))}><Trash2/></IconButton></div>)}
  </div>
}
export function VoiceControls({player,apply,close}:{close:()=>void}&Props){
  const s=player.settings
  const [query,setQuery]=useState('')
  const [tab,setTab]=useState('All')
  const [playing,preview]=useState('')
  const [stored,available]=useState<string[]>([])
  const [error,fail]=useState(''),[progress,report]=useState('')
  const [key,setKey]=useState(''),[cloudId,setID]=useState('')
  const [word,setWord]=useState(''),[says,setSays]=useState('')
  const [panel,show]=useState<'cloud'|'words'|'list'>('list')
  const ref=useRef<HTMLAudioElement|null>(null),ctrl=useRef<AbortController|null>(null)
  const [downloading,busy]=useState('')
  async function refresh(){
    const {isVoiceDownloaded}=await import('../speech')
    const state=await Promise.all(voices.map(v=>v.cloud?false:isVoiceDownloaded(v.id)))
    available(voices.filter((v,i)=>state[i]).map(v=>v.id))
  }
  function stop(){
    ctrl.current?.abort()
    const audio=ref.current
    if(audio){audio.pause();URL.revokeObjectURL(audio.src);ref.current=null}
    preview('');report('');busy('')
  }
  useEffect(()=>{void refresh().catch(()=>{});return stop},[])
  async function play(v:Voice){
    stop()
    if(v.id===playing)return
    if(v.cloud){show('cloud');return}
    player.pause()
    const request=ctrl.current=new AbortController()
    preview(v.id);fail('')
    try{
      const {blob}=await (await import('../speech')).previewVoice(v.id,{signal:request.signal,pitch:s.pitch,onProgress:report})
      request.signal.throwIfAborted()
      const audio=ref.current=new Audio(URL.createObjectURL(blob))
      audio.onended=stop;report('')
      await audio.play()
    }catch(e){if(!request.signal.aborted){fail((e as Error).message);stop()}}
  }
  async function save(v:Voice){
    stop();fail('')
    const request=ctrl.current=new AbortController()
    busy(v.id);report('Preparing '+v.name)
    try{
      const {removeVoice,downloadVoice}=await import('../speech')
      if(stored.includes(v.id))await removeVoice(v.id)
      else await downloadVoice(v.id,report,request.signal)
      request.signal.throwIfAborted()
      await refresh()
    }catch(e){if(!request.signal.aborted)fail((e as Error).message)}
    finally{if(!request.signal.aborted)stop()}
  }
  function choose(v:Voice){
    stop()
    if(v.cloud){show('cloud');return}
    player.authorize({})
    apply({voice:v.id,channel:'voice'})
    close()
  }
  const filtered=voices.filter(v=>(tab==='All'||tab==='Saved'&&s.starred.includes(v.id)||tab==='Offline'&&stored.includes(v.id))&&
    [v.name,v.language,v.accent,v.provider,v.description].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  if(panel==='cloud')return <div className="stack">
    <button className="text-link" onClick={()=>show('list')}>← All voices</button>
    <h3>Use ElevenLabs</h3>
    <p className="help">Each passage you play will be sent to ElevenLabs for narration. Their charges and data policies apply. Your API key is kept in memory until you leave this document or choose a local voice. Audio is cached on this device.</p>
    <label className="field">ElevenLabs API key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value)}/></label>
    <label className="field">Voice ID (optional)<input value={cloudId} onChange={e=>setID(e.target.value)} placeholder="Default voice"/></label>
    <button className="btn solid" disabled={!key.trim()} onClick={()=>{player.pause();player.authorize({apiKey:key.trim(),cloudVoiceId:cloudId.trim()});apply({voice:'elevenlabs',channel:'voice'});close()}}>Allow sending passages when I play</button>
    {s.voice==='elevenlabs'&&<button className="btn line" onClick={()=>choose(findVoice(defaultVoice))}>Disconnect and use local speech</button>}
  </div>
  if(panel==='words')return <div className="stack">
    <button className="text-link" onClick={()=>show('list')}>← All voices</button>
    <h3>Pronunciation dictionary</h3>
    <p className="help">Change how individual words are spoken in your library. The text stays as written.</p>
    <form className="stack" onSubmit={e=>{e.preventDefault();const text=word.trim().toLowerCase();if(!text||!says.trim())return;apply({dictionary:{...s.dictionary,[text]:says.trim()}});setWord('');setSays('')}}>
      <label className="field">Written word<input value={word} maxLength={64} placeholder="SQL" required onChange={e=>setWord(e.target.value)}/></label>
      <label className="field">Pronounce as<input value={says} maxLength={100} placeholder="sequel" required onChange={e=>setSays(e.target.value)}/></label>
      <button className="btn solid" disabled={!word.trim()||/\s/.test(word.trim())||!says.trim()}>Save pronunciation</button>
    </form>
    {Object.entries(s.dictionary).map(([k,value])=><div key={k} className="row"><span>{k} → {value}</span>
      <IconButton label={'Remove '+k} onClick={()=>{const dictionary={...s.dictionary};delete dictionary[k];apply({dictionary})}}><Trash2/></IconButton></div>)}
  </div>
  return <div className="stack">
    <SearchBox query={query} change={setQuery} placeholder="Voice, accent or language"/>
    <Segments label="Filter voices" options={['All','Saved','Offline'].map(x=>[x,x])} value={tab} onChange={setTab}/>
    {player.canUseRecording&&<button className="btn line" onClick={()=>{stop();apply({channel:'original'});close()}}><Headphones/>Play original recording</button>}
    <Slider label="Pitch" value={s.pitch} text={s.pitch===0?'Natural':(s.pitch>0?'+':'')+s.pitch+' semitones'} min={-4} max={4} step={1} onChange={pitch=>apply({pitch})}/>
    <button className="row choice" onClick={()=>{stop();show('words')}}><span>Pronunciation dictionary</span><ChevronRight/></button>
    {'gpu' in navigator&&<Switch label="Try GPU acceleration for Mia" note="Experimental. Other local voices use the CPU." checked={s.gpu} onChange={gpu=>apply({gpu})}/>}
    <p className="help">Choose a voice to read. {desktop?'Local models are included.':'Neural speech downloads a model and runtime on first use. Save a pack for offline use.'} Instant voices are small and synthetic.</p>
    {error&&<ErrorMessage clear={()=>fail('')}>{error}</ErrorMessage>}
    {progress&&<div className="row voice-progress"><Busy>{progress}</Busy><IconButton label="Cancel download" onClick={stop}><X/></IconButton></div>}
    <div className="voice-list">
    {!filtered.length&&<p className="help">No voices in this view. Choose All to browse or use the heart to save one.</p>}
    {filtered.map(v=><div key={v.id} className={'voice-row'+(s.voice===v.id&&s.channel==='voice'?' chosen':'')}>
       {!v.cloud?<IconButton label={(playing===v.id?'Stop preview ':'Preview ')+v.name+' '+v.accent} className="preview" onClick={()=>void play(v)}>{playing===v.id?<StopCircle/>:<Play fill="currentColor"/>}</IconButton>:<Cloud/>}
       <button className="voice-title" onClick={()=>choose(v)} title={v.description}><b>{v.name}{v.id===s.voice&&s.channel==='voice'&&<Check/>}</b>
         <span>{v.accent} · {v.provider==='Kokoro'?(desktop||stored.includes(v.id)?'On device':v.downloadMB+' MB'):v.cloud?'Your key':'Offline'}</span>
       </button>
       {v.provider==='Kokoro'&&!desktop&&<IconButton className="tiny" label={(stored.includes(v.id)?'Remove offline voice ':'Download ')+v.name} onClick={()=>void save(v)}>{downloading===v.id?<LoaderCircle className="spin"/>:stored.includes(v.id)?<Trash2/>:<CloudDownload/>}</IconButton>}
       <IconButton className="tiny" active={s.starred.includes(v.id)} label={'Favorite voice '+v.name+' '+v.accent} onClick={()=>apply({starred:s.starred.includes(v.id)?s.starred.filter(id=>id!==v.id):[...s.starred,v.id]})}><Heart fill={s.starred.includes(v.id)?'currentColor':'none'}/></IconButton>
    </div>)}
    </div>
    <button className="btn line" onClick={()=>apply({channel:'silent',view:s.view==='listen'?'focus':s.view})}><VolumeX/>Switch to silent reading</button>
  </div>
}
export function ExportSpeech({player}:{player:Player}){
  const [status,setStatus]=useState(''),[error,fail]=useState(''),[finished,done]=useState(false)
  const [chapter,select]=useState(player.current.chapter),ctrl=useRef<AbortController|null>(null)
  useEffect(()=>()=>ctrl.current?.abort(),[])
  const active=player.reading.chapters[chapter]
  async function run(){
    player.pause();done(false);fail('');setStatus('Preparing chapter…')
    const controller=ctrl.current=new AbortController()
    try{
      const {exportSpeech}=await import('../speech')
      const data=await exportSpeech(player.reading.tokens.slice(active.start,active.end),{...player.speechOptions,signal:controller.signal,onProgress:setStatus})
      controller.signal.throwIfAborted()
      saveBlob(data,player.doc.title.slice(0,70)+' - '+active.title.slice(0,80)+'.wav');done(true)
    }catch(e){if(!controller.signal.aborted)fail((e as Error).message)}
    finally{setStatus('')}
  }
  return <div className="stack"><p className="help">Save a WAV at natural speed with the current local voice. Use only material you have permission to export. Long chapters can take several minutes.</p>
    <label className="field">Chapter<select disabled={!!status} value={chapter} onChange={e=>select(+e.target.value)}>{player.reading.chapters.map((c,i)=><option key={i} value={i}>{c.title}</option>)}</select></label>
    <p>{findVoice(player.settings.voice).name} · {(active.end-active.start).toLocaleString()} words</p>
    {finished&&<Notice>Chapter exported.</Notice>}{error&&<ErrorMessage>{error}</ErrorMessage>}
    {status?<><Busy>{status}</Busy><button className="btn line" onClick={()=>ctrl.current?.abort()}>Cancel</button></>:<button className="btn solid" onClick={()=>void run()}><Download/>Generate and save WAV</button>}
  </div>
}
