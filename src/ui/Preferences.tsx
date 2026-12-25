import {useState} from 'react'
import {Archive,ArrowDownToLine,Cloud,Download,FileKey,FolderSync,HardDriveDownload,KeyRound,RotateCcw,Trash2,Upload} from 'lucide-react'
import {defaults,type Settings} from '../core/preferences'
import {eraseLibrary,restoreSamples,saveBlob} from '../storage/library'
import {Busy,Dialog,ErrorMessage,External,Notice,Segments,Switch,desktop,repo} from './common'
import {canInstall,install,installed,keepOffline} from './pwa'

export default function Preferences({settings,update,close,refresh}:{settings:Settings;update:(v:Settings)=>void;close:()=>void;refresh:()=>Promise<void>}){
  const [tab,setTab]=useState('This device')
  const [busy,set]=useState('')
  const [message,info]=useState(''),[error,fail]=useState('')
  const [secret,unlock]=useState(''),[file,choose]=useState<File>()
  const [recover,recoverDeleted]=useState(false)
  const [confirm,ask]=useState(false)
  const [endpoint,server]=useState(''),[user,username]=useState(''),[password,auth]=useState('')
  const [installable,setInstallable]=useState(canInstall)
  async function work(label:string,fn:()=>Promise<string>){
    if(busy)return
    set(label);fail('');info('')
    try{info(await fn())}catch(e){fail(e instanceof Error?e.message:'Could not complete this action.')}
    finally{set('')}
  }
  const toggle=(k:'dark'|'reduced')=>(value:boolean)=>update({...settings,[k]:value,...k==='dark'?{theme:value?'Midnight' as const:'Paper' as const}:{}})
  return <Dialog title="Settings" onClose={()=>{if(!busy)close()}} extra="settings">
   <div className="stack">
    <Segments label="Settings section" value={tab} options={['This device','Backup','Sync'].map(x=>[x,x])} onChange={s=>{if(!busy){setTab(s);ask(false);info('');fail('')}}}/>
    {busy?<Busy>{busy}</Busy>:<>
    {error&&<ErrorMessage clear={()=>fail('')}>{error}</ErrorMessage>}
    {message&&<Notice clear={()=>info('')}>{message}</Notice>}
    {tab==='This device'?<>
      <Switch label="Dark mode" checked={settings.dark} onChange={toggle('dark')}/>
      <Switch label="Reduce motion" checked={settings.reduced} onChange={toggle('reduced')} note="The system motion preference is always respected."/>
      <hr className="divider"/>
      <h3>Offline library</h3>
      <p className="help">Your library is stored locally in this app. Clearing site data or uninstalling can remove it. Export a backup before switching devices.</p>
      {!desktop&&!installed()&&(installable?<button className="btn solid" onClick={()=>void work('Waiting for installation…',async()=>{const yes=await install();setInstallable(false);return yes?'Installation accepted.':'Use the install option in your browser menu to try again.'})}><Download/>Install Collision</button>:<p className="help">To install, use the install command in your browser menu. On iPhone or iPad, open Safari’s Share menu and choose Add to Home Screen.</p>)}
      {!desktop&&<button className="btn line" onClick={()=>void work('Preparing offline tools…',()=>keepOffline(set))}><HardDriveDownload/>Download offline tools</button>}
      <p className="help">{desktop?'Desktop includes the models and processing tools.':'Optional offline tools include PDF rendering, OCR and transcription, about 135 MB. Download a voice from the reader for offline neural speech.'}</p>
      <button className="btn line" onClick={()=>void work('Restoring books…',async()=>{await restoreSamples();await refresh();return 'The five included books are in your library.'})}><RotateCcw/>Restore starter books</button>
      <hr className="divider"/>
      <h3>Privacy and data</h3>
      <p className="help">No account, analytics or background uploads. Link imports contact the source. Optional cloud voices, study questions and sync send data only when you enable them. API keys are kept in memory for the open session.</p>
      <button className="btn line" onClick={()=>void work('Clearing narration…',async()=>{await (await import('../speech')).clearSpeechCache();return 'Generated clips removed. Your books and voice packs are unchanged.'})}>Clear narration cache</button>
      {!confirm?<button className="btn danger" onClick={()=>ask(true)}><Trash2/>Erase local library and settings</button>:<div className="stack"><ErrorMessage>Erase books, originals, notes, progress, downloaded voice packs and preferences on this device? This cannot be undone. Back up first. A later manual sync can propagate deletions.</ErrorMessage>
      <div className="flex"><button className="btn line" onClick={()=>ask(false)}>Cancel</button><button className="btn danger" onClick={()=>void work('Erasing library…',async()=>{
        const speech=await import('../speech')
        await speech.clearSpeechCache();await speech.removeAllVoices()
        if('caches' in window)await caches.delete('collision-local-shares')
        await eraseLibrary();update({...defaults});await refresh();ask(false)
        return 'Local library and settings erased.'
      })}>Erase everything listed</button></div></div>}
      <p className="help">Collision 1.0.0 · <External href={repo}>Source and license</External></p>
    </>:<>
      <h3>{tab==='Backup'?'Encrypted library file':'Encrypted WebDAV sync'}</h3>
      <p className="help">Your books, originals, collections, progress, annotations and history are encrypted on this device. Voice models and API keys stay out of the snapshot. Keep the passphrase safe. It cannot be reset.</p>
      {tab==='Sync'&&<>
        <p className="help">Use a WebDAV server you control that allows this origin, GET and conditional PUT, and exposes ETag. Only the encrypted library is sent. You choose when to sync.</p>
        <label className="field">Remote file URL<input type="url" value={endpoint} onChange={e=>server(e.target.value)} placeholder="https://example.org/library.collision"/></label>
        <label className="field">Username (optional)<input autoComplete="off" value={user} onChange={e=>username(e.target.value)}/></label>
        <label className="field">Server app password<input type="password" autoComplete="off" value={password} onChange={e=>auth(e.target.value)}/></label>
      </>}
      <label className="field">Library passphrase<input type="password" autoComplete="new-password" value={secret} onChange={e=>unlock(e.target.value)} placeholder="At least 10 characters"/></label>
      {tab==='Backup'&&<>
        <button className="btn solid" disabled={secret.length<10} onClick={()=>void work('Encrypting library…',async()=>{const data=await (await import('../storage/vault')).backup(secret);saveBlob(data,'Collision-'+new Date().toISOString().slice(0,10)+'.collision');return 'Encrypted file ready to save.'})}><FileKey/>Save encrypted backup</button>
        <hr className="divider"/>
        <label className="field">Restore a backup<input type="file" accept=".collision" onChange={e=>choose(e.target.files?.[0])}/></label>
      </>}
      {tab==='Backup'&&file&&<Switch label="Recover deleted books" checked={recover} onChange={recoverDeleted} note="Bring back missing books from this file and ignore its deletions. Existing books keep their newest changes."/>}
      <p className="help">{tab==='Sync'||!recover?'The latest change to each book wins, including deletions. ':''}Make a separate backup before merging. Snapshots are limited to 220 MB.</p>
      {tab==='Backup'?<button className="btn line" disabled={!file||secret.length<10} onClick={()=>void work('Restoring encrypted backup…',async()=>{
        const {imported,deleted}=await (await import('../storage/vault')).restore(file!,secret,recover);await refresh();choose(undefined);recoverDeleted(false)
        return 'Merged '+imported+' books and applied '+deleted+' deletions.'
      })}><Upload/>Merge into library</button>:<button className="btn solid" disabled={secret.length<10||!endpoint.trim()} onClick={()=>void work('Synchronizing library…',async()=>{
        try{const {imported,deleted}=await (await import('../storage/vault')).syncDav(endpoint,secret,user,password);return 'Sync complete. Received '+imported+' updates and '+deleted+' deletions.'}
        finally{await refresh()}
      })}><FolderSync/>Sync now</button>}
    </>}
    </>}
   </div>
  </Dialog>
}
