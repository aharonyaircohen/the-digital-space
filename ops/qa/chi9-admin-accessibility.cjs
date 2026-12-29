'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const baseline = require('./visual-baseline.cjs')
const { loadAdminCredentials, loginAdmin } = require('./visual-baseline-admin.cjs')
const { captureMaskedScreenshot } = require('./visual-baseline-masking.cjs')

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const AXE_VERSION = '4.14.1'
function resolveAxeSource() {
  let source, version
  try {
    source = require.resolve('axe-core/axe.min.js')
    version = require('axe-core/package.json').version
  } catch { throw Error('axe-core-missing: install verified axe-core@4.14.1 in the QA package (see ops/qa/README.md)') }
  if (version !== AXE_VERSION) throw Error('axe-core-version-mismatch: require exact 4.14.1')
  return source
}
// Use the actual DOM targets, never substrings of axe's generated selectors.
const CREATE_SELECTOR = '.dashboard .card__actions a[href*="/collections/"][href$="/create"]'
const ACCESS_SELECTOR = 'main > p > a, main > button.MuiButton-root'

// The shared form helper intentionally pins the older matrix learner (id 2).
// This supplemental regression must pin the separately provisioned learner 6.
function learnerIdentity(body, expectedEmail) {
  const user = body && body.user
  return !!user && user.id === 6 && user.role === 'learner' && user.disabled === false &&
    user.testUser === true && typeof user.email === 'string' && user.email.toLowerCase() === expectedEmail.toLowerCase()
}

