// Disposable restored app only; GET navigation and server-issued synthetic session.
// The local route harness replays the 303 as a separate navigation so the HTTPS
// test origin never escapes to DNS. It does not claim a hosted redirect E2E.
const {chromium}=require('/srv/ops/qa/node_modules/playwright'),fs=require('node:fs/promises'),assert=require('node:assert/strict')
const job=process.env.MASA_QA_JOB,origin='https://example.invalid'
if(!job)throw Error('MASA_QA_JOB required; disposable restore proof only')
;(async()=>{
const identity=JSON.parse(await fs.readFile(job+'/tmp/browser-identities.json','utf8')),browser=await chromium.launch({headless:true,args:['--no-sandbox']})
const results=[]
try{
 for(const width of [390,1280])for(const theme of ['light','dark']){
  const ctx=await browser.newContext({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'})
  await ctx.route('**/*',async route=>{try{const r=route.request(),u=new URL(r.url());if(u.origin!==origin||!['GET','HEAD'].includes(r.method()))return route.abort();const response=await route.fetch({url:'http://127.0.0.1:8899'+u.pathname+u.search,headers:{...r.headers(),host:'example.invalid'},maxRedirects:0});await route.fulfill({status:response.status()===303?200:response.status(),headers:response.headers(),body:await response.body()})}catch(error){if(!/disposed|closed/.test(error.message))throw error}})
  const page=await ctx.newPage()
  await page.goto(origin+'/courses/masa-banishima/welcome');assert.match(await page.locator('#learner-main').innerText(),/TEST — Payment pending/);assert.doesNotMatch(await page.locator('#learner-main').innerText(),/ההרשמה הושלמה/)
  await page.screenshot({path:job+`/shots/welcome-pending-${width}-${theme}.png`,fullPage:true})
  await ctx.addCookies([{name:'__Host-tds-google-session',value:identity.paid,url:origin,secure:true,httpOnly:true,sameSite:'Lax'}])
  await page.goto(origin+'/courses/masa-banishima/welcome');assert.match(await page.locator('#learner-main').innerText(),/ההרשמה הושלמה/)
  await page.screenshot({path:job+`/shots/welcome-paid-${width}-${theme}.png`,fullPage:true})
  await page.locator('#learner-main a').click();await page.waitForURL(origin+'/learn/8');assert.equal(await page.locator('a[href="/learn"]').filter({hasText:'לקורסים שלי'}).count(),0)
  await page.screenshot({path:job+`/shots/course-${width}-${theme}.png`,fullPage:true})
  await page.goto(origin+'/courses/masa-banishima');assert.match(await page.locator('#learner-main').innerText(),/1\.2/);assert.doesNotMatch(await page.locator('#learner-main').innerText(),/7\.12/)
  await page.screenshot({path:job+`/shots/landing-${width}-${theme}.png`,fullPage:true})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await ctx.unrouteAll({behavior:'wait'});await ctx.close();results.push({width,theme,paid:true,pending:true,course:true,date:true})
 }
 const ctx=await browser.newContext({viewport:{width:390,height:900},serviceWorkers:'block'})
 await ctx.route('**/*',async route=>{try{const r=route.request(),u=new URL(r.url());if(u.origin!==origin||!['GET','HEAD'].includes(r.method()))return route.abort();const response=await route.fetch({url:'http://127.0.0.1:8899'+u.pathname+u.search,headers:{...r.headers(),host:'example.invalid'},maxRedirects:0});await route.fulfill({status:response.status()===303?200:response.status(),headers:response.headers(),body:await response.body()})}catch(error){if(!/disposed|closed/.test(error.message))throw error}})
 const page=await ctx.newPage();await page.goto(origin+'/auth/masa-test?ticket='+identity.ticket);await page.goto(origin+'/courses/masa-banishima/consent');await page.waitForURL(origin+'/courses/masa-banishima/consent');await page.locator('#consent-form').waitFor()
 for(const name of ['firstName','lastName','scholarshipCode'])assert.equal(await page.locator(`[name="${name}"]`).getAttribute('type'),'text')
 const style=await page.locator('[name="firstName"]').evaluate(el=>({height:el.getBoundingClientRect().height,border:getComputedStyle(el).borderRadius}));assert.ok(style.height>=44);assert.notEqual(style.border,'0px')
 for(const width of [390,1280])for(const theme of ['light','dark']){await page.setViewportSize({width,height:1000});await page.emulateMedia({colorScheme:theme});await page.reload();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:job+`/shots/consent-${width}-${theme}.png`,fullPage:true})}
 await ctx.unrouteAll({behavior:'wait'});await ctx.close();await fs.writeFile(job+'/tmp/public-browser.json',JSON.stringify(results,null,2));console.log('PASS actual optimized app: pending/paid, course access, CMS February date, one-time signup to styled consent; 390/1280 light/dark')
}finally{await browser.close()}
})().catch(e=>{console.error('FAIL actual-app proof: '+e.name);process.exitCode=1})
