'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
const {parseCssRgb,compositeRgb,relativeLuminance}=require('./visual-baseline.cjs')
const contrast=(a,b)=>{const values=[relativeLuminance(a),relativeLuminance(b)].sort((x,y)=>x-y);return (values[1]+0.05)/(values[0]+0.05)}

// Runs the actual React/MUI player, Payload RichText and shared navigation, with
// only Next routing and the third-party provider replaced by inert local stubs.
test('lesson geometry, scoped links and mixed RTL navigation in both themes', {timeout:120000}, async()=>{
  const root=path.resolve(__dirname,'../..')
  const built=await require('esbuild').build({absWorkingDir:root,entryPoints:['tests/lesson-ux-fixture.tsx'],bundle:true,write:false,outdir:'fixture-output',platform:'browser',jsx:'automatic',alias:{'next/navigation':path.join(root,'tests/lesson-ux-router.mjs'),'next/link':path.join(root,'tests/lesson-ux-router.mjs')},define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent'})
  const tokens=fs.readFileSync(path.join(root,'app/tokens.css'),'utf8')
  const server=http.createServer((req,res)=>{
    const assets=new Map([
      ...['journey-serif','journey-serif-latin','journey-sans','journey-sans-latin'].map(name=>[`/courses/masa-banishima/fonts/${name}.woff2`,'font/woff2']),
      ['/courses/masa-banishima/mark.svg','image/svg+xml'],
    ])
    if(assets.has(req.url)){res.setHeader('content-type',assets.get(req.url));return res.end(fs.readFileSync(path.join(root,'public',req.url)))}
    if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(built.outputFiles[0].contents)}
    if(req.url.startsWith('/admin/api/survey-placement-list')){res.setHeader('content-type','application/json');return res.end('[]')}
    if(req.method!=='GET'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({status:'viewed',summary:{completedLessonIds:[],total:31,completed:0,percent:0,complete:false,resumeLessonId:51}}))}
    res.setHeader('content-type','text/html');res.end('<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><style>'+tokens+'\n'+built.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n')+'</style><div id="root"></div><script src="/fixture.js"></script></html>')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${server.address().port}`
  const browser=await require('playwright').chromium.launch({...require('./browser-launch.cjs').chromiumLaunchOptions(),...(process.env.QA_CHROMIUM_PATH?{executablePath:process.env.QA_CHROMIUM_PATH}:{})}).catch(async error=>{await new Promise(r=>server.close(r));throw error})
  const measurements=[]
  try{
    for(const width of[390,1280,320,768])for(const theme of['light','dark']){
      const page=await browser.newPage({viewport:{width,height:width<900?844:900},colorScheme:theme,reducedMotion:'reduce'})
      try{
        await page.addInitScript(mode=>{localStorage.setItem('tdspace-preview-theme',mode);window.YT={PlayerState:{PLAYING:1,PAUSED:2,ENDED:0},Player:class{constructor(target,options){const iframe=document.createElement('iframe');iframe.title='Local provider';iframe.src='/provider';target.replaceWith(iframe);this.iframe=iframe;window.__provider={end:()=>options.events.onStateChange({data:0}),error:()=>options.events.onError({data:100})};queueMicrotask(()=>options.events.onReady())}getIframe(){return this.iframe}getDuration(){return 600}getCurrentTime(){return 0}getPlayerState(){return 2}seekTo(){}playVideo(){}pauseVideo(){}destroy(){this.iframe.remove()}}}},theme)
        await page.route('**/*',route=>{
          const url=new URL(route.request().url())
          if(url.hostname==='www.youtube-nocookie.com')return route.fulfill({contentType:'text/html',body:'<html></html>'})
          if(url.origin!==base)return route.abort()
          if(url.pathname==='/provider')return route.fulfill({contentType:'text/html',body:'<html></html>'})
          return route.continue()
        })
        await page.goto(base+'/learn/4?lesson=51',{waitUntil:'networkidle'})
        const heading=page.locator('section[aria-labelledby$="-playing"] h2')
        await page.getByRole('button',{name:'לצפייה בשיעור',exact:true}).waitFor()
        await page.evaluate(()=>document.fonts.ready)
        assert.equal(await page.evaluate(()=>document.fonts.check('500 20px JourneySerif','הבהרה')&&document.fonts.check('400 17px JourneySans','תוכן')),true,'local Hebrew fonts must load')
        await page.waitForFunction(mode=>document.documentElement.hasAttribute('data-'+mode),theme)
        const inspect=async(state,withBody=true)=>{
          const value=await page.evaluate(()=>{
            const section=document.querySelector('section[aria-labelledby$="-playing"]'),media=section&&[...section.children].find(el=>getComputedStyle(el).aspectRatio==='16 / 9'),article=section?.querySelector('[data-lesson-body]'),first=article?.querySelector('.payload-richtext > :first-child'),nav=document.querySelector('[data-lesson-navigation]')
            const rect=el=>{const r=el?.getBoundingClientRect();return r?{top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null}
            const anchors=[...document.querySelectorAll('a[href]')].filter(a=>{const host=new URL(a.href,location.href).hostname.toLowerCase().replace(/\.$/,'');return ['youtube.com','youtu.be','youtube-nocookie.com'].some(domain=>host===domain||host.endsWith('.'+domain))})
            return{media:rect(media),first:rect(first),article:rect(article),nav:rect(nav),section:rect(section),sidebar:rect(document.querySelector('section[aria-labelledby$="-lessons-desktop"]')),outbound:anchors.length,playerOutbound:anchors.filter(a=>!a.closest('[data-lesson-body]')).length,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1,dir:document.documentElement.dir}
          })
          assert.equal(value.outbound,withBody?1:0);assert.equal(value.playerOutbound,0);assert.equal(value.overflow,false);assert.equal(value.dir,'rtl')
          if(value.media){assert.ok(Math.abs(value.media.height-value.media.width*9/16)<=1,JSON.stringify(value));assert.equal(!!value.article,withBody);if(withBody)assert.ok(Math.abs(value.first.top-value.media.bottom-16)<=1,JSON.stringify(value));if(withBody)assert.ok(value.nav.top>=value.article.bottom,'navigation follows the content independently of outline height')}
          measurements.push({width,theme,state,...value})
        }
        await inspect('inactive')
        assert.equal(await page.getByText('YouTube prose',{exact:true}).count(),1)
        assert.equal(await page.getByText('Keep this prose',{exact:true}).count(),1)
        assert.equal(await page.getByRole('link',{name:'Allowed resource'}).getAttribute('href'),'https://youtube.com.example.org/resource')
        const nav=page.locator('[data-lesson-navigation]')
        if(width===390&&theme==='light'){
          const popupPromise=page.context().waitForEvent('page')
          await nav.getByRole('link',{name:'השיעור הבא',exact:true}).click({modifiers:['Control']})
          const popup=await popupPromise;await popup.waitForURL('**/learn/4/7');await popup.close()
          assert.equal(new URL(page.url()).searchParams.get('lesson'),'51','modified-click preserves source selection')
        }
        assert.equal(await nav.getByRole('button',{name:'השיעור הקודם',exact:true}).isDisabled(),true)
        assert.equal(await nav.getByRole('link',{name:'השיעור הבא',exact:true}).getAttribute('href'),'/learn/4/7')
        assert.equal(await nav.getByRole('link',{name:'חזרה לעמוד הקורס',exact:true}).getAttribute('href'),'/learn/4')
        const colors=await nav.locator('a').evaluateAll(nodes=>nodes.map(el=>{
          const backgrounds=[];for(let ancestor=el;ancestor;ancestor=ancestor.parentElement)backgrounds.push(getComputedStyle(ancestor).backgroundColor)
          return {foreground:getComputedStyle(el).color,backgrounds}
        }))
        for(const sample of colors){let background={r:255,g:255,b:255,a:1};for(const color of sample.backgrounds.reverse())background=compositeRgb(parseCssRgb(color),background);const ratio=contrast(compositeRgb(parseCssRgb(sample.foreground),background),background);assert.ok(ratio>=4.5,`navigation text contrast ${ratio}`)}
        const firstLink=nav.getByRole('link',{name:'השיעור הבא',exact:true});await firstLink.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab')
        const focus=await firstLink.evaluate(el=>({visible:el.matches(':focus-visible'),width:parseFloat(getComputedStyle(el).outlineWidth),style:getComputedStyle(el).outlineStyle}))
        assert.equal(focus.visible,true);assert.ok(focus.width>=3&&focus.style!=='none')
        const boxes=await nav.locator('a,button').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}))
        assert.ok(boxes.every(box=>box.w>=44&&box.h>=44))
        if(width===390){assert.ok(boxes[0].y<boxes[1].y&&boxes[1].y<boxes[2].y);assert.ok(boxes.every(box=>Math.abs(box.w-boxes[0].w)<=1))}
        if(width===1280)assert.ok(boxes[0].x>boxes[1].x&&boxes[1].x>boxes[2].x)
        if(width<900){await page.getByRole('button',{name:'שיעורים',exact:true}).click();const drawer=page.getByRole('dialog');await drawer.waitFor();assert.equal(await drawer.locator('a[href="/learn/4/7"]').count(),1);await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'});assert.equal(await page.getByRole('button',{name:'שיעורים',exact:true}).evaluate(el=>el===document.activeElement),true)}
        if(process.env.LESSON_UX_SHOTS&&[390,1280].includes(width)){fs.mkdirSync(process.env.LESSON_UX_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.LESSON_UX_SHOTS,`${width}-${theme}-inactive.png`),fullPage:true})}
        await page.getByRole('button',{name:'לצפייה בשיעור',exact:true}).click();await page.locator('iframe[title^="נגן וידאו:"]').waitFor();await inspect('active')
        await page.evaluate(()=>window.__provider.end());await page.getByRole('button',{name:'ביטול',exact:true}).waitFor()
        await page.getByRole('link',{name:'חזרה לעמוד הקורס',exact:true}).click();await page.waitForURL('**/learn/4')
        assert.equal(await page.getByRole('button',{name:'ביטול',exact:true}).count(),0,'course return cancels auto-next')
        await page.waitForFunction(()=>document.activeElement?.id==='course-heading-4')
        await page.goBack();await page.waitForURL('**?lesson=51')
        await page.evaluate(()=>window.__provider.error());await page.locator('iframe[src*="youtube-nocookie.com/embed/"]').waitFor();await inspect('fallback')
        await nav.getByRole('link',{name:'השיעור הבא',exact:true}).click();await page.waitForURL('**/learn/4/7');await page.locator('[data-lesson-body]').waitFor();await inspect('written')
        assert.equal(await page.getByRole('link',{name:'השיעור הקודם',exact:true}).getAttribute('href'),'/learn/4?lesson=51')
        assert.equal(await page.getByRole('link',{name:'השיעור הבא',exact:true}).getAttribute('href'),'/learn/4?lesson=83')
        await page.getByRole('link',{name:'השיעור הבא',exact:true}).click();await page.waitForURL('**?lesson=83');await heading.waitFor();await inspect('empty',false)
        await page.getByRole('link',{name:'השיעור הבא',exact:true}).click();await page.waitForURL('**?lesson=102');await heading.waitFor();await inspect('video-to-video')
        await page.waitForFunction(()=>document.activeElement?.textContent==='שיעור 3')
        await page.goBack();await page.waitForURL('**?lesson=83');await page.waitForFunction(()=>document.activeElement?.textContent==='שיעור 2')
        await page.goForward();await page.waitForURL('**?lesson=102');await page.waitForFunction(()=>document.activeElement?.textContent==='שיעור 3')
        await page.getByRole('link',{name:'חזרה לעמוד הקורס',exact:true}).click();await page.waitForURL('**/learn/4');await page.waitForFunction(()=>document.activeElement?.id==='course-heading-4')
        await page.goto(base+'/learn/4?lesson=129',{waitUntil:'networkidle'});await heading.waitFor();assert.equal(await page.getByRole('button',{name:'השיעור הבא',exact:true}).isDisabled(),true);await inspect('last')
        await page.goto(base+'/learn/4?lesson=51&single=1',{waitUntil:'networkidle'});await heading.waitFor()
        assert.equal(await page.locator('[data-lesson-navigation] button:disabled').count(),2)
        assert.equal(await page.locator('[data-lesson-navigation] a').count(),1)
        await page.evaluate(()=>{delete window.YT})
        await page.getByRole('button',{name:'לצפייה בשיעור',exact:true}).click()
        await page.locator('iframe[src*="youtube-nocookie.com/embed/"]').waitFor()
        // The API request is blocked by the local guard: failed loading must not resize media or hide text.
        const failed=await page.locator('section[aria-labelledby$="-playing"]').evaluate(section=>{
          const media=[...section.children].find(el=>getComputedStyle(el).aspectRatio==='16 / 9'),r=media.getBoundingClientRect()
          return {width:r.width,height:r.height,body:!!section.querySelector('[data-lesson-body]'),links:[...section.querySelectorAll('a[href]')].some(a=>new URL(a.href).hostname==='www.youtube.com')}
        })
        assert.ok(Math.abs(failed.height-failed.width*9/16)<=1);assert.equal(failed.body,true);assert.equal(failed.links,false)
        for(const count of[1,2]){
          await page.goto(base+'/learn/4?written-only=1'+(count===1?'&one-written=1':''),{waitUntil:'networkidle'})
          assert.equal(await page.locator('ol a').count(),count,'released written units remain available without playable video')
          assert.equal(await page.locator('ol a').first().getAttribute('href'),'/learn/4/7')
          await page.locator('ol a').first().click();await page.waitForURL('**/learn/4/7');await page.locator('[data-lesson-body]').waitFor()
          await page.getByRole('link',{name:'חזרה לעמוד הקורס',exact:true}).click();await page.waitForURL('**/learn/4')
        }
        if([390,1280].includes(width)){
          await page.goto(base+'/learn/4?lesson=51&sticky=1',{waitUntil:'networkidle'})
          await page.evaluate(()=>document.fonts.ready)
          const sidebar=page.locator('section[aria-labelledby$="-lessons-desktop"]')
          const header=page.locator('[data-site-header]')
          assert.equal(await page.locator('body').innerText().then(text=>/PLACEHOLDER/i.test(text)),false)
          assert.equal(await page.getByText('הבהרה חשובה',{exact:true}).count(),1)
          const geometry=()=>page.evaluate(()=>{
            const side=document.querySelector('section[aria-labelledby$="-lessons-desktop"]'),header=document.querySelector('[data-site-header]'),article=document.querySelector('[data-lesson-body]')
            const rect=el=>{const r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height}}
            return {side:rect(side),header:rect(header),article:rect(article),scroll:scrollY,sideScroll:side.scrollTop,sideHeight:side.scrollHeight,overflow:document.documentElement.scrollWidth>innerWidth+1,position:getComputedStyle(side).position,dir:document.documentElement.dir}
          })
          const before=await geometry()
          await page.evaluate(()=>{const pane=document.querySelector('[data-lesson-pane]');if(innerWidth>=1024)pane.scrollTop=1200;else window.scrollTo(0,1200)})
          const after=await geometry()
          assert.equal(after.overflow,false);assert.equal(after.dir,'rtl')
          assert.ok(Math.abs(after.header.top)<=1,'shared header stays pinned')
          assert.ok(after.article.top<before.article.top-900,'lesson column scrolls')
          if(width===1280){
            assert.equal(after.scroll,0)
            assert.ok(after.side.top>=after.header.bottom&&after.side.bottom<=900,'outline remains in viewport')
            assert.ok(after.side.left>=after.article.right,'outline stays to the right in RTL')
            assert.ok(after.sideHeight>after.side.height,'tall outline has its own scrollport')
            await sidebar.hover();await page.mouse.wheel(0,600)
            await page.waitForFunction(()=>document.querySelector('section[aria-labelledby$="-lessons-desktop"]').scrollTop>0)
            const scrolled=await geometry()
            assert.equal(scrolled.scroll,after.scroll,'outline scroll does not move lesson content')
            const outlineControls=sidebar.locator('a,button')
            assert.equal(await outlineControls.count(),31,'include video buttons as well as written links')
            await outlineControls.last().focus()
            const finalControl=await outlineControls.last().boundingBox()
            assert.ok(finalControl.y>=scrolled.side.top&&finalControl.y+finalControl.height<=scrolled.side.bottom+1,'last outline lesson is keyboard reachable')
          }else{
            assert.equal(await sidebar.isVisible(),false)
            const trigger=page.getByRole('button',{name:'שיעורים',exact:true});await trigger.scrollIntoViewIfNeeded();await trigger.click()
            await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape')
            await page.getByRole('dialog').waitFor({state:'hidden'})
          }
          if(process.env.LESSON_UX_SHOTS){
            await page.screenshot({path:path.join(process.env.LESSON_UX_SHOTS,`${width}-${theme}-sticky-scrolled.png`)})
            await page.evaluate(()=>{window.scrollTo(0,0);document.querySelector('[data-lesson-pane]')?.scrollTo(0,0)})
            await page.screenshot({path:path.join(process.env.LESSON_UX_SHOTS,`${width}-${theme}-sticky-top.png`)})
          }
          measurements.push({width,theme,state:'sticky-scroll',before,after})
          assert.equal(await header.isVisible(),true)
        }
        await page.goto(base+'/learn/4?empty=1',{waitUntil:'networkidle'})
        assert.equal(await page.getByRole('alert').count(),1);assert.equal(await page.locator('ol a').count(),0)
      }finally{await page.close()}
    }
    if(process.env.LESSON_UX_SHOTS)fs.writeFileSync(path.join(process.env.LESSON_UX_SHOTS,'measurements.json'),JSON.stringify(measurements,null,2))
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})
