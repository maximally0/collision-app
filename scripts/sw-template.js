/* Progressive enhancement. Only static same-origin product assets are eligible. */
const version='__BUILD__'
const shell='collision-shell-'+version,extras='collision-tools-'+version
const precache=/*__PRECACHE__*/
const paths=new Set(precache)
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(shell)
  // Limit concurrency on phones. Never activate a partial shell.
  for(let i=0;i<precache.length;i+=12)await cache.addAll(precache.slice(i,i+12).map(u=>new Request(u,{cache:'reload'})))
  await self.skipWaiting()
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await self.clients.claim()
  for(const key of await caches.keys()){
    if((key.startsWith('collision-shell-')||key.startsWith('collision-tools-'))&&key!==shell&&key!==extras)await caches.delete(key)
  }
})()))
self.addEventListener('fetch',event=>{
  const req=event.request
  if(req.method!=='GET'||req.headers.has('range'))return
  const url=new URL(req.url)
  if(url.origin!==location.origin)return
  let path=url.pathname
  if(path==='/index.html')path='/'
  if(path==='/app'||path==='/app/index.html')path='/app/'
  const listed=paths.has(path)
  if(!listed&&!path.startsWith('/ort/')&&!path.startsWith('/ingest/')&&!path.endsWith('.wasm'))return
  event.respondWith((async()=>{
    const cache=await caches.open(listed?shell:extras)
    const hit=await cache.match(path)
    if(hit)return hit
    const response=await fetch(req)
    if(response.ok&&response.status===200)try{await cache.put(path,response.clone())}catch{/* serve despite a full cache */}
    return response
  })())
})
