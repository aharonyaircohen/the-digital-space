'use strict'
// Real owned Next page for Masa; origin/develop's actual async page is rendered
// in memory for Water's release-policy-dependent, isolated baseline comparison.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const {createRequire}=require('node:module')
const {execFileSync}=require('node:child_process')
const repo=process.env.TASK114_REPO||process.cwd()
const {chromium}=createRequire('/srv/ops/qa/package.json')('playwright')
const base='http://127.0.0.1:8994'
const out=process.env.TASK114_SHOTS
assert.ok(out&&path.isAbsolute(out));assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const database=new URL(process.env.DATABASE_URL||'');assert.equal(database.hostname,'127.0.0.1');assert.equal(database.port,'55494')
fs.mkdirSync(out,{recursive:true})
const results={scope:'Masa: real production Next page + disposable DB. Water: actual async page with mocked IO in real Next shell, no hydration; baseline source via git show origin/develop in memory.',cells:[],water:[]}
async function main(){
 const {renderWaitlistPage,baselinePageSource}=await import(path.join(repo,'tests/helpers/waitlist-page-render.mjs'))
 // A synthetic release configuration permits Water's pure presentation branch;
 // no request is ever sent to this configured external origin.
 const originalEnv={...process.env}
 Object.assign(process.env,{APP_ENV:'staging',SERVER_URL:'https://course-hub-private-preview.onrender.com',NEXT_PUBLIC_SERVER_URL:'https://course-hub-private-preview.onrender.com',WAITLIST_ORIGIN:'https://course-hub-private-preview.onrender.com'})
 let waterBefore,waterAfter
 try {
  const options={slug:'mayim-marvim',title:'מיני-קורס מים מרווים',headline:'Existing approved headline'}
  waterBefore=await renderWaitlistPage({...options,source:baselinePageSource('origin/develop')})
  waterAfter=await renderWaitlistPage(options)
  assert.equal(waterBefore,waterAfter)
 }finally {for(const key of Object.keys(process.env))if(!(key in originalEnv))delete process.env[key];Object.assign(process.env,originalEnv)}
 const shell=await (await fetch(base+'/courses/masa-banishima/waitlist')).text()
 assert.ok(shell.includes('waitlist-main'))
 const staticShell=html=>shell.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace(/<main id="learner-main" class="waitlist-main"[\s\S]*?<\/main>/,html)
 const baselineCss=execFileSync('git',['show','origin/develop:app/(landing)/courses/[slug]/waitlist/waitlist.css'],{cwd:repo,encoding:'utf8',timeout:30000})
 const currentCss=fs.readFileSync(path.join(repo,'app/(landing)/courses/[slug]/waitlist/waitlist.css'),'utf8')
 assert.ok(currentCss.startsWith(baselineCss),'existing CSS preserved')
 const browser=await chromium.launch(require(path.join(repo,'ops/qa/browser-launch.cjs')).chromiumLaunchOptions())
 try {
  for(const width of [390,1280])for(const theme of ['light','dark']){
   const context=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
   await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
   const page=await context.newPage();page.setDefaultTimeout(45000)
   async function themeReady(){await page.evaluate(async theme=>{document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.setAttribute('data-'+theme,'');await document.fonts.ready},theme)}
   async function capture(label,kind){
    const metrics=await page.evaluate(()=>({h1:document.querySelectorAll('h1').length,nonemptyH1:!!document.querySelector('h1')?.textContent.trim(),overflow:document.documentElement.scrollWidth>innerWidth,guillemets:/[«»]/.test(document.body.innerText),rtl:document.documentElement.dir}))
    assert.equal(metrics.h1,1);assert.equal(metrics.nonemptyH1,true);assert.equal(metrics.overflow,false);assert.equal(metrics.guillemets,false);assert.equal(metrics.rtl,'rtl')
    const file=`${label}-${width}-${theme}.png`
    await page.screenshot({path:path.join(out,file),fullPage:true,animations:'disabled'})
    const sha256=createHash('sha256').update(fs.readFileSync(path.join(out,file))).digest('hex')
    results.cells.push({file,width,height:width===390?844:900,theme,kind,sha256,...metrics})
    return sha256
   }
   await page.goto(base+'/courses/masa-banishima/waitlist',{waitUntil:'networkidle'});await themeReady()
   assert.equal(await page.locator('h1.waitlist-context').count(),1)
   assert.equal(await page.locator('.waitlist-context span').count(),1,'no cohort chip or separator')
   assert.equal(await page.getByText('הרשמה לרשימת ההמתנה למחזור הבא',{exact:true}).count(),0)
   assert.equal(await page.getByText('המחזור הבא',{exact:true}).count(),0)
   await capture('masa-empty','actual-next')
   await page.locator('form.waitlist-form').evaluate(form=>form.noValidate=true)
   await page.locator('#waitlist-name').fill('Local QA');await page.locator('#waitlist-email').fill('invalid')
   await page.locator('button[type=submit]').click();await page.locator('#waitlist-error').waitFor()
   assert.equal(await page.locator('#waitlist-email').getAttribute('aria-invalid'),'true')
   await capture('masa-error','actual-next')
   await context.route(base+'/__fix3/water-*',route=>route.fulfill({status:200,contentType:'text/html',body:staticShell(route.request().url().endsWith('before')?waterBefore:waterAfter)}))
   await page.goto(base+'/__fix3/water-before',{waitUntil:'networkidle'});await themeReady()
   const before=await capture('water-before','isolated-actual-page')
   await page.goto(base+'/__fix3/water-after',{waitUntil:'networkidle'});await themeReady()
   const after=await capture('water-after','isolated-actual-page')
   assert.equal(before,after,'Water screenshot SHA256 equality')
   results.water.push({width,theme,markupIdentical:true,screenshotIdentical:true,sha256:after})
   await context.close()
  }
  assert.equal(results.cells.length,16)
  console.log('PASS 16 screenshots: actual Next Masa empty/error; isolated actual-page Water origin/develop/current exact markup + screenshot hashes; one h1; 0 guillemets; 0 overflow')
 }finally {await browser.close();fs.writeFileSync(path.join(out,'fix3-manifest.json'),JSON.stringify(results,null,2))}
}
main().catch(error=>{console.error(error);process.exitCode=1})
