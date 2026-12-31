/* eslint-disable @typescript-eslint/no-require-imports -- Standalone acceptance runner. */
// Hosted Staging, GET-only unless MASA_REGISTER_EMAIL explicitly selects one synthetic registration.
const assert=require('node:assert/strict'),fs=require('node:fs/promises')
const {chromium}=require('/srv/ops/qa/node_modules/playwright')
const approved=require('../../content/masa-short-approved-copy.json')
async function main(){
 const {bindMasaCancellationPolicy}=await import('../../content/masa-cancellation-copy.ts')
 const origin=process.env.MASA_COPY_ORIGIN,job=process.env.MASA_QA_JOB
 if(!origin||!job)throw Error('Explicit origin and job required')
 const gate=require('/srv/ops/qa/staging-gate-auth.cjs'),{parseEnv}=require('node:util')
 const headers=await gate.createGateClient(fetch,parseEnv(await fs.readFile('/srv/ops/secrets/portal-staging-gate.env','utf8')))()
 const browser=await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
 try{
 for(const width of [390,1280])for(const theme of ['light','dark']){
  const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
  const cookie=headers.get('cookie');if(cookie)await page.context().addCookies([{name:gate.SESSION,value:cookie.slice((gate.SESSION+'=').length),url:origin,secure:true,httpOnly:true,sameSite:'Lax'}])
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort())
  await page.goto(origin+'/courses/masa-banishima');await page.evaluate(t=>{document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.setAttribute('data-'+t,'')},theme)
  assert.equal(await page.locator('#journey-title').textContent(),approved.journeyTitleFirst+approved.journeyTitleSecond)
  await page.locator('#journey').scrollIntoViewIfNeeded();await page.screenshot({path:job+`/shots/heading-${width}-${theme}.png`})
  for(const [index,text] of [[2,approved.faqFollowingDayAnswer],[4,approved.faqDatesAnswer]]){const detail=page.locator('#faq details').nth(index);await detail.locator('summary').click();assert.equal(await detail.locator('p').textContent(),bindMasaCancellationPolicy(text))}
  await page.locator('#faq').scrollIntoViewIfNeeded();await page.screenshot({path:job+`/shots/faq-${width}-${theme}.png`})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await page.close()
 }
 console.log('PASS approved landing: 390/1280 light/dark, exact heading and expanded FAQ, no overflow')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
