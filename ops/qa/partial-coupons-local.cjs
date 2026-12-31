/* eslint-disable @typescript-eslint/no-require-imports -- Standalone offline acceptance runner. */
// Owned local fixture only. No hosted origins, provider requests, login or writes.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{pathToFileURL}=require('node:url')
async function main(){
 const repo=process.env.T146_REPO,job=process.env.T146_JOB
 if(!repo||!job)throw Error('Explicit repository and job directories required')
 const {chromium}=require('/srv/ops/qa/node_modules/playwright')
 const {consentMarkup}=await import(pathToFileURL(path.join(repo,'tests/helpers/offering-consent-page.mjs')).href)
 process.env.PAYLOAD_SECRET='synthetic-ui-secret-at-least-32-characters'
 const variants={split:await consentMarkup({checkoutReady:true,checkboxLabel:'Approved short label'}),fallback:await consentMarkup({checkoutReady:true}),price:await consentMarkup({user:{id:9,role:'learner'},query:{intent:'00000000-0000-4000-8000-000000000000'},intentRow:{expected_amount_minor:'100',payment_url:'https://sandbox.grow.link/synthetic'}})}
 const tokens=await fs.readFile(path.join(repo,'app/tokens.css'),'utf8')
 await fs.mkdir(path.join(job,'shots'),{recursive:true})
 const browser=await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
 try{
 for(const width of [390,1280])for(const theme of ['light','dark'])for(const [variant,markup]of Object.entries(variants)){
  const page=await browser.newPage({viewport:{width,height:950},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
  await page.route('**/*',async r=>{
   const url=new URL(r.request().url())
   if(url.origin!=='http://127.0.0.1:8896'||r.request().method()!=='GET')return r.abort()
   if(url.pathname==='/fixture')return r.fulfill({contentType:'text/html',body:markup.replace('<html lang="he" dir="rtl">',`<html lang="he" dir="rtl" data-${theme}>`).replace('<body>',`<head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}</style></head><body>`)})
   if(!/^\/courses\/masa-banishima\/[a-zA-Z0-9/._-]+$/.test(url.pathname)||url.pathname.includes('..'))return r.abort()
   const file=path.join(repo,'public',url.pathname)
   return r.fulfill({body:await fs.readFile(file),contentType:file.endsWith('.css')?'text/css':'font/woff2'})
  })
  await page.goto('http://127.0.0.1:8896/fixture');await page.evaluate(()=>document.fonts.ready)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  if(variant!=='price'){
   assert.equal(await page.locator('[name=safety]').isChecked(),false)
   assert.equal(await page.locator('[name=marketing]').isChecked(),false)
   assert.equal(await page.locator('[name=safety]').getAttribute('required'),'')
   if(variant==='split')assert.equal(await page.locator('.consent-safety').textContent(),'Approved short label')
   else assert.equal(await page.locator('.consent-safety').textContent(),'Approved fixture consent')
  }else{assert.match(await page.locator('main p').textContent(),/1[.,]00/);assert.equal(await page.locator('main a').getAttribute('href'),'https://sandbox.grow.link/synthetic')}
  await page.screenshot({path:path.join(job,'shots',`${variant}-${width}-${theme}.png`),fullPage:true})
  await page.close()
 }
 console.log('PASS actual shared JSX fixture: split/fallback/1-ILS confirmation at 390/1280 light/dark; unchecked required safety, unchanged marketing, no overflow; all provider traffic blocked')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
