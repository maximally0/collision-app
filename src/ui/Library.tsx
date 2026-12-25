import {useEffect,useMemo,useState,type ReactNode} from 'react'
import {
  ArrowDownWideNarrow,ArrowRight,Bookmark,BookOpen,Check,ChevronDown,ChevronRight,Clock3,Ellipsis,Folder,
  Headphones,Heart,Highlighter,History,Inbox,LayoutGrid,LibraryBig,List,ListMusic,Menu,Moon,
  NotebookPen,PanelLeftClose,PanelLeftOpen,Play,Plus,Search,Settings2,Sun,X,Trash2,Settings,SquarePen,
  ListPlus,BookMarked,FileInput,FileDown,Clock4,ChevronLeft,Tag,CloudOff,Copy,Download,
} from 'lucide-react'
import {Cover,Dialog,ErrorMessage,IconButton,Logo,SearchBox,Segments,timeSince,desktop} from './common'
import {readTime} from '../core/rsvp'
import {fullText,getBookDocument,saveBlob,saveText,searchLibrary,type Book,type Annotation} from '../storage/library'
import './library.css'

export type Section='Library'|'Favorites'|'Up next'|'Notes'|'History'|'Finished'|'Search'|`shelf:${string}`
type Open=(book:Book,at?:number,play?:boolean)=>void
interface LibraryProps{
  books:Book[];shelves:string[];section:Section;setSection:(s:Section)=>void
  open:Open;edit:(b:Book,changes:Partial<Book>)=>void
  importDoc:()=>void;preferences:()=>void;toggleDark:()=>void;dark:boolean
  deleteBook:(b:Book)=>void;setShelves:(s:string[])=>void;help:()=>void
  ready:boolean;offline:boolean;notice:(message:string)=>void
}
const nav:[Section,typeof Heart][]=[['Library',LibraryBig],['Favorites',Heart],['Up next',ListMusic],['Notes',NotebookPen],['History',History],['Finished',BookMarked]]
const date=(n:number)=>new Date(n).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'})
const position=(b:Book)=>b.completed?100:Math.floor(b.index*100/b.words)
function bookInfo(b:Book){return [b.author,b.format,readTime(b.words,200)].filter(Boolean).join('  ·  ')}
function compare(a:Book,b:Book){
  return b.opened-a.opened||b.imported-a.imported||['north','11','35','289','1661'].indexOf(a.id)-['north','11','35','289','1661'].indexOf(b.id)
}

