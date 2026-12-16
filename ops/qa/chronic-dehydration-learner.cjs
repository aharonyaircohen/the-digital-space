'use strict'
const fs = require('node:fs'), path = require('node:path')
const {parseEnv} = require('node:util'), {pathToFileURL} = require('node:url')
const assert = require('node:assert/strict')
const origin = 'https://course-hub-private-preview.onrender.com'
async function main() {
  const repo = process.env.KOD_CD1_REPO, output = process.env.KOD_CD1_OUTPUT
  if (!repo || !path.isAbsolute(repo) || !output || !path.isAbsolute(output)) throw Error('EXPLICIT_PATHS_REQUIRED')
  const moduleAt = file => import(pathToFileURL(path.join(repo, 'staging', file)))
  const {hostingProof} = await moduleAt('chronic-dehydration-import.mjs')
  const {makePlan} = await moduleAt('chronic-dehydration-plan.mjs')
  const {cleanSourceText, normalizeText} = await moduleAt('chronic-dehydration-rich-text.mjs')
  const plan = makePlan(fs.readFileSync(path.join(repo, 'staging/content/chronic-dehydration-1/course1-units.md')))
  const evidence = {hosting: hostingProof(), userId: 6, courseId: 4, lessonId: 10, responses: [], checks: []}
  const creds = parseEnv(fs.readFileSync('/srv/ops/secrets/portal-staging-learner-qa.env', 'utf8'))
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/srv/ops/qa/browsers'
  const {chromium} = require('/srv/ops/qa/node_modules/playwright')
  const browser = await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
  try {
    const context = await browser.newContext({serviceWorkers: 'block'})
    const login = await context.request.post(origin + '/auth/test-login', {headers: {Origin: origin},
      data: {email: creds.STAGING_LEARNER_QA_EMAIL, password: creds.STAGING_LEARNER_QA_PASSWORD}, maxRedirects: 0})
    assert.equal(login.status(), 200)
    const me = await context.request.get(origin + '/admin/api/users/me', {headers: {Origin: origin}, maxRedirects: 0})
    const user = (await me.json()).user
    assert.equal(user?.id, 6); assert.equal(user.role, 'learner'); assert.equal(user.testUser, true)
    // The session projection omits canPreviewDrafts; the draft page's 200 proves access.
    assert.ok(!user.disabled)
    await context.route('**/*', route => {
      const req = route.request(), url = new URL(req.url())
      if (url.origin !== origin) return route.abort('blockedbyclient')
      if (['GET', 'HEAD'].includes(req.method())) {
        if (/^\/(learn|admin\/api)\//u.test(url.pathname) && !['/learn/4/10', '/admin/api/users/me'].includes(url.pathname)) return route.abort('blockedbyclient')
        return route.continue()
      }
      if (req.method() === 'POST' && url.pathname === '/api/progress-action') {
        const body = req.postDataJSON()
        if (body && Object.keys(body).sort().join(',') === 'action,courseId,lessonId' && body.courseId === 4 && body.lessonId === 10 && ['view', 'complete'].includes(body.action)) return route.continue()
      }
      return route.abort('blockedbyclient')
    })
    const page = await context.newPage()
    page.on('response', r => {
      if (new URL(r.url()).pathname === '/api/progress-action') evidence.responses.push({action: r.request().postDataJSON().action, status: r.status()})
    })
    for (const [width, label] of [[1280, 'desktop'], [390, 'mobile']]) {
      await page.setViewportSize({width, height: 900})
      const view = page.waitForResponse(r => new URL(r.url()).pathname === '/api/progress-action' && r.request().postDataJSON()?.action === 'view')
      const response = await page.goto(origin + '/learn/4/10', {waitUntil: 'networkidle', timeout: 45000})
      assert.equal(response.status(), 200); assert.equal(new URL(page.url()).pathname, '/learn/4/10')
      assert.equal((await view).status(), 200)
      const rich = page.locator('article .payload-richtext')
      assert.equal(await rich.count(), 1)
      assert.equal(normalizeText(await rich.innerText()), cleanSourceText(plan.lessonText))
      assert.equal(await rich.locator('h2').count(), 1); assert.equal(await rich.locator('h3').count(), 2)
      assert.equal(await rich.locator('hr').count(), 4); assert.ok(await rich.locator('strong, b').count() > 0)
      assert.doesNotMatch(await rich.innerText(), /##|\*\*|---|\\-/u)
      const complete = page.getByRole('button', {name: 'סימנתי כהושלם', exact: true})
      if (await complete.count()) {
        const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/progress-action' && r.request().postDataJSON()?.action === 'complete')
        await complete.click(); assert.equal((await saved).status(), 200)
      } else {
        // Reconfirm an already completed lesson without undoing learner state.
        const status = await page.evaluate(async () => (await fetch('/api/progress-action', {method: 'POST',
          headers: {'Content-Type': 'application/json'}, body: JSON.stringify({courseId: 4, lessonId: 10, action: 'complete'})})).status)
        assert.equal(status, 200)
      }
      await page.getByRole('button', {name: 'ביטול סימון כהושלם', exact: true}).waitFor()
      await page.reload({waitUntil: 'networkidle'})
      await page.getByRole('button', {name: 'ביטול סימון כהושלם', exact: true}).waitFor()
      assert.equal(await page.getByText('לא ניתן לשמור את ההתקדמות כרגע.', {exact: false}).count(), 0)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      assert.doesNotMatch(await page.locator('body').innerText(), /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu)
      await page.screenshot({path: path.join(output, `learner-view-${label}.png`), fullPage: true})
      evidence.checks.push({width, formatted: true, sourceEqual: true, completedAfterReload: true, noError: true})
    }
    assert.ok(evidence.responses.some(r => r.action === 'complete'));
    assert.ok(evidence.responses.every(r => r.status === 200)); evidence.result = 'OK'
    fs.writeFileSync(path.join(output, 'learner-view-evidence.json'), JSON.stringify(evidence, null, 2))
    console.log(JSON.stringify(evidence))
  } finally { await browser.close() }
}
main().catch(() => {console.error('CHRONIC_LEARNER_QA_FAILED'); process.exitCode = 1})
