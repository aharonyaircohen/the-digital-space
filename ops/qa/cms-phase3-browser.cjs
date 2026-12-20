'use strict'
// Actual authenticated read-only Admin/learner captures from owned loopback fixtures.
// CMS_PHASE3_QA_MANIFEST points to a private fixture manifest; never print sessions.
const fs = require('node:fs/promises')
const path = require('node:path')
const assert = require('node:assert/strict')
async function run(manifest, directory) {
  const origin = new URL(manifest.origin)
  assert(origin.protocol === 'http:' && origin.hostname === '127.0.0.1' && origin.pathname === '/')
  for (const key of ['adminId','learnerId','courseId','lessonId','surveyId','revisionId']) assert(Number.isSafeInteger(manifest[key]) && manifest[key] > 0)
  const cases = manifest.cases || [
    {key:'surveys',role:'admin',path:'/admin/collections/surveys'},
    {key:'revision',role:'admin',path:`/admin/collections/survey-revisions/${manifest.revisionId}`},
    {key:'course-picker',role:'admin',path:`/admin/collections/courses/${manifest.courseId}`},
    {key:'lesson-picker',role:'admin',path:`/admin/collections/lessons/${manifest.lessonId}`},
    {key:'standalone',role:'learner',path:'/surveys/phase3-qa'},
    {key:'lesson-runtime',role:'learner',path:`/learn/${manifest.courseId}/${manifest.lessonId}`},
    {key:'course-runtime',role:'learner',path:`/learn/${manifest.courseId}`},
  ]
  assert(cases.length > 0 && cases.length <= 8)
  for(const cell of cases) {
    assert(/^[a-z0-9-]+$/.test(cell.key) && ['admin','learner'].includes(cell.role))
    assert(new URL(cell.path,origin).origin === origin.origin && cell.path.startsWith('/') && !cell.path.startsWith('//'))
  }
  const {chromium} = require('playwright')
  await fs.mkdir(directory,{recursive:true,mode:0o700})
  const browser = await chromium.launch({headless:true,args:['--disable-dev-shm-usage','--disable-partial-raster']})
  const results = []
  try {
    for (const width of [390,1280]) for (const theme of ['light','dark']) for (const cell of cases) {
      assert(/^[a-z0-9-]+$/.test(cell.key) && ['admin','learner'].includes(cell.role))
      assert(new URL(cell.path,origin).origin === origin.origin && cell.path.startsWith('/') && !cell.path.startsWith('//'))
      const context = await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'block'})
      try {
        await context.addCookies([
          {name:'payload-token',value:manifest[cell.role+'Token'],url:origin.origin},
          {name:'payload-theme',value:theme,url:origin.origin},
          {name:'tdspace-preview-theme',value:theme,url:origin.origin},
        ])
        await context.addInitScript(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
        await context.routeWebSocket('**/*',socket=>socket.close())
        await context.route('**/*',async route=>{
          try {
            const request=route.request(),url=new URL(request.url())
            if(url.origin!==origin.origin || !['GET','HEAD'].includes(request.method()))return await route.abort()
            const response=await route.fetch({maxRedirects:0,timeout:60000})
            if(response.status()>=300&&response.status()<400)return await route.abort()
            await route.fulfill({response})
          } catch {await route.abort().catch(()=>{})}
        })
        const page=await context.newPage()
        const response=await page.goto(origin.origin+cell.path,{waitUntil:'networkidle',timeout:90000})
        assert.equal(response.status(),200,cell.key)
        await page.locator('body').waitFor({state:'visible'})
        const layout=await page.evaluate(()=>({rtl:document.documentElement.dir,overflow:document.documentElement.scrollWidth>innerWidth+2,scrollWidth:document.documentElement.scrollWidth,
          outsideTables:[...document.querySelectorAll('body *')].filter(element=>{const box=element.getBoundingClientRect();return (box.left < -2 || box.right > innerWidth+2) && !element.closest('.table')}).length}))
        assert.equal(layout.rtl,'rtl')
        let baselineScrollWidth
        if(layout.overflow && cell.role==='admin') {
          // Preserve Payload's existing RTL table layout. Compare only native
          // table overflow to an unchanged Courses-list control; never excuse
          // new form/control overflow or a wider document than that baseline.
          assert.equal(layout.outsideTables,0,cell.key+' overflow outside native tables')
          const control=await context.newPage()
          try {
            assert.equal((await control.goto(origin.origin+'/admin/collections/courses',{waitUntil:'networkidle',timeout:90000})).status(),200)
            await control.locator('.table').first().waitFor({state:'visible'})
            baselineScrollWidth=await control.evaluate(()=>document.documentElement.scrollWidth)
            assert(baselineScrollWidth>width+2,'existing Payload table control must reproduce overflow')
            assert.equal(layout.scrollWidth,baselineScrollWidth,cell.key+' native Payload baseline width')
          } finally {await control.close()}
        } else assert.equal(layout.overflow,false,cell.key+' horizontal overflow')
        const duplicates=await page.evaluate(()=>{const ids=[...document.querySelectorAll('[id^="survey-"]')].map(e=>e.id);return [...new Set(ids.filter((id,index)=>ids.indexOf(id)!==index))]})
        assert.deepEqual(duplicates,[],cell.key+' unique survey control IDs')
        if(cell.key.endsWith('picker'))assert(await page.getByText('Survey assignments',{exact:true}).count()>0,cell.key+' relationship field')
        if(cell.key==='revision')assert(await page.getByRole('button',{name:'Fork revision',exact:true}).count()>0,'fork action is rendered')
        if(cell.role==='learner')assert(await page.locator('input[type="radio"]').count()>0,'actual survey controls')
        // Fixtures contain only synthetic example.test identities; redact account labels too.
        await page.evaluate(()=>{for(const element of document.querySelectorAll('input[type="email"], [data-qa-private]'))element.style.visibility='hidden'})
        const file=`${cell.key}-${width}-${theme}-rtl.png`
        await page.screenshot({path:path.join(directory,file),fullPage:true,animations:'disabled'})
        results.push({key:cell.key,width,theme,status:response.status(),rtl:layout.rtl,overflow:layout.overflow,...(baselineScrollWidth?{baselineScrollWidth,inheritedPayloadTableOverflow:true}:{}),file})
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
