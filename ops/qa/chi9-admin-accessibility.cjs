'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const { safeConsole: console } = sanitizer
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('/srv/ops/qa/node_modules/playwright')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')
const { loadAdminCredentials, loginAdmin } = require('./visual-baseline-admin.cjs')

const [baseUrlArg, outArg] = process.argv.slice(2)
const baseUrl = String(baseUrlArg || process.env.BASE_URL || '').trim().replace(/\/+$/, '')
const outDir = String(outArg || process.env.OUT_DIR || '').trim()
if (!baseUrl || !outDir) throw Error('Expected baseUrl and output directory (args or BASE_URL/OUT_DIR)')
const baseOrigin = new URL(baseUrl).origin
const target = String(process.env.TARGET || 'staging').trim().toLowerCase()

const AFFECTED_SELECTORS = [
  '.admin-unauthorized a',
  '.admin-unauthorized .MuiButton-root',
  '[class*="dashboard"] a[href*="/collections/"][href$="/create"]',
  '[class*="dashboard"] a[href*="/collections/"][href*="/create?"]',
  '[class*="dashboard"] a[href*="/collections/"][href*="/create#"]',
  '.dashboard a[href*="/collections/"][href$="/create"]',
  '.dashboard a[href*="/collections/"][href*="/create?"]',
  '.dashboard a[href*="/collections/"][href*="/create#"]',
  '#dashboard a[href*="/collections/"][href$="/create"]',
  '#dashboard a[href*="/collections/"][href*="/create?"]',
  '#dashboard a[href*="/collections/"][href*="/create#"]',
]

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa']
const BEST_PRACTICE_TAGS = ['best-practice']

function checkRequest({ target: requestTarget, baseUrl: requestBase }) {
  try {
    const origin = new URL(requestBase).origin
    const isLoopback = origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1') || origin.startsWith('http://[::1]')
    if (requestTarget === 'staging') return { ok: origin === 'https://course-hub-private-preview.onrender.com' || isLoopback }
    if (requestTarget === 'prod') return { ok: origin === 'https://my-breath.work' || isLoopback }
    return { ok: isLoopback }
  } catch {
    return { ok: false }
  }
}

async function navigateSafely(page, request, url, origin, scope, note) {
  const check = checkRequest({ target, baseUrl: origin })
  if (!check.ok) throw new Error('origin-refused')
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const final = page.url()
  if (new URL(final).origin !== origin) throw new Error('redirect-refused')
  if (note) note(`[${scope}] navigated ${new URL(final).pathname} status=${response ? response.status() : 'none'}`)
  return response
}

async function requestWithSafeRedirects(request, url, origin) {
  const check = checkRequest({ target, baseUrl: origin })
  if (!check.ok) return { ok: false, reason: 'origin-refused' }
  let current = url
  for (let i = 0; i < 5; i += 1) {
    const response = await request.get(current, { maxRedirects: 0, timeout: 30000 })
    const status = response.status()
    const location = response.headers().location
    if (status >= 300 && status < 400 && location) {
      const next = new URL(location, current)
      if (next.origin !== origin) return { ok: false, reason: 'redirect-refused' }
      current = next.toString()
      continue
    }
    return { ok: true, status, url: current, response }
  }
  return { ok: false, reason: 'redirect-limit' }
}

function readAxeSource() {
  const candidates = [
    process.env.AXE_CORE_PATH,
    '/srv/ops/qa/node_modules/axe-core/axe.min.js',
    '/srv/ops/qa/node_modules/axe-core/axe.js',
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return fs.readFileSync(candidate, 'utf8')
    } catch {
      // try next candidate
    }
  }
  try {
    const resolved = require.resolve('axe-core/axe.min.js', { paths: ['/srv/ops/qa/node_modules', process.cwd()] })
    return fs.readFileSync(resolved, 'utf8')
  } catch {
    // fall through
  }
  try {
    const resolved = require.resolve('axe-core/axe.js', { paths: ['/srv/ops/qa/node_modules', process.cwd()] })
    return fs.readFileSync(resolved, 'utf8')
  } catch {
    // fall through
  }
  throw new Error('axe-core 4.14.1 not found (set AXE_CORE_PATH or install axe-core)')
}

