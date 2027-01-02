/* eslint-disable @typescript-eslint/no-require-imports -- Standalone Staging acceptance. */
// GET-only course/CMS checks; existing password-gate authentication only.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),{parseEnv}=require('node:util')
const {chromium}=require('/srv/ops/qa/node_modules/playwright')
const gate=require('/srv/ops/qa/staging-gate-auth.cjs')
const approved='המפגשים מתקיימים בשידור חי אונליין, וההקלטה של כל מפגש עולה לקורס בבוקר שאחריו.'
const old='המפגשים מתקיימים בשידור חי אונליין.'+' עדיין לא נקבע אם יהיו הקלטות.'
async function main(){
 const job=process.env.MASA_QA_JOB;if(!job)throw Error('Explicit job required')
 const headers=await gate.createGateClient(fetch,parseEnv(await fs.readFile('/srv/ops/secrets/portal-staging-gate.env','utf8')))()
 const response=await fetch(gate.ORIGIN+'/courses/masa-banishima',{headers,signal:AbortSignal.timeout(60000)}),html=await response.text()
 assert.equal(response.status,200);assert.ok(html.includes(approved));assert.ok(!html.includes(old))
 const cmsResponse=await fetch(gate.ORIGIN+'/admin/api/site-journeys?where[slug][equals]=masa-banishima&limit=1&depth=0',{headers,signal:AbortSignal.timeout(30000)})
 assert.equal(cmsResponse.status,200);const cms=await cmsResponse.json();assert.equal(cms.totalDocs,1);assert.equal(cms.docs[0].copy.faqLiveAnswer,old,'existing CMS data was not modified')
 const evidence={courseStatus:response.status,approvedPresent:true,oldAbsent:true,cms:{id:cms.docs[0].id,status:cms.docs[0]._status,unchanged:true},captures:[]}
 const browser=await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
 try{for(const width of [390,1280])for(const theme of ['light','dark']){
 const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
 const cookie=headers.get('cookie');if(cookie)await page.context().addCookies([{name:gate.SESSION,value:cookie.slice((gate.SESSION+'=').length),url:gate.ORIGIN,secure:true,httpOnly:true,sameSite:'Lax'}])
 await page.route('**/*',r=>new URL(r.request().url()).origin===gate.ORIGIN&&r.request().method()==='GET'?r.continue():r.abort())
 const navigation=await page.goto(gate.ORIGIN+'/courses/masa-banishima',{waitUntil:'networkidle',timeout:60000});assert.equal(navigation.status(),200)
 await page.evaluate(t=>{document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.setAttribute('data-'+t,'')},theme)
 const detail=page.locator('#faq details').nth(1);await detail.locator('summary').click();assert.equal(await detail.locator('p').textContent(),approved)
 assert.ok(!(await page.locator('body').textContent()).includes(old));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 await page.locator('#faq').scrollIntoViewIfNeeded();await page.screenshot({path:job+`/shots/recordings-${width}-${theme}.png`});evidence.captures.push({width,theme,exactSentence:true,noOverflow:true});await page.close()
 }}finally{await browser.close()}
 await fs.writeFile(job+'/tmp/staging-qa.json',JSON.stringify(evidence,null,2)+'\n');console.log('PASS Staging GET: approved sentence present, old absent, existing CMS unchanged; 390/1280 light/dark FAQ screenshots, no overflow')
}
main().catch(()=>{console.error('FAIL Staging recordings acceptance');process.exitCode=1})
