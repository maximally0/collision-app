import {useState,useEffect,useRef,type ReactNode, type ButtonHTMLAttributes, useId } from 'react'
import {X,Check, ChevronDown, BookOpen, AudioLines, ArrowUpRight, CircleAlert, LoaderCircle, Search} from 'lucide-react'

export const repo='https://github.com/maximally0/collision-app'
export const release=repo+'/releases/download/v1.0.0/Collision-1.0.0-'
export const desktop=location.protocol==='collision:'

export function Logo({link='/'}:{link?:string}){
  const content=<><svg className="brand-mark" viewBox="0 0 48 40" aria-hidden="true"><path d="M3 16v8m7-15v22m7-28v34m7-24v14m7-24v34m7-28v22m7-15v8" fill="none" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round"/></svg>Collision</>
  return link?<a href={link} className="brand" aria-label="Collision home">{content}</a>:<span className="brand">{content}</span>
}
export function IconButton({label,active,className='',children,...rest}:ButtonHTMLAttributes<HTMLButtonElement>&{label:string;active?:boolean}){
  return <button type="button" title={label} aria-label={label} aria-pressed={active} className={'icon-btn '+className} {...rest}>{children}</button>
}
export function Switch({label,note,checked,onChange}:{label:string;note?:string;checked:boolean;onChange:(v:boolean)=>void}){
  return <label className="switch-line"><span>{label}{note&&<small>{note}</small>}</span><input type="checkbox" role="switch" checked={checked} onChange={e=>onChange(e.target.checked)}/></label>
}
export function Slider({label,text,value,min,max,step=1,onChange,compact=false}:{label:string;text?:string;value:number;min:number;max:number;step?:number;onChange:(n:number)=>void;compact?:boolean}){
  return <label className={'slider'+(compact?' compact':'')}><span>{label}<strong>{text??value}</strong></span><input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={e=>onChange(e.target.valueAsNumber)} style={{'--fill':((value-min)/(max-min)*100)+'%'} as React.CSSProperties}/></label>
}
export function Segments<T extends string>({options,value,onChange,label,extra=''}:{options:readonly (readonly [T,ReactNode])[];value:T;onChange:(v:T)=>void;label:string;extra?:string}){
  return <div className={'segments '+extra} role="group" aria-label={label}>{options.map(([id,content])=><button type="button" key={id} aria-pressed={value===id} onClick={()=>onChange(id)}>{content}</button>)}</div>
}
export function Select<T extends string>({value,options,onChange,label}:{label:string;value:T;options:readonly T[];onChange:(value:T)=>void}){
  return <label className="select-line"><span>{label}</span><span className="select-wrap"><select value={value} onChange={e=>onChange(e.target.value as T)}>{options.map(id=><option key={id}>{id}</option>)}</select><ChevronDown size={16}/></span></label>
}
export function Dialog({title,onClose,children,side=false,wide=false,extra='',description}:{title:string;onClose:()=>void;children:ReactNode;side?:boolean;wide?:boolean;extra?:string;description?:string}){
  const ref=useRef<HTMLDialogElement>(null),id=useId()
  const down=useRef(false)
  useEffect(()=>{
    const elem=ref.current!
    const prior=document.activeElement as HTMLElement|null
    elem.showModal()
    const focus=elem.querySelector<HTMLElement>('[data-initial]')
    focus?.focus()
    return ()=>{elem.close();prior?.focus?.({preventScroll:true})}
  },[])
  return <dialog className={'modal '+(side?'drawer ':'')+(wide?'wide ':'')+extra} ref={ref} aria-labelledby={id}
     onCancel={e=>{e.preventDefault();onClose()}} onPointerDown={e=>{down.current=e.target===ref.current}} onClick={e=>{if(e.target===ref.current&&down.current)onClose()}}>
    <div className="modal-inner">
      <header><div><h2 id={id}>{title}</h2>{description&&<p>{description}</p>}</div><IconButton label="Close" onClick={onClose}><X/></IconButton></header>
      <div className="modal-content">{children}</div>
    </div>
  </dialog>
}
export function Busy({children}:{children:ReactNode}){
  return <div className="notice" role="status"><LoaderCircle className="spin"/><span>{children}</span></div>
}
export function ErrorMessage({children,clear}:{children:ReactNode;clear?:()=>void}){
  return <div className="notice alert" role="alert"><CircleAlert/><span>{children}</span>{clear&&<IconButton label="Dismiss" onClick={clear}><X/></IconButton>}</div>
}
export function Notice({children,clear}:{children:ReactNode;clear?:()=>void}){
  return <div className="notice" role="status"><Check/><span>{children}</span>{clear&&<IconButton label="Dismiss" onClick={clear}><X/></IconButton>}</div>
}
export function Toast({message,onDismiss}:{message:string;onDismiss:()=>void}){
  useEffect(()=>{const id=setTimeout(onDismiss,4400);return ()=>clearTimeout(id)},[message,onDismiss])
  if(!message)return null
  return <div className="toast"><Notice clear={onDismiss}>{message}</Notice></div>
}
export function useObjectUrl(blob?:Blob){
  const [url,set]=useState('')
  useEffect(()=>{
    if(!blob){set('');return}
    const url=URL.createObjectURL(blob);set(url)
    return ()=>URL.revokeObjectURL(url)
  },[blob])
  return url
}
export function Cover({book}:{book:{id:string;art?:string;cover?:Blob;title:string;format:string;author:string}}){
  const custom=useObjectUrl(book.cover)
  const palette=['#295450','#a74a31','#2f4368','#664456','#503b31']
  return <span aria-hidden="true" className={'cover art-'+(book.art||'local')} style={{backgroundColor:palette[book.id.charCodeAt(0)%palette.length]}}>
     {custom||book.art?<img src={custom||'/art/'+book.art+'.webp'} alt="" loading="lazy"/>:
      <span className="generated-cover"><BookOpen size={20}/><b>{book.title.slice(0,48)}</b><span>{book.author||book.format}</span></span>}
     <i/>
  </span>
}
export function SearchBox({query,change,placeholder='Search',auto=false}:{query:string;change:(value:string)=>void;placeholder?:string;auto?:boolean}){
  return <div className="search-box"><Search/><input data-initial={auto?'yes':undefined} type="search" placeholder={placeholder} value={query} aria-label={placeholder} onChange={e=>change(e.target.value)}/></div>
}
export function VoiceIcon({name}:{name:string}){return <span className="voice-badge" data-variant={name.charCodeAt(0)%5}><AudioLines aria-hidden="true" strokeWidth={1.7}/></span>}
export function External({href,children}:{href:string;children:ReactNode}){
  return <a className="external" href={href} target="_blank" rel="noreferrer">{children}<ArrowUpRight size={15}/></a>
}
export function timeSince(time:number) {
  const delta=(Date.now()-time)/1000
  if(delta<60)return 'Just now'
  if(delta<3600)return Math.floor(delta/60)+'m ago'
  if(delta<86400)return Math.floor(delta/3600)+'h ago'
  if(delta<86400*7)return Math.floor(delta/86400)+'d ago'
  return new Date(time).toLocaleDateString(undefined,{month:'short',day:'numeric',year:new Date().getFullYear()!==new Date(time).getFullYear()?'numeric':undefined})
}
