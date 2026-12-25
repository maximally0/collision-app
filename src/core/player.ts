import { Soundstage } from '../audio/mix'
import type { ImportedDocument } from '../ingest/types'
import type { Narration, SpeechOptions } from '../speech/types'
import { atTime, type Reading, type Mark, type Span, prepare } from './document'
import { cadence, clamp } from './rsvp'
import type { Settings } from './preferences'

export type Phase='paused'|'loading'|'playing'|'ended'
export interface Snapshot {
  index:number; phase:Phase; status:string; error:string
  /** The most recent measured average in source words/min at 1×. */
  naturalWpm:number
  elapsed:number
}
interface Loaded { chunk:number; marks:Mark[]; offset:number; duration:number; url:string; source:string }
export type Credentials=Pick<SpeechOptions,'cloudVoiceId'|'apiKey'>
export function validMarks(marks:Mark[],length:number,duration:number) {
  return marks.length===length && marks.every((m,i)=>
    Number.isFinite(m.start)&&Number.isFinite(m.end)&&m.start>=0&&m.start<=duration+.05&&
    m.end>=m.start &&m.end<=duration+.25&&(!i||m.start>=marks[i-1].start))
}
// Media time is rounded to whole microseconds by some browsers. A boundary
// sought to n / sampleRate can otherwise resolve to the word just before it.
export function audibleIndex(marks:readonly Mark[],time:number){return atTime(marks,time+0.000002)}
const failMessage=(e:unknown)=>e instanceof Error?e.message:'Playback failed. Try another voice or use silent reading.'
export function adjustForDocument(prefs:Settings,doc:ImportedDocument,reading:Reading) {
  const s={...prefs}
  if(s.channel==='original'&&(!doc.media||!reading.sourceMarks))s.channel='voice'
  if(s.view==='listen'&&s.channel==='silent')s.channel='voice'
  return s
}
type VoiceProvider=(words:Reading['tokens'],options:SpeechOptions)=>Promise<Narration>
const localVoice:VoiceProvider=async(words,options)=>(await import('../speech/index')).synthesize(words,options)

/**
 * A document owns one playback cursor. In narration mode the only timeline is
 * media.currentTime plus the loaded clip's token offset. No timer predicts the
 * next spoken word, even while switching rates, waiting on IO or recovering.
 */
