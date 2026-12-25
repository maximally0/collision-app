import {useState,useEffect,useMemo,useRef} from 'react'
import {ArrowRight,BookOpen,Check,ChevronRight,Download,Play,RefreshCw,Search,Timer,VolumeX} from 'lucide-react'
import type {Player} from '../core/player'
import {textBetween,type Span} from '../core/document'
import {excerpt,practice,prompts,localAnswer} from '../core/study'
import {speedAfterTrial} from '../core/rsvp'
import {saveText} from '../storage/library'
import {Busy,ErrorMessage,External,Notice,Segments,Select,Slider,Switch} from './common'
import type {Settings} from '../core/preferences'
import './study.css'

export function Study({player,selection,close}:{player:Player;selection?:Span;close:()=>void}){
  const {reading,current}=player
  const [tab,select]=useState(selection?'Assistant':'Summary')
  const [chapter,limit]=useState(true)
  const [query,type]=useState(''),[ask,setAsk]=useState(''),[question,setQuestion]=useState('')
  const [card,next]=useState(0),[answer,reveal]=useState(''),[score,point]=useState(0)
  const [action,choose]=useState<keyof typeof prompts>(selection?'Explain':'Ask')
  const [model,pick]=useState('llama3.2')
  const [output,setOutput]=useState(''),[busy,wait]=useState(false),[error,fail]=useState('')
  const ctrl=useRef<AbortController|null>(null)
  useEffect(()=>()=>ctrl.current?.abort(),[])
  const scope=useMemo(()=>chapter?reading.chapters[current.chapter]:{start:0,end:player.count},[chapter,current.chapter,reading,player])
  const lines=useMemo(()=>excerpt(reading,scope,question),[reading,scope,question])
  const cards=useMemo(()=>practice(reading,scope),[reading,scope])
  const item=cards[card]
  function reset(){next(0);reveal('');point(0)}
  const range=selection??reading.sentences[current.sentence]
  const passage=textBetween(reading,range.start,range.end)
  async function run(){
    wait(true);fail('');setOutput('')
    const request=ctrl.current=new AbortController()
    try{
      const parts=action==='Ask'?excerpt(reading,{start:0,end:player.count},ask,7):[]
      const context=parts.length?parts.map((e,i)=>'['+(i+1)+'] '+e.content).join('\n'):passage
      const value=await localAnswer(model,action,ask,context,request.signal)
      setOutput(value)
    }catch(e){if(!request.signal.aborted)fail(e instanceof TypeError?'Cannot reach Ollama. Run it locally and allow this app’s origin in OLLAMA_ORIGINS.':String((e as Error).message))}
    finally{wait(false)}
  }
  return <div className="stack">
    <Segments label="Study tools" value={tab} options={['Summary','Recall','Assistant'].map(s=>[s,s])} onChange={s=>{select(s);setQuestion('');type('')}}/>
    {tab!=='Assistant'&&reading.chapters.length>1&&<Switch checked={chapter} label="Current chapter only" onChange={value=>{limit(value);reset()}}/>}
    {tab==='Summary'&&<>
      <form className="study-query" onSubmit={e=>{e.preventDefault();setQuestion(query.trim())}}><input value={query} aria-label="Find relevant passages" placeholder="Search by topic or ask a question" onChange={e=>type(e.target.value)}/><button aria-label="Search passages" className="btn solid"><Search/></button></form>
      {question?<div className="row"><h3>Relevant passages</h3><button className="text-link" onClick={()=>{setQuestion('');type('')}}>Clear</button></div>:<h3>Key passages</h3>}
      <p className="help">These are original sentences selected locally by word frequency and relevance. Select a passage to read it in context.</p>
      {lines.map(line=><button className="extract" key={line.start} onClick={()=>{player.seek(line.start,false);close()}}><span>{reading.chapters[reading.tokens[line.start].chapter].title}<ChevronRight/></span>{line.content}</button>)}
      {!lines.length&&<p className="help">No matching sentences. Try a term from the text.</p>}
      {lines.length>0&&<button className="btn line" onClick={()=>saveText(lines.map(e=>e.content).join('\n\n'),'Passages.txt')}><Download/>Export passages</button>}
    </>}
    {tab==='Recall'&&<>
      <p className="help">Complete the sentence from memory, then revisit the text. These flashcards are built locally from the reading.</p>
      {!cards.length?<p>Use a longer passage to generate recall cards.</p>:item?<div className="stack">
        <span className="eyebrow">Card {card+1} of {cards.length}</span>
        <blockquote className="recall-prompt">{item.question}</blockquote>
        <div className="flex">{item.choices.map(choice=><button key={choice} className="chip" disabled={!!answer} aria-pressed={answer===choice} onClick={()=>{reveal(choice);if(choice===item.answer)point(score+1)}}>{choice}</button>)}</div>
        {answer&&<>
           <p>{answer===item.answer?'Correct.':'The original word was “'+item.answer+'”.'}</p>
           <div className="flex"><button className="btn solid" onClick={()=>{next(card+1);reveal('')}}>Next<ArrowRight/></button>
             <button className="btn line" onClick={()=>{player.seek(item.start,false);close()}}>Review text</button></div>
        </>}
      </div>:<div className="stack"><h3>{score} of {cards.length} correct</h3><button className="btn line" onClick={reset}>Practice again</button></div>}
      {!!cards.length&&<button className="btn line" onClick={()=>saveText(cards.map(c=>c.question.replaceAll('\t',' ')+'\t'+c.answer).join('\n'),'Collision cards.tsv')}><Download/>Export flashcards</button>}
    </>}
    {tab==='Assistant'&&<>
      <h3>Ask your local model</h3>
      <p className="help">Requires <External href="https://ollama.com/">Ollama</External> running on this device. The request goes to 127.0.0.1 with your selection or up to seven matching passages. Use an installed local model.</p>
      <label className="field">Ollama model<input value={model} onChange={e=>pick(e.target.value)}/></label>
      <Select label="Task" value={action} options={Object.keys(prompts) as (keyof typeof prompts)[]} onChange={value=>{choose(value);setAsk('');setOutput('')}}/>
      {action!=='Ask'&&<blockquote className="recall-prompt">{passage.slice(0,650)}{passage.length>650?'…':''}</blockquote>}
      {(action==='Translate'||action==='Ask'||action==='Define')&&<label className="field">{action==='Translate'?'Target language':action==='Define'?'Term':'Question'}<input value={ask} onChange={e=>setAsk(e.target.value)}/></label>}
      {error&&<ErrorMessage>{error}</ErrorMessage>}
      {busy?<><Busy>Waiting for your local model…</Busy><button className="btn line" onClick={()=>ctrl.current?.abort()}>Cancel</button></>:
       <button className="btn solid" disabled={action!=='Explain'&&!ask.trim()||!model.trim()} onClick={()=>void run()}>{action} with Ollama</button>}
      {output&&<div className="assistant-output">{output}</div>}
    </>}
  </div>
}

