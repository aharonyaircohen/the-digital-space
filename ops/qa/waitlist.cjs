'use strict'
// Owned disposable fixture workflow only. No live QA installation or external sends.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createRequire}=require('node:module')
const qaRequire=createRequire(process.env.WAITLIST_QA_PACKAGE||'/srv/ops/qa/package.json')
const {chromium}=qaRequire('playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const repoRequire=createRequire(path.join(process.cwd(),'package.json'))
const {Pool}=repoRequire('pg')
const base=process.env.WAITLIST_QA_BASE||'http://127.0.0.1:8866'
const origin=new URL(base);assert.equal(origin.protocol,'http:');assert.equal(origin.hostname,'127.0.0.1');assert.equal(base,origin.origin)
const database=new URL(process.env.DATABASE_URL);assert.equal(database.hostname,'127.0.0.1');assert.equal(database.port,process.env.WAITLIST_PROOF_PG_PORT||'55439');assert.equal(database.pathname,'/waitlist')
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const fixture=JSON.parse(fs.readFileSync(process.env.WAITLIST_QA_FIXTURES,'utf8'))
assert.ok(fixture.slug.startsWith('issue31-')&&fixture.waterSlug.startsWith('issue31-'))
const out=process.env.WAITLIST_QA_OUT
assert.ok(out&&path.isAbsolute(out))
fs.mkdirSync(out,{recursive:true})
const expectedSha=process.env.WAITLIST_EXPECTED_SHA||process.env.RENDER_GIT_COMMIT;assert.match(expectedSha||'',/^[a-f0-9]{40}$/)
const results={commit:expectedSha,cells:[],api:[],zeroSend:{},externalRequests:0}
const db=new Pool({connectionString:process.env.DATABASE_URL})
const snapshots=async()=>Object.fromEntries(await Promise.all(['email_sends','domain_events','webhook_inbox','users','enrollments'].map(async table=>[table,Number((await db.query('SELECT count(*) n FROM '+table)).rows[0].n)])))
const resetOwnedLimiter=async()=>db.query("UPDATE waitlist_rate_buckets SET count=0 WHERE id LIKE 'ip:%' OR id LIKE 'admin:%'")
async function metrics(page){return page.evaluate(async()=>{
 await document.fonts.ready
 const images=await Promise.all([...document.images].map(async i=>{try{await i.decode();return true}catch{return false}}))
 const targets=[...document.querySelectorAll('.waitlist-card input:not([type=hidden]),.waitlist-card button,.waitlist-card summary,.waitlist-card a')].filter(e=>e.getBoundingClientRect().width>0).map(e=>({tag:e.tagName,h:e.getBoundingClientRect().height,w:e.getBoundingClientRect().width}))
 return {rtl:document.documentElement.dir,theme:document.documentElement.hasAttribute('data-light')?'light':'dark',overflow:document.documentElement.scrollWidth>innerWidth,fonts:document.fonts.status,images,targets,build:document.querySelector('meta[name=build-sha]')?.content||null}
})}
async function assertCardVisible(page){
 await page.waitForFunction(()=>{
  const card=document.querySelector('.waitlist-card').getBoundingClientRect()
  const header=document.querySelector('header')?.getBoundingClientRect()
  return card.top >= Math.max(0,header?.bottom||0) && card.top < innerHeight/2
 })
}
async function capture(page,label,width,theme){
 const m=await metrics(page)
 assert.equal(m.build,expectedSha);assert.equal(m.rtl,'rtl');assert.equal(m.theme,theme);assert.equal(m.overflow,false);assert.equal(m.fonts,'loaded');assert.ok(m.targets.every(t=>t.h>=44&&t.w>=44))
 await page.screenshot({path:path.join(out,`${label}-${width}-${theme}.png`),fullPage:true})
 results.cells.push({label,width,theme,...m})
}
;(async()=>{
 const before=await snapshots()
 const browser=await chromium.launch(chromiumLaunchOptions())
 try{
  const context=await browser.newContext({reducedMotion:'reduce',serviceWorkers:'block'})
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin!==base){results.externalRequests++;return route.abort()}return route.continue()})
  const page=await context.newPage()
  const stamp=Date.now().toString(36)
  for(const [label,slug] of [['breath',fixture.slug],['water',fixture.waterSlug]])for(const width of [390,1280])for(const theme of ['light','dark']){
   await resetOwnedLimiter()
   await page.setViewportSize({width,height:width===390?844:900})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}]);await page.emulateMedia({colorScheme:theme})
   const response=await page.goto(base+'/courses/'+slug+'/waitlist',{waitUntil:'networkidle',timeout:90000})
   assert.equal(response.status(),200)
   assert.match(await page.locator('meta[name=robots]').getAttribute('content'),/noindex/)
   const html=await response.text();assert.ok(!html.includes('parallel@example.invalid'));assert.ok(!html.includes('email_normalized'))
   assert.equal(await page.locator('[name=phone]').isVisible(),true)
   assert.equal(await page.locator('[name=phone]').getAttribute('placeholder'),'050-0000000')
   assert.equal(await page.locator('.waitlist-card details').count(),0)
   assert.equal(await page.getByRole('link',{name:'חזרה לדף הקורס'}).count(),1)
   assert.equal(await page.locator('.waitlist-context').count(),1)
   await capture(page,label+'-initial',width,theme)
   await page.locator('[name=fullName]').fill('שם סינתטי')
   await page.getByRole('button',{name:'עדכנו אותי כשההרשמה נפתחת',exact:true}).click()
   await page.getByRole('alert').waitFor()
   assert.equal(await page.locator('[name=fullName]').inputValue(),'שם סינתטי')
   await capture(page,label+'-invalid',width,theme)
   await page.locator('[name=email]').fill(`browser-${stamp}-${label}-${width}-${theme}@example.invalid`)
   await page.getByRole('button',{name:'עדכנו אותי כשההרשמה נפתחת',exact:true}).click()
   await page.locator('.waitlist-card h2').waitFor()
   assert.equal(await page.evaluate(()=>document.activeElement?.tagName),'H2')
   await assertCardVisible(page)
   await capture(page,label+'-confirmed',width,theme)
   await page.screenshot({path:path.join(out,`${label}-confirmation-viewport-${width}-${theme}.png`)})
  }
  // Exercise native HTML submission with JavaScript disabled at both breakpoints.
  for(const width of [390,1280]){
   await resetOwnedLimiter()
   const progressive=await browser.newContext({javaScriptEnabled:false,viewport:{width,height:844},serviceWorkers:'block',reducedMotion:'reduce'})
   await progressive.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
   const fallback=await progressive.newPage()
   await fallback.goto(base+'/courses/'+fixture.slug+'/waitlist',{waitUntil:'networkidle'})
   await fallback.locator('[name=fullName]').fill('בדיקת טלפון')
   await fallback.locator('[name=phone]').fill('0500000000')
   await Promise.all([fallback.waitForURL(/sent=1.*#waitlist-card/),fallback.locator('button[type=submit]').click()])
   await fallback.locator('.waitlist-card h2').waitFor()
   await assertCardVisible(fallback)
   await fallback.screenshot({path:path.join(out,`progressive-confirmation-${width}.png`)})
   results.cells.push({label:'progressive-confirmation',width})
   await progressive.close()
  }
  await resetOwnedLimiter()
  await page.goto(base+'/courses/'+fixture.slug+'/waitlist',{waitUntil:'networkidle'})
  await page.locator('[name=fullName]').fill('טלפון סינתטי');await page.locator('[name=phone]').fill('+12025550888')
  await page.locator('.waitlist-form button').click();await page.locator('.waitlist-card h2').waitFor()
  // Duplicate and progressive HTML responses contain no identity or ID.
  const post=async(fields,headers={})=>context.request.post(base+'/courses/'+fixture.slug+'/waitlist/submit',{form:fields,headers:{origin:base,'sec-fetch-site':'same-origin',accept:'application/json',...headers}})
  const duplicate=await post({fullName:'another name',phone:'+12025550888'});assert.equal(duplicate.status(),200);assert.deepEqual(await duplicate.json(),{ok:true})
  const noOrigin=await post({fullName:'x',email:'x@example.invalid'},{origin:'null'});assert.equal(noOrigin.status(),403)
  // Both API mounts and GraphQL are denied to anonymous/learner/disabled admins.
  for(const mount of ['/admin/api','/api']){
   for(const resource of ['/waitlist/summary','/waitlist/entries','/waitlist/export','/course-waitlist-entries']){
    const response=await context.request.get(base+mount+resource);assert.equal(response.status(),403,resource);results.api.push({mount,resource,status:response.status(),role:'anonymous'})
   }
   const graph=await context.request.post(base+mount+'/graphql',{data:{query:'{CourseWaitlistEntries { totalDocs docs { id fullName } }}'}})
   const body=await graph.text();assert.ok(!body.includes('שם סינתטי'));assert.ok(!body.includes('parallel@example.invalid'));results.api.push({mount,resource:'graphql',status:graph.status(),role:'anonymous'})
  }
  const login=await context.request.post(base+'/admin/api/users/login',{data:{email:fixture.adminEmail,password:fixture.password}})
  assert.equal(login.status(),200,'synthetic Admin login')
  for(const width of [390,1280])for(const theme of ['light','dark']){
   await resetOwnedLimiter();await page.setViewportSize({width,height:width===390?844:900})
   await context.addCookies([{name:'payload-theme',value:theme,url:base}]);await page.emulateMedia({colorScheme:theme})
   await page.goto(base+'/admin/collections/courses/'+fixture.courseId,{waitUntil:'networkidle',timeout:90000})
   await page.locator('[data-waitlist-admin]').waitFor();await page.locator('[data-waitlist-interested]').filter({hasText:/\d/}).waitFor()
   assert.equal(await page.locator('meta[name=build-sha]').getAttribute('content'),expectedSha)
   const panel=page.locator('[data-waitlist-admin]')
   assert.equal(await panel.evaluate(el=>getComputedStyle(el).direction),'rtl')
   assert.equal(await panel.locator('fieldset').count(),0)
   for(const name of ['סינון לפי סטטוס','סינון לפי מחזור']){
    const select=panel.getByLabel(name)
    assert.equal(await select.evaluate(el=>getComputedStyle(el.parentElement).flexDirection),'column')
   }
   await panel.screenshot({path:path.join(out,`admin-panel-${width}-${theme}.png`)})
   await page.screenshot({path:path.join(out,`admin-course-${width}-${theme}.png`),fullPage:true})
   results.cells.push({label:'admin-course',width,theme,build:expectedSha,nativeTheme:await page.locator('html').getAttribute('data-theme')})
   await page.goto(base+'/admin/collections/course-waitlist-entries?where[course][equals]='+fixture.courseId,{waitUntil:'networkidle'})
   assert.equal(await page.locator('meta[name=build-sha]').getAttribute('content'),expectedSha)
   await page.screenshot({path:path.join(out,`admin-list-${width}-${theme}.png`),fullPage:true})
   results.cells.push({label:'admin-list',width,theme,build:expectedSha,nativeTheme:await page.locator('html').getAttribute('data-theme')})
  }
  await resetOwnedLimiter()
  const exportResult=await context.request.get(base+'/admin/api/waitlist/export?course='+fixture.courseId)
  assert.equal(exportResult.status(),200);assert.match(exportResult.headers()['content-disposition'],/attachment/);assert.match(await exportResult.text(),/full_name/)
  await page.goto(base+'/admin/collections/courses/'+fixture.courseId,{waitUntil:'networkidle'})
  const panel=page.locator('[data-waitlist-admin]')
  await panel.getByLabel('סינון לפי סטטוס').selectOption('waiting')
  const statusRow=panel.locator('tbody tr').first()
  await statusRow.getByLabel('סטטוס חדש').selectOption('notified')
  await statusRow.getByRole('checkbox').check()
  await statusRow.getByRole('button',{name:'שמירת סטטוס מאומת'}).click()
  await panel.getByRole('status').filter({hasText:'השינויים נשמרו.'}).waitFor()
  await panel.getByLabel('סינון לפי סטטוס').selectOption('notified')
  results.api.push({resource:'Admin UI status/filter',role:'admin',status:200})
  const stale=await context.request.post(base+'/admin/api/waitlist/courses/'+fixture.courseId+'/mode',{headers:{origin:base,'sec-fetch-site':'same-origin'},data:{mode:'closed',expectedRevision:999}})
  assert.equal(stale.status(),409)
  const missingCsrf=await context.request.post(base+'/admin/api/waitlist/courses/'+fixture.courseId+'/mode',{data:{mode:'closed',expectedRevision:3}});assert.equal(missingCsrf.status(),403)
  const settings=await (await context.request.get(base+'/admin/api/waitlist/courses/'+fixture.courseId+'/settings')).json()
  const close=await context.request.post(base+'/admin/api/waitlist/courses/'+fixture.courseId+'/mode',{headers:{origin:base,'sec-fetch-site':'same-origin'},data:{mode:'closed',expectedRevision:Number(settings.policy.revision)}});assert.equal(close.status(),200)
  await page.goto(base+'/courses/'+fixture.slug+'/waitlist',{waitUntil:'networkidle'});assert.equal(await page.locator('.waitlist-form').count(),0)
  const reopen=await context.request.post(base+'/admin/api/waitlist/courses/'+fixture.courseId+'/mode',{headers:{origin:base,'sec-fetch-site':'same-origin'},data:{mode:'waitlist',expectedRevision:Number(settings.policy.revision)+1}});assert.equal(reopen.status(),200)
  for(const email of [fixture.learnerEmail,fixture.disabledEmail]){
   const denied=await browser.newContext();await denied.request.post(base+'/admin/api/users/login',{data:{email,password:fixture.password}})
   for(const mount of ['/admin/api','/api'])for(const resource of ['/waitlist/summary','/waitlist/export','/course-waitlist-entries'])assert.equal((await denied.request.get(base+mount+resource)).status(),403)
   await denied.close()
  }
  results.zeroSend={before,after:await snapshots()};assert.deepEqual(results.zeroSend.after,before)
  await context.close()
 }finally{await browser.close()}
 console.log('PASS waitlist browser matrix, phone, duplicate, API authorization, CSV, CSRF, mode closure and zero-send')
})().catch(error=>{results.error=error.message;console.error(error.message);process.exitCode=1}).finally(async()=>{fs.writeFileSync(path.join(out,'waitlist-qa.json'),JSON.stringify(results,null,2));await db.end()})
