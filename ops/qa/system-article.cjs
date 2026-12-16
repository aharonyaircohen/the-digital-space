'use strict'
// Read-only on staging; native editorial mutations require owned loopback proof.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const base=process.env.SITE_BASE_URL,out=process.env.SITE_SHOTS
assert.ok(base&&['127.0.0.1','course-hub-private-preview.onrender.com'].includes(new URL(base).hostname))
assert.ok(out&&path.isAbsolute(out))
const expected=JSON.parse(fs.readFileSync(path.join(process.env.SITE_SOURCE,'content/manual-ro-vortex.json'))).markdown
;(async()=>{
 const browser=await chromium.launch(chromiumLaunchOptions()),result={nativeDraftPublish:false,cells:[],mutations:0}
 try {
  const context=await browser.newContext({serviceWorkers:'block'}),local=new URL(base).hostname==='127.0.0.1'
  await context.route('**/*',route=>{const r=route.request(),u=new URL(r.url()),write=local&&process.env.SYSTEM_ARTICLE_CREDENTIALS&&['POST','PATCH'].includes(r.method())&&(u.pathname==='/admin/api/users/login'||/^\/admin\/api\/(site-systems|payload-preferences|payload-locked-documents)(?:\/|$)/.test(u.pathname));return u.origin===new URL(base).origin&&(['GET','HEAD'].includes(r.method())||write)?route.continue():route.abort()})
  const page=await context.newPage(),articlePath='/systems/manual-ro-vortex'
  if(local&&process.env.SYSTEM_ARTICLE_CREDENTIALS){
   const credentials=JSON.parse(fs.readFileSync(process.env.SYSTEM_ARTICLE_CREDENTIALS))
   assert.ok(credentials.email.endsWith('@example.invalid'))
   const login=await context.request.post(base+'/admin/api/users/login',{data:credentials});assert.equal(login.status(),200)
   const systems=await context.request.get(base+'/admin/api/site-systems?where[slug][equals]=manual-ro-vortex&depth=0')
   const system=(await systems.json()).docs[0];assert.equal(system.article,expected)
   await page.goto(base+'/admin/collections/site-systems/'+system.id,{waitUntil:'networkidle'})
   await page.locator('#field-article').fill(expected+'\n\nOwned QA draft')
   const draft=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/site-systems/'+system.id))
   await page.getByRole('button',{name:'שמור טיוטה',exact:true}).click();assert.equal((await draft).status(),200)
   await page.goto(base+articlePath,{waitUntil:'networkidle'});assert.ok(!(await page.locator('article').innerText()).includes('Owned QA draft'))
   await page.goto(base+'/admin/collections/site-systems/'+system.id,{waitUntil:'networkidle'})
   const publish=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().includes('/site-systems/'+system.id))
   await page.getByRole('button',{name:'פרסם שינויים',exact:true}).click();assert.equal((await publish).status(),200)
   await page.goto(base+articlePath,{waitUntil:'networkidle'});assert.ok((await page.locator('article').innerText()).includes('Owned QA draft'))
   const restored=await context.request.patch(base+'/admin/api/site-systems/'+system.id,{data:{article:expected,_status:'published'}});assert.equal(restored.status(),200)
   result.nativeDraftPublish=true;result.mutations=3
  }
  fs.mkdirSync(out,{recursive:true})
  for(const width of [375,1280]){
   await page.setViewportSize({width,height:900});assert.equal((await page.goto(base+articlePath,{waitUntil:'networkidle'})).status(),200)
   const lines=expected.trim().split(/\n+/).map(line=>line.replace(/^#{1,2} |^- |^\d+\. /g,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1'))
   assert.deepEqual((await page.locator('article').innerText()).split(/\n+/).filter(Boolean),lines)
   assert.deepEqual(await page.locator('article a').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),[...expected.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(m=>m[1]))
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await page.screenshot({path:path.join(out,'system-article-'+width+'.png'),fullPage:true});result.cells.push({width,verbatim:true})
  }
  console.log('PASS SYSTEM_ARTICLE '+JSON.stringify(result))
 } finally {fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'system-article.json'),JSON.stringify(result,null,2));await browser.close()}
})().catch(error=>{console.error(String(error.message).slice(0,500));process.exitCode=1})
