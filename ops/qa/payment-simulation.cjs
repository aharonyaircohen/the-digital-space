'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Import-safe. Hosted mode is explicit; never run it as part of local verification.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createRequire}=require('node:module')
const registration=require('./google-registration.cjs')
const gate=require('./staging-gate-auth.cjs')
const ORIGIN=registration.QA_ORIGIN
const ENTRY='/courses/masa-banishima/payment-simulation'
const CONSENT='/courses/masa-banishima/consent'
function settings(env){
 const hosted=env.TASK119_HOSTED==='true'
 const origin=hosted?ORIGIN:'http://127.0.0.1:8919'
 assert.equal(env.EMAIL_SENDING_ENABLED,'false')
 assert.equal(env.PAYMENT_SIMULATION_ENABLED,'true')
 assert.equal(env.WAITLIST_CONVERSION_ENABLED,'false')
 assert.equal(env.WAITLIST_ENABLED,'true')
 if(hosted){
  assert.equal(env.APP_ENV,'staging');assert.equal(env.RENDER,'true')
  assert.equal(env.RENDER_SERVICE_ID,registration.SERVICE_ID)
  assert.equal(env.RENDER_EXTERNAL_HOSTNAME,new URL(ORIGIN).hostname)
  assert.equal(env.QA_GOOGLE_MOCK_ENABLED,'true');assert.equal(env.EMAIL_TRANSPORT,'capture')
  assert.ok(path.isAbsolute(env.EMAIL_CAPTURE_DIR||''));assert.ok((env.EMAIL_PROVIDER===undefined||env.EMAIL_PROVIDER==='log')&&!env.BREVO_API_KEY)
  assert.ok(env.QA_VERIFIED_STAGING_DB_HOST&&env.QA_PRODUCTION_DB_HOST&&env.QA_VERIFIED_STAGING_DB_HOST!==env.QA_PRODUCTION_DB_HOST)
  assert.ok(!env.DATABASE_URL,'hosted runner takes no database credentials')
 }else{
  assert.equal(env.APP_ENV,'local')
  const db=new URL(env.DATABASE_URL||'');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'55519');assert.match(db.pathname,/^\/task119(?:_[a-z0-9]+)?$/)
 }
 for(const name of ['TASK119_ORIGIN','BASE_URL','SERVER_URL','NEXT_PUBLIC_SERVER_URL'])if(env[name])assert.equal(env[name],origin)
 if(env.STAGING_GATE_ENABLED==='1'||env.STAGING_GATE_PASSWORD!==undefined){assert.ok(hosted);assert.ok(gate.passwordValid(env.STAGING_GATE_PASSWORD))}
 assert.ok(path.isAbsolute(env.TASK119_SHOTS||''))
 return {hosted,origin,shots:env.TASK119_SHOTS}
}
function allowed(request,policy){
 const u=new URL(request.url),p=u.pathname,m=request.method
 if(u.origin!==policy.origin||u.username||u.password||u.hash)return false
 const fields=new URLSearchParams(request.postData||'')
 if(m==='POST'){
  if(p==='/courses/masa-banishima/waitlist/submit')return !u.search&&++policy.intakes===1&&fields.get('email')===`payment-intake-${policy.runID}@example.invalid`&&fields.get('fullName')==='Synthetic Intake'&&fields.get('source')==='course_page'&&fields.get('honeypot')===''&&[...fields.keys()].sort().join(',')==='email,fullName,honeypot,source'
  if(p==='/auth/google/attempt')return u.search==='?next='+encodeURIComponent(CONSENT)&&!request.postData&&++policy.attempts===1
  if(p===ENTRY+'/start')return !u.search&&++policy.starts===1&&fields.get('journey')===policy.journey&&fields.get('email')===registration.syntheticEmail(policy.runID,'login')&&fields.get('safety')==='on'&&fields.get('consentRevision')==='payment-simulation-masa-v1'&&fields.get('csrf')?.length>20&&[...fields.keys()].sort().join(',')==='consentRevision,csrf,email,firstName,journey,lastName,safety'
  if(p===`/payment-simulation/${policy.intent}/submit`)return !u.search&&++policy.finishes===1&&fields.get('outcome')===policy.outcome&&fields.get('csrf')?.length>20&&[...fields.keys()].sort().join(',')==='csrf,outcome'
  return false
 }
 if(m!=='GET')return false
 if(p==='/auth/google/callback')return u.searchParams.size===2&&u.searchParams.get('state')===policy.state&&u.searchParams.get('code')===registration.mockCode(policy.runID,'login',policy.state)
 if(p==='/login')return u.search==='?next='+encodeURIComponent(CONSENT)
 if(u.search&&!((u.searchParams.size===1&&u.searchParams.has('_rsc')&&/^[\w-]{1,128}$/.test(u.searchParams.get('_rsc')))))return false
 if([ENTRY,CONSENT,'/courses/masa-banishima/waitlist'].includes(p))return true
 if(/^\/payment-simulation\/[a-f0-9-]{36}$/.test(p)&&policy.starts===1){policy.intent??=p.split('/').pop();return p.endsWith('/'+policy.intent)}
 return p===`/payment-simulation/${policy.intent}/state`||/^\/(?:_next\/static|assets|fonts)\/[A-Za-z0-9_./%()~-]+$/.test(p)||/^\/courses\/masa-banishima\/(?:fonts\/)?[A-Za-z0-9_-]+\.(?:css|svg|png|jpg|webp|woff2)$/.test(p)||['/favicon.ico','/manifest.webmanifest','/icon.svg'].includes(p)
}
async function gateContext(ctx,env){
 if(env.STAGING_GATE_PASSWORD===undefined)return
 const next='/admin/api/users/login',form=await ctx.request.get(gate.formURL(next),{maxRedirects:0})
 assert.equal(form.status(),401)
 const cookies=await ctx.cookies();assert.equal(cookies.length,1);assert.equal(cookies[0].name,gate.CSRF)
 gate.parseForm(await form.text(),next,cookies[0].value)
 const response=await ctx.request.post(ORIGIN+gate.LOGIN,{headers:{Origin:ORIGIN,'Content-Type':'application/x-www-form-urlencoded'},data:gate.formBody(env.STAGING_GATE_PASSWORD,cookies[0].value,next),maxRedirects:0})
 gate.validateLogin(response.status(),(await response.headersArray()),next)
 const after=await ctx.cookies();assert.equal(after.length,1);assert.equal(after[0].name,gate.SESSION)
}
async function run(env=process.env){
 const {origin,hosted,shots}=settings(env)
 const qaRequire=createRequire('/srv/ops/qa/package.json')
 const {chromium}=qaRequire('playwright')
 fs.mkdirSync(shots,{recursive:true})
 const browser=await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
 const results=[]
 try{
 for(const journey of ['normal','conversion'])for(const outcome of ['failure','success']){
  const runID=registration.newRunID(),policy={origin,runID,journey,outcome,attempts:0,starts:0,finishes:0,intakes:0,intent:null,state:null}
  const ctx=await browser.newContext({baseURL:origin,viewport:{width:1280,height:900},serviceWorkers:'block'})
  try{
   assert.equal((await ctx.cookies()).length,0)
   await gateContext(ctx,env)
   let page,authorize,violation=null
   await ctx.route('**/*',async route=>{
    try{if(route.request().frame()!==page?.mainFrame())return route.abort()}catch{return route.abort()}
    return route.continue()
   })
   await ctx.routeWebSocket('**/*',socket=>socket.close())
   page=await ctx.newPage()
   const cdp=await ctx.newCDPSession(page)
   await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*'}]})
   cdp.on('Fetch.requestPaused',async event=>{
    try{
     const u=new URL(event.request.url),r=event.request
     if(u.origin==='https://accounts.google.com'&&u.pathname==='/o/oauth2/v2/auth'&&policy.attempts===1&&!authorize){authorize=u;await cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Aborted'});return}
     if(allowed(r,policy))await cdp.send('Fetch.continueRequest',{requestId:event.requestId})
     else{if(u.origin!==origin||r.method!=='GET'||event.resourceType==='Document')violation='request-denied:'+u.pathname;await cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Aborted'})}
    }catch(error){if(!/Invalid InterceptionId|Invalid interceptionId/i.test(error.message))violation='guard-failed';await cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'Aborted'}).catch(()=>{})}
   })
   await page.goto(origin+ENTRY,{waitUntil:'networkidle'})
   // Submit the same real OAuth attempt contract; no cookie/session injection.
   await page.evaluate(consent=>{const f=document.createElement('form');f.method='POST';f.action='/auth/google/attempt?next='+encodeURIComponent(consent);document.body.appendChild(f);f.submit()},CONSENT)
   for(let i=0;i<100&&!authorize;i++)await page.waitForTimeout(50)
   assert.ok(authorize,'OAuth authorization captured and blocked')
   assert.equal(authorize.searchParams.get('redirect_uri'),origin+'/auth/google/callback')
   policy.state=authorize.searchParams.get('state');assert.match(policy.state,/^[\w-]{43}$/)
   await page.goto(origin+'/auth/google/callback?'+new URLSearchParams({state:policy.state,code:registration.mockCode(runID,'login',policy.state)}),{waitUntil:'networkidle'})
   assert.equal(new URL(page.url()).pathname,ENTRY,'callback return / network guard '+(violation||'clear'))
   let screenshots=0
   const capture=async label=>{
    for(const width of [390,1280])for(const theme of ['light','dark']){
     await page.setViewportSize({width,height:width===390?844:900});await page.emulateMedia({colorScheme:theme})
     await page.evaluate(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
     await ctx.addCookies([{name:'tdspace-theme',value:theme,url:origin}])
     if(label!=='waitlist')await page.reload({waitUntil:'networkidle'})
     else await page.evaluate(mode=>{document.documentElement.toggleAttribute('data-dark',mode==='dark');document.documentElement.toggleAttribute('data-light',mode==='light')},theme)
     assert.equal(await page.locator(`html[data-${theme}]`).count(),1)
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
     if(label!=='waitlist')assert.equal(await page.locator('.simulation-main').getAttribute('lang'),'en')
     if(label!=='waitlist'){
      const controls=page.locator('.simulation-panel button, .simulation-panel a, .simulation-panel select')
      for(const control of await controls.all()){
       const height=await control.evaluate(el=>el.getBoundingClientRect().height);assert.ok(height>=44)
       if(await control.evaluate(el=>el.tagName!=='SELECT')){
        await control.hover()
        const ratio=await control.evaluate(el=>{
         const luminance=color=>{const values=color.match(/[\d.]+/g).slice(0,3).map(Number).map(n=>{n/=255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4});return .2126*values[0]+.7152*values[1]+.0722*values[2]}
         const style=getComputedStyle(el),a=luminance(style.color),b=luminance(style.backgroundColor);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
        });assert.ok(ratio>=4.5,'hover contrast')
       }
      }
     }
     await registration.screenshot(page,shots,`${journey}-${outcome}-${label}-${width}-${theme}.png`,{fullPage:false});screenshots++
    }
   }
   await capture('consent')
   await page.locator('select[name=journey]').selectOption(journey)
   await page.getByLabel('First name',{exact:true}).fill('Synthetic')
   await page.getByLabel('Last name',{exact:true}).fill('Test')
   await page.locator('input[name=safety]').check()
   await page.getByRole('button',{name:'Continue',exact:true}).click()
   await page.waitForURL(/\/payment-simulation\/[a-f0-9-]{36}$/)
   const evidence=async()=>{
    const response=await page.evaluate(async id=>{const r=await fetch('/payment-simulation/'+id+'/state',{cache:'no-store'});return {status:r.status,body:await r.json()}},policy.intent)
    assert.equal(response.status,200);return response.body
   }
   assert.equal((await evidence()).access,0)
   await capture('choice')
   const button=page.getByRole('button',{name:outcome==='success'?'Success':'Failure',exact:true})
   await button.focus();assert.equal(await button.evaluate(el=>el===document.activeElement),true)
   await button.press('Enter')
   await page.getByRole('status').filter({hasText:outcome==='success'?'Success':'Failure'}).waitFor()
   await capture('result')
   const state=await evidence()
   assert.equal(state.price_minor,36000);assert.equal(state.currency,'ILS');assert.equal(state.provider,'simulation')
   if(env.GROW_MAKE_PAYMENTS_ENABLED==='true'){assert.equal(state.contract_version,'grow-make-v1');assert.match(state.grow_make_reference,/^[a-f0-9]{32}$/)}else{assert.equal(state.contract_version,undefined);assert.equal(state.grow_make_reference,undefined)}
   assert.equal(state.access,outcome==='success'?1:0);assert.equal(state.outcome,outcome==='success'?'enrolled':'not_paid')
   assert.equal(state.public_mode,'waitlist');assert.equal(state.journey,journey)
   assert.equal(state.waitlist,journey==='conversion'?(outcome==='success'?'converted':'waiting'):null)
   assert.equal(state.invitation,journey==='conversion'?(outcome==='success'?'redeemed':'active'):'none')
   await page.goto(origin+'/courses/masa-banishima/waitlist',{waitUntil:'networkidle'})
   assert.ok(await page.locator('form.waitlist-form').count()>0,'public intake remains open')
   await page.locator('input[name=fullName]').fill('Synthetic Intake')
   await page.locator('input[name=email]').fill(`payment-intake-${runID}@example.invalid`)
   const submitted=page.waitForResponse(r=>new URL(r.url()).pathname==='/courses/masa-banishima/waitlist/submit')
   await page.locator('form.waitlist-form button[type=submit]').click()
   assert.equal((await submitted).status(),200)
   await page.locator('.waitlist-confirmation').waitFor()
   await capture('waitlist')
   assert.equal(violation,null)
   results.push({journey,choice:outcome,screenshots,...state})
  }finally{await ctx.close()}
 }
 fs.writeFileSync(path.join(shots,'results.json'),JSON.stringify({hosted,results},null,2))
 console.log('PASS 4 real browser journeys; normal/conversion success/failure; 64 screenshots; 360 ILS; public intake submitted; outbound browser hops blocked')
 }finally{await browser.close()}
}
module.exports={settings,allowed,run}
if(require.main===module)run().catch(()=>{console.error('Payment simulation QA failed (details suppressed)');process.exitCode=1})
