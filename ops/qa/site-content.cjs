'use strict'
// Read-only on staging. Optional mutation checks operate ONLY on an owned
// loopback fixture database with synthetic credentials and test-domain signup.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require(process.env.PLAYWRIGHT_CORE || 'playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const base = process.env.SITE_BASE_URL || 'http://127.0.0.1:8977'
const local = new URL(base).hostname === '127.0.0.1'
assert.ok(local || base === 'https://course-hub-private-preview.onrender.com')
const out = process.env.SITE_SHOTS
assert.ok(out && path.isAbsolute(out))
const {hasForbiddenCopy}=require(path.join(process.env.SITE_SOURCE || path.join(__dirname,'../..'),'site/validation.ts'))
const results = {pages: [], seriousOrCritical: 0, forbiddenWords: 0, consoleErrors: [], localMutations: false}
const allowedImages = new Set(['images.unsplash.com', 'images.pexels.com'])
const axe = process.env.AXE_PATH
assert.ok(axe && fs.existsSync(axe))
const checkCopy = text => assert.equal(hasForbiddenCopy(text),false,'Forbidden expression in rendered CMS page')
;(async () => {
 fs.mkdirSync(out, {recursive:true})
 const browser = await chromium.launch(chromiumLaunchOptions())
 try {
  const context = await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce',serviceWorkers:'block'})
  await context.route('**/*', route => {
   const request=route.request(), url=new URL(request.url())
   const read=['GET','HEAD'].includes(request.method())
   const allowedRead=read && (url.origin===new URL(base).origin || allowedImages.has(url.hostname))
   const allowedWrite=local && url.origin===new URL(base).origin && (url.pathname==='/site/updates' || /^\/(?:admin\/api|api)\/(?:site-pages|site-menus|payload-preferences|payload-locked-documents)(?:\/|$)/.test(url.pathname) || url.pathname.startsWith('/admin/collections/site-pages/'))
   return allowedRead || allowedWrite ? route.continue() : route.abort()
  })
  const page=await context.newPage()
  let checkPublicErrors=true
  const mask=text=>String(text).replace(/([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9.-]+\.[a-z]{2,})/gi,(_,l,d)=>l.slice(0,2)+'***@'+d).slice(0,500)
  page.on('pageerror',error=>{if(checkPublicErrors)results.consoleErrors.push(mask(error.message))})
  page.on('console',message=>{if(checkPublicErrors&&message.type()==='error')results.consoleErrors.push(mask(message.text()))})
  for(const width of [375,390,1280]) for(const theme of ['light','dark']) {
   await page.setViewportSize({width,height:900})
   await page.emulateMedia({colorScheme:theme,reducedMotion:'reduce'})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
   await context.addInitScript(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
   for(const [route,sectionCount] of [['/',8],['/water',3],['/courses',1]]) {
    console.log('CMS_PAGE',width,theme,route)
    const response=await page.goto(base+route,{waitUntil:'networkidle',timeout:60000})
    assert.equal(response.status(),200)
    await page.evaluate(async()=>{await document.fonts.ready;for(const image of document.images)image.loading='eager';await Promise.race([Promise.all([...document.images].map(image=>image.decode().catch(()=>{}))),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Image readiness timeout')),20000))])})
    assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
    assert.equal(await page.locator('html').getAttribute('data-'+theme),'')
    assert.equal(await page.locator('main h1').count(),1)
    assert.equal(await page.locator('main > section').count(),sectionCount)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow')
    const copy=await page.locator('body').innerText()
    checkCopy(copy)
    checkCopy(await page.title())
    for(const text of await page.locator('meta[name="description"], meta[property^="og:"], meta[name^="twitter:"]').evaluateAll(nodes=>nodes.map(n=>n.content)))checkCopy(text)
    assert.deepEqual(await page.locator('.site-public-menu a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),['/courses','/courses/masa-banishima','/water','/systems'])
    assert.ok((await page.locator('link[rel="canonical"]').getAttribute('href')).endsWith(route))
    assert.equal(await page.locator('img').evaluateAll(nodes=>nodes.filter(n=>!n.complete||n.naturalWidth===0).length),0,'broken images')
    if(route==='/') {
     assert.deepEqual(await page.locator('.site-stat').evaluateAll(nodes=>nodes.map(n=>[n.querySelector('h3').textContent,...[...n.querySelectorAll('.site-stat-values > div > span, .site-stat-values > div > strong')].map(e=>Number(e.textContent))])),[
      ['שקט פנימי',6.2,8.5],['חיוניות',6.8,8.3],['בהירות מחשבתית',6.8,8.2],['תחושה רגשית',7,8.3],['איכות שינה',6.7,8],['נוחות נשימה',7,8.3],['ריכוז',7,8.2],['קלות בגוף',7.2,8.3]])
     assert.ok(copy.includes('ממוצעי סקר של משתתפים, n=6'))
     const faq=page.locator('details').first();await faq.locator('summary').click();assert.ok(await faq.getAttribute('open')!==null);await faq.locator('summary').click()
    }
    await page.addScriptTag({path:axe})
    const violations=await page.evaluate(async()=> (await window.axe.run(document)).violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target)})))
    results.seriousOrCritical+=violations.length
    assert.deepEqual(violations,[],'axe serious/critical')
    const slug=route==='/'?'home':route.slice(1)
    await page.screenshot({path:path.join(out,`${slug}-${width}-${theme}.png`),fullPage:true})
    if(width!==390) {
     const sections=page.locator('main > section')
     for(let i=0;i<sectionCount;i++) {
      const section=sections.nth(i), anchor=await section.getAttribute('id')
      await section.scrollIntoViewIfNeeded()
      await section.screenshot({path:path.join(out,`${slug}-${String(i+1).padStart(2,'0')}-${anchor}-${width}-${theme}.png`),style:'#learner-top {position:relative!important}'})
     }
    }
    results.pages.push({route,width,theme,sections:sectionCount,axe:0,forbiddenWords:0})
   }
  }
  assert.deepEqual(results.consoleErrors,[],'public CMS browser errors')
  checkPublicErrors=false
  const sitemapResponse=await page.request.get(base+'/sitemap.xml')
  assert.equal(sitemapResponse.status(),200)
  const sitemap=await sitemapResponse.text()
  for(const route of ['/water','/courses','/systems/manual-ro-vortex','/courses/masa-banishima'])assert.ok(sitemap.includes(route))
  await page.goto(base+'/#details',{waitUntil:'networkidle',timeout:60000})
  await page.waitForURL('**/courses/masa-banishima#details',{timeout:15000})
  // New home anchors remain on home.
  await page.goto(base+'/#explore',{waitUntil:'networkidle',timeout:60000})
  assert.equal(new URL(page.url()).pathname,'/')
  await page.emulateMedia({reducedMotion:'reduce'})
  assert.equal(await page.locator('.site-section').first().evaluate(n=>getComputedStyle(n).animationName),'none')
  if(local && process.env.SITE_CREDENTIALS) {
   const credentials=JSON.parse(fs.readFileSync(process.env.SITE_CREDENTIALS,'utf8'))
   const login=await context.request.post(base+'/admin/api/users/login',{data:{email:credentials.email,password:credentials.password}})
   assert.equal(login.status(),200)
   const jwt=(await login.json()).token
   const headers={authorization:'JWT '+jwt}
   const suffix=Date.now().toString(36)
   const route='/qa-editable-'+suffix
   const created=await context.request.post(base+'/admin/api/site-pages',{headers,data:{title:'QA fixture',path:route,_status:'published',sections:[{type:'hero',title:'Published fixture'}]}})
   assert.equal(created.status(),201)
   const fixture=(await created.json()).doc
   await page.goto(base+route,{waitUntil:'networkidle',timeout:60000})
   assert.equal(await page.locator('h1').innerText(),'Published fixture')
   const draft=await context.request.patch(base+'/admin/api/site-pages/'+fixture.id+'?draft=true',{headers,data:{sections:[{type:'hero',title:'Draft fixture'}]}})
   assert.equal(draft.status(),200)
   await page.reload({waitUntil:'networkidle'})
   assert.equal(await page.locator('h1').innerText(),'Published fixture')
   const publish=await context.request.patch(base+'/admin/api/site-pages/'+fixture.id,{headers,data:{_status:'published',sections:[{type:'hero',title:'Published edit fixture'}]}})
   assert.equal(publish.status(),200)
   await page.reload({waitUntil:'networkidle'})
   assert.equal(await page.locator('h1').innerText(),'Published edit fixture')
   await page.goto(base+'/admin/collections/site-pages/'+fixture.id,{waitUntil:'networkidle',timeout:60000})
   await page.locator('#field-title').waitFor({state:'visible',timeout:30000})
   assert.equal(await page.locator('#field-title').inputValue(),'QA fixture')
   await page.locator('input[id^="field-sections"][id$="title"]').first().fill('Draft from native admin')
   const savedDraft=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/site-pages/'+fixture.id))
   await page.getByRole('button',{name:'שמור טיוטה',exact:true}).click()
   assert.equal((await savedDraft).status(),200)
   await page.goto(base+route,{waitUntil:'networkidle',timeout:60000})
   assert.equal(await page.locator('h1').innerText(),'Published edit fixture')
   await page.goto(base+'/admin/collections/site-pages/'+fixture.id,{waitUntil:'networkidle',timeout:60000})
   const savedPublish=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/site-pages/'+fixture.id))
   await page.getByRole('button',{name:'פרסם שינויים',exact:true}).click()
   assert.equal((await savedPublish).status(),200)
   await page.goto(base+route,{waitUntil:'networkidle',timeout:60000})
   assert.equal(await page.locator('h1').innerText(),'Draft from native admin')
   results.nativeAdminEditing=true
   await page.goto(base+'/admin/collections/site-pages/'+fixture.id,{waitUntil:'networkidle',timeout:60000})
   await page.screenshot({path:path.join(out,'admin-editing-desktop.png'),fullPage:true})
   await page.goto(base+'/',{waitUntil:'networkidle',timeout:60000})
   checkPublicErrors=true
   await page.locator('.site-signup input[name="name"]').fill('Browser fixture')
   await page.locator('.site-signup input[name="email"]').fill('browser-'+suffix+'@example.invalid')
   await page.locator('.site-signup input[name="marketing"]').check()
   await page.locator('.site-signup button').click()
   await page.waitForURL('**/?sent=**',{timeout:30000})
   await page.locator('.site-form-notice').waitFor()
   assert.match(await page.locator('.site-form-notice').innerText(),/נשמרה/)
   const records=await context.request.get(base+'/admin/api/course-interest?where[email][equals]='+encodeURIComponent('browser-'+suffix+'@example.invalid'),{headers})
   assert.equal((await records.json()).totalDocs,1)
   results.localMutations=true
  }
  assert.deepEqual(results.consoleErrors,[],'browser errors')
  console.log('PASS CMS_BROWSER',JSON.stringify({pages:results.pages.length,axe:results.seriousOrCritical,forbiddenWords:results.forbiddenWords,localMutations:results.localMutations}))
 } finally {
  fs.writeFileSync(path.join(out,'site-qa.json'),JSON.stringify(results,null,2))
  await browser.close()
 }
})().catch(error=>{console.error(String(error.message).replace(/([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9.-]+\.[a-z]{2,})/gi,(_,l,d)=>l.slice(0,2)+'***@'+d));process.exitCode=1})
