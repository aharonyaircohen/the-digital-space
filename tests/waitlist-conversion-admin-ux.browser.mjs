// Real component + installed Payload stylesheet, in-memory HTTP fixtures only.
// This does not substitute for an authenticated live Payload screenshot review.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import {build} from 'esbuild'
import {compile} from 'sass'

assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const out=process.env.CONVERSION_UX_SHOTS
assert.ok(out&&path.isAbsolute(out))
await mkdir(out,{recursive:true})
const scratch=process.env.TMPDIR
assert.ok(scratch&&path.isAbsolute(scratch))
const buildDir=path.join(scratch,'conversion-ux-build')
await mkdir(buildDir,{recursive:true})
await writeFile(path.join(buildDir,'auth.js'),'export const useAuth=()=>({user:{role:"admin",disabled:false}})')
await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {WaitlistConversionView} from './app/(payload)/admin/_components/waitlist-conversion.tsx';createRoot(document.getElementById('root')).render(React.createElement(WaitlistConversionView));`,resolveDir:process.cwd(),loader:'tsx'},outfile:path.join(buildDir,'bundle.js'),bundle:true,format:'iife',jsx:'automatic',alias:{'@payloadcms/ui':path.join(buildDir,'auth.js')},define:{'process.env.NODE_ENV':'"development"'}})
const payloadCSS=compile('node_modules/@payloadcms/ui/dist/scss/app.scss',{silenceDeprecations:['import','global-builtin','color-functions','legacy-js-api'],logger:{warn(){},debug(){}}}).css
const server=http.createServer(async(req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname
 if(pathname==='/payload.css'){res.setHeader('Content-Type','text/css');res.end(payloadCSS);return}
 if(pathname==='/bundle.css'||pathname==='/bundle.js'){
  res.setHeader('Content-Type',pathname.endsWith('.css')?'text/css':'text/javascript')
  res.end(await readFile(path.join(buildDir,pathname.slice(1))));return
 }
 res.setHeader('Content-Type','text/html')
 res.end('<!doctype html><html lang="en" dir="ltr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/payload.css"><link rel="stylesheet" href="/bundle.css"><body><div id="root"></div><script src="/bundle.js"></script></body></html>')
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin=`http://127.0.0.1:${server.address().port}`
process.env.PLAYWRIGHT_BROWSERS_PATH||='/srv/ops/qa/browsers'
const {chromium}=createRequire('/srv/ops/qa/package.json')('playwright')
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
const evidence=[]
try {
 for(const width of [390,1280])for(const theme of ['light','dark']){
  const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'})
  page.on('pageerror',error=>console.error('Fixture page error:',error.message))
  await page.addInitScript(theme=>document.addEventListener('DOMContentLoaded',()=>document.documentElement.setAttribute('data-theme',theme)),theme)
  let offering=null, batches=[], disabled=false, delay=0, external=0, posts=[]
  const preview={digest:'a'.repeat(64),snapshot:{kind:'opening',deadline:'25/12/2026 20:00',recipients:[{id:1}],next:null},sample:{subject:'Approved subject',html:'<html dir="ltr"><body><p>Approved content fixture</p></body></html>'},fallback:{subject:'Approved subject',html:'<p>Approved fallback fixture</p>'}}
  await page.route('**/*',async route=>{
   const request=route.request(), url=new URL(request.url())
   if(url.origin!==origin){external++;return route.abort()}
   if(!url.pathname.startsWith('/admin/api/'))return route.continue()
   if(delay)await new Promise(resolve=>setTimeout(resolve,delay))
   if(disabled)return route.fulfill({status:503,json:{error:'conversion_disabled'}})
   const body=request.method()==='POST'?request.postDataJSON():{}
   let value
   if(request.method()==='POST')posts.push({path:url.pathname,body})
   if(url.pathname.endsWith('/command')){
    if(body.action==='save')offering={id:1,state:'draft',revision:1,priority:body.priority,cohort_id:body.cohortId,recommended_minimum:body.recommendedMinimum,expires_at:null}
    if(body.action==='confirm')offering={...offering,state:'ready',revision:2}
    value={}
   }else if(url.pathname.endsWith('/preview')||url.pathname.endsWith('/batch'))value=preview
   else if(url.pathname.endsWith('/prepare')){value={id:1,digest:preview.digest};batches=[{...value,kind:'opening',status:'prepared'}]}
   else if(url.pathname.endsWith('/recipients'))value={recipients:[{id:1,email:'qa@example.invalid',status:'held',reason:'Transport disabled',attempts:0}],next:null}
   else value={offering,csrf:'fixture-csrf',now:'2026-12-23T00:00:00Z',cohorts:[{id:8,label:'Retained delivery',delivery_type:'live'}],counts:[{status:'waiting',count:24}],batches,manualAcknowledgment:'I approve this exact snapshot.'}
   return route.fulfill({json:value})
  })
  const shot=async label=>{
   const root=page.locator('[data-conversion-workspace]')
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${label}: no page overflow`)
   assert.equal(await root.locator('.conversion-steps li').count(),4)
   assert.equal(await root.locator('[aria-current=step]').count(),1)
   const small=await root.locator('button,select,input:not([type=checkbox]),label:has(input[type=checkbox]),summary,a').evaluateAll(elements=>elements.filter(el=>el.getClientRects().length&&el.getBoundingClientRect().height<44).map(el=>el.textContent))
   assert.deepEqual(small,[],`${label}: 44px touch targets`)
   assert.equal(await root.evaluate(el=>getComputedStyle(el).direction),'ltr')
   await page.screenshot({path:path.join(out,`${label}-${width}-${theme}.png`),fullPage:true})
  }
  await page.goto(origin+'/admin/waitlist-conversion?course=8',{waitUntil:'networkidle'})
  await page.getByText('Loading workspace…',{exact:false}).waitFor({state:'hidden'})
  await page.locator('[data-conversion-workspace] select').waitFor()
  const select=page.locator('[data-conversion-workspace] select').first()
  await select.selectOption('8')
  assert.equal(await select.evaluate(el=>getComputedStyle(el).minBlockSize),'44px')
  assert.notEqual(await select.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)','Payload field background resolves')
  await shot('step-1')
  await page.getByRole('button',{name:'Next',exact:true}).click()
  await shot('step-2')
  delay=250
  const save=page.getByRole('button',{name:'Save draft',exact:true})
  await save.click()
  await page.locator('.conversion-busy').waitFor()
  assert.equal(await save.isDisabled(),true)
  await shot('busy')
  delay=0
  await page.getByText('State: draft.',{exact:true}).waitFor()
  await page.locator('.conversion-busy').waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Confirm opening',exact:true}).click()
  await page.getByText('State: ready.',{exact:true}).waitFor()
  await page.locator('.conversion-busy').waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Preview opening batch',exact:true}).click()
  await page.locator('#conversion-step-3').waitFor()
  await page.locator('.conversion-busy').waitFor({state:'hidden'})
  assert.equal(await page.locator('iframe').first().getAttribute('sandbox'),'')
  await shot('step-3')
  await page.getByRole('button',{name:'Prepare exact snapshot',exact:true}).click()
  const launch=page.getByRole('button',{name:'Approve and launch exact batch',exact:true})
  await launch.waitFor()
  await page.locator('.conversion-busy').waitFor({state:'hidden'})
  assert.equal(await launch.isDisabled(),true)
  await page.getByRole('checkbox').nth(0).check()
  assert.equal(await launch.isDisabled(),true)
  await page.getByRole('checkbox').nth(1).check()
  assert.equal(await launch.isEnabled(),true)
  await shot('step-4')
  await page.getByRole('button',{name:'Review recipient results',exact:true}).click()
  await page.locator('.conversion-results').waitFor()
  await page.locator('.conversion-busy').waitFor({state:'hidden'})
  await shot('results')
  offering={...offering,state:'priority_open',expires_at:'2026-12-22T00:00:00Z'}
  await page.getByRole('button',{name:'Refresh',exact:true}).click()
  await page.locator('.conversion-expired').waitFor()
  await page.locator('.conversion-busy').waitFor({state:'hidden'})
  await shot('expired')
  disabled=true
  await page.reload({waitUntil:'networkidle'})
  await page.getByRole('alert').waitFor()
  assert.match(await page.getByRole('alert').innerText(),/Waitlist conversion is currently disabled on this environment\./)
  await page.getByText('Technical details',{exact:true}).click()
  assert.equal(await page.locator('[role=alert] code').innerText(),'conversion_disabled')
  await shot('disabled')
  assert.equal(external,0)
  assert.equal(posts.some(post=>/approve|dispatch|delivery-reconcile/.test(post.path)),false,'No delivery-related action executed')
  assert.ok(posts.every(post=>post.body.csrf==='fixture-csrf'))
  evidence.push({width,theme,screens:8,noOverflow:true,touchTargets44:true,englishLTR:true,acknowledgmentsGated:true,externalRequests:external,actualComponent:true,installedPayloadCSS:true,authenticatedPayload:false})
  await page.close()
 }
 await writeFile(path.join(out,'evidence.json'),JSON.stringify(evidence,null,2))
 console.log('PASS 32 screenshots: actual component + Payload CSS, mocked API; 390/1280 light/dark, all steps, busy/error/results/expiry, no overflow, 44px targets, no delivery')
} finally {await browser.close();await new Promise(resolve=>server.close(resolve))}
