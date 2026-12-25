import { defaultVoice, voices } from '../speech/voices'
import type { Pace } from './rsvp'
import {clamp} from './rsvp'
export const sceneNames=['Off','Brown noise','Pink noise','White noise','Rain','Ocean','Forest','Fireplace','Low tide'] as const
export type Scene=typeof sceneNames[number]
export const beatPresets = {
  'Deep focus':[14,175],Reading:[10,200],Flow:[12,190],Relaxation:[6,160],'Creative work':[8,180],Meditation:[4,145],
} as const
export const colors = {
  'Paper':['#faf8f2','#242523','#c13e1a','#f9deba'],
  'Midnight':['#141e2c','#e6edf3','#ff976c','#6d4029'],
  'Warm minimal':['#f4e5ce','#442f22','#a63b1a','#ebc398'],
  'Pure black':['#090909','#f0efec','#fa8968','#612e1f'],
  'OLED':['#000000','#eeeeee','#fb926b','#603221'],
  'Custom':['#e2e9df','#25332a','#914320','#e4caab'],
} as const
export type Palette=keyof typeof colors
export type View='page'|'focus'|'listen'|'split'
export type Channel='silent'|'voice'|'original'
export const families={'Literary':'"Newsreader Variable", Georgia, serif', 'Sans':'"DM Sans Variable", Arial, sans-serif', 'System':'system-ui, sans-serif', 'Mono':'ui-monospace, Consolas, monospace'}
export interface Mix {
  beats:boolean; beatHz:number; carrier:number; beatGain:number; balance:number
  ambient:Scene; ambienceGain:number; narrationGain:number; duck:boolean; minutes:number
}
export interface Settings extends Pace, Mix {
  voice:string; pitch:number; gpu:boolean; rate:number; view:View; channel:Channel
  family:keyof typeof families; fontSize:number; focusSize:number; weight:number
  color:string; theme:Palette; customPaper:string; customInk:string; preview:boolean
  tracking:number; leading:number; dictionary:Record<string,string>; starred:string[]
  dark:boolean; reduced:boolean; autoscroll:boolean
}
export const defaults:Settings={
  wpm:350,group:'single',adaptive:true,punctuation:1,
  beats:false,beatHz:10,carrier:200,beatGain:.25,balance:0,ambient:'Off',ambienceGain:.34,narrationGain:.88,duck:true,minutes:0,
  voice:defaultVoice,pitch:0,gpu:false,rate:1,channel:'voice',view:'page',
  family:'Literary',fontSize:23,focusSize:84,weight:450,color:'',theme:'Paper',customPaper:'#e2e9df',customInk:'#25332a',
  preview:false,tracking:0,leading:1.78,dictionary:{},starred:[],dark:false,reduced:false,autoscroll:true,
}
export interface Preset {name:string; settings:Settings}
export const uiKey='collision.preferences.1'
export function safeSettings(p:Partial<Settings>):Settings {
  const clean={...defaults}
  for(const key of Object.keys(clean) as (keyof Settings)[]) {
    const value=p[key]
    if(value!=null && typeof value===typeof defaults[key]) Object.assign(clean,{[key]:value})
  }
  if(!Object.hasOwn(colors,clean.theme)) clean.theme='Paper'
  if(!Object.hasOwn(families,clean.family)) clean.family='Literary'
  if(!['silent','voice','original'].includes(clean.channel))clean.channel='voice'
  if(!['page','focus','listen','split'].includes(clean.view))clean.view='page'
  if(!['single','pair','phrase'].includes(clean.group))clean.group='single'
  if(!sceneNames.includes(clean.ambient))clean.ambient='Off'
  clean.starred=Array.isArray(clean.starred)?clean.starred.filter(s=>typeof s==='string'):[]
  clean.dictionary=Object.fromEntries(Object.entries(clean.dictionary??{}).filter(([word,value])=>word.length<=128&&typeof value==='string'&&value.length<=256))
  clean.weight=clamp(clean.weight,300,800);clean.focusSize=clamp(clean.focusSize,32,160)
  clean.leading=clamp(clean.leading,1.2,2.6);clean.tracking=clamp(clean.tracking,-.02,.12)
  clean.punctuation=clamp(clean.punctuation,0,2);clean.pitch=clamp(clean.pitch,-4,4)
  clean.fontSize=clamp(clean.fontSize,15,44)
  if(!voices.some(v=>!v.cloud&&v.id===clean.voice))clean.voice=defaults.voice
  for(const k of ['customPaper','customInk','color'] as const)if(!/^#[a-f\d]{6}$/i.test(clean[k]))clean[k]=defaults[k]
  for(const k of ['beatGain','ambienceGain','narrationGain'] as const)clean[k]=clamp(clean[k],0,1)
  clean.wpm=clamp(clean.wpm,50,1500);clean.rate=clamp(clean.rate,.5,3)
  clean.carrier=clamp(clean.carrier,80,500);clean.beatHz=clamp(clean.beatHz,1,40)
  clean.balance=clamp(clean.balance,-1,1)
  clean.minutes=clamp(clean.minutes,0,180)
  return clean
}
export function preferences(): Settings {
  try {
    const stored=localStorage.getItem(uiKey)
    if(stored)return safeSettings(JSON.parse(stored))
    if(matchMedia('(prefers-color-scheme:dark)').matches) return {...defaults,dark:true,theme:'Midnight'}
  } catch { /* Private storage may be unavailable. */ }
  return {...defaults}
}
