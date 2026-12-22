'use strict'
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const {createRequire}=require('node:module')
const qaRequire=createRequire(process.env.ADMIN_QA_PACKAGE||'/srv/ops/qa/package.json')
const {chromium,expect:baseExpect}=qaRequire('playwright/test')
const expect=baseExpect.configure({timeout:20000})
const {chromiumLaunchOptions}=require('./browser-launch.cjs')
const {Pool}=createRequire(path.join(process.cwd(),'package.json'))('pg')
const base=process.env.SERVER_URL
const evidence=process.env.ADMIN_RECONCILIATION_EVIDENCE
async function english(page) {
 const values=await page.evaluate(()=>({direction:document.documentElement.dir,text:document.body.innerText,
  values:[...document.querySelectorAll('input,textarea,select')].map(e=>e.value).join(' '),
  accessible:[...document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')].map(e=>['aria-label','title','placeholder','alt'].map(a=>e.getAttribute(a)||'').join(' ')).join(' '),
  overflow:document.documentElement.scrollWidth>innerWidth}))
 assert.equal(values.direction,'ltr');assert.equal(values.overflow,false)
 for(const value of [values.text,values.values,values.accessible])assert.doesNotMatch(value,/[\u0590-\u05ff]/)
}
async function legacyFixture(db,tag) {
 const connection=await db.connect()
 try {
  await connection.query('BEGIN')
  await connection.query('ALTER TABLE courses DISABLE TRIGGER offering_course_guard')
  const slug='issue31-sync-ui-'+tag+'-'+Date.now().toString(36)
  const course=(await connection.query("INSERT INTO courses(title,slug,format,state,commerce_reconciled,commerce_revision,landing_enabled,landing_published) VALUES('תוכן שמור',$1,'document','draft',false,0,true,true) RETURNING id,slug",[slug])).rows[0]
  await connection.query('ALTER TABLE courses ENABLE TRIGGER offering_course_guard')
  await connection.query('UPDATE courses SET survey_questions=$2 WHERE id=$1',[course.id,JSON.stringify([{key:'synthetic-scale',label:'שאלה שמורה',kind:'scale',low:'מעט',high:'הרבה',min:0,max:10}])])
  const hashes={verification:'a'.repeat(64),landing:'b'.repeat(64),journey:'c'.repeat(64)}
  await connection.query('INSERT INTO offering_migration_journal(course_id,original_course,prices,hashes) VALUES($1,$2,$3,$4)',[course.id,JSON.stringify({title:'תוכן שמור'}),JSON.stringify({verification:'520.00'}),JSON.stringify(hashes)])
  await connection.query("SELECT set_config('waitlist.command','authorized',true)")
  await connection.query("INSERT INTO course_waitlist_configurations(course_id,headline,short_description,confirmation_message,wording_version) VALUES($1,'כותרת שמורה','תיאור שמור','הודעה שמורה','ui-v1')",[course.id])
  const manifest={courseId:course.id,actor:'UI synthetic reviewer',approvalReference:'ui-owned-fixture-review',hashes,priceMinor:52000,growPageId:'fixture-page',growPageUrl:'https://pay.grow.link/synthetic',effectiveConfig:{source:'owned-ui-fixture'},policy:'intentRequired'}
  await connection.query('INSERT INTO offering_approved_manifests(course_id,manifest) VALUES($1,$2)',[course.id,JSON.stringify(manifest)])
  await connection.query('COMMIT')
  return course
 } catch(error){await connection.query('ROLLBACK');throw error}finally{connection.release()}
}
async function runCell(width,theme) {
 assert.equal(base,'http://127.0.0.1:8871');assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
 const database=new URL(process.env.DATABASE_URL)
 assert.equal(database.hostname,'127.0.0.1');assert.equal(database.port,'55481');assert.equal(database.pathname,'/admin_reconcile')
 const f=JSON.parse(await fs.readFile(evidence+'/fixtures.json','utf8'))
 const db=new Pool({connectionString:process.env.DATABASE_URL})
 const browser=await chromium.launch(chromiumLaunchOptions())
 let blockedExternalRequests=0,externalResponses=0
 try {
  await db.query("UPDATE waitlist_rate_buckets SET count=0 WHERE id LIKE 'admin:%'")
  const course=await legacyFixture(db,width+'-'+theme)
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'block'})
  ctx.on('response',response=>{if(new URL(response.url()).origin!==base)externalResponses++})
  await ctx.route('**/*',route=>{
   const request=route.request(),url=new URL(request.url())
   if(url.origin!==base){blockedExternalRequests++;return route.abort()}
   if(!['GET','HEAD','OPTIONS'].includes(request.method())&&!((request.method()==='PATCH'&&url.pathname===`/admin/api/courses/${course.id}`)||request.method()==='POST'&&(
    url.pathname==='/admin/api/users/login'||url.pathname==='/admin/api/course-reconciliation/'+course.id||url.pathname==='/admin/api/course-reconciliation/'+f.blockedId||(url.pathname==='/admin/api/payload-preferences'||url.pathname.startsWith('/admin/api/payload-preferences/'))||url.pathname==='/admin'||(url.pathname.startsWith('/admin/collections/')&&request.headers()['next-action'])||url.pathname.startsWith('/admin/api/payload-locked-documents'))))return route.abort()
   return route.continue()
  })
  const login=await ctx.request.post(base+'/admin/api/users/login',{data:{email:f.admin,password:f.password},headers:{Origin:base,'Sec-Fetch-Site':'same-origin'}})
  assert.equal(login.status(),200)
  const page=await ctx.newPage()
  await page.goto(base+'/admin/collections/courses/'+course.id,{waitUntil:'networkidle'})
  await expect(page.getByRole('heading',{name:'Offering and waitlist',exact:true})).toBeVisible()
  const panel=page.getByRole('region',{name:'Offering and waitlist'})
  const sync=panel.getByRole('button',{name:'Sync waitlist',exact:true})
  await expect(sync).toBeEnabled()
  await expect(panel.getByText('Pending reconciliation',{exact:true})).toBeVisible()
  await english(page)
  // Native keyboard confirmation, cancel and returned focus.
  await sync.focus();await page.keyboard.press('Enter')
  await expect(page.getByRole('heading',{name:'Sync this course to waitlist?'})).toBeVisible()
  await english(page)
  await page.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(sync).toBeFocused()
  await sync.click()
  await page.getByRole('button',{name:'Sync waitlist',exact:true}).last().click()
  await expect(panel.getByRole('status')).toHaveText('Offering and waitlist synchronized.')
  await expect(panel.getByText('Active',{exact:true})).toBeVisible()
  await english(page)
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
  const size=await sync.boundingBox();assert.ok(size&&size.height>=44&&size.width>=44)
  await fs.mkdir(evidence+'/shots',{recursive:true})
  await page.screenshot({path:evidence+`/shots/admin-sync-${width}-${theme}.png`,fullPage:true})
  await page.reload({waitUntil:'networkidle'})
  await expect(sync).toBeEnabled();await sync.click()
  await page.getByRole('button',{name:'Sync waitlist',exact:true}).last().click()
  await expect(panel.getByRole('status')).toHaveText('Already synchronized. No changes were needed.')
  // Unsaved native settings disable the server action; no form save occurs.
  const paused=page.getByLabel('Registration Paused',{exact:true})
  await expect(paused).toBeVisible()
  const contentSnapshot=async()=>(await db.query('SELECT title,description,landing_hero_title,landing_lead,survey_questions FROM courses WHERE id=$1',[course.id])).rows[0]
  const preserved=await contentSnapshot()
  for(const checked of [true,false]) {
   await paused.setChecked(checked);await expect(sync).toBeDisabled()
   await expect(panel.getByText('Save or discard course changes before synchronization.')).toBeVisible()
   const pendingSave=page.waitForRequest(request=>request.method()==='PATCH'&&new URL(request.url()).pathname===`/admin/api/courses/${course.id}`)
   await page.getByRole('button',{name:'Save',exact:true}).click()
   const saveRequest=await pendingSave
   const raw=saveRequest.postData()||''
   const payload=saveRequest.headers()['content-type']?.includes('multipart/form-data')?JSON.parse(raw.match(/name="_payload"\r\n\r\n([\s\S]*?)\r\n--/)[1]):JSON.parse(raw)
   assert.equal(Object.hasOwn(payload,'title'),false)
   assert.equal(Object.hasOwn(payload,'description'),false)
   assert.equal(Object.hasOwn(payload,'surveyQuestions'),false)
   assert.equal(Object.hasOwn(payload.landing||{},'heroTitle'),false)
   assert.equal(Object.hasOwn(payload.landing||{},'lead'),false)
   const saved=await saveRequest.response();assert.equal(saved.status(),200)
   await expect(paused).toBeChecked({checked})
   assert.deepEqual(await contentSnapshot(),preserved)
   assert.equal((await db.query('SELECT registration_paused FROM courses WHERE id=$1',[course.id])).rows[0].registration_paused,checked)
   await page.reload({waitUntil:'networkidle'})
  }
  await expect(sync).toBeEnabled()
  // The pending version is stale after a concurrent persisted settings edit.
  const before=await ctx.request.get(base+'/admin/api/course-reconciliation/'+course.id)
  assert.equal(before.status(),200)
  await sync.click()
  await expect(page.getByRole('heading',{name:'Sync this course to waitlist?'})).toBeVisible()
  // Force a real projected-state edit via an owned fixture transaction.
  const c=await db.connect()
  try {await c.query('BEGIN');await c.query("SELECT set_config('waitlist.command','authorized',true)");await c.query("UPDATE courses SET commerce_registration_mode='closed',landing_hero_title='Changed fixture' WHERE id=$1",[course.id]);await c.query('COMMIT')}finally{c.release()}
  await page.getByRole('button',{name:'Sync waitlist',exact:true}).last().click()
  await expect(panel.getByRole('alert')).toHaveText('Course settings changed. Refresh and try again.')
  await sync.click();await page.getByRole('button',{name:'Sync waitlist',exact:true}).last().click()
  await expect(panel.getByRole('status')).toHaveText('Offering and waitlist synchronized.')
  await english(page)
  // Missing prerequisites are explained by the persisted status, without optimistic success.
  await page.goto(base+'/admin/collections/courses/'+f.blockedId,{waitUntil:'networkidle'})
  await expect(page.getByText('Waitlist configuration is required before synchronization.',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Sync waitlist',exact:true})).toBeDisabled()
  await english(page)
  for(const destination of ['/admin','/admin/collections/courses','/admin/collections/users','/admin/collections/lessons','/admin/collections/courses/create',`/admin/collections/courses/${course.id}/versions`,'/admin/collections/media','/admin/email-preview']) {
   await page.goto(base+destination,{waitUntil:'networkidle'});await english(page)
  }
  const deniedContext=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'})
  await deniedContext.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
  const deniedPage=await deniedContext.newPage()
  await deniedPage.goto(base+'/admin/login',{waitUntil:'networkidle'})
  await deniedPage.locator('input[name="email"]').fill(f.disabled)
  await deniedPage.locator('input[name="password"]').fill(f.password)
  await deniedPage.getByRole('button',{name:/^(Log in|Login)$/i}).click()
  await expect(deniedPage.getByText('Unable to complete this request. Check your details and try again.',{exact:false})).toBeVisible()
  await english(deniedPage)
  const learner=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'})
  await learner.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
  const learnerLogin=await learner.request.post(base+'/admin/api/users/login',{data:{email:f.learner,password:f.password},headers:{Origin:base,'Sec-Fetch-Site':'same-origin'}})
  assert.equal(learnerLogin.status(),200)
  const learnerPage=await learner.newPage()
  await learnerPage.goto(base+'/admin/unauthorized',{waitUntil:'networkidle'})
  await expect(learnerPage.getByRole('heading',{name:'Administrator access required'})).toBeVisible()
  await expect(learnerPage.getByRole('button',{name:'Sync waitlist'})).toHaveCount(0)
  await english(learnerPage)
  assert.equal(externalResponses,0)
  assert.equal((await db.query('SELECT title FROM courses WHERE id=$1',[course.id])).rows[0].title,'תוכן שמור')
  await fs.writeFile(evidence+`/browser-${width}-${theme}.json`,JSON.stringify({width,theme,ltr:true,zeroHebrew:true,workflow:true,keyboard:true,prerequisites:true,conflictRecovery:true,nonAdminInvisible:true,blockedExternalRequests,externalResponses:0,storedContentPreserved:true,nativeSaveOmittedContent:true,loginDenialEnglish:true},null,2))
 } finally {await browser.close();await db.end()}
}
module.exports={runCell}

if(require.main===module) {
 (async()=>{for(const width of [390,1280])for(const theme of ['light','dark'])await runCell(width,theme)})().catch(error=>{console.error(error);process.exitCode=1})
}
