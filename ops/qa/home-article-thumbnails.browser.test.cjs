'use strict'
// Real public projection, renderer and client image component; synthetic read-only CMS.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {createHomeRenderer, browserClient} = require('../../tests/home-digital-space-render.cjs')

test('full article cards with topic fallback, HTTP/decode/hydration errors and valid replacement recovery', {timeout: 120000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const renderer = await createHomeRenderer(), client = await browserClient()
  const cases = {absent: null, blank: {mimeType:'image/png',url:'   '}, unresolved: 12,
    attachment: {mimeType:'application/pdf',url:'/attachment.pdf'},
    before404: {mimeType:'image/png',url:'/404.png'}, before500: {mimeType:'image/png',url:'/500.png'},
    after404: {mimeType:'image/png',url:'/404.png'}, after500: {mimeType:'image/png',url:'/500.png'},
    decode: {mimeType:'image/png',url:'/decode.png'}, rejected: {mimeType:'image/png',url:'/rejected.png'},
    valid: {mimeType:'image/svg+xml',url:'/courses/masa-banishima/mark.svg'}}
  const pages = {}
  for (const [name, articleHero] of Object.entries(cases)) pages[name] = await renderer.render({articleHero,articleCount:3})
  const css = ['app/tokens.css','site/article-image.css','site/site.css','site/home-canonical.css','site/brand-footer.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server = http.createServer((req,res)=>{
    const url = new URL(req.url,'http://127.0.0.1')
    if(req.method!=='GET'){res.writeHead(405).end();return}
    if(url.pathname==='/client.js'){res.setHeader('Content-Type','text/javascript');res.end(client);return}
    if(url.pathname==='/404.png'||url.pathname==='/500.png'){res.writeHead(url.pathname==='/404.png'?404:500).end();return}
    if(url.pathname==='/decode.png'){res.setHeader('Content-Type','image/png');res.end('not an image');return}
    if(url.pathname==='/'){
      const name=url.searchParams.get('case') || 'absent', page=pages[name]
      if(!page){res.writeHead(404).end();return}
      const data=JSON.stringify({main:page.main,signedIn:false}).replaceAll('<','\\u003c')
      res.setHeader('Content-Type','text/html; charset=utf-8')
      // Explicitly defer hydration in the before cases; images load before ref/onError attach.
      const script=name.startsWith('before')?'<script>setTimeout(()=>{const s=document.createElement("script");s.src="/client.js";document.body.append(s)},150)</script>':'<script src="/client.js"></script>'
      res.end('<!doctype html><html lang="he" dir="rtl"><style>'+css+'</style><body><div id="app">'+page.html+'</div><script type="application/json" id="home-props">'+data+'</script>'+script+'</body></html>');return
    }
    const file=path.resolve(root,'public','.'+decodeURIComponent(url.pathname))
    if(!file.startsWith(path.join(root,'public')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return}
    res.setHeader('Content-Type',file.endsWith('.svg')?'image/svg+xml':file.endsWith('.woff2')?'font/woff2':'image/jpeg')
    res.end(fs.readFileSync(file))
  })
  let browser
  const results=[]
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    const base='http://127.0.0.1:'+server.address().port
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    for (const width of [390,1280]) for (const theme of ['light','dark']) for (const name of Object.keys(cases)) {
      const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
      try {
        await context.addInitScript(mode=>{localStorage.setItem('tdspace-preview-theme',mode);document.cookie='tdspace-theme='+mode+'; path=/'},theme)
        const page=await context.newPage(), requests=[],failed=[],errors=[]
        page.on('request',req=>{if(req.resourceType()==='image')requests.push(new URL(req.url()).pathname)})
        page.on('response',response=>{if(response.status()>=400)failed.push({path:new URL(response.url()).pathname,status:response.status()})})
        page.on('pageerror',error=>errors.push(error.message))
        // Force early completion for before-hydration checks; delay after cases until React attaches.
        await page.route('**/*',async route=>{
          const req=route.request(), url=new URL(req.url())
          if(req.method()!=='GET'||url.origin!==base && !['images.unsplash.com','images.pexels.com'].includes(url.hostname)){await route.abort();return}
          if(req.resourceType()==='image' && /\/(404|500|decode|rejected)\.png$/.test(url.pathname)){
            if(name.startsWith('after')||name==='rejected')await page.waitForSelector('html[data-hydrated=true]')
            if(name==='rejected'){await route.abort();return}
          }
          if(url.hostname==='images.unsplash.com' || url.hostname==='images.pexels.com'){await route.fulfill({status:200,contentType:'image/svg+xml',body:fs.readFileSync(path.join(root,'public/courses/masa-banishima/mark.svg'))});return}
          await route.continue()
        })
        const topicFallback=['absent','blank','unresolved','attachment'].includes(name)
        await page.goto(base+'/?case='+name,{waitUntil:'domcontentloaded'})
        // The client replaces the server shell before attaching image roots.
        // Wait for that replacement before Playwright resolves a scroll target.
        await page.waitForSelector('html[data-hydrated=true]')
        await page.locator('#latest-articles').scrollIntoViewIfNeeded()
        await page.evaluate(async()=>{await document.fonts.ready;for(const img of document.images)img.loading='eager';await Promise.allSettled([...document.images].map(img=>img.decode()))})
        const images=page.locator('#latest-articles .article-image')
        await page.waitForFunction(valid=>[...document.querySelectorAll('#latest-articles .article-image')].every(node=>valid?node.querySelector('img')?.naturalWidth>0:node.dataset.imageState==='error'),name==='valid'||topicFallback)
        assert.equal(await images.count(),3)
        const surface=await images.first().evaluate(node=>{
          const frame=node.parentElement,b=node.getBoundingClientRect(),outer=frame.getBoundingClientRect(),style=getComputedStyle(node)
          return {width:b.width,height:b.height,outerWidth:outer.width,outerHeight:outer.height,
            bg:style.backgroundColor,outerBg:getComputedStyle(frame).backgroundColor,border:style.borderTopWidth,
            img:!!node.querySelector('img'),svg:node.querySelector('svg')?.getAttribute('aria-hidden')}
        })
        assert.equal(surface.width,96);assert.equal(surface.height,72);assert.equal(surface.outerWidth,96);assert.equal(surface.outerHeight,72)
        assert.equal(surface.bg,surface.outerBg);assert.equal(surface.border,'1px')
        if(theme==='dark'){assert.notEqual(surface.bg,'rgb(255, 255, 255)');assert.ok(Number(surface.bg.match(/\d+/)[0])<100,'dark shell surface')}
        if(name==='valid'||topicFallback){
          assert.equal(surface.img,true)
          assert.equal(await images.first().locator('img').evaluate(node=>getComputedStyle(node).objectFit),'cover')
        }else{
          assert.equal(surface.img,false);assert.equal(surface.svg,'true')
          assert.equal(await images.first().textContent(),'')
        }
        if(topicFallback){
          assert.ok(requests.some(p=>p.includes('photo-1505142468610')),'approved topic image requested '+name)
          assert.equal(requests.includes('/attachment.pdf'),false,'attachment is never used as an image')
        }
        assert.equal(await page.locator('#latest-articles .site-article-card h3').count(),3)
        assert.deepEqual(await page.locator('#latest-articles .site-article-card p').allInnerTexts(),Array(3).fill(require('../../tests/home-about-expected.cjs')(root).explore.entries[1].title))
        if(name.includes('404')||name.includes('500'))assert.ok(failed.some(item=>item.status===(name.includes('404')?404:500)))
        assert.deepEqual(errors,[],'no React/page errors '+name)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        if(process.env.HOME_THUMB_SHOTS && (name==='absent'||name==='before500'||name==='valid')){
          fs.mkdirSync(process.env.HOME_THUMB_SHOTS,{recursive:true})
          await page.locator('#latest-articles').screenshot({path:path.join(process.env.HOME_THUMB_SHOTS,`thumbnail-${name}-${width}-${theme}.png`)})
        }
        assert.equal(await page.locator('#latest-articles .site-card-content > a[href^="/articles/"]').count(),3)
        if(name!=='valid'){
          const before=await images.first().boundingBox()
          await page.evaluate(()=>globalThis.__replaceHomeCover('/courses/masa-banishima/mark.svg'))
          await page.waitForFunction(()=>document.querySelector('#latest-articles .article-image img')?.naturalWidth>0)
          assert.equal(await images.first().getAttribute('data-image-state'),'ready')
          assert.equal(await images.first().locator('svg').count(),0)
          assert.deepEqual(await images.first().boundingBox(),before,'source replacement reserves identical bounds')
        }
        results.push({name,width,theme,surface,failed,replacementRecovered:true})
      } finally {await context.close()}
    }
    if(process.env.HOME_THUMB_SHOTS)fs.writeFileSync(path.join(process.env.HOME_THUMB_SHOTS,'thumbnail-cases.json'),JSON.stringify(results,null,2))
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