export class Player {
  settings:Settings
  readonly media:HTMLMediaElement
  readonly doc:ImportedDocument
  reading:Reading
  timing:ReturnType<typeof cadence>
  private state:Snapshot
  private listeners=new Set<()=>void>()
  private sound:Soundstage
  private loaded?:Loaded
  private generation=0
  private pending=new Map<number,Promise<Narration>>()
  private cancellation=new AbortController()
  private frame=0
  private fadeWait?:number
  private activeSince:number|null=null
  private sessionTime=0
  private pausedSilent=0
  private silentAnchor=0
  private destroyed=false
  private sessionTimeout?:number
  private resumeExact=false
  documentId?:string
  private credentials:Credentials={}
  private wantsPlay=false
  private handlers:MediaSessionAction[]=[]
  private requested=-1
  private onMark?:(word:number,mediaTime:number,start:number,offset:number)=>void
  private stopReason=''
  constructor(doc:ImportedDocument, prefs:Settings, position=0, private synth:VoiceProvider=localVoice, prepared?:Reading){
    this.doc=doc
    this.reading=prepared??prepare(doc,prefs.dictionary)
    if(!this.reading.tokens.length) throw new Error('This item contains no readable words.')
    this.settings=adjustForDocument(prefs,doc,this.reading)
    this.timing=cadence(this.reading,this.settings)
    const index=clamp(Math.floor(position),0,this.reading.tokens.length-1)
    this.state={index,phase:'paused',status:'',error:'',naturalWpm:165,elapsed:0}
    this.pausedSilent=this.timing.forWord(index).start
    this.media=document.createElement(doc.media?.type.startsWith('video/')?'video':'audio')
    this.media.setAttribute('playsinline','')
    this.media.preload='auto'
    this.media.preservesPitch=true
    this.media.setAttribute('aria-label','Source recording')
    this.sound=new Soundstage(this.media,this.settings,msg=>this.patch({error:msg}))
  }
  get snapshot(){return this.state}
  get current(){return this.reading.tokens[this.state.index]}
  get count(){return this.reading.tokens.length}
  get active(){return this.wantsPlay}
  get canUseRecording(){return !!(this.doc.media && this.reading.sourceMarks)}
  get progress(){return this.state.phase==='ended'?1:this.state.index/Math.max(1,this.count-1)}
  get silent(){return this.settings.channel==='silent'}
  get mediaMarks(){return this.loaded}
  get elapsed(){return this.sessionTime+(this.activeSince===null?0:(performance.now()-this.activeSince)/1000)}
  get remaining(){
    if(this.state.phase==='ended')return 0
    if(this.silent)return this.timing.duration-this.timing.forWord(this.state.index).start
    if(this.settings.channel==='original'&&this.reading.sourceMarks){
      const time=this.loaded?.chunk===-1?this.media.currentTime:this.reading.sourceMarks[this.state.index].start
      return Math.max(0,((this.loaded?.duration||this.reading.sourceMarks.at(-1)!.end)-time)/this.settings.rate)
    }
    return (this.count-this.state.index)*60/(this.state.naturalWpm*this.settings.rate)
  }
  get playRate(){return this.silent?this.settings.wpm:Math.round(this.settings.rate*this.state.naturalWpm)}
  getSnapshot=()=>this.state
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  observeMarks(fn:typeof this.onMark){this.onMark=fn}
  authorize(options:Credentials){
    const changed=this.credentials.cloudVoiceId!==options.cloudVoiceId||this.credentials.apiKey!==options.apiKey
    this.credentials={...options}
    if(changed&&this.settings.voice==='elevenlabs'&&this.settings.channel==='voice'){
      // A new key or voice requires another explicit play. Never start a paid request on connect.
      this.pause()
      this.invalidate()
    }
  }
  get speechOptions():SpeechOptions{
    return {documentId:this.documentId,voice:this.settings.voice,pitch:this.settings.pitch,gpu:this.settings.gpu,...this.credentials}
  }
  private patch(value:Partial<Snapshot>){
    if(this.destroyed)return
    this.state={...this.state,...value,elapsed:this.elapsed}
    this.listeners.forEach(fn=>fn())
  }
  clearMessage(){this.patch({error:'',status:''})}
  private stopCounting(){
    this.sessionTime=this.elapsed;this.activeSince=null
    clearTimeout(this.sessionTimeout)
  }
  private scheduleStop(){
    clearTimeout(this.sessionTimeout)
    if(!this.settings.minutes||!this.wantsPlay||this.activeSince===null)return
    const left=this.settings.minutes*60-this.elapsed
    this.sessionTimeout=window.setTimeout(()=>{
      this.stopReason='Session complete'
      this.pause();this.sessionTime=0
      this.patch({status:'Session complete. Press play to start a new session.'})
    },Math.max(1,left*1000))
  }
  private fadeIfBuffering(){
    clearTimeout(this.fadeWait)
    // Do not pump the background bed at the seam of two ready passages.
    this.fadeWait=window.setTimeout(()=>{
      if(this.state.phase==='loading')this.sound.update(this.settings,false,false)
    },70)
  }
  private begin(){
    clearTimeout(this.fadeWait)
    if(!this.wantsPlay||this.destroyed)return
    if(this.activeSince===null)this.activeSince=performance.now()
    this.stopReason=''
    this.patch({phase:'playing',status:'',error:''})
    this.scheduleStop()
    this.sound.update(this.settings,true,!this.silent)
    this.sessionState('playing')
    this.scheduleFrame()
  }
  private scheduleFrame(){
    cancelAnimationFrame(this.frame)
    this.frame=requestAnimationFrame(this.tick)
  }
  private tick=()=>{
    if(!this.wantsPlay||this.state.phase!=='playing')return
    this.sync()
    if(this.wantsPlay&&this.state.phase==='playing')this.scheduleFrame()
  }
  sync=()=>{
    if(!this.wantsPlay||this.state.phase!=='playing')return
    if(this.silent){
      const time=this.pausedSilent+(performance.now()-this.silentAnchor)/1000
      if(time>=this.timing.duration){this.finish();return}
      const index=this.timing.at(time)
      if(index!==this.state.index)this.patch({index})
      return
    }
    const clip=this.loaded
    if(!clip||this.media.seeking||this.media.readyState<2)return
    const time=this.media.currentTime
    const local=audibleIndex(clip.marks,time)
    const index=clip.offset+local
    if(index!==this.state.index){
      this.patch({index})
      this.onMark?.(index,time,clip.marks[local].start,clip.offset)
    }
  }
  private resetPending(){
    this.cancellation.abort()
    this.cancellation=new AbortController()
    this.pending.clear()
  }
  private invalidate(){
    this.resetPending()
    this.unload()
    this.resumeExact=false
    for(const t of this.reading.tokens){
      const m=this.settings.channel==='original'?this.reading.sourceMarks?.[t.index]:undefined
      t.audioStart=m?.start??null;t.audioEnd=m?.end??null;t.confidence=m?.confidence??0
    }
  }
  private unload(){
    this.media.pause()
    this.media.removeAttribute('src')
    this.media.load()
    if(this.loaded)URL.revokeObjectURL(this.loaded.url)
    this.loaded=undefined
  }
  private renderChunk(chunk:number){
    if(this.pending.has(chunk))return this.pending.get(chunk)!
    const range=this.reading.chunks[chunk]
    const signal=this.cancellation.signal
    const loading=this.synth(this.reading.tokens.slice(range.start,range.end),{
      ...this.speechOptions,signal,onProgress:(message)=>{
        if(this.requested===chunk&&!signal.aborted&&this.state.phase==='loading')this.patch({status:message})
      }
    })
    this.pending.set(chunk,loading)
    loading.catch(()=>{if(this.pending.get(chunk)===loading)this.pending.delete(chunk)})
    return loading
  }
  private async getClip(chunk:number,version:number):Promise<Loaded|undefined>{
    if(chunk===-1){
      const media=this.doc.media
      const marks=this.reading.sourceMarks
      if(!media||!marks)throw Error('An aligned recording is unavailable. Choose a voice or read silently.')
      return {chunk,marks,offset:0,duration:marks.at(-1)!.end,url:URL.createObjectURL(media),source:'original'}
    }
    const {start,end}=this.reading.chunks[chunk]
    const clip=await this.renderChunk(chunk)
    if(this.generation!==version||this.destroyed)return
    if(!validMarks(clip.marks,end-start,clip.duration))throw Error('This voice returned incomplete timing data. Try another voice.')
    for(let i=start;i<end;i++){
      const mark=clip.marks[i-start]
      const t=this.reading.tokens[i]
      t.audioStart=mark.start;t.audioEnd=mark.end;t.confidence=mark.confidence
    }
    return {chunk,marks:clip.marks,offset:start,duration:clip.duration,url:URL.createObjectURL(clip.blob),source:clip.cache}
  }
  private async playMedia(version:number){
    const index=this.state.index
    const chunk=this.settings.channel==='original'?-1:atTime(this.reading.chunks,index)
    this.requested=chunk
    if(!this.loaded || this.loaded.chunk!==chunk){
      const result=await this.getClip(chunk,version)
      if(!result)return
      if(version!==this.generation){URL.revokeObjectURL(result.url);return}
      this.unload()
      this.loaded=result
      this.media.src=result.url
      this.media.load()
      this.resumeExact=false
      const naturalWpm=result.marks.length*60/result.duration
      this.patch({naturalWpm:Math.round(clamp(naturalWpm,30,600))})
    }
    if(this.generation!==version||!this.loaded)return
    const clip=this.loaded
    if(!this.resumeExact || this.media.ended){
      const target=clip.marks[index-clip.offset]
      this.media.currentTime=index===clip.offset && chunk!==-1?0:target.start
    }
    this.media.preservesPitch=true
    this.media.playbackRate=this.settings.rate
    await this.media.play()
    if(this.generation!==version||this.destroyed)return
    if(chunk===-1&&Number.isFinite(this.media.duration)){
      clip.duration=this.media.duration
      this.patch({naturalWpm:Math.round(this.count*60/clip.duration)})
    }
    this.resumeExact=true
    this.begin()
    for(const n of this.pending.keys()) if(n<chunk-1||n>chunk+1)this.pending.delete(n)
    if(chunk>=0 && chunk+1<this.reading.chunks.length && this.settings.voice!=='elevenlabs'){
      void this.renderChunk(chunk+1).catch(()=>{})
    }
  }
  private ended=()=>{
    if(!this.wantsPlay||this.silent||!this.media.ended||!this.loaded)return
    const next=this.loaded.offset+this.loaded.marks.length
    if(next>=this.count){this.finish();return}
    this.stopCounting();this.resumeExact=false
    this.patch({index:next,phase:'loading',status:'Preparing next passage…'})
    this.fadeIfBuffering()
    const turn=++this.generation
    void this.playMedia(turn).catch(err=>this.failed(err,turn))
  }
  private failed(e:unknown,turn:number){
    if(turn!==this.generation||this.destroyed)return
    this.pause()
    this.patch({error:failMessage(e),status:''})
  }
  play=()=>{
    if(this.destroyed||this.wantsPlay)return
    if(this.state.phase==='ended')this.seek(0,false)
    this.wantsPlay=true
    const version=++this.generation
    this.setupSession()
    try{
      if(!this.silent||this.settings.beats||this.settings.ambient!=='Off')this.sound.unlock()
      if(this.silent){
        this.silentAnchor=performance.now()
        this.begin()
      }else{
        this.patch({phase:'loading',status:this.settings.channel==='original'?'Opening recording…':'Preparing narration…',error:''})
        void this.playMedia(version).catch(e=>this.failed(e,version))
      }
    }catch(e){this.failed(e,version)}
  }
  pause=()=>{
    if(this.silent&&this.state.phase==='playing'){
      this.pausedSilent=Math.min(this.timing.duration,this.pausedSilent+(performance.now()-this.silentAnchor)/1000)
    }else if(!this.silent&&this.state.phase==='playing')this.sync()
    const wasLoading=this.state.phase==='loading'
    clearTimeout(this.fadeWait)
    this.wantsPlay=false;this.generation++
    this.stopCounting()
    cancelAnimationFrame(this.frame)
    this.media.pause()
    if(wasLoading){this.resetPending();this.resumeExact=false}
    this.sound.update(this.settings,false,false)
    this.sessionState('paused')
    this.patch({phase:this.state.phase==='ended'?'ended':'paused',status:this.stopReason})
  }
  toggle=()=>this.wantsPlay?this.pause():this.play()
  private finish(){
    this.wantsPlay=false
    this.stopCounting()
    this.resumeExact=false
    this.sound.update(this.settings,false,false)
    this.sessionState('paused')
    this.patch({phase:'ended',index:this.count-1,status:'Finished',error:''})
  }
  seek=(where:number,play=this.wantsPlay)=>{
    const index=clamp(Math.floor(where),0,this.count-1)
    const same=this.loaded && index>=this.loaded.offset && index<this.loaded.offset+this.loaded.marks.length
    this.generation++
    if(!same&&this.settings.channel==='voice'&&this.pending.size){
      const destination=atTime(this.reading.chunks,index)
      if(!this.pending.has(destination))this.resetPending()
    }
    this.stopCounting()
    this.wantsPlay=false;this.resumeExact=false
    this.media.pause()
    if(same && !this.silent){
      this.media.currentTime=this.loaded!.marks[index-this.loaded!.offset].start
    }
    this.pausedSilent=this.timing.forWord(index).start
    this.stopReason=''
    this.patch({index,phase:'paused',error:'',status:''})
    if(play){
      this.play()
      if(this.state.phase==='loading')this.fadeIfBuffering()
    }
    else{this.sound.update(this.settings,false,false);this.sessionState('paused')}
  }
  sentence=(by:number)=>{
    const target=this.reading.sentences[clamp(this.current.sentence+by,0,this.reading.sentences.length-1)]
    this.seek(target.start)
  }
  chapter=(number:number)=>this.seek(this.reading.chapters[clamp(number,0,this.reading.chapters.length-1)].start)
  configure=(changes:Partial<Settings>)=>{
    const old=this.settings
    const next=adjustForDocument({...old,...changes},this.doc,this.reading)
    next.rate=clamp(next.rate,.5,3);next.wpm=clamp(next.wpm,50,1500)
    const voiceChanged=next.voice!==old.voice||next.pitch!==old.pitch||next.dictionary!==old.dictionary||next.gpu!==old.gpu
    const switched=next.channel!==old.channel
    const reset=switched||voiceChanged && next.channel==='voice'
    const pacing=next.wpm!==old.wpm||next.punctuation!==old.punctuation||next.adaptive!==old.adaptive||next.group!==old.group
    const wasPlaying=this.wantsPlay
    if(reset)this.pause()
    this.settings=next
    if(next.dictionary!==old.dictionary)this.reading=prepare(this.doc,next.dictionary)
    if(reset)this.invalidate()
    if(pacing||next.dictionary!==old.dictionary)this.timing=cadence(this.reading,next)
    if(reset||pacing){
      this.pausedSilent=this.timing.forWord(this.state.index).start
      this.silentAnchor=performance.now()
    }
    if(this.loaded)this.media.playbackRate=next.rate
    if(next.minutes!==old.minutes){this.sessionTime=0;if(this.activeSince!==null)this.activeSince=performance.now();this.scheduleStop()}
    if(this.wantsPlay && (next.beats||next.ambient!=='Off'))this.sound.unlock()
    const audible=this.wantsPlay&&this.state.phase==='playing'
    this.sound.update(next,audible,audible&&!this.silent)
    this.patch({error:''})
    if(reset&&wasPlaying)this.play()
  }
  private sessionState(value:MediaSessionPlaybackState){
    try {if('mediaSession' in navigator)navigator.mediaSession.playbackState=value}catch{/* optional OS support */}
  }
  private setupSession(){
    if(!('mediaSession' in navigator))return
    try{
      navigator.mediaSession.metadata=new MediaMetadata({title:this.doc.title,artist:this.doc.author||'Collision',album:'Collision'})
      const actions:Partial<Record<MediaSessionAction,MediaSessionActionHandler>>={
        play:this.play,pause:this.pause,stop:this.pause,
        seekbackward:()=>this.sentence(-1),seekforward:()=>this.sentence(1),
        previoustrack:()=>this.chapter(this.current.chapter-1),nexttrack:()=>this.chapter(this.current.chapter+1),
        seekto:event=>{
          if(this.loaded&&event.seekTime!==undefined)this.seek(this.loaded.offset+audibleIndex(this.loaded.marks,event.seekTime))
        }
      }
      for(const [name,fn] of Object.entries(actions)){
        const action=name as MediaSessionAction
        try{navigator.mediaSession.setActionHandler(action,fn);if(!this.handlers.includes(action))this.handlers.push(action)}catch{/* optional action */}
      }
    }catch{/* media controls may be unavailable in webviews */}
  }
  private interrupted=()=>{
    if(this.wantsPlay&&!this.silent&&this.media.paused&&!this.media.ended&&this.state.phase==='playing')this.pause()
  }
  private visibility=()=>{
    if(document.hidden&&this.wantsPlay&&this.silent){this.pause();return}
    if(!document.hidden&&this.wantsPlay){
      if(!this.silent&&this.media.paused&&this.state.phase==='playing'){this.pause();return}
      this.sync();this.scheduleFrame()
    }
  }
  mount(){
    this.media.addEventListener('ended',this.ended)
    this.media.addEventListener('timeupdate',this.sync)
    this.media.addEventListener('pause',this.interrupted)
    document.addEventListener('visibilitychange',this.visibility)
    window.addEventListener('pageshow',this.visibility)
    window.addEventListener('pagehide',this.pause)
    return ()=>this.dispose()
  }
  dispose(){
    if(this.destroyed)return
    this.pause();this.destroyed=true
    this.media.removeEventListener('ended',this.ended)
    this.media.removeEventListener('timeupdate',this.sync)
    this.media.removeEventListener('pause',this.interrupted)
    document.removeEventListener('visibilitychange',this.visibility)
    window.removeEventListener('pageshow',this.visibility)
    window.removeEventListener('pagehide',this.pause)
    this.resetPending();this.unload();this.sound.dispose()
    this.listeners.clear();this.credentials={}
    for(const action of this.handlers)try{navigator.mediaSession.setActionHandler(action,null)}catch{/* optional */}
  }
}

export function chapterSpan(player:Player):Span {
  return player.reading.chapters[player.current.chapter]
}
