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
async function english(page,{recordValues=[],requirePanel=true}={}) {
 const values=await page.evaluate(()=>{
  const panel=document.querySelector('.course-reconciliation')
  const copy=document.body.cloneNode(true)
  // Native field values, record-picker options and preview documents are DATA.
  copy.querySelectorAll('input,textarea,select,iframe,script,style').forEach(e=>e.remove())
  return {direction:document.documentElement.dir,panel:!!panel,body:!!document.querySelector('main,.dashboard,.collection-list,.doc-header'),
   text:copy.innerText||copy.textContent||'',
   accessible:[...document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')].map(e=>['aria-label','title','placeholder','alt'].map(a=>e.getAttribute(a)||'').join(' ')).join(' '),
   directions:[...document.querySelectorAll('main,fieldset,.course-reconciliation,[role="dialog"]')].map(e=>getComputedStyle(e).direction),
   overflow:document.documentElement.scrollWidth>innerWidth}
 })
 assert.equal(values.direction,'ltr');assert.equal(values.overflow,false)
 if(requirePanel)assert.equal(values.panel,true,'Reconciliation chrome root must exist')
 else assert.equal(values.body,true,'Admin workflow root must exist')
 for(const direction of values.directions)assert.equal(direction,'ltr')
 // Only exact values read from the owned CMS fixture can be multilingual.
 const data=[...new Set(recordValues)].filter(v=>typeof v==='string'&&/[\u0590-\u05ff]/.test(v)).sort((a,b)=>b.length-a.length)
 for(const value of [values.text,values.accessible]) {
  const chrome=data.reduce((text,record)=>text.split(record).join(''),value)
  assert.doesNotMatch(chrome,/[\u0590-\u05ff]/)
 }
}
async function storedStrings(db) {
 const result=await db.query('SELECT title,description,landing_hero_title,landing_lead,survey_questions FROM courses')
 const configurations=await db.query('SELECT headline,short_description,confirmation_message FROM course_waitlist_configurations')
 const strings=[]
 const collect=value=>{if(typeof value==='string')strings.push(value);else if(value&&typeof value==='object')for(const entry of Object.values(value))collect(entry)}
 collect(result.rows);collect(configurations.rows)
 return strings
}
async function legacyFixture(db,tag) {
 const connection=await db.connect()
 try {
  await connection.query('BEGIN')
  await connection.query('ALTER TABLE courses DISABLE TRIGGER offering_course_guard')
  const slug='issue31-sync-ui-'+tag+'-'+Date.now().toString(36)
  const course=(await connection.query("INSERT INTO courses(title,slug,format,state,commerce_reconciled,commerce_revision,landing_enabled,landing_published) VALUES('תוכן שמור',$1,'document','draft',false,0,true,true) RETURNING id,slug",[slug])).rows[0]
  await connection.query('ALTER TABLE courses ENABLE TRIGGER offering_course_guard')
  await connection.query("UPDATE courses SET description='תיאור שמור',survey_questions=$2 WHERE id=$1",[course.id,JSON.stringify([{key:'synthetic-scale',label:'שאלה שמורה',kind:'scale',low:'מעט',high:'הרבה',min:0,max:10}])])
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
  const checkEnglish=async(page,requirePanel=true)=>english(page,{recordValues:await storedStrings(db),requirePanel})
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'block'})
  ctx.setDefaultNavigationTimeout(120000)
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
  await checkEnglish(page)
  // Native keyboard confirmation, cancel and returned focus.
  await sync.focus();await page.keyboard.press('Enter')
  await expect(page.getByRole('heading',{name:'Sync this course to waitlist?'})).toBeVisible()
  await checkEnglish(page)
  await page.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(sync).toBeFocused()
  await sync.click()
  await page.getByRole('button',{name:'Sync waitlist',exact:true}).last().click()
  await expect(panel.getByRole('status')).toHaveText('Offering and waitlist synchronized.')
  await expect(panel.getByText('Active',{exact:true})).toBeVisible()
  await checkEnglish(page)
  assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
  const size=await sync.boundingBox();assert.ok(size&&size.height>=44&&size.width>=44)
  await fs.mkdir(evidence+'/shots',{recursive:true})
  await page.screenshot({path:evidence+`/shots/admin-sync-${width}-${theme}.png`,fullPage:true})
  await page.reload({waitUntil:'networkidle'})
  await expect(sync).toBeEnabled();await sync.click()
  await page.getByRole('button',{name:'Sync waitlist',exact:true}).last().click()
  await expect(panel.getByRole('status')).toHaveText('Already synchronized. No changes were needed.')
  // Native multilingual CMS values must be visible, editable, and persisted by Save.
  const title=page.locator('input[name="title"]')
  const description=page.locator('textarea[name="description"]')
  await expect(title).toBeVisible();await expect(title).toBeEditable();await expect(title).toHaveValue('תוכן שמור')
  await expect(description).toBeVisible();await expect(description).toBeEditable();await expect(description).toHaveValue('תיאור שמור')
  const editedTitle='תוכן שמור מעודכן',editedDescription='תיאור שמור מעודכן'
  await title.fill(editedTitle);await description.fill(editedDescription)
  await expect(sync).toBeDisabled()
  await expect(panel.getByText('Save or discard course changes before synchronization.')).toBeVisible()
  const pendingSave=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname===`/admin/api/courses/${course.id}`)
  await page.getByRole('button',{name:'Save',exact:true}).click()
  assert.equal((await pendingSave).status(),200)
  await page.reload({waitUntil:'networkidle'})
  await expect(title).toHaveValue(editedTitle);await expect(description).toHaveValue(editedDescription)
  const stored=(await db.query('SELECT title,description,survey_questions FROM courses WHERE id=$1',[course.id])).rows[0]
  assert.equal(stored.title,editedTitle);assert.equal(stored.description,editedDescription)
  assert.equal(stored.survey_questions[0].label,'שאלה שמורה')
  const paused=page.getByLabel('Paid registration paused',{exact:true})
  await expect(paused).toBeVisible()
  for(const checked of [true,false]) {
   await paused.setChecked(checked);await expect(sync).toBeDisabled()
   const saved=page.waitForResponse(response=>response.request().method()==='PATCH'&&new URL(response.url()).pathname===`/admin/api/courses/${course.id}`)
   await page.getByRole('button',{name:'Save',exact:true}).click()
   assert.equal((await saved).status(),200)
   await page.reload({waitUntil:'networkidle'})
   await expect(paused).toBeChecked({checked})
   await expect(title).toHaveValue(editedTitle);await expect(description).toHaveValue(editedDescription)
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
  await checkEnglish(page)
  // Missing prerequisites are explained by the persisted status, without optimistic success.
  await page.goto(base+'/admin/collections/courses/'+f.blockedId,{waitUntil:'networkidle'})
  await expect(page.getByText('Waitlist configuration is required before synchronization.',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'Sync waitlist',exact:true})).toBeDisabled()
  await checkEnglish(page)
  for(const destination of ['/admin','/admin/collections/courses','/admin/collections/users','/admin/collections/lessons','/admin/collections/courses/create',`/admin/collections/courses/${course.id}/versions`,'/admin/collections/media','/admin/email-preview','/admin/students','/admin/unpaid-consents']) {
   await page.goto(base+destination,{waitUntil:'networkidle'});await checkEnglish(page,false)
   await expect(page.getByRole('heading',{name:'Content workflow unavailable'})).toHaveCount(0)
   if(destination==='/admin/students'){await expect(page.getByRole('heading',{level:1})).toBeVisible();await expect(page.locator('fieldset').first()).toBeVisible()}
   if(destination==='/admin/unpaid-consents')await expect(page.locator('.unpaid-consents-table')).toBeAttached()
   if(destination==='/admin/email-preview'){await page.locator('form input').first().fill(String(f.blockedId));await page.getByRole('button',{name:'Show preview',exact:true}).click();await expect(page.locator('main').getByRole('alert')).toHaveText('No email templates to preview for this course.');await checkEnglish(page,false)}
   if(destination.endsWith('/courses/create')){await expect(page.locator('input[name="title"]')).toBeEditable();await expect(page.locator('textarea[name="description"]')).toBeEditable()}
  }
  const learner=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'})
  await learner.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort())
  const learnerLogin=await learner.request.post(base+'/admin/api/users/login',{data:{email:f.learner,password:f.password},headers:{Origin:base,'Sec-Fetch-Site':'same-origin'}})
  assert.equal(learnerLogin.status(),200)
  const learnerPage=await learner.newPage()
  await learnerPage.goto(base+'/admin/unauthorized',{waitUntil:'networkidle'})
  await expect(learnerPage.getByRole('heading',{name:'Administrator access required'})).toBeVisible()
  await expect(learnerPage.getByRole('button',{name:'Sync waitlist'})).toHaveCount(0)
  await checkEnglish(learnerPage,false)
  assert.equal(externalResponses,0)
  assert.equal((await db.query('SELECT title FROM courses WHERE id=$1',[course.id])).rows[0].title,editedTitle)
  await fs.writeFile(evidence+`/browser-${width}-${theme}.json`,JSON.stringify({width,theme,ltr:true,englishPanelChrome:true,allRestoredChromeEnglish:true,workflow:true,keyboard:true,prerequisites:true,conflictRecovery:true,nonAdminInvisible:true,blockedExternalRequests,externalResponses:0,storedContentEditable:true,nativeSavePersistsHebrew:true,createWorkflowAvailable:true},null,2))
 } finally {await browser.close();await db.end()}
}
module.exports={runCell}

if(require.main===module) {
 (async()=>{for(const width of [390,1280])for(const theme of ['light','dark'])await runCell(width,theme)})().catch(error=>{console.error(error);process.exitCode=1})
}