function summarizeViolations(violations) {
  return (violations || []).map((v) => ({
    id: v.id,
    impact: v.impact || null,
    tags: (v.tags || []).filter((tag) => WCAG_TAGS.includes(tag) || BEST_PRACTICE_TAGS.includes(tag)),
    nodeCount: Array.isArray(v.nodes) ? v.nodes.length : 0,
    nodes: (v.nodes || []).map((node) => ({
      target: Array.isArray(node.target) ? node.target.map(String) : [],
      html: typeof node.html === 'string' ? node.html.replace(/\s+/g, ' ').slice(0, 160) : '',
      failureSummary: typeof node.failureSummary === 'string' ? node.failureSummary.replace(/\s+/g, ' ').slice(0, 240) : '',
    })),
  }))
}

function nodeMatchesAffected(targets) {
  return (targets || []).some((target) => {
    const t = String(target)
    if (t.includes('admin-unauthorized')) return true
    if (t.includes('/collections/') && t.includes('/create')) return true
    return false
  })
}

function affectedSeriousCritical(violations) {
  return (violations || []).flatMap((v) => {
    if (!['serious', 'critical'].includes(v.impact)) return []
    const nodes = (v.nodes || []).filter((node) => nodeMatchesAffected(node.target))
    if (!nodes.length) return []
    return [{ id: v.id, impact: v.impact, nodeCount: nodes.length, targets: nodes.map((n) => n.target) }]
  })
}

async function runAxe(page, tags) {
  return page.evaluate(async ({ runTags }) => {
    if (!window.axe) throw new Error('axe-core not loaded')
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: runTags },
      resultTypes: ['violations'],
    })
    return { violations: result.violations }
  }, { runTags: tags })
}

async function installAxe(page, axeSource) {
  await page.addScriptTag({ content: axeSource })
  const loaded = await page.evaluate(() => !!(window.axe && window.axe.run))
  if (!loaded) throw new Error('axe-core failed to initialize')
}

async function loginLearner(ctx, email, password, scope) {
  const page = await ctx.newPage()
  try {
    await navigateSafely(page, ctx.request, baseOrigin + '/login', baseOrigin, scope, (msg) => console.log(msg))
    const status = await page.evaluate(async ({ emailValue, passwordValue }) => {
      try {
        const response = await fetch('/api/users/login', {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailValue, password: passwordValue }),
        })
        return response.status
      } catch {
        return 0
      }
    }, { emailValue: email, passwordValue: password })
    if (status !== 200) throw new Error('learner-login-refused')
    const result = await requestWithSafeRedirects(ctx.request, baseOrigin + '/api/users/me', baseOrigin)
    if (!result.ok || result.status !== 200) throw new Error('learner-identity-refused')
    const body = await result.response.json().catch(() => null)
    const user = body && body.user
    if (!user || String(user.email || '').toLowerCase() !== String(email).toLowerCase() || user.role !== 'learner') {
      throw new Error('learner-identity-refused')
    }
  } catch (error) {
    if (error && typeof error.message === 'string' && (error.message === 'learner-login-refused' || error.message === 'learner-identity-refused')) throw error
    throw new Error('learner-login-refused')
  } finally {
    await page.close().catch(() => {})
  }
}

