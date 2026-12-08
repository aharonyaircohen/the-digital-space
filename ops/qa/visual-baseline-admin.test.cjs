// Offline browser regression using loopback synthetic data only. No live credentials.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { chromium } = require('playwright')
const vb = require('./visual-baseline.cjs')
const { loginAdmin } = require('./visual-baseline-admin.cjs')
const email = 'synthetic-admin@example.invalid'
const password = 'SYNTHETIC_OFFLINE_ADMIN_PASSWORD'
const name = 'Synthetic Operator'

async function run() {
  const outDir = process.env.ADMIN_FIXTURE_OUT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'chi9-admin-'))
  fs.mkdirSync(path.join(outDir, 'baseline'), { recursive: true })
  const { loadCourseOverview } = await import('../../tests/helpers/course-overview-render.mjs')
  const { emptyCourse } = await import('../../admin/course-overview.ts')
  const overview = loadCourseOverview().render('CompactCourseOverviewList', {courses: [emptyCourse(42, 'Synthetic course')]})
  const writes = []
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    if (req.method === 'POST') {
      writes.push(url.pathname)
      assert.equal(url.pathname, '/admin/api/users/login')
      let body = ''
      for await (const chunk of req) body += chunk
      const values = JSON.parse(body)
      assert.ok(values.email === email && values.password === password, 'synthetic login values match')
      res.setHeader('Set-Cookie', 'payload-token=synthetic-fixture; Path=/; HttpOnly; SameSite=Lax')
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ user: { role: 'admin' } }))
      return
    }
    if (url.pathname === '/admin/api/users/me') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ user: { email, name, role: 'admin', disabled: false, testUser: true } }))
      return
    }
    const authenticated = String(req.headers.cookie || '').includes('payload-token=synthetic-fixture')
    res.setHeader('Content-Type', 'text/html')
    res.end(`<!doctype html><html><head><title>Synthetic fixture</title><style>
      *{box-sizing:border-box}body{margin:0;font:20px Arial;background:#fff;color:#222}html[data-theme=dark] body{background:#222;color:#eee}
      .dashboard{padding:20px}p{margin:20px 0}input{width:200px}h1{font-size:24px}
      </style></head><body>${url.pathname === '/admin' && authenticated
        ? `<main class="dashboard"><h1>Dashboard</h1><p class="account__name">${name}</p><p>${email}</p><p>other-synthetic@example.invalid</p><input value="private fixture value"><p>Safe layout content</p>${overview}</main>`
        : '<form><input name="email"><input type="password"></form>'}
      <script>document.documentElement.setAttribute('data-theme',localStorage.getItem('theme')||'light');</script></body></html>`)
  })
  let browser
  const notes = []
  const captures = []
  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const origin = `http://127.0.0.1:${server.address().port}`
    browser = await chromium.launch({ headless: true })
    for (const entry of vb.buildMatrix().filter((cell) => cell.auth === 'admin')) {
      const state = vb.createGuardState()
      const ctx = await vb.initThemedContext(browser, entry, entry.theme, origin, origin, 'visual-baseline:admin:fixture', async () => {}, (note) => notes.push(note), require('./q2-focus-rings.cjs'), state)
      try {
        const identity = await loginAdmin({ ctx, baseOrigin: origin, credentials: { ok: true, email, password },
          checkRequest: vb.checkRequest, navigateSafely: vb.navigateSafely, requestWithSafeRedirects: vb.requestWithSafeRedirects,
          scope: 'visual-baseline:admin:fixture', note: (note) => notes.push(note) })
        let approvedBytes
        let maskBoxes
        const originalNewPage = ctx.newPage.bind(ctx)
        ctx.newPage = async () => {
          const page = await originalNewPage()
          const screenshot = page.screenshot.bind(page)
          page.screenshot = async (options) => {
            assert.equal('path' in options, false)
            assert.equal(options.maskColor, '#000000')
            maskBoxes = await page.locator('.account__name, p, input').evaluateAll((els) => els.slice(0, 4).map((el) => {
              const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }
            }))
            approvedBytes = await screenshot(options)
            const opaque = await page.evaluate(async ({ base64, boxes }) => {
              const image = new Image(); image.src = 'data:image/png;base64,' + base64; await image.decode()
              const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
              const painter = canvas.getContext('2d'); painter.drawImage(image, 0, 0)
              return boxes.every((r) => {
                const pixel = painter.getImageData(Math.ceil(r.x + 2), Math.ceil(r.y + 2), 1, 1).data
                return pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0 && pixel[3] === 255
              })
            }, { base64: approvedBytes.toString('base64'), boxes: maskBoxes })
            assert.equal(opaque, true, 'every synthetic name/email/value region is opaque before persistence')
            return approvedBytes
          }
          return page
        }
        const capture = await vb.capturePage({ ctx, entry, baseUrl: origin, baseOrigin: origin, expectedEmail: email,
          sensitiveValues: identity.sensitiveValues, outDir, screenshotKind: 'fullPage', note: (note) => notes.push(note), scope: 'visual-baseline:admin:fixture' })
        assert.ok(capture.screenshot, 'authenticated dashboard must produce a masked capture')
        assert.deepEqual(fs.readFileSync(path.join(outDir, capture.screenshot)), approvedBytes)
        assert.equal(capture.adminScreen, 'dashboard')
        assert.equal(capture.adminOverview.ok, true)
        captures.push(capture)
        const brokenPage = await originalNewPage()
        const brokenResponse = await brokenPage.goto(origin + '/admin')
        await brokenPage.locator('[data-course-overview]').evaluate(el => {el.style.minInlineSize = '2000px'})
        let brokenScreenshots = 0
        brokenPage.screenshot = async () => {brokenScreenshots++; throw new Error('must never capture')}
        const brokenEntry = {...entry, pageKey: 'broken-overview'}
        const broken = await vb.buildCapture({page: brokenPage, response: brokenResponse, entry: brokenEntry,
          expectedEmail: email, sensitiveValues: identity.sensitiveValues, outDir, screenshotKind:'fullPage',
          consoleErrorCount: () => 0, q2b: require('./q2-focus-rings.cjs'), baseOrigin: origin})
        assert.ok(broken.preReasons.includes('admin-overview-layout'))
        assert.equal(broken.screenshot, null)
        assert.equal(brokenScreenshots, 0)
        assert.equal(fs.existsSync(path.join(outDir, 'baseline', `broken-overview-${entry.width}-${entry.theme}.png`)), false)
        await brokenPage.close()
        // A rendered sensitive label with invalid geometry must stop before screenshot.
        const page = await originalNewPage()
        const response = await page.goto(origin + '/admin')
        await page.locator('.account__name').evaluate((el) => { el.style.cssText = 'width:0;height:0;overflow:visible' })
        let screenshots = 0
        page.screenshot = async () => { screenshots++; throw new Error('must never capture') }
        const refusedEntry = { ...entry, pageKey: 'refused-admin-dashboard' }
        const refused = await vb.buildCapture({ page, response, entry: refusedEntry, expectedEmail: email,
          sensitiveValues: identity.sensitiveValues, outDir, screenshotKind: 'fullPage', consoleErrorCount: () => 0, q2b: require('./q2-focus-rings.cjs'), baseOrigin: origin })
        assert.equal(refused.screenshot, null)
        assert.ok(refused.preReasons.includes('name-mask-unresolved'))
        assert.equal(screenshots, 0)
        assert.equal(fs.existsSync(path.join(outDir, 'baseline', `${refusedEntry.pageKey}-${entry.width}-${entry.theme}.png`)), false)
        // Unresolved text-email coverage cannot be replaced by the valid input mask.
        await page.locator('.account__name').evaluate((el) => { el.style.cssText = '' })
        const locate = page.locator.bind(page)
        page.locator = (selector, ...args) => selector.startsWith('text=/')
          ? locate('[data-unresolved-email-fixture]') : locate(selector, ...args)
        const emailEntry = { ...entry, pageKey: 'refused-email-dashboard' }
        const missingEmail = await vb.buildCapture({ page, response, entry: emailEntry, expectedEmail: email,
          sensitiveValues: identity.sensitiveValues, outDir, screenshotKind: 'fullPage', consoleErrorCount: () => 0, q2b: require('./q2-focus-rings.cjs'), baseOrigin: origin })
        assert.equal(missingEmail.screenshot, null)
        assert.ok(missingEmail.preReasons.includes('name-mask-unresolved'))
        assert.equal(screenshots, 0)
        assert.equal(fs.existsSync(path.join(outDir, 'baseline', `${emailEntry.pageKey}-${entry.width}-${entry.theme}.png`)), false)
        await page.close()
      } finally { await ctx.close() }
    }
    vb.finalizeCaptures(captures)
    assert.equal(captures.length, 4)
    assert.ok(captures.every((capture) => capture.ok))
    assert.deepEqual(writes, Array(4).fill('/admin/api/users/login'))
    const serialized = JSON.stringify({ captures, notes })
    for (const value of [email, password, name, 'other-synthetic@example.invalid', 'private fixture value']) assert.equal(serialized.includes(value), false)
    assert.equal(fs.readdirSync(path.join(outDir, 'baseline')).length, 4)
    process.stdout.write('PASS four authenticated admin cells; opaque name/email/value pixels before the single write; invalid geometry writes no PNG; outputs contain no identities/credentials\n')
  } finally {
    if (browser) await browser.close()
    await new Promise((resolve) => server.close(resolve))
    if (!process.env.ADMIN_FIXTURE_OUT_DIR) fs.rmSync(outDir, { recursive: true, force: true })
  }
}
run().catch(() => { process.stderr.write('FAIL offline synthetic admin fixture\n'); process.exitCode = 1 })
