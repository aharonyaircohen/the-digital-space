'use strict'
// Read-only catalog checks. Never submit the updates form or enrollment flow.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const base=process.env.SITE_BASE_URL
assert.ok(base && (new URL(base).hostname==='127.0.0.1' || base==='https://course-hub-private-preview.onrender.com'))
const out=process.env.SITE_SHOTS
assert.ok(out && path.isAbsolute(out))
const results={cells:[],axeSeriousOrCritical:0,mutations:0}
;(async()=>{
 fs.mkdirSync(out,{recursive:true})
 const browser=await chromium.launch(chromiumLaunchOptions())
 try {
  const context=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'})
  await context.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url())
   return ['GET','HEAD'].includes(request.method()) && (url.origin===new URL(base).origin || ['images.unsplash.com','images.pexels.com'].includes(url.hostname)) ? route.continue() : route.abort()
  })
  const page=await context.newPage()
  for(const width of [375,390,1280])for(const theme of ['light','dark']) {
   await page.setViewportSize({width,height:900})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
   await context.addInitScript(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
   await page.emulateMedia({colorScheme:theme})
   assert.equal((await page.goto(base+'/courses',{waitUntil:'networkidle',timeout:60000})).status(),200)
   await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].map(image=>image.decode()))})
   assert.equal(await page.locator('.site-course-card').count(),2)
   assert.equal(await page.locator('main h1').count(),1)
   assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow')
   const cards=page.locator('.site-course-card')
   assert.ok((await cards.nth(0).innerText()).includes('7 ערבים חיים'))
   assert.ok((await cards.nth(0).innerText()).includes('פתוח להרשמה'))
   assert.ok((await cards.nth(1).innerText()).includes('קורס דיגיטלי'))
   assert.ok((await cards.nth(1).innerText()).includes('בקרוב'))
   assert.equal(await cards.nth(0).locator('a').getAttribute('href'),'/courses/masa-banishima')
   assert.equal(await cards.nth(1).locator('a').getAttribute('href'),'/water#water-updates')
   await page.addScriptTag({path:process.env.AXE_PATH})
   const violations=await page.evaluate(async()=> (await window.axe.run(document)).violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>({id:v.id,impact:v.impact})))
   results.axeSeriousOrCritical+=violations.length
   assert.deepEqual(violations,[])
   await page.screenshot({path:path.join(out,`catalog-${width}-${theme}.png`),fullPage:true})
   await cards.nth(1).locator('a').click()
   await page.waitForURL('**/water#water-updates')
   assert.equal(await page.locator('#water-updates form[action="/site/updates"]').count(),1)
   await page.goto(base+'/',{waitUntil:'networkidle'})
   assert.ok(await page.locator('#explore a[href="/courses"]').count())
   await page.locator('#explore a[href="/courses"]').click()
   await page.waitForURL('**/courses')
   results.cells.push({width,theme,axe:0})
  }
  if(process.env.CATALOG_PROOF_TOKEN && new URL(base).hostname==='127.0.0.1') {
   const token=fs.readFileSync(process.env.CATALOG_PROOF_TOKEN,'utf8').trim()
   await context.addCookies([{name:'payload-token',value:token,url:base}])
   for(const width of [375,1280]) {
    await page.setViewportSize({width,height:900})
    const signedInResponse=await page.goto(base+'/courses',{waitUntil:'networkidle'})
    assert.ok(!(await signedInResponse.text()).includes('CATALOG_PRIVATE_NAV_SENTINEL'),'private user fields serialized into public shell')
    // The brand footer is icon-only; use the authenticated header navigation.
    if(width<600){
     await page.getByRole('button',{name:'תפריט ניווט',exact:true}).click()
     await page.locator('#learner-mobile-nav').getByRole('link',{name:'הקורסים שלי',exact:true}).click()
    }else await page.locator('#learner-desktop-courses').click()
    await page.waitForURL('**/learn')
    assert.equal(await page.locator('h1').innerText(),'הקורסים שלי')
    await page.getByRole('link',{name:'לכל הקורסים במרחב',exact:true}).click()
    await page.waitForURL('**/courses')
    assert.equal(await page.locator('.site-course-card').count(),2)
   }
   results.linksBothWays=true
  }
  console.log('PASS course catalog: 6 viewport/theme cells, CTA, home navigation, images, RTL, axe0')
 } finally {await browser.close();fs.writeFileSync(path.join(out,'catalog-qa.json'),JSON.stringify(results,null,2))}
})().catch(error=>{console.error(error.message);process.exitCode=1})
