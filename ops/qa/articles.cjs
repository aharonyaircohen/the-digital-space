'use strict'
// Read-only user journeys on staging: exact text, list/filter, SEO and media.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require(process.env.PLAYWRIGHT_CORE||'playwright')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const base=process.env.SITE_BASE_URL,out=process.env.SITE_SHOTS,root=process.env.ARTICLE_SOURCE_ROOT
assert.ok(base&&['127.0.0.1','course-hub-private-preview.onrender.com'].includes(new URL(base).hostname))
assert.ok(out&&path.isAbsolute(out)&&root&&path.isAbsolute(root))
const source=JSON.parse(fs.readFileSync(path.join(root,'index.json'),'utf8')).posts
;(async()=>{
 const browser=await chromium.launch(chromiumLaunchOptions()),result={cells:[],mutations:0}
 try{
  fs.mkdirSync(out,{recursive:true})
  for(const width of [390,1280])for(const theme of ['light','dark']){
   const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
   await context.route('**/*',r=>['GET','HEAD'].includes(r.request().method())?r.continue():r.abort())
   const page=await context.newPage(),errors=[]
   page.on('pageerror',()=>errors.push('pageerror'))
   assert.equal((await page.goto(base+'/articles',{waitUntil:'networkidle',timeout:60000})).status(),200)
   assert.equal(await page.locator('.article-list li').count(),29)
   assert.equal(await page.locator('.brand-footer a').count(),4)
   for(const [topic,count] of [['מים',13],['תודעה',11],['תזונה',3],['בריאות',2]]){
    await page.locator('.article-topics a').filter({hasText:new RegExp('^'+topic+'$')}).click()
    await page.waitForURL(url=>url.searchParams.get('topic')===topic)
    await page.waitForFunction(count=>document.querySelectorAll('.article-list li').length===count,count)
    assert.equal(await page.locator('.article-list li').count(),count)
   }
   for(const id of [5007,4564,4961]){
    assert.equal((await page.goto(base+'/articles/'+id,{waitUntil:'networkidle',timeout:60000})).status(),200)
    assert.equal(await page.locator('.brand-footer a').count(),4)
    const item=source.find(s=>s.wordpress_id===id),html=fs.readFileSync(path.join(root,item.path,'source.html'),'utf8')
    const expected=await page.evaluate(html=>{const d=document.createElement('div');d.innerHTML=html;d.querySelectorAll('style,script').forEach(n=>n.remove());return d.textContent},html)
    assert.equal(await page.locator('.article-body').textContent(),expected,'Character-for-character text '+id)
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),(process.env.SITE_CANONICAL_ORIGIN||base)+'/articles/'+id)
    assert.ok(await page.locator('meta[property="og:image"]').getAttribute('content'))
    assert.ok(await page.locator('.article-hero').evaluate(i=>i.complete&&i.naturalWidth>0))
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow')
    await page.addScriptTag({path:process.env.AXE_PATH})
    const violations=await page.evaluate(async()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,count:v.nodes.length})))
    assert.deepEqual(violations,[])
    await page.screenshot({path:path.join(out,'article-'+id+'-'+width+'-'+theme+'.png'),fullPage:true})
   }
   assert.deepEqual(errors,[])
   result.cells.push({width,theme,list:29,filters:4,samples:3,axe:0,text:true})
   await context.close()
  }
  console.log('PASS articles '+JSON.stringify(result))
 }finally{fs.writeFileSync(path.join(out,'articles.json'),JSON.stringify(result,null,2));await browser.close()}
})().catch(e=>{console.error(e.name+': '+String(e.message).slice(0,200));process.exitCode=1})
