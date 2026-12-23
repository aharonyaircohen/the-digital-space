'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const http=require('node:http')
const fs=require('node:fs')
const path=require('node:path')

test('Issue18: top lessons discovery, modal keyboard lifecycle and desktop integrity', {timeout:120000},async()=>{
  const root=path.resolve(__dirname,'../..')
  const built=await require('esbuild').build({absWorkingDir:root,entryPoints:['tests/mobile-lessons-fixture.tsx'],bundle:true,write:false,platform:'browser',jsx:'automatic',alias:{'next/navigation':path.join(root,'tests/lesson-ux-router.mjs'),'next/link':path.join(root,'tests/lesson-ux-router.mjs')},define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent'})
  const tokens=fs.readFileSync(path.join(root,'app/tokens.css'),'utf8')
  const server=http.createServer((req,res)=>{
    if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(built.outputFiles[0].contents)}
    if(req.url.startsWith('/courses/masa-banishima/fonts/')){res.setHeader('content-type','font/woff2');return res.end(fs.readFileSync(path.join(root,'public',req.url)))}
    if(req.url.startsWith('/admin/api/')){res.setHeader('content-type','application/json');return res.end('[]')}
    res.setHeader('content-type','text/html');res.end('<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><style>'+tokens+'</style><div id="root"></div><script src="/fixture.js"></script></html>')
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${server.address().port}`
  let browser
  const measurements=[]
  try{
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    for(const dir of ['rtl','ltr'])for(const width of [390,1280])for(const theme of ['light','dark']){
      const page=await browser.newPage({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce'})
      try{
        await page.addInitScript(({theme,dir})=>{localStorage.setItem('tdspace-preview-theme',theme);document.documentElement.dir=dir},{theme,dir})
        await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
        await page.goto(base+'/learn/4?lesson=2',{waitUntil:'networkidle'})
        await page.evaluate(dir=>{document.documentElement.dir=dir},dir)
        await page.evaluate(()=>document.fonts.ready)
        await page.waitForFunction(mode=>document.documentElement.hasAttribute('data-'+mode),theme)
        const back=page.getByRole('link',{name:'לקורסים שלי',exact:true})
        assert.equal(await back.isVisible(),true)
        assert.equal(await back.getAttribute('href'),'/learn')
        const heading=page.getByRole('heading',{name:'Lesson 2',exact:true})
        await heading.waitFor()
        const trigger=page.getByRole('button',{name:'שיעורים',exact:true,includeHidden:true})
        const sidebar=page.locator('section[aria-labelledby$="-lessons-desktop"]')
        const overflow=()=>page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)
        assert.equal(await overflow(),false)
        assert.equal(await page.evaluate(()=>document.documentElement.dir),dir)
        if(width===390){
          assert.equal(await trigger.isVisible(),true);assert.equal(await trigger.isEnabled(),true)
          const box=await trigger.boundingBox(),title=await heading.boundingBox()
          assert.ok(box.width>=44&&box.height>=44);assert.ok(box.y>=0&&box.y+box.height<title.y&&box.y+box.height<844)
          assert.equal(await sidebar.isVisible(),false)
          assert.equal(await page.locator('[data-mobile-lesson-navigation]').getByText('שיעור 2 מתוך 10',{exact:true}).isVisible(),true)
          measurements.push({dir,width,theme,trigger:box,heading:title})
          if(dir==='rtl'&&process.env.MOBILE_LESSONS_SHOTS){fs.mkdirSync(process.env.MOBILE_LESSONS_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MOBILE_LESSONS_SHOTS,`learn-${width}-${theme}.png`)})}
          await trigger.focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab')
          assert.equal(await trigger.evaluate(el=>el.matches(':focus-visible')&&parseFloat(getComputedStyle(el).outlineWidth)>=3),true)
          await trigger.click()
          const drawer=page.getByRole('dialog',{name:'שיעורי הווידאו'})
          await drawer.waitFor()
          assert.equal(await trigger.getAttribute('aria-expanded'),'true')
          const close=drawer.getByRole('button',{name:'סגירת שיעורים',exact:true})
          await page.waitForFunction(()=>document.activeElement?.textContent==='סגירת שיעורים')
          assert.ok((await close.boundingBox()).height>=44)
          assert.equal(await drawer.locator('[aria-current="step"]').count(),1)
          assert.match(await drawer.locator('[aria-current="step"]').innerText(),/Lesson 2/)
          const fills=await drawer.locator('li button').evaluateAll(nodes=>nodes.slice(0,2).map(el=>getComputedStyle(el).backgroundColor))
          assert.notEqual(fills[0],fills[1],'current lesson has a distinct selected surface')
          // Reduced motion must not leave the focused, open drawer translated off-screen.
          const openingRect=await drawer.evaluate(panel=>{const rect=panel.getBoundingClientRect();return {left:rect.left,right:rect.right}})
          assert.ok(openingRect.left>=0&&openingRect.right<=390,`${dir}/${theme}: reduced-motion opening ${JSON.stringify(openingRect)}`)
          // Also measure the settled panel before capturing visual evidence.
          await drawer.evaluate(async panel=>{await Promise.all(panel.getAnimations().map(animation=>animation.finished))})
          const geometry=await drawer.evaluate(panel=>{
            const panelRect=panel.getBoundingClientRect()
            const nodes=[panel,...panel.querySelectorAll('h2, button, li, .MuiChip-root')]
            return nodes.filter(el=>{
              const rect=el.getBoundingClientRect()
              return rect.width>0&&rect.height>0&&rect.bottom>panelRect.top&&rect.top<panelRect.bottom
            }).map(el=>{
              const rect=el.getBoundingClientRect()
              return {label:el.getAttribute('aria-label')||el.textContent,left:rect.left,right:rect.right,
                scrollWidth:el.scrollWidth,clientWidth:el.clientWidth}
            })
          })
          for(const rect of geometry){
            assert.ok(rect.left>=0&&rect.right<=390,`${dir}/${theme}: viewport containment ${JSON.stringify(rect)}`)
            assert.ok(rect.scrollWidth<=rect.clientWidth,`${dir}/${theme}: no horizontal clipping ${JSON.stringify(rect)}`)
          }
          measurements.push({dir,width,theme,drawer:geometry})
          assert.equal(await drawer.evaluate(el=>el.scrollWidth>el.clientWidth+1),false)
          assert.equal(await drawer.evaluate(el=>getComputedStyle(el).direction),dir)
          assert.equal(await overflow(),false)
          await page.keyboard.press('Shift+Tab');assert.equal(await drawer.evaluate(el=>el.contains(document.activeElement)),true)
          if(dir==='rtl'&&process.env.MOBILE_LESSONS_SHOTS)await page.screenshot({path:path.join(process.env.MOBILE_LESSONS_SHOTS,`learn-${width}-drawer-${theme}.png`)})
          await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'})
          await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='שיעורים')
          await trigger.click();await close.click();await drawer.waitFor({state:'hidden'})
          await page.waitForFunction(()=>document.activeElement?.textContent?.trim()==='שיעורים')
          await trigger.click();await drawer.locator('button').filter({hasText:'Lesson 3'}).click()
          await page.waitForURL('**?lesson=3');await drawer.waitFor({state:'hidden'})
          await page.waitForFunction(()=>document.activeElement?.textContent==='Lesson 3')
          await trigger.click();await page.setViewportSize({width:1280,height:900});await drawer.waitFor({state:'hidden'})
          assert.equal(await sidebar.isVisible(),true)
        }else{
          assert.equal(await trigger.isVisible(),false);assert.equal(await sidebar.isVisible(),true)
          assert.equal(await sidebar.locator('li').count(),10)
          const side=await sidebar.boundingBox(),title=await heading.boundingBox()
          assert.ok(side.width>200&&title.width>side.width)
          assert.equal(await page.getByRole('dialog').count(),0)
          if(dir==='rtl'&&process.env.MOBILE_LESSONS_SHOTS)await page.screenshot({path:path.join(process.env.MOBILE_LESSONS_SHOTS,`learn-${width}-${theme}.png`)})
        }
      }finally{await page.close()}
    }
    if(process.env.MOBILE_LESSONS_SHOTS)fs.writeFileSync(path.join(process.env.MOBILE_LESSONS_SHOTS,'mobile-lessons-measurements.json'),JSON.stringify(measurements,null,2))
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
})
