import { atTime, splitGraphemes, type Reading, type Token } from './document'
export const clamp = (n:number,min:number,max:number)=>Number.isFinite(n)?Math.max(min,Math.min(max,n)):min
export type Grouping='single'|'pair'|'phrase'
export interface Pace {wpm:number;group:Grouping;adaptive:boolean;punctuation:number}
export interface Beat {start:number; word:number; until:number; weight:number}

export function pivot(word:string) {
  const letters=splitGraphemes(word)
  const positions:number[]=[]
  letters.forEach((c,i)=>{if(/[\p{L}\p{N}]/u.test(c))positions.push(i)})
  const n=positions.length
  // Keep the focal letter a little to the left of a word's midpoint.
  const choice=n<=1?0:n<=5?1:n<=9?2:n<=13?3:Math.min(8,Math.round(n*.31))
  const index=positions[choice]??Math.floor(letters.length/2)
  return {left:letters.slice(0,index).join(''),middle:letters[index]??'',right:letters.slice(index+1).join('')}
}
export function weight(t:Token,next:Token|undefined,p:Pace) {
  let base=1
  if(p.adaptive) {
    const len=t.text.length
    base+=Math.min(1.5,Math.max(-.12,(len-5)*.055))
    if(/\d.*\d|[+=÷×/]/.test(t.text))base+=.32
    if(/[-—]/.test(t.text) && len>6)base+=.16
  }
  if(!next||next.paragraph!==t.paragraph)base+=1.1*p.punctuation
  else if(next.sentence!==t.sentence)base+=.72*p.punctuation
  else if(/[,;:—–][”"’']?$/.test(t.text))base+=.34*p.punctuation
  return base
}
/** Normalized prefix sums avoid drift and preserve average requested words per minute. */
export function cadence({tokens}:Reading,p:Pace) {
  const beats:Beat[]=[]
  const wordToBeat=new Uint32Array(tokens.length)
  let sum=0
  for(let i=0;i<tokens.length;) {
    const word=i
    const limit=p.group==='single'?1:p.group==='pair'?2:4
    let letters=0, length=0
    do {
      const current=tokens[i]
      letters+=current.text.length+1
      wordToBeat[i]=beats.length
      length+=weight(current,tokens[i+1],p)
      i++
      if(i>=tokens.length||tokens[i].sentence!==current.sentence||/[,;:—]$/.test(current.text))break
      if(p.group==='phrase' && letters+tokens[i].text.length>21)break
    } while(i-word<limit)
    beats.push({start:sum,word,until:i,weight:length})
    sum+=length
  }
  const duration=tokens.length*60/clamp(p.wpm,50,1500)
  for (const b of beats) b.start*=duration/sum
  return {duration,beats,wordToBeat,at:(time:number)=>beats[atTime(beats,time)]?.word??0,
    forWord:(index:number)=>beats[wordToBeat[index]]}
}
export function speedAfterTrial(wpm:number,ratio:number) {
  return clamp(Math.round(wpm*(ratio>=.99?1.1:ratio>=.66?1:.8)/5)*5,50,1500)
}
export function clockText(seconds:number) {
  const n=Math.max(0,Math.round(seconds||0)), hours=Math.floor(n/3600)
  return (hours?hours+':':'')+String(Math.floor(n/60)%60).padStart(hours?2:1,'0')+':'+String(n%60).padStart(2,'0')
}
export const readTime=(words:number,wpm:number)=>{
  const minutes=Math.ceil(words/wpm)
  return minutes>=60?Math.floor(minutes/60)+'h '+(minutes%60)+'m':minutes+' min'
}