async function auditPage({ browser, width, route, name, setupContext, axeSource }) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    locale: 'he-IL',
    timezoneId: 'UTC',
  })
  const failures = []
  try {
    const page = await context.newPage()
    page.on('pageerror', (error) => failures.push(String(error && error.message ? error.message : error)))
    await setupContext(context, page)
    await navigateSafely(page, context.request, baseOrigin + route, baseOrigin, name, (msg) => console.log(msg))
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(500)
    await installAxe(page, axeSource)

    const wcag = await runAxe(page, WCAG_TAGS)
    const bestPractice = await runAxe(page, BEST_PRACTICE_TAGS)
    const wcagSummary = summarizeViolations(wcag.violations)
    const bestPracticeSummary = summarizeViolations(bestPractice.violations)
    const blocking = affectedSeriousCritical(wcag.violations)

    return {
      name,
      route,
      width,
      wcagViolations: wcagSummary,
      bestPracticeViolations: bestPracticeSummary,
      wcagViolationCount: wcagSummary.reduce((n, v) => n + v.nodeCount, 0),
      bestPracticeViolationCount: bestPracticeSummary.reduce((n, v) => n + v.nodeCount, 0),
      blockingAffectedSeriousCritical: blocking,
      pageErrors: failures.map((f) => f.replace(/\s+/g, ' ').slice(0, 200)),
    }
  } finally {
    await context.close()
  }
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true })
  const axeSource = readAxeSource()
  const axeVersionMatch = axeSource.match(/axe\.v?(\d+\.\d+\.\d+)/) || axeSource.match(/"version":"(\d+\.\d+\.\d+)"/)
  const axeVersion = axeVersionMatch ? axeVersionMatch[1] : 'unknown'
  assert.equal(axeVersion, '4.14.1', `pinned axe-core 4.14.1 required, found ${axeVersion}`)

  const learnerEmail = String(process.env.TEST_USER_EMAIL || '').trim()
  const learnerPassword = String(process.env.TEST_USER_PASSWORD || '')
  if (!learnerEmail || !learnerPassword) throw new Error('Missing TEST_USER_EMAIL/TEST_USER_PASSWORD for learner unauthorized-page audit')

  const adminCredentials = loadAdminCredentials({
    target,
    baseUrl,
    checkRequest,
  })
  if (!adminCredentials.ok) throw new Error(`admin-credentials-unavailable:${adminCredentials.reason || 'unknown'}`)

  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = []
  try {
    for (const width of [390, 1280]) {
      // Unauthorized learner page (affected: .admin-unauthorized link/button)
      results.push(await auditPage({
        browser,
        width,
        route: '/admin/unauthorized',
        name: `unauthorized-${width}`,
        axeSource,
        setupContext: async (context) => {
          await loginLearner(context, learnerEmail, learnerPassword, `unauthorized-${width}`)
        },
      }))

      // Admin dashboard (affected: dashboard create links)
      results.push(await auditPage({
        browser,
        width,
        route: '/admin',
        name: `dashboard-${width}`,
        axeSource,
        setupContext: async (context) => {
          await loginAdmin({
            ctx: context,
            baseOrigin,
            credentials: adminCredentials,
            checkRequest,
            navigateSafely,
            requestWithSafeRedirects,
            scope: `dashboard-${width}`,
            note: (msg) => console.log(msg),
          })
        },
      }))
    }
  } finally {
    await browser.close()
  }

  const blocking = results.flatMap((r) => r.blockingAffectedSeriousCritical.map((b) => ({ page: r.name, route: r.route, width: r.width, ...b })))
  const summary = {
    target,
    baseOrigin,
    widths: [390, 1280],
    axeVersion,
    wcagTags: WCAG_TAGS,
    bestPracticeTags: BEST_PRACTICE_TAGS,
    routes: [
      { name: 'unauthorized-learner-page', route: '/admin/unauthorized' },
      { name: 'admin-dashboard', route: '/admin' },
    ],
    affectedSelectors: AFFECTED_SELECTORS,
    results,
    blockingAffectedSeriousCritical: blocking,
    ok: blocking.length === 0,
  }

  sanitizer.writeTextFile(path.join(outDir, 'admin-accessibility.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({
    ok: summary.ok,
    axeVersion,
    widths: summary.widths,
    routes: summary.routes.map((r) => r.route),
    blockingAffectedSeriousCritical: blocking.map((b) => ({ page: b.page, id: b.id, impact: b.impact, nodeCount: b.nodeCount })),
    wcagViolationRuleCounts: Object.fromEntries(results.map((r) => [r.name, r.wcagViolations.map((v) => ({ id: v.id, impact: v.impact, nodeCount: v.nodeCount }))])),
    bestPracticeRuleCounts: Object.fromEntries(results.map((r) => [r.name, r.bestPracticeViolations.map((v) => ({ id: v.id, impact: v.impact, nodeCount: v.nodeCount }))])),
  }))

  if (blocking.length > 0) {
    console.error(`FAIL admin accessibility: ${blocking.length} serious/critical violation(s) in affected selectors`)
    process.exitCode = 1
    return
  }
  console.log('PASS admin accessibility: no serious/critical axe violations in affected selectors (WCAG 2.0/2.1/2.2 A/AA) at 390/1280')
}

main().catch((error) => {
  console.error(String(error && error.message ? error.message : error))
  process.exitCode = 1
})
