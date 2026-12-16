'use strict'
// Targeted follow-up only; no sitemap, link discovery, mutations or full crawl.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {permittedCaptureRequest, waitForCaptureReady} = require('./capture-readiness.cjs')
const {snapshot, headerFailures} = require('./site-shell.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const origin = 'https://course-hub-private-preview.onrender.com'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function runFocused({outDir, env = process.env} = {}) {
  assert.ok(outDir, 'explicit output directory required')
  fs.mkdirSync(outDir, {recursive: true})
  const report = {pages: [], shell: [], images: [], screenshots: [], failures: []}
  const browser = await require('playwright').chromium.launch(chromiumLaunchOptions())
  const started = Date.now()
  try {
    for (const signedIn of [false, true]) {
      const context = await browser.newContext({serviceWorkers:'block', reducedMotion:'reduce'})
      try {
        if (signedIn) {
          assert.ok(env.SHELL_TEST_USER_EMAIL && env.SHELL_TEST_USER_PASSWORD, 'explicit user3 credentials required')
          const response = await context.request.post(origin + '/admin/api/users/login', {headers:{Origin:origin}, data:{email:env.SHELL_TEST_USER_EMAIL, password:env.SHELL_TEST_USER_PASSWORD}})
          assert.equal(response.status(), 200)
          const session = await response.json()
          assert.equal(session.user?.id, 3)
          await context.addCookies([{name:'payload-token', value:session.token, url:origin, httpOnly:true, secure:true, sameSite:'Lax'}])
        }
        await context.route('**/*', route => permittedCaptureRequest(route.request(), origin) ? route.continue() : route.abort())
        const page = await context.newPage()
        const references = new Map()
        for (const route of ['/', '/nope-xyz']) {
          assert.ok(Date.now() - started < 540000, '9-minute focused check budget')
          await sleep(3100)
          const response = await page.goto(origin + route, {waitUntil:'domcontentloaded', timeout:45000})
          assert.equal(response.status(), route === '/' ? 200 : 404)
          await page.waitForFunction(() => document.querySelector('button[aria-label="ערכת צבעים"]')?.disabled === false)
          report.pages.push({route, signedIn, status:response.status()})
          for (const width of [320,390,768,1280]) {
            await page.setViewportSize({width,height:900})
            await page.evaluate(() => scrollTo(0,0))
            const state = await snapshot(page)
            if (!references.has(width)) references.set(width, state)
            const failures = headerFailures(state, references.get(width))
            report.shell.push({route,signedIn,width,state,failures})
            assert.deepEqual(failures, [], 'stable shared shell ' + route + ' ' + width)
            for (const mode of ['light','dark']) {
              await page.locator('button[aria-label="ערכת צבעים"]').click()
              await page.locator(`[data-theme-mode="${mode}"]`).click()
              const images = await waitForCaptureReady(page)
              if (route === '/' && width === 1280) report.images.push({signedIn,mode,width,images})
              const stem = `${signedIn?'u3':'guest'}-${route==='/'?'home':'404'}-${width}-${mode}`
              if ([390,1280].includes(width)) {
                const shot = await captureMaskedScreenshot(page, {fullPage:true})
                fs.writeFileSync(path.join(outDir,stem+'.png'), shot.bytes)
                report.screenshots.push(stem+'.png')
              }
              if (width < 900) {
                const trigger = page.locator('#learner-mobile-nav-trigger'), panel = page.locator('#learner-mobile-nav')
                const before = await page.evaluate(() => ({width:document.documentElement.clientWidth,y:scrollY}))
                await trigger.click(); await panel.waitFor()
                const rect = await panel.boundingBox()
                assert.ok(Math.abs(rect.x+rect.width-width)<1)
                assert.ok(Math.abs(rect.width-Math.min(width*.86,360))<1)
                assert.equal(rect.height,900)
                assert.equal(await panel.locator('nav').first().locator('a').count(),5)
                assert.equal(await panel.locator('[data-drawer-learner-divider]').count(),signedIn?1:0)
                assert.equal(await panel.getByRole('button',{name:'סגירת תפריט'}).evaluate(n=>n===document.activeElement),true)
                assert.equal(await page.evaluate(()=>document.body.style.overflow),'hidden')
                assert.equal(await page.evaluate(()=>document.documentElement.clientWidth),before.width)
                await page.mouse.move(2,450);await page.mouse.wheel(0,500);await sleep(100)
                assert.equal(await page.evaluate(()=>scrollY),before.y)
                for (const key of ['Tab','Shift+Tab']) for(let i=0;i<12;i++) {await page.keyboard.press(key);assert.equal(await panel.evaluate(n=>n.contains(document.activeElement)),true)}
                if(width===390) {const shot=await captureMaskedScreenshot(page,{fullPage:false});fs.writeFileSync(path.join(outDir,stem+'-drawer.png'),shot.bytes);report.screenshots.push(stem+'-drawer.png')}
                await page.keyboard.press('Escape');await panel.waitFor({state:'detached'})
                assert.equal(await trigger.evaluate(n=>n===document.activeElement),true)
                assert.notEqual(await page.evaluate(()=>document.body.style.overflow),'hidden')
              }
            }
          }
        }
      } finally {await context.close()}
    }
  } catch (error) {report.failures.push({reason:String(error.message).split('\n')[0]})}
  finally {await browser.close()}
  report.ok = report.failures.length === 0
  fs.writeFileSync(path.join(outDir,'focused.json'),JSON.stringify(report,null,2))
  return report
}
module.exports = {runFocused}
if(require.main===module) runFocused({outDir:process.env.OUT_DIR}).then(report=>{console.log(JSON.stringify({ok:report.ok,pages:report.pages.length,shell:report.shell.length,screenshots:report.screenshots.length,failures:report.failures}));process.exitCode=report.ok?0:1}).catch(()=>{console.error('focused QA failed');process.exitCode=1})