function BookTile({book:b,open,edit,more,list,match,number}:{book:Book;open:Open;edit:LibraryProps['edit'];more:()=>void;list:boolean;match?:string;number?:number}){
  return <li className={'book-tile'+(list?' list-book':'')}>
    {number!==undefined&&<span className="queue-number">{number+1}</span>}
    <button className="book-main" onClick={()=>open(b)} aria-label={'Open '+b.title}>
      <Cover book={b}/>
      <span className="book-copy">
        <b>{b.title}</b>
        <span>{b.author||b.format}</span>
        {match&&<span className="match">{match}</span>}
        {b.tags.length>0&&<span className="book-tags">{b.tags.map(t=><i key={t}>#{t}</i>)}</span>}
      </span>
      {list&&<span className="list-kind">{b.format}</span>}
      <span className="tile-progress">
        {position(b)>0?<><span className="tiny-progress"><i style={{width:position(b)+'%'}}/></span>{position(b)}%</>:readTime(b.words,200)}
      </span>
    </button>
    <div className="tile-options">
      <IconButton label={(b.favorite?'Unfavorite ':'Favorite ')+b.title} active={b.favorite} className="tiny tile-heart" onClick={()=>edit(b,{favorite:!b.favorite})}><Heart fill={b.favorite?'currentColor':'none'}/></IconButton>
      <IconButton label={'More about '+b.title} className="tiny" onClick={more}><Ellipsis/></IconButton>
    </div>
  </li>
}
function Hero({book:b,open,more}:{book:Book;open:Open;more:()=>void}){
  const first=!b.opened
  const art=b.art==='north'
  return <section className={'library-hero '+(art?'picture':'')} aria-label={first?'Start reading':'Continue reading'}>
    <div className="hero-text">
      <div className="eyebrow"><span/>{first?'Start here':b.completed?'Read again':'Continue reading'}</div>
      <h2>{b.title}</h2>
      <div className="hero-author">{b.author||b.format}<i/> {readTime(b.words-(b.completed?0:b.index),185)}{!first&&!b.completed?' left':' read'}</div>
      {!first&&position(b)>0&&!b.completed&&<span className="hero-progress"><span className="tiny-progress"><i style={{width:position(b)+'%'}}/></span>{position(b)}%</span>}
      <div className="hero-actions"><button className="btn solid" onClick={()=>open(b,b.completed?0:undefined)}><BookOpen/>{first?'Read now':b.completed?'Read again':'Continue'}</button>
       <button className="btn hero-listen" onClick={()=>open(b,b.completed?0:undefined,true)}><Headphones/>Listen</button>
       {!art&&<IconButton label="Book options" onClick={more}><Ellipsis/></IconButton>}
      </div>
    </div>
    {art?<img src="/art/north.webp" className="hero-art" alt="Orange sun behind a lighthouse on a rocky coast" fetchPriority="high"/>:<button className="hero-book" aria-label={'Open '+b.title} onClick={()=>open(b)}><Cover book={b}/></button>}
  </section>
}

export function AnnotationIcon({kind}:{kind:Annotation['kind']}){return kind==='bookmark'?<Bookmark/>:kind==='highlight'?<Highlighter/>:<NotebookPen/>}
export function NotesList({books,open,edit}:{books:Book[];open:Open;edit:LibraryProps['edit']}){
  const notes=books.flatMap(book=>book.annotations.map(a=>({a,book}))).sort((a,b)=>b.a.created-a.a.created)
  const [filter,setFilter]=useState('All')
  const visible=notes.filter(({a})=>filter==='All'||a.kind===filter)
  return <div className="compact-stack">
    <div className="flex"><Segments label="Annotation type" options={([['All','All'],['bookmark','Bookmarks'],['note','Notes'],['highlight','Highlights']] as const)} value={filter} onChange={setFilter}/></div>
    {!visible.length&&<p className="empty-copy">Select a passage in the reader to save a note or highlight. Use the bookmark icon to mark your place.</p>}
    {visible.map(({book,a})=><div className="note-row" key={a.id}>
      <div className="row"><span className="help flex"><AnnotationIcon kind={a.kind}/>{a.chapter} · {date(a.created)}</span><IconButton className="tiny" label="Remove annotation" onClick={()=>edit(book,{annotations:book.annotations.filter(v=>v.id!==a.id)})}><Trash2/></IconButton></div>
      <button onClick={()=>open(book,a.at)}><blockquote style={{borderColor:a.color}}>{a.quote}</blockquote>
      {a.note&&<p>{a.note}</p>}<small>{book.title} <ChevronRight/></small></button>
    </div>)}
  </div>
}
function HistoryView({books,open}:{books:Book[];open:Open}){
  const [tab,set]=useState('All')
  const visits=books.flatMap(book=>[
    ...book.history.map(h=>({book,index:h.index,time:h.time,action:h.mode==='silent'?'Reading':'Listening'})),
    ...book.imported?[{book,index:0,time:book.imported,action:'Imports'}]:[],
  ]).filter(h=>tab==='All'||tab===h.action).sort((a,b)=>b.time-a.time)
  return <div className="compact-stack">
    <div className="flex"><Segments label="History type" value={tab} onChange={set} options={['All','Reading','Listening','Imports'].map(x=>[x,x])}/></div>
    {!visits.length&&<p className="empty-copy">Your imports, reading and listening sessions will appear here.</p>}
    {visits.map(({book,index,time,action},i)=><button className="history-row" key={time+'-'+i} onClick={()=>open(book,index)}>
      <Cover book={book}/><span><b>{book.title}</b><small>{action==='Imports'?'Imported':action} · {date(time)} · {new Date(time).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}</small></span><ChevronRight/></button>)}
  </div>
}
function BookDetails({book:b,shelves,close,edit,deleteBook,open,notice}:Pick<LibraryProps,'edit'|'shelves'|'deleteBook'|'open'|'notice'>&{book:Book;close:()=>void}){
  const [title,setTitle]=useState(b.title),[author,setAuthor]=useState(b.author),[tags,setTags]=useState(b.tags.join(', ')),[lists,setLists]=useState(b.shelves)
  const [confirm,setConfirm]=useState(false)
  async function exportDoc(original=false){
    const doc=await getBookDocument(b)
    const source=doc.media||doc.source
    if(original&&source)saveBlob(source,source instanceof File?source.name:b.title+'.'+b.format.toLowerCase())
    else saveText(fullText(doc),b.title+'.txt')
  }
  return <Dialog title={confirm?'Remove from library?':'Book details'} onClose={close}>
    {confirm?<div className="stack"><p>Remove “{b.title}” and its notes, progress and local copy from this library? Your original file stays on your device.</p>
       <div className="flex"><button className="btn danger" onClick={()=>{deleteBook(b);close()}}>Remove book</button><button className="btn line" onClick={()=>setConfirm(false)}>Cancel</button></div></div>:
    <div className="stack">
      <div className="details-preview"><Cover book={b}/><div><p>{bookInfo(b)}</p><small>{b.words.toLocaleString()} words · {position(b)}%</small><button className="btn small solid" onClick={()=>{close();open(b)}}>Open reader<ArrowRight/></button></div></div>
      <div className="flex"><button className="chip" aria-pressed={b.favorite} onClick={()=>edit(b,{favorite:!b.favorite})}><Heart/>{b.favorite?'Favorited':'Favorite'}</button>
      <button className="chip" aria-pressed={!!b.queued} onClick={()=>edit(b,{queued:b.queued?0:Date.now()})}><ListPlus/>{b.queued?'Queued':'Add to queue'}</button>
      <button className="chip" aria-pressed={b.completed} onClick={()=>edit(b,{completed:!b.completed,...b.completed?{index:0}:{}})}><Check/>{b.completed?'Finished':'Mark finished'}</button></div>
      <label className="field">Title<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={240}/></label>
      <label className="field">Author<input value={author} onChange={e=>setAuthor(e.target.value)} maxLength={160}/></label>
      <label className="field">Tags<input placeholder="Essays, Design, Research" value={tags} onChange={e=>setTags(e.target.value)} maxLength={250}/></label>
      {!!shelves.length&&<div className="compact-stack"><b>Collections</b><div className="flex">{shelves.map(s=><button key={s} className="chip" aria-pressed={lists.includes(s)} onClick={()=>setLists(lists.includes(s)?lists.filter(x=>x!==s):[...lists,s])}>{s}</button>)}</div></div>}
      <button className="btn solid" disabled={!title.trim()} onClick={()=>{edit(b,{title:title.trim(),author:author.trim(),tags:[...new Set(tags.split(',').map(t=>t.trim()).filter(Boolean))],shelves:lists});close()}}>Save details</button>
      <div className="flex"><button className="btn line small" onClick={()=>void exportDoc().catch(e=>notice(e.message))}><FileDown/>Text</button>
      {!b.builtIn&&<button className="btn line small" onClick={()=>void exportDoc(true).catch(e=>notice(e.message))}><Download/>Original</button>}
      <button className="btn flat small" onClick={()=>setConfirm(true)}><Trash2/>Remove</button></div>
    </div>}
  </Dialog>
}
export default function Library(props:LibraryProps){
  const {books,open,shelves,section,setSection,edit}=props
  const [query,change]=useState('')
  const [matches,setMatches]=useState<Record<string,string>>({})
  const [details,setDetails]=useState(''), [createShelf,showShelf]=useState(false),[shelf,setShelf]=useState('')
  const [showNav,setNav]=useState(false),[collapsed,collapse]=useState(false),[list,setList]=useState(false)
  const [sort,setSort]=useState('Recent'),[remove,setRemove]=useState(false),[tag,setTag]=useState('')
  const searching=section==='Search'||!!query
  const showing=section.startsWith('shelf:')?section.slice(6):section
  const go=(s:Section)=>{setSection(s);change('');setTag('');setNav(false)}
  const byRecent=useMemo(()=>books.slice().sort(compare),[books])
  const selected=books.find(b=>b.id===details)
  const current=section==='Library'&&!query&&!tag?(byRecent.find(b=>b.opened&&!b.completed)||byRecent.find(b=>b.id==='north')||byRecent[0]):null
  const q=query.toLocaleLowerCase().trim()
  useEffect(()=>{
    setMatches({})
    if(!q)return
    const controller=new AbortController()
    const id=setTimeout(()=>void searchLibrary(books,q,controller.signal).then(results=>{if(!controller.signal.aborted)setMatches(results)}),320)
    return ()=>{clearTimeout(id);controller.abort()}
  },[books,q])
  useEffect(()=>{
    function keys(e:KeyboardEvent){
      if(document.querySelector('dialog[open]'))return
      if((e.key==='k'&&(e.ctrlKey||e.metaKey))||(e.key==='/'&&!/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName))){
        e.preventDefault();go('Search')
        setTimeout(()=>document.querySelector<HTMLInputElement>('.library-container .search-box input')?.focus())
      }else if(e.key==='Escape'){setNav(false);if(searching)go('Library')}
    }
    window.addEventListener('keydown',keys);return ()=>window.removeEventListener('keydown',keys)
  })
  let filtered=byRecent.filter(b=>{
    if(section==='Favorites'&&!b.favorite||section==='Up next'&&!b.queued||section==='Finished'&&!b.completed)return false
    if(section.startsWith('shelf:')&&!b.shelves.includes(showing))return false
    if(tag&&!b.tags.includes(tag))return false
    if(q&&!matches[b.id]&&![b.title,b.author,b.format,...b.tags,...b.annotations.flatMap(a=>[a.quote,a.note])].join(' ').toLocaleLowerCase().includes(q))return false
    return true
  })
  if(section==='Up next')filtered.sort((a,b)=>a.queued-b.queued)
  else if(sort==='Title')filtered.sort((a,b)=>a.title.localeCompare(b.title))
  else if(sort==='Shortest')filtered.sort((a,b)=>a.words-b.words)
  else if(sort==='Newest')filtered.sort((a,b)=>b.imported-a.imported)
  const tags=[...new Set(books.flatMap(b=>b.tags))]
  function link(s:Section,Icon:typeof Heart,count?:number){
    return <button key={s} className="nav-link" aria-current={section===s?'page':undefined} onClick={()=>go(s)}>
       <Icon/><span>{s.startsWith('shelf:')?s.slice(6):s}</span>{count!==undefined&&count>0&&<small>{count}</small>}</button>
  }
  const navContent=<>
    <div className="nav-head"><Logo link={desktop?'':'/'}/><IconButton label="Collapse sidebar" className="tiny nav-collapse" onClick={()=>collapse(true)}><PanelLeftClose/></IconButton></div>
    <button data-testid="import" className="btn solid import-main" onClick={()=>{setNav(false);props.importDoc()}}><Plus/>Add to library</button>
    <nav aria-label="Library navigation">
      <button className="nav-link" onClick={()=>go('Search')} aria-current={section==='Search'?'page':undefined}><Search/><span>Search</span><kbd>Ctrl K</kbd></button>
      {nav.map(([s,Icon])=>link(s,Icon,s==='Up next'?books.filter(b=>b.queued).length:undefined))}
    </nav>
    <div className="collections">
      <div className="row"><h3 className="eyebrow">Collections</h3><IconButton className="tiny" label="New collection" onClick={()=>{setNav(false);showShelf(true)}}><Plus/></IconButton></div>
      {shelves.map(s=>link(('shelf:'+s) as Section,Folder,books.filter(b=>b.shelves.includes(s)).length))}
      {!shelves.length&&<button className="nav-link add-shelf" onClick={()=>{setNav(false);showShelf(true)}}><Folder/>New collection</button>}
    </div>
    <div className="nav-footer">
      <button className="nav-link" onClick={()=>{setNav(false);props.preferences()}}><Settings/><span>Settings</span></button>
      <button className="local-indicator" onClick={()=>{setNav(false);props.preferences()}}><span className={'status-lamp'+(!props.ready?' warning':'')}/>{props.ready?(props.offline?'Offline mode':'Saved on this device'):'Storage unavailable'}</button>
    </div>
  </>
  return <div className={'library-container '+(collapsed?'collapsed':'')} data-testid="library">
     <aside className="sidebar">{navContent}</aside>
     {showNav&&<Dialog title="Menu" extra="nav-modal" onClose={()=>setNav(false)}><div className="mobile-nav">{navContent}</div></Dialog>}
     <main className="library-main"><div className="library-inner">
       <header className="lib-top">
         <IconButton label="Open navigation" className="mobile-menu" onClick={()=>setNav(true)}><Menu/></IconButton>
         {collapsed&&<IconButton label="Show sidebar" className="expand-nav" onClick={()=>collapse(false)}><PanelLeftOpen/></IconButton>}
         <h1>{showing}</h1>
         {section.startsWith('shelf:')&&<IconButton label="Remove collection" onClick={()=>setRemove(true)}><Trash2/></IconButton>}
         <div className="lib-tools">
           <IconButton label="Search library" onClick={()=>go('Search')}><Search/></IconButton>
           <IconButton label={props.dark?'Use light mode':'Use dark mode'} onClick={props.toggleDark}>{props.dark?<Sun/>:<Moon/>}</IconButton>
           <IconButton label="Add to library" className="mobile-add" onClick={props.importDoc}><Plus/></IconButton>
         </div>
       </header>
       {section==='Notes'?<NotesList books={books} open={open} edit={edit}/>:section==='History'?<HistoryView books={books} open={open}/>:<>
       {searching&&<div className="search-panel"><SearchBox query={query} change={change} placeholder="Search books, passages, notes and tags" auto/><button className="btn flat" onClick={()=>go('Library')}>Cancel</button></div>}
       {current&&<Hero book={current} open={open} more={()=>setDetails(current.id)}/>}
       <div className="shelf-title">
         <h2>{q?'Results':section==='Up next'?'Reading queue':section==='Search'?'All items':section==='Library'?'Your books':'Books'} <span>{filtered.length}</span></h2>
         <div className="view-options">
           {section!=='Up next'&&<label className="sort-label"><ArrowDownWideNarrow/><span>{sort}</span><ChevronDown/><select aria-label="Sort books" value={sort} onChange={e=>setSort(e.target.value)}>{['Recent','Newest','Title','Shortest'].map(t=><option key={t}>{t}</option>)}</select></label>}
           <i/><IconButton label="Grid view" className="tiny" active={!list} onClick={()=>setList(false)}><LayoutGrid/></IconButton>
           <IconButton label="List view" className="tiny" active={list} onClick={()=>setList(true)}><List/></IconButton>
         </div>
       </div>
       {tags.length>0&&<div className="flex tag-row">{tags.map(t=><button className="chip" key={t} aria-pressed={tag===t} onClick={()=>setTag(tag===t?'':t)}>#{t}</button>)}</div>}
       {!!filtered.length?<ul className={list||q||section==='Up next'?'book-list':'book-grid'}>
          {filtered.map((b,i)=><BookTile key={b.id} book={b} open={open} edit={edit} more={()=>setDetails(b.id)} list={list||!!q||section==='Up next'} match={matches[b.id]} number={section==='Up next'?i:undefined}/>)}
       </ul>:<div className="empty-library"><BookOpen/><h2>{q?'No matching passages':'Nothing here yet'}</h2><p>{q?'Try a title, an author or a shorter phrase.':section==='Up next'?'Use the menu beside a book to add it to your reading queue.':section==='Favorites'?'Select the heart beside a book to keep it here.':section==='Finished'?'Books will appear here when you finish them.':section.startsWith('shelf:')?'Open book details to move a title into this collection.':'Start with something you want to read.'}</p>
       {section==='Library'?<button className="btn solid" onClick={props.importDoc}><Plus/>Add to library</button>:<button className="btn line" onClick={()=>go('Library')}>Browse library</button>}</div>}</>}
     </div></main>
     {selected&&<BookDetails book={selected} close={()=>setDetails('')} {...props}/>}
     {createShelf&&<Dialog title="New collection" onClose={()=>showShelf(false)}><form className="stack" onSubmit={e=>{e.preventDefault();const name=shelf.trim();if(!name||shelves.includes(name))return;props.setShelves([...shelves,name]);setShelf('');showShelf(false);props.notice('Collection created. Open book details to add a title.')}}><label className="field">Name<input data-initial="" value={shelf} onChange={e=>setShelf(e.target.value)} placeholder="e.g. Field notes" maxLength={60}/></label><button className="btn solid" disabled={!shelf.trim()||shelves.includes(shelf.trim())}>Create collection</button></form></Dialog>}
     {remove&&<Dialog title="Remove collection?" onClose={()=>setRemove(false)}><div className="stack"><p>The books in “{showing}” will stay in your library.</p><button className="btn danger" onClick={()=>{props.setShelves(shelves.filter(s=>s!==showing));for(const b of books)if(b.shelves.includes(showing))edit(b,{shelves:b.shelves.filter(s=>s!==showing)});go('Library');setRemove(false)}}>Remove collection</button></div></Dialog>}
  </div>
}
