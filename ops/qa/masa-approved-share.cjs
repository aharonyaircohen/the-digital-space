/* eslint-disable @typescript-eslint/no-require-imports -- Standalone QA runner. */
// One explicit synthetic registration, no provider navigation, no emails or payments.
const assert=require('node:assert/strict'),fs=require('node:fs'),{parseEnv}=require('node:util')
const origin='https://course-hub-private-preview.onrender.com',job=process.env.MASA_QA_JOB
const {chromium}=require('/srv/ops/qa/node_modules/playwright')
async function main(){
 if(!job)throw Error('Explicit job required')
 const email=process.env.MASA_REGISTER_EMAIL
 if(!/^[a-z0-9-]+@example\.invalid$/.test(email||''))throw Error('One explicit example.invalid participant required')
 const expected='נרשמתי ל"מסע בנשימה": שבעה ערבים רצופים של עבודת נשימה עמוקה ועוצמתית בשידור חי. חשבתי שזה יכול להתאים גם לך. פרטים והרשמה:\nhttps://gameofcreation.tech/courses/masa-banishima'
 const gate=require('/srv/ops/qa/staging-gate-auth.cjs')
 const headers=await gate.createGateClient(fetch,parseEnv(fs.readFileSync('/srv/ops/secrets/portal-staging-gate.env','utf8')))()
 const browser=await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
 let posts=0
 try{
 const ctx=await browser.newContext({serviceWorkers:'block',reducedMotion:'reduce'}),cookie=headers.get('cookie')
 if(cookie)await ctx.addCookies([{name:gate.SESSION,value:cookie.slice((gate.SESSION+'=').length),url:origin,secure:true,httpOnly:true,sameSite:'Lax'}])
 await ctx.route('**/*',r=>{
  const request=r.request(),url=new URL(request.url())
  if(url.origin!==origin)return r.abort()
  if(request.method()==='GET')return r.continue()
  if(request.method()==='POST'&&url.pathname==='/courses/masa-banishima/waitlist/submit'&&posts===0){
   const body=new URLSearchParams(request.postData());if(body.get('email')===email){posts++;return r.continue()}
  }
  return r.abort()
 })
 const page=await ctx.newPage();await page.goto(origin+'/courses/masa-banishima/waitlist')
 await page.locator('#waitlist-name').fill('Synthetic Copy QA');await page.locator('#waitlist-email').fill(email)
 await page.locator('button[type="submit"]').click();await page.locator('.waitlist-confirmation').waitFor()
 for(const width of [390,1280])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:900});await page.emulateMedia({colorScheme:theme});await page.evaluate(t=>{document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.setAttribute('data-'+t,'')},theme)
  const link=page.getByRole('link',{name:'שלחו לחבר בוואטסאפ',exact:true});assert.equal(await page.locator('.waitlist-share p').textContent(),'יש מישהו קרוב שזה יכול להתאים לו?')
  assert.equal(new URL(await link.getAttribute('href')).searchParams.get('text'),expected);assert.equal(await link.getAttribute('target'),'_blank');assert.equal(await link.getAttribute('rel'),'noopener noreferrer')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  await link.focus();await page.screenshot({path:job+`/shots/thank-you-${width}-${theme}.png`,fullPage:true})
 }
 assert.equal(posts,1);console.log('PASS one synthetic registration; exact WhatsApp href 390/1280 light/dark; no external navigation')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
