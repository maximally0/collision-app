import type { ImportedDocument, Cue } from '../ingest/types'
import { abbrev, speakText } from './normalize'

export interface Token {
  text: string
  spoken: string
  index: number
  /** UTF-16 position in the reading text joined by blank lines. */
  offset: number
  chapter: number
  paragraph: number
  sentence: number
  audioStart: number | null
  audioEnd: number | null
  confidence: number
  space: boolean
}
export interface Span { start:number; end:number }
export interface Paragraph extends Span { chapter:number; text:string; offset:number }
export interface Section extends Span { title:string; firstParagraph:number; lastParagraph:number }
export interface Reading {
  tokens:Token[]
  chunks:Span[]
  chapters:Section[]
  paragraphs:Paragraph[]
  sentences:Span[]
  /** Separate source marks survive voice changes. */
  sourceMarks?:Mark[]
}
export interface Mark {start:number; end:number; confidence:number}
const east = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}]/u
const terminal = /[.?!…。！？।][”»"’)'\]]*$/u
const graphemes = new Intl.Segmenter(undefined,{granularity:'grapheme'})
export function splitGraphemes(word:string) {
  if (/^[\x20-\x7e]+$/.test(word)) return word.split('')
  return Array.from(graphemes.segment(word), item=>item.segment)
}

function* pieces(text:string, lang:string) {
  if (!east.test(text)) {
    for (const match of text.matchAll(/\S+/gu)) yield {raw:match[0],at:match.index!}
    return
  }
  let segmenter:Intl.Segmenter
  try { segmenter=new Intl.Segmenter(lang,{granularity:'word'}) } catch {segmenter=new Intl.Segmenter(undefined,{granularity:'word'})}
  let pending:{raw:string;at:number}|undefined
  for (const {segment,index,isWordLike} of segmenter.segment(text)) {
    if (!segment.trim()) continue
    if(!isWordLike && pending && pending.at+pending.raw.length===index) { pending.raw+=segment; continue }
    if(pending) yield pending
    pending={raw:segment,at:index}
  }
  if(pending) yield pending
}

export function chunksFor(tokens:Token[], sentences:Span[]):Span[] {
  const result:Span[]=[]
  let start=0, chars=0
  function flush(end:number) {
    if(end>start) result.push({start,end})
    start=end; chars=0
  }
  for (const span of sentences) {
    let length=0
    for(let j=span.start;j<span.end;j++) length+=tokens[j].spoken.length+1
    if (span.start>0 && (tokens[span.start].chapter!==tokens[span.start-1].chapter ||
      chars+length>255 || span.end-start>44 || (chars>=110 && tokens[span.start].paragraph!==tokens[span.start-1].paragraph))) flush(span.start)
    for(let j=span.start;j<span.end;j++) {
      const n=tokens[j].spoken.length+1
      if(chars+n>260 || j-start>=46) flush(j)
      chars+=n
      if (chars>=165 && /[,;:—]$/.test(tokens[j].text)) flush(j+1)
    }
  }
  flush(tokens.length)
  return result
}

function key(s:string) {return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')}
function originalTiming(tokens:Token[], cues:Cue[]) {
  const marks:Mark[]=[]
  let i=0
  for (const cue of cues) {
    if (!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.end<=cue.start) continue
    const boundaries=cue.words?.length?cue.words:[cue]
    for (let boundary=0;boundary<boundaries.length;boundary++) {
      const part=boundaries[boundary]
      if(!Number.isFinite(part.start)||!Number.isFinite(part.end)||part.start<0||part.end<part.start)continue
      if(i>=tokens.length) break
      // Captions can split contractions differently than the source text.
      const expected=key(part.text)
      if(!expected && key(tokens[i].text)) continue
      let seen='', count=0
      while (i+count<tokens.length && (count===0 || seen.length<expected.length)) {
        seen+=key(tokens[i+count].text)
        count++
        if(!expected.startsWith(seen) && seen!==expected) break
      }
      if (seen!==expected) {
        // Recover from a split mark (e.g. "I" + "'m") without shifting the whole file.
        if(key(tokens[i].text).startsWith(expected) && expected) {
          let joined=expected, k=boundary
          while(joined.length<key(tokens[i].text).length && k+1<boundaries.length) joined+=key(boundaries[++k].text)
          if(joined!==key(tokens[i].text)) continue
          marks.push({ start:part.start,end:boundaries[k].end,confidence:Math.min(part.confidence,.8) });i++;boundary=k
          continue
        }
        if (!key(tokens[i].text) && i>0) {marks.push({...marks[i-1],confidence:0}); i++}
        if(i>=tokens.length||key(tokens[i].text)!==expected) continue
        count=1
      }
      const duration=Math.max(0,part.end-part.start)
      const total=tokens.slice(i,i+count).reduce((sum,t)=>sum+t.text.length+1,0)
      let fraction=0
      for(let j=0;j<count;j++) {
        const start=part.start+duration*fraction
        fraction+=(tokens[i].text.length+1)/total
        marks.push({start,end:part.start+duration*fraction,confidence:count>1?Math.min(.35,part.confidence):part.confidence})
        i++
      }
    }
  }
  if(i!==tokens.length) return undefined
  for(let j=0;j<marks.length;j++){
    const m=marks[j]
    m.start=Math.max(0,m.start,marks[j-1]?.start??0)
    m.end=Math.max(m.start,m.end)
    m.confidence=Number.isFinite(m.confidence)?Math.min(1,Math.max(0,m.confidence)):0
    Object.assign(tokens[j],{audioStart:m.start,audioEnd:m.end,confidence:m.confidence})
  }
  return marks
}
export function prepare(doc:Pick<ImportedDocument,'chapters'|'language'|'cues'>,dictionary:Record<string,string>={}):Reading {
  const tokens:Token[]=[],chapters:Section[]=[],paragraphs:Paragraph[]=[],sentences:Span[]=[]
  let offset=0, sentenceStart=0
  function endSentence() {
    if(tokens.length>sentenceStart) sentences.push({start:sentenceStart,end:tokens.length})
    sentenceStart=tokens.length
  }
  for(const entry of doc.chapters){
    const firstParagraph=paragraphs.length, first=tokens.length
    for(const raw of entry.paragraphs){
      const text=raw.trim()
      if(!text) continue
      const start=tokens.length
      for(const {raw:word,at} of pieces(text,doc.language)){
        const prev=tokens.at(-1)
        if (prev && terminal.test(prev.text) && !abbrev(prev.text) && !(/^[a-z]/.test(word)&&/^(?:[A-Z]\.){1,4}$/.test(prev.text))) endSentence()
        tokens.push({
          text:word,spoken:speakText(word,doc.language,dictionary),index:tokens.length,offset:offset+at,
          chapter:chapters.length,paragraph:paragraphs.length,sentence:sentences.length,space:at>0 && /\s/.test(text[at-1]),
          audioStart:null,audioEnd:null,confidence:0,
        })
      }
      endSentence()
      if(tokens.length>start) {paragraphs.push({start,end:tokens.length,chapter:chapters.length,text,offset});offset+=text.length+2}
    }
    if(tokens.length>first) chapters.push({title:entry.title || 'Section '+(chapters.length+1),start:first,end:tokens.length,firstParagraph,lastParagraph:paragraphs.length-1})
  }
  const sourceMarks=doc.cues?.length?originalTiming(tokens,doc.cues):undefined
  return {tokens,paragraphs,chapters,sentences,chunks:chunksFor(tokens,sentences),sourceMarks}
}

/** Last item whose start does not exceed x. Clamp before the first mark. */
export function atTime(list:readonly {start:number}[],x:number){
  let low=0, high=list.length
  while(low<high) {const mid=(low+high)>>>1;if(list[mid].start<=x)low=mid+1;else high=mid}
  return Math.max(0,low-1)
}
export function textBetween(reading:Reading,start:number,end:number) {
  return reading.tokens.slice(start,end).map((t,i)=> (i?(t.paragraph!==reading.tokens[start+i-1].paragraph?'\n\n':t.space?' ':''):'')+t.text).join('')
}
