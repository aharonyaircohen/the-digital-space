// Actual Payload HTTP/session/draft proof, restricted to retained synthetic loopback fixtures.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
const base=new URL(process.env.CONVERSION_QA_BASE||'')
assert.equal(base.hostname,'127.0.0.1');assert.equal(base.protocol,'http:')
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const courseId=Number(process.env.CONVERSION_QA_COURSE_ID)
assert.ok(Number.isSafeInteger(courseId)&&courseId>0)
const email=process.env.CONVERSION_QA_ADMIN_EMAIL||'',password=process.env.CONVERSION_QA_PASSWORD||''
assert.match(email,/@example\.invalid$/);assert.ok(password)
const out=process.env.CONVERSION_QA_OUT
assert.ok(out&&path.isAbsolute(out));await mkdir(out,{recursive:true})
process.env.PLAYWRIGHT_BROWSERS_PATH||='/srv/ops/qa/browsers'
const {chromium}=createRequire('/srv/ops/qa/package.json')('playwright')
const browser=await chromium.launch({headless:true,args:['--disable-dev-shm-usage','--disable-partial-raster']})
const evidence=[]
try {
 for(const width of [390,1280])for(const theme of ['light','dark']) {
  const ctx=await browser.newContext({viewport:{width,height:844},colorScheme:theme,serviceWorkers:'block'})
  let external=0
  await ctx.route('**/*',route=>{
   if(new URL(route.request().url()).origin!==base.origin){external++;return route.abort()}
   return route.continue()
  })
  await ctx.addCookies([{name:'payload-theme',value:theme,url:base.origin}])
  const login=await ctx.request.post(base.origin+'/admin/api/users/login',{headers:{Origin:base.origin},data:{email,password}})
  assert.equal(login.status(),200,'Synthetic Admin login')
  const record=await ctx.request.get(base.origin+'/admin/api/courses/'+courseId)
  assert.equal(record.status(),200);assert.match((await record.json()).slug,/^synthetic-conversion-/)
  const page=await ctx.newPage()
  await page.goto(base.origin+'/admin/waitlist-conversion?course='+courseId,{waitUntil:'networkidle',timeout:45000})
  await page.locator('[data-conversion-workspace]').waitFor({timeout:15000})
  await page.getByText('State: draft.',{exact:false}).waitFor({timeout:15000})
  assert.equal((await page.locator('html').getAttribute('dir')).toLowerCase(),'ltr')
  assert.equal(await page.locator('html').getAttribute('lang'),'en')
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
  const root=page.locator('[data-conversion-workspace]')
  assert.equal(await root.locator('.conversion-steps li').count(),4,'Four progress steps')
  assert.equal(await root.locator('[aria-current=step]').count(),1,'One current step')
  assert.equal(await root.locator('.conversion-metrics > div').count(),3,'Summary metrics')
  assert.equal(await root.locator('.conversion-card').count(),1,'Active step has a card')
  assert.ok(await root.locator('.conversion-state').innerText(),'Offering status badge')
  const back=page.getByRole('button',{name:'Back to draft',exact:true});if(await back.isVisible())await back.click()
  const minimum=page.getByLabel('Recommended minimum (advisory)',{exact:true})
  if(await minimum.isVisible()) {
   assert.equal(await root.locator('[aria-current=step]').getAttribute('data-step-state'),'current')
   assert.equal(await minimum.evaluate(el=>Math.round(el.getBoundingClientRect().width)===Math.round(el.parentElement.getBoundingClientRect().width)),true,'Full-width Payload field')
   await minimum.fill('2')
   await page.getByRole('button',{name:'Next',exact:true}).click()
   assert.equal(await root.locator('[data-step-state=completed]').count(),1,'First step completed')
   await page.getByRole('button',{name:'Save draft',exact:true}).click()
   await page.waitForFunction(()=>document.querySelector('[role=alert]')||[...document.querySelectorAll('[role=status]')].some(e=>e.textContent.includes('Action recorded')))
   const alert=page.locator('[data-conversion-workspace] [role=alert]');if(await alert.count())throw Error('Draft mutation failed: '+await alert.innerText())
  }
  await page.reload({waitUntil:'networkidle'})
  await page.locator('[data-conversion-workspace]').waitFor()
  const workspace=await ctx.request.get(base.origin+'/admin/api/waitlist-conversion/courses/'+courseId)
  assert.equal(workspace.status(),200)
  const data=await workspace.json()
  assert.equal(data.offering.state,'draft');assert.equal(data.offering.starts_at,null)
  assert.equal(Number(data.offering.recommended_minimum),2)
  const denied=await ctx.request.post(base.origin+'/admin/api/waitlist-conversion/courses/'+courseId+'/command',{
   headers:{Origin:base.origin,'Sec-Fetch-Site':'same-origin'},data:{csrf:'invalid',commandId:crypto.randomUUID(),expectedRevision:data.offering.revision,action:'confirm'},
  })
  assert.equal(denied.status(),403)
  const foreign=await ctx.request.post(base.origin+'/admin/api/waitlist-conversion/courses/'+courseId+'/command',{
   headers:{Origin:'https://other.invalid','Sec-Fetch-Site':'cross-site'},data:{csrf:data.csrf,commandId:crypto.randomUUID(),expectedRevision:data.offering.revision,action:'confirm'},
  })
  assert.equal(foreign.status(),403)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  assert.equal(/[\u0590-\u05ff]/.test(await page.locator('[data-conversion-workspace]').innerText()),false)
  const undersized=await root.locator('button,select,input:not([type=checkbox]),label:has(input[type=checkbox]),summary,a').evaluateAll(elements=>elements.filter(el=>el.getClientRects().length&&el.getBoundingClientRect().height<44).map(el=>el.textContent))
  assert.deepEqual(undersized,[],'Touch targets are at least 44px')
  assert.equal(await root.locator('button.conversion-danger').innerText(),'Cancel and close access')
  await page.keyboard.press('Tab')
  await page.screenshot({path:path.join(out,`payload-admin-${width}-${theme}.png`),fullPage:true})
  assert.equal(external,0)
  evidence.push({width,theme,actualPayload:true,authenticatedAdmin:true,persistedDraft:true,clockAbsent:true,csrfRejected:true,crossOriginRejected:true,english:true,ltr:true,overflow:false,externalRequests:external})
  await ctx.close()
 }
 const anonymous=await browser.newContext()
 const denied=await anonymous.request.get(base.origin+'/admin/api/waitlist-conversion/courses/'+courseId)
 assert.equal(denied.status(),403);await anonymous.close()
 await writeFile(path.join(out,'actual-admin-evidence.json'),JSON.stringify({scenarios:evidence,anonymousRejected:true},null,2))
 console.log('PASS actual Payload Admin: 4 width/theme scenarios, persisted draft, absent clock, CSRF/origin/anonymous rejection; no delivery')
} finally {await browser.close()}
