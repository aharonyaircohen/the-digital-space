'use strict'
// Real loopback app + newly provisioned task114 DB only. No live/staging mode.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {createRequire}=require('node:module')
const repo=process.env.TASK114_REPO||process.cwd()
const repoRequire=createRequire(path.join(repo,'package.json'))
const qaRequire=createRequire('/srv/ops/qa/package.json')
const {chromium,request}=qaRequire('playwright')
const {Pool}=repoRequire('pg')
const base='http://127.0.0.1:8994'
const url=new URL(process.env.DATABASE_URL||'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55494');assert.equal(url.pathname,'/task114');assert.equal(url.username,'task114')
assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const fixture=JSON.parse(fs.readFileSync(process.env.TASK114_FIXTURES||'/tmp/task114-proof/fixtures.json','utf8'))
assert.equal(fixture.legacyPreserved,true);assert.equal(fixture.migrationUpDown,true);assert.equal(fixture.oldCatalogMigration,true)
const out=process.env.TASK114_SHOTS
assert.ok(out&&path.isAbsolute(out))
fs.mkdirSync(out,{recursive:true})
const results={catalogCells:[],confirmationMetrics:[],cells:[],api:[],externalBlocked:0,migration:fixture.legacyPreserved,nullableLegacy:fixture.nullableLegacyPreserved}
const db=new Pool({connectionString:process.env.DATABASE_URL})
const counts=async()=>Object.fromEntries(await Promise.all(['users','enrollments','email_sends','email_test_sends','domain_events','webhook_inbox','payments'].map(async table=>[table,Number((await db.query('SELECT count(*) n FROM '+table)).rows[0].n)])))
const resetLimiter=()=>db.query("UPDATE waitlist_rate_buckets SET count=0 WHERE id LIKE 'ip:%' OR id LIKE 'admin:%'")
async function main(){
 const before=await counts()
 const browser=await chromium.launch(require(path.join(repo,'ops/qa/browser-launch.cjs')).chromiumLaunchOptions())
 try {
  const anonymous=await request.newContext({baseURL:base})
  assert.equal((await anonymous.get('/admin/api/waitlist/export?course='+fixture.courseId)).status(),403)
  for(const role of ['learner','admin']){
   const context=await request.newContext({baseURL:base})
   const login=await context.post('/admin/api/users/login',{data:fixture[role]})
   assert.equal(login.status(),200,role+' login')
   const response=await context.get('/admin/api/waitlist/export?course='+fixture.courseId+'&status=all')
   assert.equal(response.status(),role==='admin'?200:403)
   if(role==='admin'){
    const csv=await response.text()
    for(const text of ['full_name','email_normalized','created_at','course_title','phone_normalized','Legacy phone-only',"'=1+1"])assert.ok(csv.includes(text),text)
    results.api.push({role,status:response.status(),columns:true,legacy:true,formulaSafe:true})
   }else results.api.push({role,status:response.status()})
   await context.dispose()
  }
  // Discover the actual registration course by its stable slug, then download
  // from its visible waitlist action, rather than guessing an id via API lookup.
  const adminContext=await browser.newContext({viewport:{width:1280,height:900},acceptDownloads:true})
  await adminContext.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort())
  assert.equal((await adminContext.request.post(base+'/admin/api/users/login',{data:fixture.admin})).status(),200)
  const adminPage=await adminContext.newPage()
  await adminPage.goto(base+'/admin/collections/courses?where[slug][equals]=masa-banishima',{waitUntil:'networkidle'})
  await adminPage.locator(`a[href="/admin/collections/courses/${fixture.courseId}"]`).first().click()
  const downloadButton=adminPage.getByRole('link',{name:'Download waitlist CSV',exact:true})
  try {await downloadButton.waitFor({state:'visible'})} catch(error) {
   fs.writeFileSync(path.join(out,'admin-export-failure.txt'),JSON.stringify({url:adminPage.url(),text:await adminPage.locator('body').innerText()},null,2))
   await adminPage.screenshot({path:path.join(out,'admin-export-failure.png'),fullPage:true})
   throw error
  }
  assert.equal(await downloadButton.getAttribute('href'),'/admin/api/waitlist/export?course='+fixture.courseId+'&status=all')
  await downloadButton.scrollIntoViewIfNeeded()
  await adminPage.screenshot({path:path.join(out,'admin-waitlist-export-1280.png'),fullPage:false})
  const downloadPromise=adminPage.waitForEvent('download')
  await downloadButton.click()
  const download=await downloadPromise
  const stream=await download.createReadStream(),chunks=[]
  for await (const chunk of stream)chunks.push(chunk)
  const downloadedCsv=Buffer.concat(chunks).toString('utf8')
  for(const column of ['full_name','email_normalized','created_at','course_title','Legacy phone-only'])assert.ok(downloadedCsv.includes(column))
  results.adminExport={path:'/admin/collections/courses/'+fixture.courseId,label:'Download waitlist CSV',downloaded:true,legacyPreserved:true}
  await adminContext.close()
  // HTTP validation exercises the actual submit route, not only the parser.
  for(const body of [{email:'invalid@example.invalid'},{fullName:'Local QA'}, {fullName:'Local QA',email:'invalid'}, {fullName:'Local QA',phone:'+12025550114'}, {fullName:'Local QA',email:'qa@example.invalid',phone:''}]){
   await resetLimiter()
   const response=await anonymous.post('/courses/masa-banishima/waitlist/submit',{headers:{Origin:base,'Sec-Fetch-Site':'same-origin',Accept:'application/json'},form:body})
   assert.equal(response.status(),422)
  }
  results.api.push({serverValidation:5})
  for(const route of ['/courses/masa-banishima/consent','/courses/masa-banishima/screening']){
   const response=await anonymous.get(route,{maxRedirects:0})
   assert.ok([200,303,307,404].includes(response.status()),route+' refuses')
   if(response.status()===200)assert.ok(!(await response.text()).includes('id="consent-form"'),'closed page has no form')
   assert.ok(!(response.headers().location||'').includes('grow'))
   results.api.push({route,status:response.status(),paymentRefused:true})
  }
  const {csrfToken}=repoRequire(path.join(repo,'offering/request.ts'))
  for(const endpoint of ['consent','screening']){
   const response=await anonymous.post('/courses/masa-banishima/'+endpoint+'/submit',{maxRedirects:0,headers:{Origin:base,'Sec-Fetch-Site':'same-origin'},form:{csrf:csrfToken('masa-banishima',process.env.PAYLOAD_SECRET),...(endpoint==='consent'?{firstName:'Local',lastName:'QA',email:'checkout@example.invalid',safety:'on',consentRevision:'not-configured'}:{version:'not-configured'})}})
   assert.ok(endpoint==='consent'?response.status()===303:response.status()===400)
   assert.ok(!(response.headers().location||'').includes('grow'))
   results.api.push({route:endpoint+'/submit',status:response.status(),validCsrfPaymentRefused:true})
  }
  await resetLimiter()
  const progressive=await anonymous.post('/courses/masa-banishima/waitlist/submit',{headers:{Origin:base,'Sec-Fetch-Site':'same-origin'},form:{fullName:'Local progressive QA',email:'progressive-'+Date.now()+'@example.invalid'}})
  assert.equal(progressive.status(),200)
  assert.ok((await progressive.text()).includes('נרשמת למסע בנשימה. כשייקבע התאריך נשלח אליך מייל עם הפרטים ועם האפשרות לשלם. עד אז אין שום התחייבות.'))
  results.api.push({progressivePostConfirmation:true})
  // Honeypot accepted generically without retaining a person; original limiter still active.
  await resetLimiter()
  const entriesBefore=(await db.query('SELECT count(*)::int n FROM course_waitlist_entries')).rows[0].n
  const trap=await anonymous.post('/courses/masa-banishima/waitlist/submit',{headers:{Origin:base,'Sec-Fetch-Site':'same-origin',Accept:'application/json'},form:{fullName:'Bot',email:'bot@example.invalid',honeypot:'filled'}})
  assert.equal(trap.status(),200)
  assert.equal((await db.query('SELECT count(*)::int n FROM course_waitlist_entries')).rows[0].n,entriesBefore)
  for(let i=0;i<5;i++)await anonymous.post('/courses/masa-banishima/waitlist/submit',{headers:{Origin:base,'Sec-Fetch-Site':'same-origin',Accept:'application/json'},form:{fullName:'Bot',email:'bot@example.invalid',honeypot:'filled'}})
  const limited=await anonymous.post('/courses/masa-banishima/waitlist/submit',{headers:{Origin:base,'Sec-Fetch-Site':'same-origin',Accept:'application/json'},form:{fullName:'Bot',email:'bot@example.invalid',honeypot:'filled'}})
  assert.equal(limited.status(),429);results.api.push({honeypot:true,rateLimit:429})
  await anonymous.dispose()
  const approved={badge:'הרשמה פתוחה, בלי תשלום',details:'7 ערבים חיים · אונליין',description:'שבעה ערבים חיים ורצופים אונליין של עבודת נשימה עמוקה ואינטנסיבית בשיטת דממה חיה.',cardCta:'להרשמה בלי תשלום',intro:'ההרשמה למסע בנשימה פתוחה עכשיו, בלי תשלום ובלי התחייבות. כשייקבע תאריך למחזור הקרוב, הוא יישלח לכל הנרשמים במייל, ורק אז ייפתח התשלום.',hint:'מה צריך כדי להירשם: שם ומייל.',name:'שם',email:'מייל',cta:'להרשמה',note:'אין תשלום עכשיו. התאריך והאפשרות לשלם יישלחו למייל שלך.',confirmation:'נרשמת למסע בנשימה. כשייקבע התאריך נשלח אליך מייל עם הפרטים ועם האפשרות לשלם. עד אז אין שום התחייבות.'}
  const stages=[{label:"שלב א': 7 ערבים חיים ורצופים.",amount:360,note:''},{label:"שלב ב': 5 ערבים עם תרגול אינטנסיבי יותר, למי שסיים את שלב א'.",amount:360,note:''}]
  async function setStages(count){
   const client=await db.connect()
   try {await client.query('BEGIN');await client.query("SELECT set_config('waitlist.command','authorized',true)");await client.query('UPDATE course_waitlist_configurations SET price_stages=$2 WHERE course_id=$1',[fixture.courseId,JSON.stringify(stages.slice(0,count))]);await client.query('COMMIT')}finally{client.release()}
  }
  for(const width of [390,1280])for(const theme of ['light','dark']){
   const context=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
   await context.route('**/*',route=>{if(new URL(route.request().url()).origin===base)return route.continue();results.externalBlocked++;return route.abort()})
   const page=await context.newPage()
   page.setDefaultTimeout(45000)
   const errors=[];page.on('pageerror',error=>errors.push(error.message))
   async function visit(route){const response=await page.goto(base+route,{waitUntil:'networkidle',timeout:150000});assert.equal(response.status(),200);await page.evaluate(async theme=>{document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.setAttribute('data-'+theme,'');await document.fonts.ready},theme)}
   async function capture(label){
    const metrics=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,theme:document.documentElement.hasAttribute('data-light')?'light':'dark',rtl:document.documentElement.dir,fonts:document.fonts.status}))
    assert.equal(metrics.overflow,false,label+' overflow');assert.equal(metrics.theme,theme);assert.equal(metrics.rtl,'rtl');assert.equal(metrics.fonts,'loaded');assert.deepEqual(errors,[])
    if(label!=='course-card')assert.equal((await page.locator('body').textContent()).includes('עדיין לא נקבע מועד'),false,'no pending date on Masa '+label)
    const file=`${label}-${width}-${theme}.png`
    await page.screenshot({path:path.join(out,file),fullPage:true})
    results.cells.push({label,width,height:width===390?844:900,theme,file,...metrics})
   }
   await setStages(2)
   await visit('/courses/masa-banishima/waitlist?sent=1')
   assert.equal(await page.locator('form.waitlist-form').count(),1,'query cannot forge confirmation')
   assert.equal(await page.locator('input[name=phone]').count(),0)
   assert.equal(await page.locator('.waitlist-back').getAttribute('href'),'/courses/masa-banishima','Masa back link never inherits the water last lesson')
   for(const text of [approved.intro,approved.hint,approved.note])assert.equal(await page.getByText(text,{exact:true}).count(),1,text)
   for(const [selector,text] of [['label[for=waitlist-name]',approved.name],['label[for=waitlist-email]',approved.email],['button[type=submit]',approved.cta]])assert.equal(await page.locator(selector).textContent(),text)
   assert.equal(await page.locator('#waitlist-name').getAttribute('required'),'')
   assert.equal(await page.locator('#waitlist-email').getAttribute('required'),'')
   assert.equal(await page.locator('#waitlist-name').evaluate(el=>el.checkValidity()),false)
   const introTypography=await page.getByText(approved.intro,{exact:true}).evaluate(el=>({fontSize:getComputedStyle(el).fontSize,fontWeight:getComputedStyle(el).fontWeight}))
   await capture('form-empty')
   // Native constraints are bypassed solely to exercise server feedback with real form state.
   await page.locator('form.waitlist-form').evaluate(form=>form.noValidate=true)
   await page.locator('#waitlist-name').fill('Local QA')
   await page.locator('#waitlist-email').fill('invalid')
   await resetLimiter()
   await page.locator('button[type=submit]').click()
   await page.locator('#waitlist-error').waitFor()
   assert.equal(await page.locator('#waitlist-email').getAttribute('aria-invalid'),'true')
   await capture('form-error')
   await page.locator('#waitlist-email').fill(`qa-${width}-${theme}-${Date.now()}@example.invalid`)
   await resetLimiter()
   await page.locator('button[type=submit]').click()
   await page.getByText(approved.confirmation,{exact:true}).waitFor()
   assert.equal(await page.locator('section[role=status] h2').evaluate(el=>document.activeElement===el),true)
   const confirmationMetrics=await page.locator('.waitlist-confirmation').evaluate(el=>{
    const h=el.querySelector('h2'),style=getComputedStyle(el),text=getComputedStyle(h),box=el.getBoundingClientRect()
    return {fontSize:text.fontSize,fontWeight:text.fontWeight,border:style.borderTopWidth,padding:style.paddingTop,background:style.backgroundColor,left:box.left,right:box.right}
   })
   assert.equal(confirmationMetrics.fontSize,introTypography.fontSize,'success matches intro font-size')
   assert.equal(confirmationMetrics.fontWeight,introTypography.fontWeight,'success matches intro font-weight')
   assert.equal(confirmationMetrics.border,'1px');assert.ok(parseFloat(confirmationMetrics.padding)>=16)
   assert.ok(confirmationMetrics.left>=0 && confirmationMetrics.right<=width)
   results.confirmationMetrics.push({label:'confirmation-metrics',width,theme,introTypography,...confirmationMetrics})
   await capture('form-success')
   for(const count of [0,1,2]){
    await setStages(count);await visit('/courses/masa-banishima/waitlist')
    assert.equal(await page.locator('[data-price-stages]').count(),count?1:0)
    if(count)assert.equal(await page.locator('[data-price-stages] > p').count(),count)
    for(const stage of stages.slice(0,count))assert.equal(await page.getByText(stage.label,{exact:true}).count(),1)
    assert.equal(await page.getByText('מחיר משוער: 520',{exact:false}).count(),0)
    await capture('price-'+count)
   }
   await visit('/courses')
   for(const text of [approved.badge,approved.details,approved.description])assert.equal(await page.getByText(text,{exact:true}).count(),1,text)
   const masaCard=page.locator('.site-course-card').filter({hasText:approved.description})
   const waterCard=page.locator('.site-course-card').filter({has:page.locator('a[href="/courses/chronic-dehydration/enroll"]')})
   assert.equal(await page.locator('.site-course-card').count(),2,'catalog contains both courses')
   assert.equal(await masaCard.count(),1);assert.equal(await waterCard.count(),1)
   assert.equal((await masaCard.textContent()).includes('עדיין לא נקבע מועד'),false)
   assert.equal(await waterCard.getByText('עדיין לא נקבע מועד',{exact:true}).count(),1,'preserved water pending notice')
   assert.equal(await masaCard.locator('.site-course-action a').getAttribute('aria-describedby'),null)
   const card=page.getByRole('link',{name:approved.cardCta,exact:false})
   assert.equal(await card.getAttribute('href'),'/courses/masa-banishima/waitlist')
   results.catalogCells.push({width,theme,courses:['masa-banishima','chronic-dehydration'],masaPendingDate:false,waterPendingDate:true,masaHref:await card.getAttribute('href')})
   await capture('course-card')
   await card.click();await page.waitForURL(base+'/courses/masa-banishima/waitlist')
   await visit('/courses/masa-banishima')
   const courseCtas=page.locator('a[href="/courses/masa-banishima/waitlist"]')
   assert.equal(await courseCtas.count(),2)
   for(let index=0;index<2;index++)assert.equal(await courseCtas.nth(index).getAttribute('href'),'/courses/masa-banishima/waitlist')
   assert.equal(await page.locator('[data-price-stages="2"]').count(),1)
   assert.equal(await page.locator('a[href*="/consent"],a[href*="grow.link"],a[href*="meshulam"]').count(),0)
   await capture('course-page')
   await courseCtas.first().click();await page.waitForURL(base+'/courses/masa-banishima/waitlist')
   for(const count of [0,1]){
    await setStages(count);await visit('/courses/masa-banishima')
    assert.equal(await page.locator('[data-price-stages]').count(),count?1:0)
    if(count)assert.equal(await page.locator('[data-price-stages] > p').count(),count)
    await capture('course-price-'+count)
   }
   await setStages(2)
   await context.close()
  }
  const after=await counts();assert.deepEqual(after,before);results.unchangedCounts=after
  console.log('PASS real task114 local browser/API matrix: '+results.cells.length+' screenshots; 0/1/2 stages, native/server validation, real success, exact approved copy, admin export ACL, payment refusal, honeypot/rate limit, zero sends')
 }finally{await browser.close();await db.end();fs.writeFileSync(path.join(out,'manifest.json'),JSON.stringify(results,null,2))}
}
main().catch(error=>{console.error(error);process.exitCode=1})
