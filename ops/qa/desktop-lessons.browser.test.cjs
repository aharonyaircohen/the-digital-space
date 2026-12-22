'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')
// Runs the actual React/MUI player, Payload RichText and shared navigation, with
// only Next routing and the third-party provider replaced by inert local stubs.
test('desktop independent lesson workspace and unchanged mobile baseline', {timeout:120000}, async()=>{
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
    for(const width of [1280,1024,1023,390])for(const theme of ['light','dark']){
      const page=await browser.newPage({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce'})
      try{
        await page.addInitScript(mode=>{localStorage.setItem('tdspace-preview-theme',mode);window.YT={PlayerState:{PLAYING:1,PAUSED:2,ENDED:0},Player:class{constructor(target,options){const iframe=document.createElement('iframe');iframe.title='Local provider';iframe.src='/provider';target.replaceWith(iframe);this.iframe=iframe;window.__provider={end:()=>options.events.onStateChange({data:0}),error:()=>options.events.onError({data:100})};queueMicrotask(()=>options.events.onReady())}getIframe(){return this.iframe}getDuration(){return 600}getCurrentTime(){return 0}getPlayerState(){return 2}seekTo(){}playVideo(){}pauseVideo(){}destroy(){this.iframe.remove()}}}},theme)
        await page.route('**/*',route=>{
          const url=new URL(route.request().url())
          if(url.hostname==='www.youtube-nocookie.com')return route.fulfill({contentType:'text/html',body:'<html></html>'})
          if(url.origin!==base)return route.abort()
          if(url.pathname==='/provider')return route.fulfill({contentType:'text/html',body:'<html></html>'})
          return route.continue()
        })

        await page.goto(base+'/learn/4?lesson=51&sticky=1',{waitUntil:'networkidle'})
        await page.getByRole('button',{name:'לצפייה בשיעור',exact:true}).waitFor()
        await page.evaluate(()=>document.fonts.ready)
        await page.waitForFunction(mode=>document.documentElement.hasAttribute('data-'+mode),theme)
        const pane=page.locator('[data-lesson-pane]'),sidebar=page.locator('[data-lesson-sidebar]')
        const geometry=()=>page.evaluate(()=>{
          const rect=selector=>{const el=document.querySelector(selector),r=el.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height,scroll:el.scrollTop,scrollHeight:el.scrollHeight}}
          return {header:rect('[data-site-header]'),breadcrumb:rect('[data-site-breadcrumbs]'),title:rect('h1'),sidebar:rect('[data-lesson-sidebar]'),pane:rect('[data-lesson-pane]'),footer:rect('[data-site-footer]'),window:scrollY,documentHeight:document.documentElement.scrollHeight,overflow:document.documentElement.scrollWidth>innerWidth+1}
        })
        const shot=async name=>{if(process.env.LESSON_UX_SHOTS){fs.mkdirSync(process.env.LESSON_UX_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.LESSON_UX_SHOTS,name)})}}
        const before=await geometry()
        assert.equal(before.overflow,false)
        if(width>=1024){
          assert.equal(before.window,0);assert.ok(before.documentHeight<=900)
          if(width===1280)await shot(`learn-1280-${theme}-top.png`)
          await pane.hover();await page.mouse.wheel(0,1200)
          await page.waitForFunction(()=>document.querySelector('[data-lesson-pane]').scrollTop>0)
          const after=await geometry()
          assert.equal(after.window,0)
          for(const key of ['header','breadcrumb','title','sidebar','footer'])for(const axis of ['top','bottom','left','right'])assert.ok(Math.abs(before[key][axis]-after[key][axis])<1,`${width} ${key}.${axis} anchored`)
          assert.ok(after.pane.scroll>0)
          if(width===1280)await shot(`learn-1280-${theme}-scrolled.png`)
          await sidebar.hover();await page.mouse.wheel(0,600)
          await page.waitForFunction(()=>document.querySelector('[data-lesson-sidebar]').scrollTop>0)
          const sideAfter=await geometry();assert.equal(sideAfter.pane.scroll,after.pane.scroll);assert.equal(sideAfter.window,0)
          const last=sidebar.locator('a,button').last();await last.focus()
          const bounds=await last.boundingBox();assert.ok(bounds.y>=sideAfter.sidebar.top&&bounds.y+bounds.height<=sideAfter.sidebar.bottom+1)
          const lastNav=pane.locator('[data-lesson-navigation] a').last();await lastNav.focus();await page.keyboard.press('Shift+Tab');await page.keyboard.press('Tab')
          assert.equal(await lastNav.evaluate(el=>el===document.activeElement),true)
          const navBox=await lastNav.boundingBox(),paneBox=await pane.boundingBox()
          assert.ok(navBox.y>=paneBox.y&&navBox.y+navBox.height<=paneBox.y+paneBox.height+1,'bottom navigation visible after keyboard focus')
          assert.equal(await page.evaluate(()=>scrollY),0)
          measurements.push({width,theme,before,after,sideAfter,navBox})
        }else{
          await page.mouse.move(width/2,600);await page.mouse.wheel(0,1100)
          await page.waitForFunction(()=>scrollY>0)
          assert.equal(await pane.evaluate(el=>el.scrollTop),0,'natural document scroll below 1024')
          measurements.push({width,theme,state:'natural-document-scroll',windowScroll:await page.evaluate(()=>scrollY)})
          if(width===390){
            await page.evaluate(()=>window.scrollTo(0,0));await shot(`learn-390-${theme}.png`)
            await page.getByRole('button',{name:'שיעורים',exact:true}).click()
            const drawer=page.getByRole('dialog');await drawer.waitFor();await page.waitForTimeout(300)
            const bounds=await drawer.boundingBox()
            // Report baseline mobile bounds without changing the existing drawer.
            measurements.push({width,theme,drawer:bounds,drawerWithinViewport:bounds.x>=0&&bounds.x+bounds.width<=390})
            await shot(`learn-390-drawer-${theme}.png`)
            assert.ok(bounds.x>=0&&bounds.x+bounds.width<=390,'existing RTL drawer fits mobile viewport')
            await page.keyboard.press('Escape')
          }
        }
        if(width>=1024){
          await page.goto(base+'/learn/4?lesson=51&sticky=1&extras=1&continue=1',{waitUntil:'networkidle'})
          await page.locator('[data-continue-lesson]').waitFor()
          const optional=await geometry()
          assert.equal(optional.window,0);assert.ok(optional.documentHeight<=900)
          assert.ok(optional.pane.height>100,'variable title, optional tools and continue row leave usable lesson pane: '+JSON.stringify(optional))
          const tool=page.locator('[data-extra-control="11"]');await tool.focus()
          const toolBox=await tool.boundingBox(),extrasBox=await page.locator('[data-course-extras]').boundingBox()
          assert.ok(toolBox.y>=extrasBox.y&&toolBox.y+toolBox.height<=extrasBox.y+extrasBox.height+1,'last optional tool is reachable')
          await pane.hover();await page.mouse.wheel(0,600)
          await page.waitForFunction(()=>document.querySelector('[data-lesson-pane]').scrollTop>0)
          assert.equal(await page.evaluate(()=>scrollY),0)
          measurements.push({width,theme,state:'optional-tools-and-continue',geometry:optional})
        }
        for(const state of ['empty=1','written-only=1']){
          await page.goto(base+'/learn/4?'+state,{waitUntil:'networkidle'})
          assert.equal(await page.locator('[data-lesson-player]').count(),0)
          assert.notEqual(await page.locator('[data-site-chrome]').evaluate(el=>getComputedStyle(el).overflow),'hidden')
        }
      }finally{await page.close()}
    }
    if(process.env.LESSON_UX_SHOTS)fs.writeFileSync(path.join(process.env.LESSON_UX_SHOTS,'desktop-measurements.json'),JSON.stringify(measurements,null,2))
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})
