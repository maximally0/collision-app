import type { Mix, Scene } from '../core/preferences'
import { clamp } from '../core/rsvp'

const loops:Partial<Record<Scene,string>>={Rain:'rain',Ocean:'ocean',Forest:'forest',Fireplace:'fire','Low tide':'tide'}
export const stereoPair=(carrier:number,difference:number)=>[carrier-difference/2,carrier+difference/2] as const
export function noiseData(count:number,color:Scene,random:()=>number=Math.random) {
  const samples=new Float32Array(count)
  let brown=0,b0=0,b1=0,b2=0
  for(let i=0;i<count;i++){
    const white=random()*2-1
    // Three independent low-pass bands approximate a pink power spectrum.
    b0=.99765*b0+.099046*white
    b1=.963*b1+.2965164*white
    b2=.57*b2+1.0526913*white
    brown=.997*brown+.037*white
    const raw=color==='Pink noise'?(b0+b1+b2+white*.1848)*.22:color==='Brown noise'?brown:white*.4
    samples[i]=clamp(raw,-1,1)*Math.min(1,i/400,(count-1-i)/400)
  }
  return samples
}

/** One graph per session. All gain changes are ramps on the audio rendering thread. */
export class Soundstage {
  private context?:AudioContext
  private voice?:GainNode
  private bed?:GainNode
  private tone?:GainNode
  private left?:OscillatorNode
  private right?:OscillatorNode
  private side?:StereoPannerNode
  private playing=false
  private isSpeaking=false
  private scene:Scene='Off'
  private loop?:AudioBufferSourceNode
  private level?:GainNode
  private cache=new Map<Scene,AudioBuffer>()
  private sleep?:number
  private generation=0
  private preloader?:AbortController
  private master?:DynamicsCompressorNode
  constructor(private media:HTMLMediaElement,private settings:Mix,private report:(text:string)=>void){}
  unlock(){
    clearTimeout(this.sleep)
    if(this.context){
      if(this.context.state!=='running')void this.context.resume().catch(()=>this.report('Tap play to enable audio.'))
      return
    }
    if (typeof AudioContext==='undefined')return
    const ctx=this.context=new AudioContext({latencyHint:'interactive'})
    const ceiling=this.master=ctx.createDynamicsCompressor()
    ceiling.threshold.value=-7;ceiling.knee.value=5;ceiling.ratio.value=15;ceiling.attack.value=.003;ceiling.release.value=.18
    ceiling.connect(ctx.destination)
    const voice=this.voice=ctx.createGain()
    voice.gain.value=this.settings.narrationGain
    const normal=ctx.createDynamicsCompressor()
    normal.threshold.value=-16;normal.ratio.value=2.5;normal.attack.value=.01;normal.release.value=.2
    ctx.createMediaElementSource(this.media).connect(normal).connect(voice).connect(ceiling)
    this.bed=ctx.createGain();this.bed.gain.value=0;this.bed.connect(ceiling)
    this.tone=ctx.createGain();this.tone.gain.value=0
    this.side=ctx.createStereoPanner()
    this.tone.connect(this.side).connect(ceiling)
    const merge=ctx.createChannelMerger(2)
    this.left=ctx.createOscillator();this.right=ctx.createOscillator()
    const pair=stereoPair(this.settings.carrier,this.settings.beatHz)
    this.left.frequency.value=pair[0];this.right.frequency.value=pair[1]
    this.left.connect(merge,0,0);this.right.connect(merge,0,1);merge.connect(this.tone)
    const start=ctx.currentTime+.002
    this.left.start(start);this.right.start(start)
    void ctx.resume().catch(()=>this.report('Audio is paused by your browser. Tap play to resume.'))
  }
  private ramp(p:AudioParam,value:number,time=.035){
    const now=this.context!.currentTime
    p.cancelScheduledValues(now)
    p.setTargetAtTime(value,now,time)
  }
  private async sound(scene:Scene){
    const ctx=this.context!, gen=++this.generation
    this.preloader?.abort()
    this.preloader=new AbortController()
    this.scene=scene
    if(this.loop&&this.level){
      this.ramp(this.level.gain,0,.07);this.loop.stop(ctx.currentTime+.48)
      this.loop=undefined;this.level=undefined
    }
    if(scene==='Off')return
    try {
      let buffer=this.cache.get(scene)
      if(!buffer){
        if(loops[scene]){
          const response=await fetch('/audio/'+loops[scene]+'.mp3',{signal:this.preloader.signal})
          if(!response.ok) throw Error('Cannot load sound')
          buffer=await ctx.decodeAudioData(await response.arrayBuffer())
        }else{
          const size=ctx.sampleRate*8
          buffer=ctx.createBuffer(2,size,ctx.sampleRate)
          for(let i=0;i<2;i++)buffer.getChannelData(i).set(noiseData(size,scene))
        }
        if(gen!==this.generation||!this.context)return
        if(this.cache.size>=2)this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(scene,buffer)
      }
      const player=this.loop=ctx.createBufferSource()
      const gain=this.level=ctx.createGain()
      player.buffer=buffer;player.loop=true;gain.gain.value=0
      player.connect(gain).connect(this.bed!)
      player.start()
      this.ramp(gain.gain,loops[scene]?1.4:.51,.18)
    }catch{
      if(this.generation===gen){this.scene='Off';this.report('Could not load this sound. Try a noise layer or reconnect and retry.')}
    }
  }
  update(next:Mix,playing=this.playing,speaking=this.isSpeaking) {
    this.settings=next;this.playing=playing;this.isSpeaking=speaking
    if(!this.context)return
    const active=playing?1:0
    const duck=speaking&&next.duck?.42:1
    const pair=stereoPair(next.carrier,next.beatHz)
    this.ramp(this.left!.frequency,pair[0]);this.ramp(this.right!.frequency,pair[1])
    this.ramp(this.side!.pan,next.balance)
    this.ramp(this.voice!.gain,next.narrationGain,.012)
    this.ramp(this.tone!.gain,next.beats?next.beatGain*.15*active*duck:0,playing?.095:.035)
    this.ramp(this.bed!.gain,next.ambienceGain*.55*active*duck,playing?.11:.045)
    if(this.scene!==next.ambient&&(playing||next.ambient==='Off'))void this.sound(next.ambient)
    clearTimeout(this.sleep)
    if(!playing) this.sleep=window.setTimeout(()=>{if(!this.playing&&this.media.paused)void this.context?.suspend().catch(()=>{})},460)
    else if(this.context.state==='suspended')void this.context.resume().catch(()=>{})
  }
  dispose(){
    clearTimeout(this.sleep)
    this.generation++;this.preloader?.abort()
    const ctx=this.context
    if(!ctx)return
    if(ctx.state==='running'){
      this.ramp(this.tone!.gain,0,.016);this.ramp(this.bed!.gain,0,.016)
      setTimeout(()=>void ctx.close().catch(()=>{}),160)
    }else void ctx.close().catch(()=>{})
    this.cache.clear();this.context=undefined
  }
}
