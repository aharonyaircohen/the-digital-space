'use strict'
// Read-only live checks. Compare raw DOM text without trimming/normalization.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const base=process.env.SITE_BASE_URL,out=process.env.SITE_SHOTS,baseline=process.env.JOURNEY_BASELINE
assert.ok(base&&['127.0.0.1','course-hub-private-preview.onrender.com'].includes(new URL(base).hostname))
assert.ok(out&&path.isAbsolute(out)&&baseline&&path.isAbsolute(baseline))
const journey='/courses/masa-banishima'
;(async()=>{
 const browser=await chromium.launch(chromiumLaunchOptions()),result={cells:[],mutations:0,liveMatch:false}
 try {
  fs.mkdirSync(out,{recursive:true})
  let original=process.argv.includes('--baseline')?null:JSON.parse(fs.readFileSync(baseline,'utf8'))
  for(const width of [375,390,1280])for(const theme of ['light','dark']){
  const context=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'})
  await context.route('**/*',route=>{const r=route.request(),u=new URL(r.url());return u.origin===new URL(base).origin&&['GET','HEAD'].includes(r.method())?route.continue():route.abort()})
  const page=await context.newPage()

   await page.setViewportSize({width,height:900})
   await page.emulateMedia({colorScheme:theme,reducedMotion:'reduce'})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
   await context.addInitScript(theme=>{localStorage.setItem('tdspace-preview-theme',theme)},theme)
   assert.equal((await page.goto(base+journey,{waitUntil:'networkidle',timeout:45000})).status(),200)
   assert.equal(new URL(page.url()).pathname,journey)
   assert.equal(await page.locator('html').getAttribute('data-'+theme),'')
   const snapshot=await page.evaluate(()=>{
    const nodes=[document.querySelector('main'),document.querySelector('footer')]
    return nodes.map(node=>({text:node.textContent,links:[...node.querySelectorAll('a')].map(a=>[a.getAttribute('href'),a.textContent]),
     labels:[...node.querySelectorAll('[aria-label]')].map(a=>[a.tagName,a.getAttribute('aria-label')])}))
   })
   if(!original){original=snapshot;fs.writeFileSync(baseline,JSON.stringify(snapshot,null,2))}
   assert.deepEqual(snapshot,original,'Verbatim legacy text/links/labels must match character for character')
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow')
   await page.addScriptTag({path:process.env.AXE_PATH})
   const violations=await page.evaluate(async()=>{const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}});return r.violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>({id:v.id,impact:v.impact,count:v.nodes.length}))})
   assert.deepEqual(violations,[])
   // Match the existing shared screenshot policy for public names and emails.
   const mask=page.locator('.guide-note strong')
   await page.screenshot({path:path.join(out,'journey-'+width+'-'+theme+'.png'),fullPage:true,mask:[mask]})
   const faq=page.locator('#faq details').first();await faq.locator('summary').focus();await page.keyboard.press('Enter');assert.ok(await faq.getAttribute('open')!==null)
   await page.locator('.hero-copy a[href="#details"]').click();assert.equal(new URL(page.url()).hash,'#details')
   result.cells.push({width,theme,verbatim:true,axeSeriousCritical:violations.length})
   await context.close()
  }
  result.liveMatch=true
  console.log('PASS journey CMS '+JSON.stringify(result))
 }finally{fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'journey-cms.json'),JSON.stringify(result,null,2));await browser.close()}
})().catch(error=>{console.error(error.name+': '+String(error.message).slice(0,200));process.exitCode=1})
