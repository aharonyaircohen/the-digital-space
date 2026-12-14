'use strict'

// Dedicated read-only case for the existing /srv/ops/qa runner installation.
const {createRequire} = require('node:module')
const {readFileSync, mkdirSync, writeFileSync} = require('node:fs')
const {parseEnv} = require('node:util')
const {pathToFileURL} = require('node:url')
const path = require('node:path')
process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/srv/ops/qa/browsers'
const {chromium} = createRequire('/srv/ops/qa/package.json')('playwright')
const {inspectPng} = require('/srv/ops/qa/visual-baseline.cjs')

async function main() {
  const [repo, output] = process.argv.slice(2)
  if (!repo || !path.isAbsolute(repo) || !output || !path.isAbsolute(output)) throw new Error('ARGUMENTS')
  const {ORIGIN, makePlan, importSample} = await import(pathToFileURL(path.join(repo, 'staging/chronic-dehydration-plan.mjs')))
  const {connect, hostingProof, assertAdmin} = await import(pathToFileURL(path.join(repo, 'staging/chronic-dehydration-import.mjs')))
  const plan = makePlan(readFileSync(path.join(repo, 'staging/content/chronic-dehydration-1/course1-units.md')))
  const proof = hostingProof()
  const values = parseEnv(readFileSync('/srv/ops/secrets/portal-staging-admin-qa.env', 'utf8'))
  const credentials = {email: values.STAGING_ADMIN_QA_EMAIL, password: values.STAGING_ADMIN_QA_PASSWORD}
  const api = await connect(plan, credentials)
  const result = await importSample(api, plan, {verifyOnly: true})
  mkdirSync(output, {recursive: true})
  const browser = await chromium.launch({headless: true, args: ['--disable-dev-shm-usage', '--disable-partial-raster']})
  const checks = []
  const blocked = []
  const check = (name, ok) => {checks.push({name, ok: Boolean(ok)}); if (!ok) throw new Error('QA_ASSERTION')}
  const capture = async (page, name, width) => {
    // Fail closed on visible email. Current admin forms show only an avatar;
    // never open its identity menu to capture evidence.
    const emails = page.getByText(/[^\s]+@[^\s]+\.[^\s]+/)
    for (let i = 0; i < await emails.count(); i++) check('no visible email in capture', !await emails.nth(i).isVisible())
    // Capture the browser surface directly: Playwright's page screenshot clip
    // can shift into blank space on an overflowing RTL document. CDP preserves
    // the actual visible viewport without changing any page styles/content.
    const session = await page.context().newCDPSession(page)
    let png
    try {
      const shot = await session.send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: false})
      png = Buffer.from(shot.data, 'base64')
    } finally {await session.detach()}
    const pixels = inspectPng(png)
    check(`${name} screenshot dimensions ${width}`, pixels.width === width && pixels.height === 900)
    check(`${name} screenshot nonblank ${width}`, pixels.ok && pixels.nonBlank)
    writeFileSync(path.join(output, `${name}-${width}.png`), png)
  }
  const guard = async context => context.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (['GET', 'HEAD'].includes(request.method())) return route.continue()
    // Login is sent through context.request below; page mutations are all denied.
    blocked.push({method: request.method(), pathname: url.pathname})
    return route.abort('blockedbyclient')
  })
  try {
    const context = await browser.newContext({serviceWorkers: 'block'})
    await guard(context)
    const login = await context.request.post(`${ORIGIN}/admin/api/users/login`, {
      data: credentials, headers: {Origin: ORIGIN}, maxRedirects: 0,
    })
    check('test admin login', login.ok())
    assertAdmin((await login.json()).user)
    const page = await context.newPage()
    page.setDefaultTimeout(45000)
    for (const width of [390, 1280]) {
      await page.setViewportSize({width, height: 900})
      const courseResponse = await page.goto(`${ORIGIN}/admin/collections/courses/${result.courseId}`, {waitUntil: 'networkidle'})
      check(`course ${width} loaded`, courseResponse.ok())
      await page.locator('input[name="title"]').waitFor()
      check(`course title ${width}`, await page.locator('input[name="title"]').inputValue() === plan.course.title)
      check(`legal placeholder ${width}`, await page.locator('textarea[name="description"]').inputValue() === plan.course.description)
      await capture(page, 'course', width)
      const lessonResponse = await page.goto(`${ORIGIN}/admin/collections/lessons/${result.lessonId}`, {waitUntil: 'networkidle'})
      check(`lesson ${width} loaded`, lessonResponse.ok())
      const editor = page.locator('[contenteditable="true"]').first()
      await editor.waitFor()
      check(`lesson content ${width}`, (await editor.innerText()).includes('אז לסיכום, מהי התייבשות כרונית?'))
      check(`lesson title ${width}`, await page.locator('input[name="title"]').inputValue() === plan.lesson.title)
      await editor.evaluate(element => element.scrollIntoView({block: 'start', inline: 'end'}))
      await capture(page, 'lesson', width)
    }
    await context.close()
    const guest = await browser.newContext({serviceWorkers: 'block'})
    await guard(guest)
    for (const pathname of [`courses/${result.courseId}`, `lessons/${result.lessonId}`]) {
      const response = await guest.request.get(`${ORIGIN}/admin/api/${pathname}`, {maxRedirects: 0})
      check(`anonymous ${pathname.split('/')[0]} denied`, [401, 403, 404].includes(response.status()))
    }
    const publicPage = await guest.newPage()
    await publicPage.goto(`${ORIGIN}/learn/${result.courseId}`, {waitUntil: 'networkidle'})
    check('anonymous learner URL excluded', new URL(publicPage.url()).pathname.startsWith('/login'))
    for (const pathname of ['/courses/masa-banishima', '/courses', '/sitemap.xml']) {
      const response = await guest.request.get(ORIGIN + pathname)
      const text = await response.text()
      check(`public exclusion ${pathname}`, [200, 404].includes(response.status()) &&
        !text.includes(plan.course.title) && !text.includes(`/learn/${result.courseId}`))
    }
    await guest.close()
    const final = await importSample(api, plan, {verifyOnly: true})
    check('live byte equality and exactly one draft lesson', final.writes === 0 && final.lessonCount === 1)
  } finally {
    await browser.close()
    writeFileSync(path.join(output, 'qa.json'), JSON.stringify({result, proof, checks, blocked}, null, 2) + '\n')
  }
  console.log(JSON.stringify({ok: true, checks: checks.length, courseId: result.courseId, screenshots: 4}))
}
main().catch(() => {console.error('CHRONIC_DEHYDRATION_QA_FAILED'); process.exitCode = 1})
