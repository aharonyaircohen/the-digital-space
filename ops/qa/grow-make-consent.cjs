'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Local-only rendering proof of the actual consent route JSX with synthetic request/data seams.
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {createServer}=require('node:http')
const {createRequire}=require('node:module')
async function run(env=process.env){
 assert.equal(env.APP_ENV,'local');assert.equal(env.EMAIL_SENDING_ENABLED,'false')
 assert.ok(path.isAbsolute(env.T130_CONSENT_SHOTS||''))
 const {consentMarkup}=await import('../../tests/helpers/offering-consent-page.mjs')
 const qaRequire=createRequire('/srv/ops/qa/package.json'),{chromium}=qaRequire('playwright')
 const publicRoot=path.resolve(__dirname,'../../public')
 let mode='off'
 const server=createServer(async(req,res)=>{
  try{
   const pathname=new URL(req.url,'http://127.0.0.1').pathname
   if(pathname==='/consent'){
    const previous={enabled:process.env.GROW_MAKE_PAYMENTS_ENABLED,mobile:process.env.GROW_MAKE_REQUIRE_MOBILE}
    let html
    try{process.env.GROW_MAKE_PAYMENTS_ENABLED=mode==='off'?'false':'true';process.env.GROW_MAKE_REQUIRE_MOBILE='true';html=await consentMarkup({checkoutReady:true,user:{id:999999,role:'learner'}})}finally{for(const [k,v]of Object.entries({GROW_MAKE_PAYMENTS_ENABLED:previous.enabled,GROW_MAKE_REQUIRE_MOBILE:previous.mobile})){if(v===undefined)delete process.env[k];else process.env[k]=v}}
    res.setHeader('content-type','text/html; charset=utf-8');res.end(html);return
   }
   const target=path.resolve(publicRoot,'.'+pathname)
   if(!target.startsWith(publicRoot+path.sep)||!/^\/(?:courses|assets|fonts)\/[a-zA-Z0-9_./-]+$/.test(pathname)){res.statusCode=404;res.end();return}
   res.setHeader('content-type',pathname.endsWith('.css')?'text/css':'application/octet-stream');res.end(await fs.readFile(target))
  }catch{res.statusCode=404;res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const origin='http://127.0.0.1:'+server.address().port
 const browser=await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
 try{
  await fs.mkdir(env.T130_CONSENT_SHOTS,{recursive:true})
  for(mode of ['off','on'])for(const width of [390,1280])for(const theme of ['light','dark']){
   const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'block'})
   try{
    await ctx.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
    const page=await ctx.newPage();await page.goto(origin+'/consent',{waitUntil:'networkidle'})
    await page.evaluate(theme=>{document.documentElement.setAttribute('data-'+theme,'')},theme)
    assert.equal(await page.locator('main').getAttribute('dir'),'rtl')
    assert.equal(await page.locator('[name=phone]').evaluate(el=>el.required),mode==='on')
    assert.equal(await page.locator('.consent-optional').count(),mode==='off'?1:0)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    await page.screenshot({path:path.join(env.T130_CONSENT_SHOTS,`${mode}-${width}-${theme}-rtl.png`),fullPage:true})
   }finally{await ctx.close()}
  }
  console.log('PASS actual consent JSX; mobile gated; original label/RTL; 390/1280 light/dark; 8 screenshots; local-only synthetic request/data seams')
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
}
module.exports={run}
if(require.main===module)run().catch(()=>{console.error('Consent QA failed (details suppressed)');process.exitCode=1})
