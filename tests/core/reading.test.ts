import {describe,it,expect} from 'vitest'
import {prepare,splitGraphemes,textBetween,atTime} from '../../src/core/document'
import {audibleIndex,adjustForDocument,validMarks} from '../../src/core/player'
import {numberName,speakText} from '../../src/core/normalize'
import {cadence,pivot,weight,clockText,readTime,speedAfterTrial} from '../../src/core/rsvp'
import {safeSettings,defaults} from '../../src/core/preferences'
import {excerpt,practice,localAnswer} from '../../src/core/study'
import {prepareAsync} from '../../src/core/open'
import {sample} from '../../src/content/sample'
import type {Cue} from '../../src/ingest/types'
import {noiseData,stereoPair} from '../../src/audio/mix'

const doc=(...paragraphs:string[])=>({...sample,chapters:[{title:'Test',paragraphs}]})
const book=prepare(sample)
describe('source positions and speech normalization',()=>{
 it('keeps exact offsets, ordinals and readable sections',()=>{
   const plain=sample.chapters.flatMap(c=>c.paragraphs).join('\n\n')
   expect(book.tokens).toHaveLength(485)
   expect(textBetween(book,0,book.tokens.length)).toBe(plain)
   expect(book.tokens.every((t,i)=>t.index===i&&plain.slice(t.offset,t.offset+t.text.length)===t.text&&book.sentences[t.sentence].start<=i&&book.sentences[t.sentence].end>i)).toBe(true)
   expect(book.chapters.map(c=>c.title)).toEqual(sample.chapters.map(c=>c.title))
 })
 it('expands abbreviations without incorrect sentence splits',()=>{
   const r=prepare(doc('Dr. Lee spent $12.50. Is that 20%? Yes.'))
   expect(r.sentences.length).toBe(3)
   expect(r.tokens[0].spoken).toBe('doctor')
   expect(r.tokens[3].spoken).toBe('twelve point five zero dollars.')
   expect(r.tokens[6].spoken).toBe('twenty percent?')
 })
 it.each([['001','zero zero one'],['−25','minus twenty five'],['€1','one euro'],['1,004.6','one thousand four point six'],['15÷3=5','fifteen divided by three equals five'],['x²+π','x squared plus pi'],['U.S.','U S'],['&','and'],['√81','square root of eighty one']])('speaks %s', (s,expected)=>{
   expect(speakText(s)).toBe(expected)
 })
 it('keeps non-English numerals and applies explicit dictionary entries first',()=>{
   expect(speakText('3,25','es')).toBe('3,25')
   expect(speakText('“Mia!”','en',{mia:'Mee ah'})).toBe('Mee ah!')
   expect(numberName(-7000012)).toBe('minus seven million twelve')
   expect(numberName(Number.MAX_SAFE_INTEGER)).toBe(String(Number.MAX_SAFE_INTEGER))
 })
 it('segments CJK without injecting whitespace',()=>{
   const text='今日は晴れです。明日も晴れます。'
   const r=prepare({...doc(text),language:'ja'})
   expect(r.tokens.length).toBeGreaterThan(3)
   expect(textBetween(r,0,r.tokens.length)).toBe(text)
   expect(r.sentences).toHaveLength(2)
 })
 it('covers every word exactly once and keeps chunks inside chapters',()=>{
   const r=prepare({...doc('a '.repeat(7000)),chapters:[...doc('a '.repeat(7000)).chapters,...sample.chapters]})
   expect(r.chunks.every((c,i)=>c.start===(r.chunks[i-1]?.end??0)&&c.end>c.start&&c.end-c.start<=46&&r.tokens[c.start].chapter===r.tokens[c.end-1].chapter)).toBe(true)
   expect(r.chunks.at(-1)?.end).toBe(r.tokens.length)
 })
 it('can cancel preparation before document work starts',async()=>{
   await expect(prepareAsync(sample,{},AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'})
 })
 it('preserves split contractions and the following mark',()=>{
   const cue:Cue={start:2,end:4,text:"I'm here",timing:'word',confidence:1,words:[
     {text:'I',start:2,end:2.1,confidence:1},{text:"'m",start:2.1,end:2.4,confidence:.84},{text:'here',start:3,end:4,confidence:1}]}
   const r=prepare({...doc(cue.text),cues:[cue]})
   expect(r.sourceMarks).toEqual([{start:2,end:2.4,confidence:.8},{start:3,end:4,confidence:1}])
   expect(r.tokens[1].audioStart).toBe(3)
 })
 it('grades interpolated caption timing separately from known word boundaries',()=>{
   const r=prepare({...doc('One long sentence.'),cues:[{start:1,end:4,text:'One long sentence.',confidence:1,timing:'caption'}]})
   expect(r.sourceMarks?.[0].start).toBe(1)
   expect(r.sourceMarks?.at(-1)?.end).toBeCloseTo(4)
   expect(r.sourceMarks?.every(m=>m.confidence<=.35)).toBe(true)
   const bad=prepare({...doc('different'),cues:[{start:1,end:4,text:'One long sentence.',confidence:1,timing:'caption'}]})
   expect(bad.sourceMarks).toBeUndefined()
   expect(adjustForDocument({...defaults,channel:'original'},doc('different'),bad).channel).toBe('voice')
 })
 it('rejects partial, reversed, non-finite or out of clip timing',()=>{
   const m=(start:number,end:number)=>({start,end,confidence:1})
   expect(validMarks([m(.5,1)],1,1)).toBe(true)
   expect(validMarks([m(.5,1)],2,1)).toBe(false)
   expect(validMarks([m(.5,1),m(.2,.5)],2,1)).toBe(false)
   expect(validMarks([m(NaN,1)],1,1)).toBe(false)
   expect(validMarks([m(.5,2)],1,1)).toBe(false)
 })
 it('tolerates browser microsecond truncation while keeping clock order strict',()=>{
   const mark=[{start:0,end:1,confidence:1},{start:25255/24000,end:2,confidence:1}]
   expect(atTime(mark,1.052291)).toBe(0)
   expect(audibleIndex(mark,1.052291)).toBe(1)
   expect(audibleIndex(mark,1.05227)).toBe(0)
 })
})
describe('anchored serial presentation',()=>{
 it('preserves graphemes, punctuation, emoji and combining marks',()=>{
   expect(pivot('“Somewhere”').middle).toBe('m')
   expect(pivot('e\u0301')).toEqual({left:'',middle:'e\u0301',right:''})
   expect(splitGraphemes('🧑🏿‍🚀')).toHaveLength(1)
   expect(pivot('🧑🏿‍🚀').middle).toBe('🧑🏿‍🚀')
   expect(pivot('I').middle).toBe('I')
   expect(pivot('it').middle).toBe('t')
 })
 for(const group of ['single','pair','phrase'] as const)for(const wpm of [50,386,1500])it(group+' at '+wpm+' WPM has exact total duration and no overlapping groups',()=>{
   const r=cadence(book,{...defaults,wpm,group})
   expect(r.duration).toBeCloseTo(485*60/wpm,9)
   expect(r.beats.every((b,i)=>b.word===(r.beats[i-1]?.until??0)&&b.start>(r.beats[i-1]?.start??-1)&&r.at(b.start)===b.word&&b.until>b.word&&b.until-b.word<=({single:1,pair:2,phrase:4})[group]&&book.tokens[b.word].sentence===book.tokens[b.until-1].sentence)).toBe(true)
   expect(book.tokens.every(t=>r.forWord(t.index).word<=t.index&&r.forWord(t.index).until>t.index)).toBe(true)
 })
 it('adds independent pauses and rewards shorter tokens',()=>{
   const r=prepare(doc('one one, one. one','one difficult-to-read 1/12 one'))
   const length=r.tokens.map((v,i)=>weight(v,r.tokens[i+1],defaults))
   expect(length[0]).toBeLessThan(length[1])
   expect(length[1]).toBeLessThan(length[2])
   expect(length[2]).toBeLessThan(length[3])
   expect(length[5]).toBeGreaterThan(length[0])
   expect(length[6]).toBeGreaterThan(length[0])
   expect(cadence(r,{...defaults,punctuation:0,adaptive:false}).beats.every(b=>b.weight===1)).toBe(true)
 })
 it('bounds calibration, restores legal settings and strips cloud selection',()=>{
   expect(speedAfterTrial(1500,1)).toBe(1500)
   expect(speedAfterTrial(350,.5)).toBe(280)
   expect(speedAfterTrial(50,0)).toBe(50)
   expect(clockText(3662)).toBe('1:01:02')
   expect(readTime(5000,200)).toBe('25 min')
   const p=safeSettings({voice:'elevenlabs',rate:5000,wpm:-200,weight:NaN,customInk:'red',theme:'invalid' as never})
   expect(p).toMatchObject({voice:defaults.voice,rate:3,wpm:50,weight:300,theme:'Paper',customInk:defaults.customInk})
 })
})
describe('local reading tools and signal generation',()=>{
 it('returns grounded sentence offsets, scoped review questions and no answer for missing terms',()=>{
   const r=book.chapters[0]
   const found=excerpt(book,r,'lighthouse')
   expect(found[0].content).toContain('lighthouse')
   expect(excerpt(book,r,'porcupine')).toEqual([])
   const quiz=practice(book,r)
   expect(quiz.length).toBeGreaterThan(0)
   expect(quiz.every(q=>q.start<r.end&&q.choices.includes(q.answer)&&q.question.includes('_____'))).toBe(true)
 })
 it('rejects remote model tags before issuing a request',async()=>{
   await expect(localAnswer('remote:cloud','Ask','What?','text',new AbortController().signal)).rejects.toThrow(/local model/)
 })
 it('assigns an exact stereo difference and preserves the carrier midpoint',()=>{
   expect(stereoPair(200,10)).toEqual([195,205])
   expect(stereoPair(147,3)).toEqual([145.5,148.5])
 })
 it('produces bounded, tapered white, pink and brown layers with different correlations',()=>{
   const levels=(['White noise','Pink noise','Brown noise'] as const).map(c=>{
     let x=31
     const signal=noiseData(48000,c,()=>((x=(Math.imul(x,1664525)+1013904223)>>>0)/4294967296))
     expect(signal[0]===0&&signal.at(-1)===0&&signal.every(v=>Math.abs(v)<=1)).toBe(true)
     return signal.reduce((n,v,i)=>i?n+v*signal[i-1]:n,0)/signal.reduce((n,v)=>n+v*v,0)
   })
   expect(Math.abs(levels[0])).toBeLessThan(.02)
   expect(levels[1]).toBeGreaterThan(.35)
   expect(levels[1]).toBeLessThan(levels[2])
   expect(levels[2]).toBeGreaterThan(.95)
 })
})
