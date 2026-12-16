'use strict'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const base=process.env.SITE_BASE_URL,out=process.env.SITE_SHOTS
assert.ok(base&&['127.0.0.1','course-hub-private-preview.onrender.com'].includes(new URL(base).hostname))
assert.ok(out&&path.isAbsolute(out))
;(async()=>{
 const browser=await chromium.launch(chromiumLaunchOptions()),result=[]
 try{
  fs.mkdirSync(out,{recursive:true})
  for(const width of [390,1280])for(const theme of ['light','dark']){
   const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
   await context.route('**/*',r=>['GET','HEAD'].includes(r.request().method())?r.continue():r.abort())
   const page=await context.newPage()
   for(const route of ['/','/articles']){
    assert.equal((await page.goto(base+route,{waitUntil:'networkidle',timeout:60000})).status(),200)
    const footer=page.locator('.brand-footer'),links=footer.locator('a')
    assert.equal(await links.count(),4)
    assert.equal((await footer.textContent()).trim(),'')
    for(let i=0;i<4;i++){
     const a=links.nth(i);assert.match(await a.getAttribute('aria-label'),/[\u0590-\u05ff]/)
     const b=await a.boundingBox();assert.ok(b.width>=44&&b.height>=44)
     await a.focus();assert.ok(await a.evaluate(e=>document.activeElement===e))
    }
    assert.equal(await links.nth(0).getAttribute('href'),'https://instagram.com/aharonyaircoh')
    assert.equal(await links.nth(1).getAttribute('href'),'https://www.facebook.com/profile.php?id=100069604805109')
    assert.equal(await links.nth(2).getAttribute('href'),'mailto:'+['aharon.yair.cohen','gmail.com'].join('@'))
    assert.equal(await links.nth(3).getAttribute('href'),'https://wa.me/+972502171468')
    await page.addScriptTag({path:process.env.AXE_PATH})
    const violations=await page.evaluate(async()=>(await axe.run(document.querySelector('.brand-footer'))).violations.map(v=>({id:v.id,count:v.nodes.length})))
    assert.deepEqual(violations,[])
    await footer.scrollIntoViewIfNeeded()
    await footer.screenshot({path:path.join(out,'footer-'+width+'-'+theme+(route==='/'?'':'-articles')+'.png')})
    result.push({width,theme,route,links:4,axe:0})
   }
   await context.close()
  }
  console.log('PASS footer '+JSON.stringify(result))
 }finally{fs.writeFileSync(path.join(out,'footer.json'),JSON.stringify(result,null,2));await browser.close()}
})().catch(e=>{console.error(e.name+': '+String(e.message).slice(0,200));process.exitCode=1})
