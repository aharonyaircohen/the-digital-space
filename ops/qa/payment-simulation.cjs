'use strict'
// Local disposable task119 database/server ONLY. Never accepts a staging/prod URL.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createRequire}=require('node:module')
const repo=process.env.TASK119_REPO||process.cwd()
const repoRequire=createRequire(path.join(repo,'package.json'))
const qaRequire=createRequire('/srv/ops/qa/package.json')
const {chromium}=qaRequire('playwright')
const {Pool}=repoRequire('pg')
const base='http://127.0.0.1:8919'
const url=new URL(process.env.DATABASE_URL||'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55519');assert.match(url.pathname,/^\/task119(?:_[a-z0-9]+)?$/)
assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const fixture=JSON.parse(fs.readFileSync(process.env.TASK119_FIXTURES,'utf8'))
assert.equal(fixture.integration,'PASS')
const shots=process.env.TASK119_SHOTS
assert.ok(shots&&path.isAbsolute(shots));fs.mkdirSync(shots,{recursive:true})
const db=new Pool({connectionString:process.env.DATABASE_URL})
const results=[]
function contrast(a,b){
 const l=c=>{const v=c.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]}
 const x=l(a),y=l(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)
}
async function hoverContrast(locator){
 await locator.hover()
 const colors=await locator.evaluate(el=>({foreground:getComputedStyle(el).color,background:getComputedStyle(el).backgroundColor}))
 const ratio=contrast(colors.foreground,colors.background);assert.ok(ratio>=4.5,'hover contrast '+ratio);return ratio
}
async function main(){
 const browser=await chromium.launch(require(path.join(repo,'ops/qa/browser-launch.cjs')).chromiumLaunchOptions())
 let index=0,external=0
 try{
 for(const width of [390,1280])for(const theme of ['light','dark'])for(const outcome of ['failure','success']){
  const user=fixture.users[index++]
  const ctx=await browser.newContext({baseURL:base,viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'block'})
  await ctx.addInitScript(scheme=>localStorage.setItem('tdspace-preview-theme',scheme),theme)
  await ctx.route('**/*',route=>{if(new URL(route.request().url()).origin!==base){external++;return route.abort()}return route.continue()})
  const login=await ctx.request.post('/admin/api/users/login',{data:{email:user.email,password:user.password}});assert.equal(login.status(),200)
  const page=await ctx.newPage()
  const errors=[];page.on('pageerror',error=>errors.push(error.message))
  // Use the ordinary conversion link; its authenticated test-user path selects simulation.
  await page.goto(base+'/courses/masa-banishima/consent',{waitUntil:'networkidle'})
  await page.waitForURL('**/courses/masa-banishima/payment-simulation')
  await page.getByLabel('First name',{exact:true}).fill('Local')
  await page.getByLabel('Last name',{exact:true}).fill('Test')
  await page.locator('input[name=safety]').check()
  const entryHover=await hoverContrast(page.getByRole('button',{name:'Continue',exact:true}))
  assert.equal(await page.locator('.simulation-main').getAttribute('lang'),'en')
  await page.getByRole('button',{name:'Continue',exact:true}).click()
  await page.waitForURL(/\/payment-simulation\/[a-f0-9-]{36}$/)
  const intentId=new URL(page.url()).pathname.split('/').pop()
  assert.equal((await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[user.id,fixture.courseId])).rows[0].n,0)
  await page.getByRole('button',{name:'Success',exact:true}).waitFor()
  const prefix=width+'-'+theme+'-'+outcome
  await page.screenshot({path:path.join(shots,prefix+'-choice.png'),fullPage:false})
  const target=page.getByRole('button',{name:outcome==='success'?'Success':'Failure',exact:true})
  await page.keyboard.press('Tab');await target.focus();assert.equal(await target.evaluate(el=>el===document.activeElement),true)
  await page.screenshot({path:path.join(shots,prefix+'-focus.png'),fullPage:false})
  const choiceHover=await hoverContrast(target);await page.screenshot({path:path.join(shots,prefix+'-hover.png'),fullPage:false})
  await target.press('Enter')
  await page.getByRole('status').filter({hasText:outcome==='success'?'Success':'Failure'}).waitFor()
  await page.screenshot({path:path.join(shots,prefix+'-result.png'),fullPage:false})
  assert.equal(new URL(page.url()).origin,base)
  const metrics=await page.locator('.simulation-panel').evaluate(panel=>({overflow:document.documentElement.scrollWidth>innerWidth,panelWidth:panel.getBoundingClientRect().width,background:getComputedStyle(panel).backgroundColor,color:getComputedStyle(panel).color,controls:[...panel.querySelectorAll('a,button')].map(el=>({height:el.getBoundingClientRect().height,outline:getComputedStyle(el).outlineStyle})),scheme:document.documentElement.dataset.theme}))
  assert.equal(metrics.overflow,false);assert.ok(metrics.panelWidth<=width);assert.ok(metrics.controls.every(x=>x.height>=44));assert.equal(errors.length,0)
  const resultHovers=[];for(const link of await page.locator('.simulation-panel a').all())resultHovers.push(await hoverContrast(link))
  const access=(await db.query('SELECT count(*)::int n FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[user.id,fixture.courseId])).rows[0].n
  assert.equal(access,outcome==='success'?1:0)
  const payment=(await db.query("SELECT provider,outcome FROM payments WHERE checkout_intent_id::text=$1 OR inbox_id=(SELECT id FROM webhook_inbox WHERE provider='payment_simulation' AND external_event_id=$1)",[intentId])).rows[0]
  assert.equal(payment.provider,'simulation');assert.equal(payment.outcome,outcome==='success'?'enrolled':'not_paid')
  const entry=(await db.query('SELECT status FROM course_waitlist_entries WHERE email_normalized=$1',[user.email])).rows[0]
  assert.equal(entry.status,outcome==='success'?'converted':'notified')
  // HTTP regression: forged CSRF, outcome and identity cannot settle another intent.
  assert.equal((await ctx.request.post('/payment-simulation/'+intentId+'/submit',{headers:{Origin:base},form:{csrf:'forged',outcome:'success'}})).status(),403)
  results.push({width,theme,outcome,access,simulated:true,waitlist:entry.status,entryHover,choiceHover,resultHovers,...metrics})
  await ctx.close()
 }
 assert.equal(external,0)
 assert.equal((await db.query("SELECT count(*)::int n FROM domain_events WHERE type='grow_approve_transaction'")).rows[0].n,0)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_sends')).rows[0].n,0)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_test_sends')).rows[0].n,0)
 fs.writeFileSync(path.join(shots,'results.json'),JSON.stringify({results,external,emails:0,approvalEvents:0},null,2))
 console.log('PASS 8 browser waitlist-conversion journeys, 32 screenshots, success-only access, simulated markers, no external requests/emails, keyboard/focus/hover and no overflow')
 }finally{await browser.close()}
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>db.end())
