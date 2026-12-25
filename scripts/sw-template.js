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
// Never put shared text in host logs or browsing history. Keep the pending
// hand-off in a one-use local record and redirect with an opaque fragment.
async function receiveShare(req){
  const form=await req.formData()
  const text=String(form.get('text')||form.get('url')||'')
  const title=String(form.get('title')||'')
  if(!text.trim()||text.length>2000000)return Response.redirect(new URL('/app/?add',self.location.href),303)
  const key=crypto.randomUUID()
  const cache=await caches.open('collision-local-shares')
  const current=Date.now()
  for(const record of await cache.keys()){
    const response=await cache.match(record)
    if(!response||current-Number(response.headers.get('X-Received'))>300000)await cache.delete(record)
  }
  await cache.put('/app/share/'+key,new Response(JSON.stringify({text,title:title.slice(0,300)}),{headers:{'X-Received':String(current),'Content-Type':'application/json'}}))
  return Response.redirect(new URL('/app/#share/'+key,self.location.href),303)
}
self.addEventListener('fetch',event=>{
  const req=event.request
  if(req.method==='POST'&&req.url===new URL('/app/share',self.location.href).href){event.respondWith(receiveShare(req));return}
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
    const response=await fetch(path==='/app/'?path:req)
    if(response.ok&&response.status===200)try{await cache.put(path,response.clone())}catch{/* serve despite a full cache */}
    return response
  })())
})
