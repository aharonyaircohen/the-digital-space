'use strict'
// Actual authenticated read-only Admin/learner captures from owned loopback fixtures.
// CMS_PHASE3_QA_MANIFEST points to a private fixture manifest; never print sessions.
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
const {guardedRoute, watchRuntime, waitForReady, layoutSnapshot, assertNativeOverflow} = require('./cms-phase3-capture.cjs')
async function run(manifest, directory) {
  const origin = new URL(manifest.origin)
  assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.href === origin.origin + '/')
  for (const key of ['adminId','learnerId','courseId','lessonId','surveyId','revisionId']) assert(Number.isSafeInteger(manifest[key]) && manifest[key] > 0)
  const cases = manifest.cases || [
    {key:'surveys',role:'admin',path:'/admin/collections/surveys'},
    {key:'assignments',role:'admin',path:'/admin/collections/survey-assignments'},
    {key:'revision',role:'admin',path:`/admin/collections/survey-revisions/${manifest.revisionId}`},
    {key:'course-picker',role:'admin',path:`/admin/collections/courses/${manifest.courseId}`},
    {key:'lesson-picker',role:'admin',path:`/admin/collections/lessons/${manifest.lessonId}`},
    {key:'standalone',role:'learner',path:'/surveys/phase3-qa'},
    {key:'lesson-runtime',role:'learner',path:`/learn/${manifest.courseId}/${manifest.lessonId}`},
    {key:'course-runtime',role:'learner',path:`/learn/${manifest.courseId}`},
  ]
  if (cases.some(cell => cell.key.endsWith('picker'))) {
    assert(/^[a-f0-9]{40,64}$/.test(manifest.tableStateActionId), 'pinned Payload server-function ID required')
    for (const key of ['controlCourseId','controlLessonId']) assert(Number.isSafeInteger(manifest[key]) && manifest[key] > 0)
  }
  assert(cases.length > 0 && cases.length <= 8)
  for(const cell of cases) {
    assert(/^[a-z0-9-]+$/.test(cell.key) && ['admin','learner'].includes(cell.role))
    assert(new URL(cell.path,origin).origin === origin.origin && cell.path.startsWith('/') && !cell.path.startsWith('//'))
  }
  const {chromium} = require('playwright')
  await fs.mkdir(directory,{recursive:true,mode:0o700})
  const browser = await chromium.launch({headless:true,args:['--disable-dev-shm-usage','--disable-partial-raster']})
  const results = []
  const deadline = Date.now() + 10 * 60 * 1000
  try {
    for (const width of [390,1280]) for (const theme of ['light','dark']) for (const cell of cases) {
      assert(Date.now() < deadline, 'Phase3 visual QA time budget exhausted')
      assert(/^[a-z0-9-]+$/.test(cell.key) && ['admin','learner'].includes(cell.role))
      assert(new URL(cell.path,origin).origin === origin.origin && cell.path.startsWith('/') && !cell.path.startsWith('//'))
      const context = await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'block'})
      context.setDefaultTimeout(15000)
      try {
        await context.addCookies([
          {name:'payload-token',value:manifest[cell.role+'Token'],url:origin.origin},
          {name:'payload-theme',value:theme,url:origin.origin},
          {name:'tdspace-preview-theme',value:theme,url:origin.origin},
        ])
        const identity = await context.request.get(origin.origin+'/admin/api/users/me',{maxRedirects:0,timeout:15000})
        assert.equal(identity.status(),200,'owned fixture identity')
        const {user} = await identity.json()
        assert.equal(user?.id,manifest[cell.role+'Id'])
        assert.equal(user?.role,cell.role === 'admin' ? 'admin' : 'learner')
        assert.equal(user?.disabled,false)
        assert.equal(user?.testUser,true,'synthetic capture identities only')
        assert(typeof user?.email === 'string' && user.email.endsWith('@example.test'))
        const readPreferences = async () => {
          const values = []
          for (const key of ['courses-surveyAssignments','lessons-surveyAssignments']) {
            const response = await context.request.get(origin.origin+'/admin/api/payload-preferences/'+key,{maxRedirects:0,timeout:15000})
            assert.equal(response.status(),200,'preseed native join preferences before read-only capture')
            const preference = await response.json()
            assert.deepEqual(preference.value,{limit:10},'exact native table-state defaults must already exist')
            values.push({id:preference.id,updatedAt:preference.updatedAt,value:preference.value})
          }
          return values
        }
        const preferencesBefore = cell.key.endsWith('picker') ? await readPreferences() : null
        await context.addInitScript(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
        await context.routeWebSocket('**/*',socket=>socket.close())
        await context.route('**/*', route => guardedRoute(route, origin.origin, manifest))
        const page=await context.newPage()
        const assertRuntime = watchRuntime(page)
        const response=await page.goto(origin.origin+cell.path,{waitUntil:'networkidle',timeout:90000})
        assert.equal(response.status(),200,cell.key)
        await waitForReady(page, cell.role, theme)
        assertRuntime()
        if (cell.role === 'learner') {
          const radio = page.locator('input[type="radio"]').first()
          await radio.waitFor({state:'visible'})
          await radio.focus()
          await page.keyboard.press('Space')
          // Native checked alone is insufficient: this MUI class is driven by
          // CourseSurvey's React state, proving the hydrated onChange ran.
          await page.waitForFunction(() => document.querySelector('input[type="radio"]')?.closest('.MuiRadio-root')?.classList.contains('Mui-checked'))
          assert.equal(await radio.getAttribute('aria-label') !== null, true, 'accessible survey answer')
        }
        const layout=await page.evaluate(layoutSnapshot)
        assert.equal(layout.rtl,'rtl')
        let baselineScrollWidth, nativeControlPath
        if(layout.overflow && cell.role==='admin') {
          // Preserve native Payload layout. Compare lists to Courses and forms
          // to unassigned Course/Lesson controls with identical native metadata.
          // New placement/form overflow or a wider document always fails.
          const control=await context.newPage()
          try {
            const assertControlRuntime = watchRuntime(control)
            nativeControlPath = cell.key === 'course-picker' ? `/admin/collections/courses/${manifest.controlCourseId}`
              : cell.key === 'lesson-picker' ? `/admin/collections/lessons/${manifest.controlLessonId}` : '/admin/collections/courses'
            assert.equal((await control.goto(origin.origin+nativeControlPath,{waitUntil:'networkidle',timeout:90000})).status(),200)
            await waitForReady(control, 'admin', theme)
            assertControlRuntime()
            if (!cell.key.endsWith('picker')) await control.locator('.table').first().waitFor({state:'visible'})
            const controlLayout=await control.evaluate(layoutSnapshot)
            baselineScrollWidth=controlLayout.scrollWidth
            assertNativeOverflow(layout,controlLayout,width,cell.key.endsWith('picker') ? 'form' : 'list')
            assertControlRuntime()
          } finally {await control.close()}
        } else assert.equal(layout.overflow,false,cell.key+' horizontal overflow')
        const duplicates=await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id^="survey-"]')].map(e=>e.id);return [...new Set(ids.filter((id,index)=>ids.indexOf(id)!==index))]})
        assert.deepEqual(duplicates,[],cell.key+' unique survey control IDs')
        if(cell.key.endsWith('picker'))assert(await page.getByText('Survey assignments',{exact:true}).count()>0,cell.key+' relationship field')
        if(cell.key==='revision')await page.locator('.monaco-editor').first().waitFor({state:'visible'})
        if(cell.key==='revision')assert(await page.getByRole('button',{name:'Fork revision',exact:true}).count()>0,'fork action is rendered')
        if(cell.role==='learner')assert(await page.locator('input[type="radio"]').count()>0,'actual survey controls')
        // Fixtures contain only synthetic example.test identities; redact account labels too.
        await page.evaluate(()=>{for(const element of document.querySelectorAll('input[type="email"], [data-qa-private]'))element.style.visibility='hidden'})
        const file=`${cell.key}-${width}-${theme}-rtl.png`
        const fullPageFile=`${cell.key}-${width}-${theme}-rtl-full.png`
        await page.screenshot({path:path.join(directory,fullPageFile),fullPage:true,animations:'disabled'})
        // Keep both the uncropped document and a real viewport centered on the
        // Phase3 feature. Native RTL measurement nodes can widen fullPage PNGs;
        // they must never widen the requested 390/1280 viewport evidence.
        const target = cell.key.endsWith('picker') ? page.getByText('Survey assignments',{exact:true}).first()
          : cell.key === 'revision' ? page.getByRole('button',{name:'Fork revision',exact:true})
          : cell.role === 'learner' ? page.locator('section[id^="survey-"]').first() : page.locator('h1').first()
        await target.evaluate(element => element.scrollIntoView({block:'center'}))
        assert(await target.isVisible(),'Phase3 capture target must be visible')
        await page.screenshot({path:path.join(directory,file),animations:'disabled'})
        assertRuntime()
        if (preferencesBefore) assert.deepEqual(await readPreferences(),preferencesBefore,'native table rendering must not mutate preferences')
        results.push({fullPageFile,targetVisible:true,hydrated:true,runtimeErrors:0,key:cell.key,width,theme,status:response.status(),rtl:layout.rtl,overflow:layout.overflow,...(baselineScrollWidth?{baselineScrollWidth,nativeControlPath,inheritedPayloadOverflow:true}:{}),file})
      } finally {await context.close()}
    }
  } finally {await browser.close()}
  await fs.writeFile(path.join(directory,'results.json'),JSON.stringify(results,null,2)+'\n',{mode:0o600})
  return results
}
async function main() {
  const manifest=JSON.parse(await fs.readFile(process.env.CMS_PHASE3_QA_MANIFEST,'utf8'))
  const rows=await run(manifest,process.env.CMS_PHASE3_QA_OUT)
  console.log(JSON.stringify({captures:rows.length,passed:true}))
}
if(require.main===module)main().catch(()=>{console.error('Survey QA failed.');process.exitCode=1})
module.exports={run}
