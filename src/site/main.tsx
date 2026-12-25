import {createRoot} from 'react-dom/client'
import {useEffect,useState,useRef,type ReactNode} from 'react'
import {ArrowDown,ArrowDownToLine,ArrowRight,ArrowUpRight,AudioLines,BookOpen,Box,Check,ChevronDown,ChevronRight,CirclePlay,CloudOff,Code2,CodeXml,Download,FileText,Focus,Globe,Headphones,Laptop,LibraryBig,LockKeyhole,Menu,Monitor,Pause,Play,Plus,ShieldCheck,Smartphone,SquareTerminal,TabletSmartphone,Waves,X} from 'lucide-react'
import '../ui/base.css'
import {Logo,External,IconButton,VoiceIcon,ErrorMessage,Dialog,repo,release} from '../ui/common'
import {canInstall,install,installed,register} from '../ui/pwa'
import {findVoice} from '../speech/voices'
import Demo from './Demo'
import './site.css'

const views=[
  {name:'Library',icon:LibraryBig,title:'Open what you already own.',text:'Drop in a book, a scanned handout or a recording. Organize your shelves, search inside the text and keep a queue for later.',file:'library'},
  {name:'Read',icon:BookOpen,title:'Let your eyes follow the voice.',text:'Each sentence comes into focus as the narrator reads. Press a word to jump there. Select a passage to save a highlight, a thought or a question.',file:'page'},
  {name:'Focus',icon:Focus,title:'Hold your gaze in one place.',text:'One letter stays fixed while the words change. Try pairs or short phrases, add breathing room at punctuation and set a silent pace from 50 to 1,500 WPM.',file:'focus'},
  {name:'Listen',icon:Headphones,title:'Keep the story going.',text:'Choose a voice and adjust the pace without changing the pitch. Return to the page at the exact word you reached.',file:'listen'},
]
const examples=[
  ['af_msa','English · US'],['bm_george','English · UK'],['hf_alpha','Hindi'],['ef_dora','Spanish'],['ff_siwis','French'],['im_nicola','Italian'],
]
const targets=[
  {name:'Windows',icon:Monitor,options:[['x64 · EXE','windows-x64.exe'],['ARM64 · EXE','windows-arm64.exe'],['x64 · MSI','windows-x64.msi']]},
  {name:'macOS',icon:Laptop,options:[['Apple silicon · DMG','macos-arm64.dmg'],['Intel · DMG','macos-x64.dmg']]},
  {name:'Linux',icon:SquareTerminal,options:[['Debian / Ubuntu · DEB','linux-x64.deb'],['AppImage','linux-x64.AppImage'],['RPM','linux-x64.rpm']]},
  {name:'Docker',icon:Box,options:[['Linux amd64 · TAR.GZ','docker-amd64.tar.gz']]},
]
const questions=[
  ['Does anything leave my device?','Reading, document parsing and local narration run on your device. Loading the web app and downloading models contact the host. Importing a link contacts its source. If you choose an ElevenLabs voice, the passages you play go to ElevenLabs. Optional WebDAV sync sends an encrypted library to the server you choose. There are no analytics trackers.'],
  ['Can I listen without a connection?','The desktop editions include local models and processing tools. In the web app, download your chosen voice from Voices, then save offline tools in Settings. Your browser manages the storage, so export a backup before clearing site data.'],
  ['What can I bring into Collision?','PDF, EPUB, DOCX, PPTX, TXT, Markdown, HTML, images, scans, RSS, podcasts and common audio or video files. Import SRT, VTT or SBV captions, or let local speech recognition transcribe recordings. Web links depend on the site’s access policy. For YouTube, paste a transcript you have permission to use. Protected books are unsupported.'],
  ['What does Focus do?','Rapid serial visual presentation, or RSVP, shows a word or a short group in a fixed spot. The colored letter is a visual anchor. Longer words and punctuation get extra time. You can slow down, replay a sentence or return to the page whenever you need context.'],
  ['Can I use this with a screen reader?','The page reader uses selectable text and keyboard controls. Press Space for playback, the arrow keys for sentences and ? for all shortcuts. Adjust type size, line height, spacing, contrast and motion. The continuously changing Focus view is intended for visual use.'],
  ['What are binaural beats?','Two tones play at slightly different frequencies in the left and right channels. Use stereo headphones at a comfortable volume. Experiences vary. You can also listen to rain, waves, noise or a quiet instrumental track without beats.'],
  ['Do I need an account or a subscription?','No. The app is free and open source. You can read, listen and transcribe with the included tools. Optional third-party providers may charge for services you choose to connect.'],
]
function Navigation(){
  const [menu,toggle]=useState(false)
  const nav=<><a href="#features">Features</a><a href="#voices">Voices</a><a href="#downloads">Downloads</a><a href="#faq">FAQ</a></>
  return <header className="site-nav site-bound"><Logo/><nav aria-label="Main">{nav}</nav>
    <div className="site-actions"><a href={repo} target="_blank" rel="noreferrer" className="github-link"><CodeXml/>GitHub<ArrowUpRight/></a>
      <a className="btn solid" href="/app/">Open reader <ArrowUpRight/></a><IconButton className="site-burger" label="Open menu" onClick={()=>toggle(true)}><Menu/></IconButton></div>
    {menu&&<Dialog title="Collision" onClose={()=>toggle(false)}><nav className="site-mobile" aria-label="Site navigation" onClick={()=>toggle(false)}>{nav}<a href={repo}>GitHub ↗</a></nav></Dialog>}
  </header>
}
function Gallery(){
  const [index,change]=useState(0)
  const current=views[index]
  return <section id="features" className="gallery-block"><div className="site-bound">
    <div className="gallery-copy"><div><div className="section-label">Inside Collision</div><h2>One book. <em>One place.</em></h2></div>
    <p>Go from the page to a single word, then switch to listening. Your place travels with you.</p></div>
    <div className="gallery-layout">
     <div className="gallery-list" role="group" aria-label="Explore the reader">{views.map(({name,title,text,icon:Icon},i)=>
       <button key={name} aria-pressed={i===index} onClick={()=>change(i)}><span><Icon/>{name}<ChevronRight/></span>
         {index===i&&<div><b>{title}</b><p>{text}</p></div>}
       </button>)}</div>
     <figure className="app-shot"><img key={index} width="1440" height="900" loading="lazy" src={'/demo/'+current.file+'-1440.webp'} alt={'Collision '+current.name+' view. '+current.title}/></figure>
    </div>
  </div></section>
}
function Voices(){
  const audio=useRef<HTMLAudioElement|null>(null)
  const controller=useRef<AbortController|null>(null)
  const [current,select]=useState(''),[error,report]=useState('')
  function stop(){
    controller.current?.abort()
    if(audio.current){audio.current.pause();URL.revokeObjectURL(audio.current.src);audio.current=null}
    select('')
  }
  useEffect(()=>{
    window.addEventListener('collision-stop-preview',stop)
    return ()=>{stop();window.removeEventListener('collision-stop-preview',stop)}
  },[])
  async function preview(id:string){
    stop();report('')
    if(current===id)return
    window.dispatchEvent(new Event('collision-preview'))
    select(id)
    const handle=controller.current=new AbortController()
    try{
      const clip=await (await import('../speech')).previewVoice(id,{signal:handle.signal})
      handle.signal.throwIfAborted()
      const sound=audio.current=new Audio(URL.createObjectURL(clip.blob))
      sound.onended=stop
      await sound.play()
    }catch(e){if(!handle.signal.aborted){report('The preview could not play. Try another voice or check your connection.');stop()}}
  }
  return <section id="voices" className="site-bound voice-block">
    <div className="voice-intro"><div className="section-label">Local narration</div><h2>Listen to <em>this.</em></h2>
      <p>Choose from 30 on-device voices in 11 languages. Try six of the neural voices here, recorded with the same engine as the reader.</p>
      <a className="under-link" href="/app/#book/north">Try the full voice library<ArrowRight/></a>
    </div>
    <div className="samples">{examples.map(([id,lang])=>{
      const v=findVoice(id)
      return <button className="voice-sample" key={id} aria-pressed={id===current} onClick={()=>void preview(id)}>
        <VoiceIcon name={v.name}/><span><b>{v.name}</b><small>{lang}</small></span>
        <span className="sample-action">{current===id?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}</span>
      </button>
    })}{error&&<ErrorMessage>{error}</ErrorMessage>}</div>
  </section>
}
function Tour(){
  const [start,play]=useState(false)
  const video=useRef<HTMLVideoElement>(null)
  return <section className="site-bound tour" id="tour">
    <div className="tour-film">
      <video ref={video} controls={start} playsInline preload="none" poster="/demo/listen-1440.webp" onEnded={()=>play(false)}
        onPlay={()=>{play(true);window.dispatchEvent(new Event('collision-preview'));window.dispatchEvent(new Event('collision-stop-preview'))}}>
        <source src="/demo/collision.mp4" type="video/mp4"/><track kind="captions" src="/demo/collision.vtt" srcLang="en" label="English"/>
      </video>
      {!start&&<button aria-label="Play product tour" className="tour-button" onClick={()=>void video.current?.play()}><Play fill="currentColor"/> Watch the tour</button>}
    </div>
    <div className="tour-copy"><div className="section-label">See it in motion</div><h2>From the first page to <em>the last.</em></h2>
      <p>Study a scanned handout with a voice and larger type. Review a report on your commute. Finish a novel at night with quiet waves beneath the words.</p>
      <a className="under-link" href="/demo/collision.mp4" download>Download the video<ArrowDownToLine/></a>
    </div>
  </section>
}
function Downloads(){
  const [ready,offer]=useState(canInstall)
  useEffect(()=>{const onReady=()=>offer(canInstall());window.addEventListener('collision-installable',onReady);return ()=>window.removeEventListener('collision-installable',onReady)},[])
  return <section id="downloads" className="download-block"><div className="site-bound">
    <div className="section-label">Version 1.0.0</div><h2>Take your library <em>with you.</em></h2>
    <p>Use the private web app, install Collision on your desktop or run it on your own server.</p>
    <div className="download-list">{targets.map(({name,icon:Icon,options})=><div className="download-row" key={name}>
      <h3><Icon/>{name}</h3><div>{options.map(([label,file])=><a key={file} href={release+file} className="file-link" aria-label={'Download '+name+' '+label}>{label}<ArrowDownToLine/></a>)}</div>
    </div>)}
      <div className="download-row"><h3><Globe/>Web and mobile</h3><div>
        <a className="file-link" href="/app/">Launch web app<ArrowUpRight/></a>
        {ready&&!installed()&&<button className="file-link" onClick={()=>void install().then(()=>offer(false))}>Install app<ArrowDownToLine/></button>}
        <a className="file-link" href="/downloads/collision-clipper.zip" download>Browser clipper<ArrowDownToLine/></a>
      </div></div>
    </div>
    <div className="distribution-note"><p>Desktop builds are unsigned. macOS builds are unnotarized. Linux packages are x64. Verify the checksum before installing.</p>
     <div className="flex"><External href={repo+'/blob/main/docs/INSTALL.md'}>Installation guide</External><External href={repo+'/releases/download/v1.0.0/SHA256SUMS.txt'}>SHA-256 checksums</External></div></div>
    <details className="install-instructions"><summary>How to install on a phone or self-host with Docker<Plus/></summary>
       <p>Open <a href="/app/">the reader</a> on your phone. Use Install app in your browser menu, or Share and Add to Home Screen in Safari. Use the same browser profile to keep your library.</p>
       <p>For Linux amd64, download the Docker archive above, verify its checksum and run these commands in your downloads folder.</p>
       <pre>docker load -i Collision-1.0.0-docker-amd64.tar.gz{'\n'}docker run --rm -p 127.0.0.1:8080:8080 collision:1.0.0</pre>
       <p>Visit http://localhost:8080/app/ in your browser. <External href={repo+'/blob/main/docs/SELF_HOSTING.md'}>Self-hosting guide</External></p>
    </details>
  </div></section>
}
function FAQ(){
  return <section id="faq" className="site-bound faq">
    <div><div className="section-label">Questions</div><h2>Good to <em>know.</em></h2>
    <External href={repo+'/issues'}>Ask on GitHub</External></div>
    <div className="queries">{questions.map(([q,a])=><details key={q} name="faq"><summary>{q}<Plus/></summary><p>{a}</p></details>)}</div>
  </section>
}
function Site(){
  return <><a href="#demo" className="skip">Skip to the live demo</a><Navigation/>
  <main>
    <div className="site-hero site-bound">
      <div className="hero-lead">
        <div className="site-kicker"><span/> Free and open source</div>
        <h1>Read at your<br/>own <em>rhythm.</em></h1>
        <p>Listen to a book, follow the words on the page or focus on one at a time. Switch whenever you like, right where you left off.</p>
        <div className="hero-ctas"><a href="/app/" className="btn solid">Start reading <ArrowRight/></a>
          <a href="#downloads" className="btn line"><Download/> Download</a></div>
        <span className="quiet-copy"><ShieldCheck/>No account needed. Your library stays on your device.</span>
      </div>
      <Demo/>
    </div>
    <section className="formats" aria-label="Supported formats">
     <div className="site-bound"><span>Bring your own</span><p>PDF <i/> EPUB <i/> Word <i/> Slides <i/> Articles <i/> Podcasts <i/> Scans</p></div>
    </section>
    <Gallery/><Voices/><Tour/>
    <section className="privacy-block"><div className="site-bound">
      <div><div className="section-label">Open by design</div><h2>Your reading life<br/>is <em>yours.</em></h2></div>
      <div><p>Keep books, notes and listening history on your device. Download voices for offline reading. Back up your library with a passphrase only you know.</p>
      <p>Collision is open source. Inspect the code, change the reader or host it yourself.</p>
      <a className="under-link" href={repo} target="_blank" rel="noreferrer"><CodeXml/> Explore the source<ArrowUpRight/></a></div>
    </div></section>
    <Downloads/><FAQ/>
  </main>
  <footer className="site-end"><div className="site-bound"><Logo/><span>Open source · GPL-3.0-or-later</span><a href={repo}>GitHub</a><a href="#downloads">Downloads</a><a href="/app/">Open reader ↗</a></div></footer>
  </>
}
createRoot(document.getElementById('root')!).render(<Site/>)
register()
