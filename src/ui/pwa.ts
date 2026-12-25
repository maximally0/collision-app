interface Installer extends Event {prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>}
let installer:Installer|undefined
window.addEventListener('beforeinstallprompt',event=>{
  event.preventDefault();installer=event as Installer
  window.dispatchEvent(new Event('collision-installable'))
})
window.addEventListener('appinstalled',()=>{installer=undefined})
export function installed(){return matchMedia('(display-mode: standalone)').matches || location.protocol==='collision:'}
export function canInstall(){return !!installer}
export async function install(){
  if(!installer)return false
  const pending=installer;installer=undefined
  await pending.prompt()
  return (await pending.userChoice).outcome==='accepted'
}
export function register(){
  if(import.meta.env.PROD&&/^https?:$/.test(location.protocol)&&'serviceWorker' in navigator){
    const start=()=>void navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'})
      .catch(()=>window.dispatchEvent(new Event('collision-offline-failed')))
    if(document.readyState==='complete')start()
    else window.addEventListener('load',start,{once:true})
  }
}
export async function keepOffline(report:(text:string)=>void) {
  if(location.protocol==='collision:')return 'The desktop app includes speech, scans and transcription assets.'
  if(!('serviceWorker' in navigator)||!('caches' in window))throw Error('Offline packs need HTTPS and browser storage.')
  await navigator.storage?.persist?.()
  const response=await fetch('/offline-index.json',{cache:'no-cache'})
  if(!response.ok)throw Error('Reconnect before downloading offline tools.')
  const {tools,version}:{tools:string[];version:string}=await response.json()
  const cache=await caches.open('collision-tools-'+version)
  let done=0
  const remaining=tools.slice()
  async function run(){
    while(remaining.length){
      const file=remaining.pop()!
      if(!await cache.match(file))await cache.add(file)
      done++;report('Saving tools · '+done+' / '+tools.length)
    }
  }
  await Promise.all([run(),run(),run()])
  return 'Saved PDF, OCR, speech runtime and transcription tools. Choose a voice to download its model.'
}
