'use strict'
process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/srv/ops/qa/browsers'
const assert = require('node:assert/strict')
const {readFileSync, mkdirSync, writeFileSync} = require('node:fs')
const {parseEnv} = require('node:util')
const {pathToFileURL} = require('node:url')
const path = require('node:path')
const {createRequire} = require('node:module')
const {chromium} = createRequire('/srv/ops/qa/package.json')('playwright')
const {captureMaskedScreenshot} = require('/srv/ops/qa/visual-baseline-masking.cjs')
const {inspectPng} = require('/srv/ops/qa/visual-baseline.cjs')

async function main() {
  const [repo, output] = process.argv.slice(2)
  assert(repo && output && path.isAbsolute(repo) && path.isAbsolute(output))
  const base = new URL(process.env.COURSE_QA_BASE || 'https://course-hub-private-preview.onrender.com')
  const staging = base.href === 'https://course-hub-private-preview.onrender.com/'
  const local = base.protocol === 'http:' && base.hostname === '127.0.0.1' && Boolean(base.port) && base.href === base.origin + '/'
  assert(staging || local, 'STAGING_OR_OWNED_LOOPBACK_ONLY')
  const mod = file => import(pathToFileURL(path.join(repo, 'staging', file)).href)
  const {loadPlan, connectFull} = await mod('chronic-dehydration-full-import.mjs')
  const {importFullCourse} = await mod('chronic-dehydration-full-plan.mjs')
  const {normalizeText} = await mod('chronic-dehydration-rich-text.mjs')
  const plan = loadPlan()
  const {contentIsVisible, lessonContent, systemViewer} = await import(pathToFileURL(path.join(repo,'content/visibility.ts')).href)
  let lessons, userId
  let credentials
  if (staging) {
    const {hostingProof} = await mod('chronic-dehydration-import.mjs')
    hostingProof()
    assert.match(process.env.COURSE_QA_SHA || '', /^[a-f0-9]{40}$/)
    const health = await fetch(new URL('/api/health', base), {redirect: 'error', signal: AbortSignal.timeout(45000)})
    assert.equal(health.headers.get('x-build-sha'), process.env.COURSE_QA_SHA)
    const admin = parseEnv(readFileSync('/srv/ops/secrets/portal-staging-admin-qa.env', 'utf8'))
    const api = await connectFull(plan, {email: admin.STAGING_ADMIN_QA_EMAIL, password: admin.STAGING_ADMIN_QA_PASSWORD})
    await importFullCourse(api, plan, {verifyOnly: true})
    lessons = (await api.get('lessons?where[course][equals]=4&depth=0&limit=50')).docs.sort((a,b) => a.position-b.position)
    assert(lessons.every(lesson => contentIsVisible(lessonContent,lesson,new Date(),systemViewer)))
    const learner = parseEnv(readFileSync('/srv/ops/secrets/portal-staging-learner-qa.env', 'utf8'))
    credentials = {email: learner.STAGING_LEARNER_QA_EMAIL, password: learner.STAGING_LEARNER_QA_PASSWORD}
    userId = 6
  } else {
    const proof = JSON.parse(readFileSync(process.env.COURSE_QA_PROOF, 'utf8'))
    assert.equal(proof.result, 'PASS')
    lessons = proof.orderedLessons
    userId = proof.learnerId
  }
  assert.equal(lessons.length, 10)
  const ids = new Set(lessons.map(lesson => lesson.id))
  const checks = [], views = [], blocked = []
  mkdirSync(output, {recursive: true})
  const browser = await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
  try {
    for (const width of [390,1280]) for (const theme of ['light','dark']) {
      const context = await browser.newContext({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'})
      try {
        if (staging) {
          const login = await context.request.post(new URL('/auth/test-login', base).href, {headers:{Origin:base.origin},data:credentials,maxRedirects:0,timeout:45000})
          assert.equal(login.status(), 200)
        } else {
          const token = readFileSync(process.env.COURSE_QA_TOKEN_FILE,'utf8').trim()
          await context.addCookies([{name:'payload-token',value:token,url:base.origin,httpOnly:true,sameSite:'Lax'}])
        }
        const me = await context.request.get(new URL('/admin/api/users/me',base).href, {headers:{Origin:base.origin},maxRedirects:0,timeout:45000})
        const user = (await me.json()).user
        assert.equal(user?.id,userId); assert.equal(user.role,'learner'); assert.equal(user.testUser,true); assert(!user.disabled)
        await context.addInitScript(mode => {localStorage.setItem('tdspace-preview-theme',mode);document.cookie=`tdspace-theme=${mode}; path=/; SameSite=Lax`},theme)
        await context.route('**/*', async route => {
          const request=route.request(), url=new URL(request.url())
          // No external traffic or protected course navigation, including images.
          if(url.origin!==base.origin) return route.abort('blockedbyclient')
          if(/^\/learn\/(?!4(?:\/|$))\d/u.test(url.pathname)) return route.abort('blockedbyclient')
          if(['GET','HEAD'].includes(request.method())) return route.continue()
          if(request.method()==='POST' && url.pathname==='/api/progress-action') {
            const data=request.postDataJSON()
            if(data?.action==='view' && data.courseId===4 && ids.has(data.lessonId) && Object.keys(data).sort().join(',')==='action,courseId,lessonId') {
              views.push({width,theme,lessonId:data.lessonId})
              return route.continue()
            }
          }
          blocked.push({method:request.method(),pathname:url.pathname})
          return route.abort('blockedbyclient')
        })
        const page=await context.newPage()
        const screenshot=async name => {
          const {bytes,masking}=await captureMaskedScreenshot(page,{fullPage:false,anonymizeAvatars:true})
          const png=inspectPng(bytes)
          assert(png.ok && png.nonBlank && png.width===width && png.height===900)
          writeFileSync(path.join(output,`${width}-${theme}-${name}.png`),bytes)
          checks.push({width,theme,name,masking})
        }
        for (const [index,lesson] of lessons.entries()) {
          const href=index===9 ? `/learn/4/${lesson.id}` : `/learn/4?lesson=${lesson.id}`
          const response=await page.goto(new URL(href,base).href,{waitUntil:'networkidle',timeout:60000})
          assert.equal(response.status(),200)
          const rich=page.locator('article .payload-richtext')
          await rich.waitFor()
          assert.equal(normalizeText(await rich.innerText()),plan.units[index].canonical)
          assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
          assert(await page.locator('html').evaluate((element, mode) => element.hasAttribute(`data-${mode}`),theme))
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
          if(index===0) {
            assert((await rich.innerText()).includes('[PLACEHOLDER:'))
            await screenshot('intro')
            if(width===390) {
              const trigger=page.getByRole('button',{name:'שיעורים',exact:true}).first()
              await trigger.click()
              const dialog=page.getByRole('dialog')
              for(const unit of plan.units.slice(0,9)) assert(await dialog.getByText(unit.title,{exact:true}).count())
              await screenshot('drawer')
              await page.keyboard.press('Escape')
            }
          }
          if(index===1 || index===5 || index===9) await screenshot(`unit-${index}`)
          if(index===8) {
            const closing=page.getByRole('link',{name:plan.units[9].title,exact:true})
            assert.equal(await closing.count(),1)
            await Promise.all([page.waitForURL(url => url.pathname === `/learn/4/${lessons[9].id}`,{timeout:45000}),closing.click()])
            await page.locator('article .payload-richtext').waitFor()
            assert.equal(new URL(page.url()).pathname,`/learn/4/${lessons[9].id}`)
          }
          if(index===9) {
            assert.equal(await rich.locator('a').count(),2)
            assert.equal(await page.locator('iframe').count(),0)
          }
        }
        await context.clearCookies()
        const denied=await page.goto(new URL(`/learn/4/${lessons[9].id}`,base).href,{waitUntil:'networkidle'})
        assert(denied.ok());assert.equal(new URL(page.url()).pathname,'/login')
      } finally {await context.close()}
    }
    assert.equal(blocked.length,0)
    writeFileSync(path.join(output,'qa.json'),JSON.stringify({result:'PASS',origin:base.origin,checks,views,blocked},null,2))
    console.log(JSON.stringify({result:'PASS',widths:[390,1280],themes:['light','dark'],units:10,screenshots:checks.length,viewRequests:views.length}))
  } finally {await browser.close()}
}
main().catch(error=>{console.error('CHRONIC_COURSE_QA_FAILED',error.code||error.name,String(error.message).slice(0,350),String(error.stack).split('\n').slice(-2).join(' '));process.exitCode=1})