const trialText='The first map of the island was drawn in pencil on the back of a train ticket. A gardener named Mina made it while waiting for the ferry. She marked three wells, a fig tree and a stone bridge beside the mill. Years later, the river changed course and the mill became a house. When the town decided to plant a public garden, nobody knew where to find water. Mina took the old ticket out of a tin box and handed it to the builders. Two wells were dry. The third, hidden under a pile of bricks, was full of clear, cold water.'
const quiz=[
  {q:'What did Mina draw on?',a:['A train ticket','A ferry schedule','A garden wall'],right:0},
  {q:'What happened to the mill?',a:['It washed away','It was a library','It became a house'],right:2},
  {q:'Where was the water?',a:['Under the bridge','Under bricks','Beside the fig tree'],right:1},
]
export function Calibration({apply,close}:{apply:(changes:Partial<Settings>)=>void;close:()=>void}){
  const [stage,go]=useState(-2),[start,begin]=useState(0),[wpm,set]=useState(0),[correct,add]=useState(0)
  const recommended=speedAfterTrial(wpm,correct/quiz.length)
  return <div className="stack">
   {stage===-2?<><p>Read a short passage at your comfortable pace, then answer three questions. Your result is a starting point for silent Focus mode.</p><button className="btn solid" onClick={()=>{go(-1);begin(performance.now())}}><Timer/>Start timed reading</button></>:stage===-1?<><p className="recall-prompt">{trialText}</p><button className="btn solid" onClick={()=>{set(Math.round(trialText.split(' ').length*60000/Math.max(500,performance.now()-start)));go(0)}}>Finished reading</button></>:stage<quiz.length?<><div className="eyebrow">Question {stage+1} of 3</div><h3>{quiz[stage].q}</h3>{quiz[stage].a.map((option,i)=><button className="btn line" key={option} onClick={()=>{if(quiz[stage].right===i)add(correct+1);go(stage+1)}}>{option}</button>)}</>:
   <><h3>{wpm.toLocaleString()} WPM · {correct}/3 correct</h3><p className="help">Your suggested Focus pace is {recommended} WPM. It adjusts the measured rate by up to 20% based on these three answers and stays between 50 and 1,500 WPM. This is a practice exercise, not a validated assessment.</p>
    <button className="btn solid" onClick={()=>{apply({wpm:recommended,view:'focus',channel:'silent'});close()}}>Use {recommended} WPM in Focus</button>
    <button className="btn line" onClick={()=>{go(-2);add(0)}}>Try again</button></>}
  </div>
}
