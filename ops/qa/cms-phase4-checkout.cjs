'use strict'
// Read-only visual proof. Parent runs against a synthetic course in an owned DB.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
async function run({origin,slug,out,scenario='closed'}) {
 const url=new URL(origin)
 assert.equal(url.hostname,'127.0.0.1','Owned loopback preview only')
 assert.match(slug,/^synthetic-[a-z0-9-]+$/)
 const browser=await chromium.launch(chromiumLaunchOptions())
 try {
  await fs.mkdir(out,{recursive:true})
  for(const width of [390,1280])for(const theme of ['light','dark']){
   const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'})
   await context.addInitScript(theme=>localStorage.setItem('tds-theme',theme),theme)
   await context.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url())
    return target.origin===url.origin&&request.method()==='GET'?route.continue():route.abort()
   })
   const page=await context.newPage(),errors=[]
   page.on('pageerror',error=>errors.push(error.message))
   const paths=scenario==='screening'?['','/screening','/screening/stop']:scenario==='interest'?['','/interest','/welcome']:['','/consent','/welcome']
   for(const path of paths){
    const response=await page.goto(`${url.origin}/courses/${slug}${path}`,{waitUntil:'networkidle'})
    assert.equal(response.status(),200,`Expected configured synthetic route ${path}`)
    assert.equal(await page.locator('main').evaluate(el=>getComputedStyle(el).direction),'rtl')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow ${width} ${path}`)
    assert.equal(await page.locator('a[href^="https://pay.grow.link"],form[action^="https:"]').count(),0,'No public Grow link')
    if(scenario==='provider-disabled'&&path==='/consent'){
     const form=page.locator('#consent-form'),code=form.locator('[name="scholarshipCode"]')
     assert.equal(await form.count(),1,'Coupon path remains available')
     assert.equal(await code.getAttribute('required'),'','Closed provider requires a coupon')
     assert.equal(await code.evaluate(el=>el.checkValidity()),false,'Empty coupon cannot submit')
     assert.equal(await form.locator('button').textContent(),'קוד מלגה')
     assert.equal(await page.getByText('המשך לתשלום',{exact:true}).count(),0,'No ordinary paid CTA')
     assert.equal(await page.getByText('ההרשמה לתשלום אינה זמינה כרגע. אפשר לנסות שוב מאוחר יותר.',{exact:true}).count(),1)
    }
    await page.screenshot({path:`${out}/${path.replaceAll('/','-')||'landing'}-${width}-${theme}.png`,fullPage:true})
   }
   assert.deepEqual(errors,[])
   await context.close()
  }
 } finally {await browser.close()}
}
module.exports={run}
if(require.main===module)run({origin:process.env.PHASE4_QA_ORIGIN,slug:process.env.PHASE4_QA_SLUG,out:process.env.PHASE4_QA_OUT,scenario:process.env.PHASE4_QA_SCENARIO||'closed'}).catch(error=>{console.error(error.message);process.exitCode=1})
