import {chromium,firefox,webkit} from 'playwright'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
const server=process.env.BASE_URL?null:await (await import('vite')).createServer({server:{port:5387,host:'127.0.0.1',strictPort:false}})
if(server)await server.listen()
const base=process.env.BASE_URL||server.resolvedUrls.local[0].replace(/\/$/,'')
const dir=process.env.CAPTURE_DIR||'.cache/inspection'
const mode=process.argv[2]||'app'
const widths=(process.argv[3]||'1440,390').split(',').map(Number)
const browser=await ({chromium,firefox,webkit})[process.env.BROWSER||'chromium'].launch({headless:true})
await mkdir(dir,{recursive:true})
try{
 for(const width of widths){
  const height=width<530?844:width<1000?920:900
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,colorScheme:'light',reducedMotion:'reduce'})
  page.setDefaultTimeout(15000)
  page.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning')console.log(msg.type(),msg.text().slice(0,360))})
  page.on('pageerror',e=>console.log('pageerror',e.message.slice(0,320)))
  page.on('response',r=>{if(r.status()>=400)console.log('http',r.status(),r.url().slice(-140))})
  const snap=async(name,fullPage=false)=>{
    await page.evaluate(()=>document.fonts.ready)
    await page.waitForTimeout(320)
    console.log(name,width,await page.evaluate(()=>[document.body.scrollWidth,document.documentElement.clientWidth]))
    await page.screenshot({path:resolve(dir,name+'-'+width+'.png'),fullPage,animations:'disabled'})
  }
  const action=async(label)=>page.getByRole('button',{name:label,exact:true}).filter({visible:true}).first().click()
  try{
   await page.goto(base+(mode==='home'?'/':'/app/'),{waitUntil:'domcontentloaded',timeout:45000})
   if(mode==='home'){
     await page.locator('h1').waitFor(); await snap('home');await snap('landing',true)
     await page.close();continue
   }
   await page.getByTestId('library').waitFor()
   await page.getByRole('button',{name:'Read now'}).waitFor()
   await snap('library')
   if(mode==='library'){await page.close();continue}
   await action('Add to library')
   await snap('import');await action('Close')
   await action('Read now');await page.getByTestId('reader').waitFor()
   await snap('page')
   await action('Focus');await snap('focus')
   await page.getByTestId('play').click()
   await page.waitForFunction(()=>['playing','ended'].includes(document.querySelector('[data-testid=reader]')?.dataset.phase),null,{timeout:30000})
   await page.waitForTimeout(1100)
   console.log('playing',await page.getByTestId('reader').getAttribute('data-word-index'))
   await page.getByTestId('play').click();await snap('paused')
   await action('Choose voice');await snap('voices');await action('Close')
   await action('Focus audio');await snap('sound');await action('Close')
   await action('Listen');await snap('listen')
   await action('Split');await snap('split')
   await action('More reading tools');await snap('tools')
  }catch(e){console.log('FAILED',e.message.slice(0,400), (await page.locator('body').innerText()).slice(0,750));await snap('error');process.exitCode=1}
  await page.close()
 }
}finally{await browser.close();await server?.close()}
