'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Read-only local build case, no credentials or provider actions.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {chromium}=require('playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const base=process.env.SITE_BASE_URL, out=process.env.SITE_SHOTS
assert.equal(base,'http://127.0.0.1:8992');assert.ok(out&&path.isAbsolute(out))
;(async()=>{
 fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch(chromiumLaunchOptions());const cells=[]
 try{
 for(const width of[390,1280])for(const theme of['light','dark']){
 const context=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
 await context.addCookies([{name:'tdspace-theme',value:theme,url:base}]);await context.addInitScript(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
 await context.route('**/*',route=>{const r=route.request(),u=new URL(r.url());return ['GET','HEAD'].includes(r.method())&&(u.origin===base||u.hostname==='images.unsplash.com')?route.continue():route.abort()})
 const page=await context.newPage()
 for(const[name,route]of[['home','/'],['courses','/courses'],['water','/water'],['enroll','/courses/chronic-dehydration/enroll']]){
  const response=await page.goto(base+route,{waitUntil:'networkidle',timeout:60000});assert.equal(response.status(),200,route)
  await page.evaluate(()=>document.fonts.ready)
  const text=await page.locator('body').innerText();assert.doesNotMatch(text,new RegExp('['+String.fromCharCode(171,187)+']'))
  assert.doesNotMatch(text,/\*\*/);assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow')
  if(name==='water'){
   assert.equal(await page.locator('main form').count(),0);assert.equal(await page.locator('#water-updates').count(),0)
   assert.equal(await page.locator('h1').innerText(),'מים מרווים - סדרה על התייבשות כרונית')
   assert.equal(await page.getByRole('link',{name:'לצפייה בסדרה',exact:false}).count(),1)
   assert.equal(await page.getByRole('link',{name:'לצפייה בסדרה',exact:false}).getAttribute('href'),'/courses/chronic-dehydration/enroll')
   assert.doesNotMatch(text,/קורס בהכנה/)
  }
  if(name==='home'||name==='courses'){
   const card=page.locator('.site-course-card').filter({has:page.locator('a[href="/courses/chronic-dehydration/enroll"]')})
   assert.equal(await card.count(),1);assert.ok((await card.innerText()).includes('סדרה דיגיטלית'));assert.ok((await card.innerText()).includes('פתוח בחינם'))
   assert.ok((await card.innerText()).includes('עשרה פרקים על התייבשות כרונית בשגרה, על צמא שקט ועל ההבדל בין לשתות מים לבין רוויה של הגוף.'))
  }
  if(name==='enroll')assert.ok(text.includes('הסדרה פתוחה בחינם. נכנסים עם חשבון Google ומתחילים לצפות מיד.'))
  const emphasis=await page.locator('.text-emphasis').evaluateAll(nodes=>nodes.map(n=>({weight:getComputedStyle(n).fontWeight,font:getComputedStyle(n).fontFamily,color:getComputedStyle(n).color})))
  assert.ok(emphasis.every(x=>x.weight==='600'))
  const file=`${name}-${width}-${theme}`
  await page.screenshot({path:path.join(out,file+'.png'),fullPage:false});await page.screenshot({path:path.join(out,file+'-full.png'),fullPage:true})
  cells.push({name,route,width,height:width===390?844:900,theme,status:response.status(),emphasis,overflow:false,guillemets:0})
 }
 await context.close()
 }
 fs.writeFileSync(path.join(out,'ui-results.json'),JSON.stringify({ok:true,cells,mutations:0,providerActions:0},null,2));console.log('PASS 16 page/theme/width cells; 32 viewport/full screenshots; RTL, no overflow, zero marks, 600 emphasis, water form removed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})
