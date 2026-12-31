'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const ORIGIN = 'https://course-hub-private-preview.onrender.com'
const PAGES = [
  { key: 'lesson', route: '/learn/4', discoverWrittenLesson: true, content: 'article .payload-richtext' },
  { key: 'course', route: '/learn/4', content: 'main' },
  { key: 'library', route: '/learn', content: 'main' },
  { key: 'login', route: '/login', content: '#auth-card-title' },
  { key: 'account', route: '/account', content: '[data-testid="account-name-card"]' },
]
function comparePair(light, dark) {
  const failures = []
  if (!light?.length || !dark?.length || light.length !== dark.length) return ['content-missing-or-changed']
  for (let i = 0; i < light.length; i++) {
    if (light[i].key !== dark[i].key) failures.push('content-mismatch')
    if (light[i].background === dark[i].background) failures.push(`${light[i].key}:background-unchanged`)
    if (light[i].color === dark[i].color) failures.push(`${light[i].key}:text-unchanged`)
  }
  return failures
}
function contrastFailures(result) {
  if (!Array.isArray(result?.violations) || !Array.isArray(result?.incomplete)) return ['axe-result-missing']
  return result.violations.filter(rule => rule.id === 'color-contrast').map(rule => ({rule: rule.id, targets: rule.nodes.map(n => n.target)}))
}
function learnerIdentity(user, expected) {
  if (expected) return user?.id === expected.id && user.email === expected.email && user.role === 'learner' && user.disabled === false
  return user?.id === 6 && user.role === 'learner' && user.testUser === true && user.disabled === false
}
function allowRequest({url, method}, lessonRoute = null) {
  let parsed
  try { parsed = new URL(url) } catch { return false }
  if (parsed.origin !== ORIGIN) return false
  if (['GET', 'HEAD'].includes(method)) {
    if (/^\/admin(?:\/|$)/u.test(parsed.pathname)) return false
    if (/^\/learn(?:\/|$)/u.test(parsed.pathname)) return ['/learn', '/learn/4', '/learn/4/10', lessonRoute].includes(parsed.pathname)
    return true
  }
  return false
}
// Video units use buttons; released written units retain same-course lesson links.
function writtenLessonRoute(hrefs) {
  const routes = [...new Set(hrefs.filter(href => /^\/learn\/4\/[1-9]\d{0,14}$/u.test(href)))]
  assert.ok(routes.length, 'written-lesson-missing')
  return routes.at(-1)
}
async function waitForContentThemeReady(page, width) {
  const theme = require('./theme-icon-only.cjs')
  if (width >= 900) {
    await theme.waitForThemeReady(page)
    if (await theme.hasThemeMenu(page)) await page.keyboard.press('Escape')
    return
  }
  // The desktop theme menu remains in the DOM but is hidden at mobile widths.
  await page.locator('#learner-mobile-nav-trigger').click()
  await theme.waitForThemeReady(page, '#learner-mobile-nav [role="radiogroup"]')
  await page.keyboard.press('Escape')
  await page.locator('#learner-mobile-nav').waitFor({state: 'hidden'})
}
async function snapshot(page, selector) {
  await page.locator(selector).first().waitFor({state: 'visible'})
  return page.evaluate(selector => {
    const root = document.querySelector(selector)
    const formatted = root?.matches('.payload-richtext') ? [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6, strong, em, a, blockquote, li, hr')] : []
    const nodes = [...new Set([root, ...document.querySelectorAll('main .MuiCard-root, main .MuiPaper-root, article .payload-richtext'), ...formatted])]
    return nodes.filter(el => el && !el.closest('[role="alert"], [role="status"]') && el.getBoundingClientRect().width && el.getBoundingClientRect().height).map((el, i) => {
      let surface = el, background
      while (surface) {
        background = getComputedStyle(surface).backgroundColor
        if (background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') break
        surface = surface.parentElement
      }
      return {key: `${el.tagName.toLowerCase()}-${i}`, background, color: el.tagName === 'HR' ? getComputedStyle(el).borderTopColor : getComputedStyle(el).color}
    })
  }, selector)
}
async function runContentTheme({browser, outDir, email, password, baseUrl = ORIGIN, runnerSession = null}) {
  assert.equal(baseUrl, ORIGIN, 'staging-only')
  assert.ok(path.isAbsolute(outDir), 'absolute-output-required')
  fs.mkdirSync(outDir, {recursive: true})
  const learnerId = runnerSession ? runnerSession.withLearnerIdentity(identity => identity.id) : 6
  const report = {result: 'FAIL', learnerId, cells: [], failures: []}
  for (const width of [1280, 390]) {
    for (const spec of PAGES) {
      const pair = {}
      for (const theme of ['light', 'dark']) {
        const ctx = await browser.newContext({viewport: {width, height: 900}, colorScheme: theme, serviceWorkers: 'block'})
        try {
          if (runnerSession) await runnerSession.attachGate(ctx)
          await ctx.addCookies([{name: 'tdspace-theme', value: theme, url: ORIGIN, sameSite: 'Lax'}])
          await ctx.addInitScript(theme => localStorage.setItem('tdspace-preview-theme', theme), theme)
          if (spec.key !== 'login' && runnerSession) await runnerSession.attachLearner(ctx)
          if (spec.key !== 'login' && !runnerSession) {
            const login = await ctx.request.post(ORIGIN + '/auth/test-login', {headers: {Origin: ORIGIN}, data: {email, password}, maxRedirects: 0})
            assert.equal(login.status(), 200, 'login-failed')
            const me = await ctx.request.get(ORIGIN + '/admin/api/users/me', {headers: {Origin: ORIGIN}, maxRedirects: 0})
            assert.equal(me.status(), 200)
            const user = (await me.json()).user
            assert.ok(learnerIdentity(user), 'learner6-required')
          }
          let lessonRoute = null
          await ctx.route('**/*', route => {
            const req = route.request()
            return allowRequest({url: req.url(), method: req.method()}, lessonRoute)
              ? route.continue() : route.abort('blockedbyclient')
          })
          const page = await ctx.newPage()
          let response = await page.goto(ORIGIN + spec.route, {waitUntil: 'networkidle', timeout: 45000})
          assert.equal(response.status(), 200, 'page-status')
          assert.equal(new URL(page.url()).pathname, spec.route, 'page-route')
          if (spec.discoverWrittenLesson) {
            lessonRoute = writtenLessonRoute(await page.locator('main a[href]').evaluateAll(links => links.map(link => link.getAttribute('href'))))
            response = await page.goto(ORIGIN + lessonRoute, {waitUntil: 'networkidle', timeout: 45000})
            assert.equal(response.status(), 200, 'written-lesson-status')
            assert.equal(new URL(page.url()).pathname, lessonRoute, 'written-lesson-route')
          }
          await waitForContentThemeReady(page, width)
          assert.ok(await page.locator(`html[data-${theme}]`).count(), 'wrong-theme')
          // Give axe actual input text to measure; never submit the login form.
          if (spec.key === 'login') {
            await page.locator('input[type="email"]').fill('contrast@example.invalid')
            await page.locator('input[type="password"]').fill('Contrast-fixture-only')
          }
          pair[theme] = await snapshot(page, spec.content)
          const {inspectHeader, headerPixelFailures} = require('./header-theme.cjs')
          const header = await inspectHeader(page, {signedIn: spec.key !== 'login', width})
          const cell = {header: header.state, page: spec.key, width, theme, samples: pair[theme], contrast: []}
          if (theme === 'dark') {
            const {resolveAxeSource, AXE_VERSION} = require('./chi9-admin-accessibility.cjs')
            await page.addScriptTag({path: resolveAxeSource()})
            const result = await page.evaluate(async version => {
              if (window.axe.version !== version) throw Error('axe-version')
              return window.axe.run(document, {runOnly: {type: 'rule', values: ['color-contrast']}})
            }, AXE_VERSION)
            // Incomplete is an axe request for manual review, not a contrast violation.
            cell.contrastIncomplete = result.incomplete.filter(rule => rule.id === 'color-contrast').map(rule => ({rule: rule.id, targets: rule.nodes.map(n => n.target)}))
            cell.contrast = contrastFailures(result)
            if (cell.contrast.length) report.failures.push({page: spec.key, width, reason: 'dark-color-contrast', details: cell.contrast})
          }
          const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
          const capture = await captureMaskedScreenshot(page, {fullPage: true, anonymizeAvatars: true})
          cell.headerFailures = [...header.failures, ...headerPixelFailures(capture.bytes, header.state)]
          if (cell.headerFailures.length) report.failures.push({page: spec.key, width, theme, reason: 'header-theme', details: cell.headerFailures})
          fs.writeFileSync(path.join(outDir, `${spec.key}-${width}-${theme}.png`), capture.bytes)
          report.cells.push(cell)
        } catch (error) {
          report.failures.push({page: spec.key, width, theme, reason: error.code || 'capture-failed', detail: String(error.message).split('\n')[0].replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, '[masked]')})
        } finally { await ctx.close() }
      }
      const failures = comparePair(pair.light, pair.dark)
      if (failures.length) report.failures.push({page: spec.key, width, reason: 'content-theme', details: failures})
    }
  }
  report.result = report.failures.length ? 'FAIL' : 'OK'
  fs.writeFileSync(path.join(outDir, 'content-theme.json'), JSON.stringify(report, null, 2))
  return report
}
async function main() {
  const {parseEnv} = require('node:util')
  const creds = parseEnv(fs.readFileSync('/srv/ops/secrets/portal-staging-learner-qa.env', 'utf8'))
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/srv/ops/qa/browsers'
  const {chromium} = require('/srv/ops/qa/node_modules/playwright')
  const browser = await chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    const result = await runContentTheme({browser, outDir: process.env.CONTENT_THEME_OUTPUT, email: creds.STAGING_LEARNER_QA_EMAIL, password: creds.STAGING_LEARNER_QA_PASSWORD})
    console.log(JSON.stringify({result: result.result, cells: result.cells.length, failures: result.failures}))
    if (result.result !== 'OK') process.exitCode = 2
  } finally { await browser.close() }
}
module.exports = {runContentTheme, comparePair, contrastFailures, learnerIdentity, allowRequest, writtenLessonRoute, waitForContentThemeReady, PAGES}
if (require.main === module) main().catch(() => {console.error('CONTENT_THEME_FAILED'); process.exitCode = 1})