async function loginTestLearner(page, ctx, origin, email, password, scope) {
  await baseline.navigateSafely(page, ctx.request, origin + '/login', origin, scope, () => {})
  const status = await page.evaluate(async ({ email, password }) => {
    try {
      const response = await fetch('/api/users/login', { method: 'POST', credentials: 'same-origin',
        redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
      return response.status
    } catch { return 0 }
  }, { email, password })
  assert.equal(status, 200, 'learner-login-refused')
  const me = await baseline.requestWithSafeRedirects(ctx.request, origin + '/api/users/me', origin)
  assert(me.ok && me.status === 200 && me.url === origin + '/api/users/me', 'learner-identity-refused')
  assert(learnerIdentity(await me.response.json(), email), 'learner-identity-refused')
}

function checkCell(cell) {
  const reasons = []
  if (cell.status !== 200 || cell.finalPath !== (cell.kind === 'admin' ? '/admin' : '/admin/unauthorized')) reasons.push('wrong-route')
  if (cell.appliedTheme !== cell.theme) reasons.push('wrong-theme')
  if (cell.controls.length !== (cell.kind === 'admin' ? 7 : 2)) reasons.push('missing-controls')
  if (!cell.permissionOk) reasons.push('wrong-permission-view')
  if (cell.controls.some(c => c.width < 24 || c.height < 24 || c.disabled)) reasons.push('target-geometry')
  if (cell.controls.some(c => !c.keyboardReachable)) reasons.push('keyboard-unreachable')
  // Full-document rule results include all targets even if axe chooses 'a' or
  // an aria-label selector. Known select defects remain separately reported.
  for (const section of ['wcag', 'bestPractice']) {
    if (cell[section].violations.some(v => v.id === 'target-size')) reasons.push('axe-target-size')
    if (cell[section].incomplete.some(v => v.id === 'target-size')) reasons.push('axe-target-size-incomplete')
  }
  return [...new Set(reasons)]
}

function summarizeAxe(result) {
  const trim = rule => ({ id: rule.id, impact: rule.impact,
    nodes: rule.nodes.map(node => ({ target: node.target, impact: node.impact })) })
  return { violations: result.violations.map(trim), incomplete: result.incomplete.map(trim) }
}

async function audit(page) {
  await page.addScriptTag({ path: resolveAxeSource() })
  const result = await page.evaluate(async tags => {
    if (window.axe.version !== '4.14.1') throw Error('axe-version-mismatch')
    const run = values => window.axe.run(document, {
      resultTypes: ['violations', 'incomplete'], runOnly: { type: 'tag', values },
    })
    const wcag = await run(tags), bestPractice = await run(['best-practice'])
    return { wcag, bestPractice }
  }, WCAG_TAGS)
  await page.evaluate(() => { delete window.axe })
  return { wcag: summarizeAxe(result.wcag), bestPractice: summarizeAxe(result.bestPractice) }
}

async function inspectControls(page, kind) {
  const selector = kind === 'admin' ? CREATE_SELECTOR : ACCESS_SELECTOR
  const controls = await page.locator(selector).evaluateAll(elements => elements.map(el => {
    const r = el.getBoundingClientRect()
    return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height,
      disabled: el.disabled === true, href: el.getAttribute('href'), keyboardReachable: false }
  }))
  // Traverse without activating controls. Logout and create links are never clicked.
  const reached = new Set()
  for (let step = 0; step < 100 && reached.size < controls.length; step++) {
    await page.keyboard.press('Tab')
    const index = await page.locator(selector).evaluateAll(elements => elements.indexOf(document.activeElement))
    if (index >= 0) reached.add(index)
  }
  return controls.map((control, index) => ({ ...control, keyboardReachable: reached.has(index) }))
}

async function main(baseUrl, outDir) {
  // Refuse all non-staging origins BEFORE reading credentials/loading a browser.
  assert(baseline.checkRequest({ target: 'staging', baseUrl }).ok, 'staging-origin-required')
  assert.equal(new URL(baseUrl).origin, baseline.STAGING_ORIGIN, 'exact-staging-origin-required')
  assert.equal(new URL(baseUrl).pathname, '/', 'origin-only-required')
  const email = process.env.TEST_USER_EMAIL, password = process.env.TEST_USER_PASSWORD
  assert(email && password, 'learner-credentials-required')
  resolveAxeSource()
  const admin = loadAdminCredentials({ target: 'staging', baseUrl, checkRequest: baseline.checkRequest })
  assert(admin.ok, 'admin-credentials-refused')
  const { chromium } = require('/srv/ops/qa/node_modules/playwright')
  const { chromiumLaunchOptions } = require('./browser-launch.cjs')
  fs.mkdirSync(outDir, { recursive: true })
  const browser = await chromium.launch(chromiumLaunchOptions()), cells = []
  try {
    for (const viewport of baseline.VIEWPORTS) for (const theme of baseline.THEMES) for (const kind of ['learner', 'admin']) {
      const scope = kind === 'admin' ? 'visual-baseline:admin:accessibility' : 'visual-baseline:accessibility'
      const guard = baseline.createGuardState(), origin = baseline.STAGING_ORIGIN
      const ctx = await baseline.initThemedContext(browser, viewport, theme, origin, origin, scope,
        async () => {}, () => {}, require('./q2-focus-rings.cjs'), guard)
      try {
        const page = await ctx.newPage()
        let sensitiveValues = [email]
        if (kind === 'admin') {
          const identity = await loginAdmin({ ctx, baseOrigin: origin, credentials: admin,
            checkRequest: baseline.checkRequest, navigateSafely: baseline.navigateSafely,
            requestWithSafeRedirects: baseline.requestWithSafeRedirects, scope, note: () => {} })
          sensitiveValues = identity.sensitiveValues
          const me = await baseline.requestWithSafeRedirects(ctx.request, origin + '/admin/api/users/me', origin)
          assert(me.ok && me.status === 200 && (await me.response.json()).user?.id === 5, 'admin-fixture-refused')
        } else {
          await loginTestLearner(page, ctx, origin, email, password, scope)
        }
        const response = await baseline.navigateSafely(page, ctx.request, origin + '/admin', origin, scope, () => {})
        await page.locator(kind === 'admin' ? '.dashboard' : 'main > p > a').waitFor()
        await page.evaluate(() => document.fonts.ready)
        // Hydration enables the actual LogoutButton; never audit its initial disabled shell.
        if (kind === 'learner') await page.waitForFunction(() => document.querySelector('main > button')?.disabled === false)
        const snapshot = await baseline.snapshotPage(page, { expectedEmail: kind === 'admin' ? admin.email : email })
        const controls = await inspectControls(page, kind)
        const permissionOk = await page.evaluate(isAdmin => isAdmin
          ? document.querySelectorAll('.dashboard').length === 1
          : !document.querySelector('.dashboard') && document.querySelector('main > p > a')?.getAttribute('href') === '/learn', kind === 'admin')
        const cell = { kind, width: viewport.width, theme, appliedTheme: snapshot.applied,
          status: response.status(), finalPath: new URL(page.url()).pathname, permissionOk, controls,
          ...(await audit(page)), guard: { blocked: guard.blocked, loginPosts: guard.loginPosts } }
        cell.reasons = checkCell(cell)
        cells.push(cell)
        // Reset keyboard focus/scroll for consistent read-only captures.
        await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0) })
        const shot = await captureMaskedScreenshot(page, { fullPage: true, sensitiveValues })
        fs.writeFileSync(path.join(outDir, `${kind}-${viewport.width}-${theme}.png`), shot.bytes)
      } finally { await ctx.close() }
    }
  } finally { await browser.close() }
  assert.equal(cells.length, 8, 'incomplete-matrix')
  const targetChecksOk = cells.every(cell => cell.reasons.length === 0)
  const unresolved = cells.flatMap(cell => cell.wcag.violations
    .filter(rule => ['serious', 'critical'].includes(rule.impact))
    .map(rule => ({ kind: cell.kind, width: cell.width, theme: cell.theme, id: rule.id, impact: rule.impact, nodes: rule.nodes })))
  const result = { axeVersion: '4.14.1', targetChecksOk, fullAcceptance: targetChecksOk && unresolved.length === 0, unresolved, cells }
  sanitizer.writeJsonFile(path.join(outDir, 'admin-accessibility.json'), result)
  sanitizer.safeConsole.log(JSON.stringify({ targetChecksOk, fullAcceptance: result.fullAcceptance, cells: cells.length,
    failedCells: cells.filter(c => c.reasons.length).map(c => ({ kind: c.kind, width: c.width, theme: c.theme, reasons: c.reasons })), unresolvedRuleInstances: unresolved.length }))
  // An implemented-target regression can pass while select defects are explicitly
  // blocked. This is never reported as full acceptance; full 60-cell audit gates it.
  if (!targetChecksOk) process.exitCode = 1
}

module.exports = { learnerIdentity, checkCell, summarizeAxe, audit, WCAG_TAGS, AXE_VERSION, resolveAxeSource, CREATE_SELECTOR, ACCESS_SELECTOR, main }
if (require.main === module) main(...process.argv.slice(2)).catch(error => {
  sanitizer.safeConsole.error(JSON.stringify({ error: 'admin-accessibility-run-refused', reason: error.message, code: error.code }))
  process.exitCode = 1
})
