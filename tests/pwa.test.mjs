import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import vm from 'node:vm'
import test from 'node:test'
import sharp from 'sharp'
import {pwaMetadata} from '../pwa/metadata.ts'
import {allowsPwa, isIosSafari, isStandalone} from '../pwa/install-policy.ts'
import {watchInstallBrowser} from '../pwa/browser-lifecycle.ts'
import {finalizeActiveGateResponse} from '../staging/gate/response.ts'
import {decorateServerResponse} from '../staging/gate/server.mjs'
import {createServer, get} from 'node:http'

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'

test('manifest identity, theme parity and real decoded PNGs with opaque safe maskable artwork', async () => {
  const manifest = JSON.parse(source('public/manifest.webmanifest'))
  assert.deepEqual({...manifest, icons: undefined}, {id:'/', name:'המרחב הדיגיטלי', short_name:'המרחב הדיגיטלי', lang:'he', dir:'rtl', display:'standalone', start_url:'/', scope:'/', theme_color:'#090c1c', background_color:'#090c1c', icons:undefined})
  assert.match(source('app/tokens.css'), /--night:#090c1c;/)
  assert.equal(manifest.icons.length,4)
  for(const icon of [...manifest.icons,{src:'/apple-touch-icon.png',sizes:'180x180',type:'image/png'}]) {
    assert.equal(icon.type, 'image/png')
    const image=sharp(new URL('../public'+icon.src,import.meta.url).pathname)
    const metadata=await image.metadata()
    assert.equal(metadata.format,'png')
    assert.equal(`${metadata.width}x${metadata.height}`, icon.sizes)
    if(icon.purpose==='maskable') {
      const {data,info}=await image.removeAlpha().raw().toBuffer({resolveWithObject:true})
      assert.equal(metadata.hasAlpha,false)
      let colored=0
      for(let y=0;y<info.height;y++) for(let x=0;x<info.width;x++) {
        const i=(y*info.width+x)*info.channels
        if(data[i]===9 && data[i+1]===12 && data[i+2]===28) continue
        colored++
        assert.ok(Math.hypot(x+.5-info.width/2,y+.5-info.height/2)<=info.width*.4,'artwork inside safe circle')
      }
      assert.ok(colored>info.width,'nonempty wave artwork')
    }
  }
})

test('public metadata/provider present in both roots and excluded from Payload files', () => {
  assert.equal(pwaMetadata.other['apple-mobile-web-app-capable'], 'yes')
  assert.equal(pwaMetadata.appleWebApp.capable, true)
  for(const root of ['learner','landing']) {
    const layout=source(`app/(${root})/layout.tsx`)
    assert.match(layout, /pwaMetadata/);assert.match(layout, /pwaViewport/);assert.match(layout, /<InstallProvider>/)
  }
  const scan=path=>{for(const entry of readdirSync(new URL('../'+path,import.meta.url),{withFileTypes:true})) {
    if(entry.isDirectory())scan(path+'/'+entry.name)
    else if(/\.(tsx?|jsx?)$/.test(entry.name))assert.doesNotMatch(source(path+'/'+entry.name),/pwa\/|InstallProvider|InstallTrigger|manifest\.webmanifest|appleWebApp/)
  }}
  scan('app/(payload)')
  assert.equal(allowsPwa('/administer'),false)
  assert.equal(allowsPwa('/_staging-gate/login'),false)
  for(const path of ['/','/learn','/account','/login'])assert.equal(allowsPwa(path),true)
  assert.equal(isStandalone(false,true),true)
  assert.equal(isStandalone(true,false),true)
  assert.equal(isIosSafari(ios,'iPhone',5),true)
  assert.equal(isIosSafari(ios.replace('iPhone','Macintosh'),'MacIntel',5),true)
  for(const ua of [ios+' CriOS/1',ios+' FxiOS/1',ios+' FBAN/x',ios.replace('Version/18.0 ',''),'Safari/604.1'])assert.equal(isIosSafari(ua,'iPhone',5),false)
})

function browserFixture({ua='',display=false,navStandalone=false,path='/',registrationFailure=false}={}) {
  const win=new EventTarget(), doc=new EventTarget(), media=new EventTarget()
  media.matches=display
  win.matchMedia=()=>media;win.isSecureContext=true
  doc.visibilityState='visible'
  let registrations=0,updates=0
  const nav={userAgent:ua,platform:'iPhone',maxTouchPoints:5,standalone:navStandalone,serviceWorker:{register:async (url,options)=>{
    registrations++;assert.equal(url,'/sw.js');assert.deepEqual(options,{scope:'/',updateViaCache:'none'})
    if(registrationFailure)throw Error('fixture failure')
    return {update:async()=>{updates++}}
  }}}
  const saved = new Map(['window','document','navigator'].map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  for(const [key,value]of Object.entries({window:win,document:doc,navigator:nav}))Object.defineProperty(globalThis,key,{configurable:true,value})
  const states=[]
  const controller=watchInstallBrowser(state=>states.push(state),path)
  let prompts=0
  const prompt=(outcome='dismissed')=>{
    const event=new Event('beforeinstallprompt',{cancelable:true})
    event.prompt=async()=>{prompts++};event.userChoice=Promise.resolve({outcome})
    win.dispatchEvent(event);return event
  }
  return {win,doc,media,states,controller,prompt,get prompts(){return prompts},get registrations(){return registrations},get updates(){return updates},restore(){controller.dispose();for(const [key,descriptor]of saved){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key)}}}
}

test('deferred prompt is synchronous, single-use, dismissal quiet, fresh event restores, install hides',async()=>{
  const fixture=browserFixture()
  try {
    assert.equal(fixture.states.at(-1).kind,'hidden')
    const event=fixture.prompt();assert.equal(event.defaultPrevented,true)
    assert.equal(fixture.states.at(-1).kind,'prompt')
    const first=fixture.controller.install();assert.equal(fixture.prompts,1)
    await fixture.controller.install();await first
    assert.equal(fixture.prompts,1);assert.equal(fixture.states.at(-1).kind,'hidden')
    fixture.prompt('accepted');await fixture.controller.install()
    assert.equal(fixture.states.at(-1).kind,'hidden')
    fixture.prompt();assert.equal(fixture.states.at(-1).kind,'hidden')
    await Promise.resolve();assert.equal(fixture.registrations,1);assert.equal(fixture.updates,1)
    fixture.doc.dispatchEvent(new Event('visibilitychange'));assert.equal(fixture.updates,1)
    const count=fixture.states.length;fixture.controller.dispose();fixture.win.dispatchEvent(new Event('appinstalled'));fixture.prompt();assert.equal(fixture.states.length,count)
  }finally{fixture.restore()}
})

test('iOS availability, standalone changes, Admin exclusion and nonfatal registration failure',async()=>{
  for(const options of [{ua:ios},{display:true},{navStandalone:true},{path:'/admin'},{path:'/_staging-gate/login'},{registrationFailure:true}]) {
    const fixture=browserFixture(options)
    try {
      if(options.ua)assert.equal(fixture.states.at(-1).kind,'ios')
      if(options.path){assert.equal(fixture.states.length,0);assert.equal(fixture.registrations,0)}
      else {
        await Promise.resolve();await Promise.resolve()
        fixture.media.matches=true;fixture.media.dispatchEvent(new Event('change'))
        assert.equal(fixture.states.at(-1).kind,'hidden')
        fixture.prompt();assert.equal(fixture.states.at(-1).kind,'hidden')
      }
    }finally{fixture.restore()}
  }
})

test('worker executes skipWaiting/claim and deletes obsolete owned caches only; never intercepts or stores',async()=>{
  const listeners=new Map(),deleted=[];let skipped=0,claimed=0
  const code=source('public/sw.js')
  const caches={keys:async()=>['tds-pwa-v0','tds-pwa-v1','another-app','auth-fixture'],delete:async key=>deleted.push(key)}
  vm.runInNewContext(code,{self:{addEventListener:(name,fn)=>listeners.set(name,fn),skipWaiting:async()=>{skipped++},clients:{claim:async()=>{claimed++}}},caches})
  assert.deepEqual([...listeners.keys()],['install','activate'])
  for(const name of ['install','activate']){let work;listeners.get(name)({waitUntil:value=>{work=value}});await work}
  assert.equal(skipped,1);assert.equal(claimed,1);assert.deepEqual(deleted,['tds-pwa-v0'])
  assert.doesNotMatch(code,/caches\.open|\.put\(|indexedDB|localStorage|importScripts|respondWith/)
})

test('gate worker exception is exact authenticated successful JavaScript only',async()=>{
  for(const context of [undefined,{pathname:'/sw.js',authenticated:false},{pathname:'/sw.js',authenticated:true},{pathname:'/sw.js/extra',authenticated:true}])for(const status of [200,401,503])for(const mime of ['application/javascript; charset=utf-8','text/html']) {
    const response=finalizeActiveGateResponse(new Response('',{status,headers:{'Content-Type':mime,'Vary':'RSC','Content-Security-Policy':"default-src 'none'"}}),context)
    const worker=context?.pathname==='/sw.js'&&context.authenticated&&status===200&&mime.startsWith('application/javascript')
    assert.equal(response.headers.get('Cache-Control'),worker?'no-cache, no-store, must-revalidate':'private, no-store, max-age=0')
    assert.equal(response.headers.get('CDN-Cache-Control'),'no-store');assert.equal(response.headers.get('Surrogate-Control'),'no-store')
    assert.equal(response.headers.get('Content-Security-Policy'),"default-src 'none'")
    assert.match(response.headers.get('Vary'),/RSC, Cookie/)
  }
})

test('outer server final wire headers retain trusted worker exception and all gate controls',async()=>{
  const server=createServer((req,res)=>{
    const [path]=req.url.split('?')
    const context={pathname:path,authenticated:req.headers['x-fixture-auth']==='1'}
    decorateServerResponse(res,context)
    const mime=req.headers['x-fixture-mime']||'application/javascript'
    res.setHeader('Vary','RSC')
    res.writeHead(Number(req.headers['x-fixture-status']||200),{'Content-Type':mime,'Cache-Control':'public, max-age=31536000, immutable'})
    res.end('fixture')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  try {
    for(const [path,headers,worker]of [['/sw.js',{},false],['/sw.js',{'x-fixture-auth':'1'},true],['/sw.js?build=2',{'x-fixture-auth':'1'},true],['/sw.js',{'x-fixture-auth':'1','x-fixture-status':'401'},false],['/sw.js',{'x-fixture-auth':'1','x-fixture-mime':'text/html'},false],['/manifest.webmanifest',{'x-fixture-auth':'1'},false]]) {
      const response=await new Promise((resolve,reject)=>get({host:'127.0.0.1',port:server.address().port,path,headers},res=>{res.resume();res.on('end',()=>resolve(res))}).on('error',reject))
      assert.equal(response.headers['cache-control'],worker?'no-cache, no-store, must-revalidate':'private, no-store, max-age=0')
      assert.equal(response.headers['x-robots-tag'],'noindex, nofollow');assert.equal(response.headers['cdn-cache-control'],'no-store');assert.equal(response.headers['surrogate-control'],'no-store');assert.match(response.headers.vary,/RSC, Cookie/)
    }
  }finally{await new Promise(resolve=>server.close(resolve))}
})
