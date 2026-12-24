'use strict'

// Read-only Admin language QA. Use an isolated synthetic fixture, never real learner records.
// Required: ADMIN_EN_BASE_URL (IPv4 loopback), ADMIN_EN_EMAIL, ADMIN_EN_PASSWORD.
// Optional: ADMIN_EN_PATHS_JSON (read-only Admin routes), ADMIN_EN_AUTHORED_JSON (exact authored
// text nodes, not selectors), ADMIN_EN_EVIDENCE_DIR. No data creation, imports, sends or commands.
// Before external messaging, buying, publishing or deleting, stop for approval unless the brief
// explicitly records Aharon's approval of that exact action. Do not delegate these steps.
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require('playwright')

async function run(env = process.env) {
  const origin = new URL(env.ADMIN_EN_BASE_URL || '')
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.pathname !== '/') throw Error('Isolated IPv4 loopback fixture required')
  const routes = JSON.parse(env.ADMIN_EN_PATHS_JSON || '["/admin","/admin/students","/admin/collections/courses","/admin/collections/users","/admin/collections/media/create","/admin/email-preview","/admin/unpaid-consents"]')
  if (routes.some(route => !/^\/admin(?:\/[a-zA-Z0-9_/?=&%-]*)?$/.test(route) || route.includes('/api/'))) throw Error('Read-only Admin paths required')
  const authored = JSON.parse(env.ADMIN_EN_AUTHORED_JSON || '[]')
  const evidence = env.ADMIN_EN_EVIDENCE_DIR || path.join(process.cwd(), 'admin-en-evidence')
  fs.mkdirSync(evidence, {recursive: true})
  const browser = await chromium.launch({headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox','--disable-dev-shm-usage']})
  const results = []
  try {
    for (const width of [390,1280]) for (const theme of ['light','dark']) for (const preference of ['fresh','he']) {
      const context = await browser.newContext({viewport: {width, height: 844}, colorScheme: theme, extraHTTPHeaders: {'Accept-Language': 'he-IL'}})
      try {
        await context.addCookies([{name: 'payload-theme', value: theme, url: origin.origin}, ...(preference === 'he' ? [{name: 'payload-lng', value: 'he', url: origin.origin}] : [])])
        // Fail closed on accidental data-changing UI traffic; login is the sole allowed POST.
        await context.route('**/*', route => {
          const request = route.request(), url = new URL(request.url())
          if (url.origin === origin.origin && !['GET','HEAD','OPTIONS'].includes(request.method()) && url.pathname !== '/admin/api/users/login') return route.abort()
          return route.continue()
        })
        const page = await context.newPage()
        async function inspect(route, index) {
          const response = await page.goto(origin.origin + route, {waitUntil: 'networkidle', timeout: 60000})
          if (!response || response.status() !== 200) throw Error('Admin route failed: ' + route)
          const state = await page.evaluate(authored => {
            const hebrew = /[\u0590-\u05ff]/u, allowed = new Set(authored)
            const chrome = document.body.cloneNode(true)
            chrome.querySelectorAll('[data-admin-content],iframe,script,style').forEach(node => node.remove())
            // Textarea values are authored data; attributes are still scanned below.
            chrome.querySelectorAll('textarea').forEach(node => {node.textContent = ''})
            const walker = document.createTreeWalker(chrome, NodeFilter.SHOW_TEXT)
            let node, violations = 0
            while ((node = walker.nextNode())) if (hebrew.test(node.textContent) && !allowed.has(node.textContent.trim())) violations++
            for (const element of chrome.querySelectorAll('*')) for (const attr of ['aria-label','title','placeholder','data-label']) if (hebrew.test(element.getAttribute(attr) || '')) violations++
            return {lang: document.documentElement.lang, dir: document.documentElement.dir.toLowerCase(), overflow: document.documentElement.scrollWidth > innerWidth + 1, violations}
          }, authored)
          if (state.lang !== 'en' || state.dir !== 'ltr' || state.overflow || state.violations) throw Error('English/LTR contract failed: ' + JSON.stringify({route,width,theme,preference,...state}))
          const screenshot = path.join(evidence, `${index}-${width}-${theme}-${preference}.png`)
          const masks = [page.locator('input, textarea, [data-admin-content]')]
          if (env.ADMIN_EN_EMAIL) masks.push(page.getByText(env.ADMIN_EN_EMAIL, {exact: false}))
          await page.screenshot({path: screenshot, fullPage: true, mask: masks, animations: 'disabled'})
          results.push({route,width,theme,preference,...state,screenshot})
        }
        await inspect('/admin/login', 'login')
        if (env.ADMIN_EN_EMAIL && env.ADMIN_EN_PASSWORD) {
          const response = await context.request.post(origin.origin + '/admin/api/users/login', {data: {email: env.ADMIN_EN_EMAIL, password: env.ADMIN_EN_PASSWORD}})
          if (!response.ok()) throw Error('Synthetic Admin login failed')
          for (let index = 0; index < routes.length; index++) await inspect(routes[index], index)
        }
      } finally {await context.close()}
    }
    fs.writeFileSync(path.join(evidence, 'results.json'), JSON.stringify({ok:true,results},null,2))
    console.log(`PASS ${results.length} Admin width/theme/preference screens`)
  } finally {await browser.close()}
}
if (require.main === module) run().catch(error => {console.error(error.message);process.exitCode = 1})
module.exports = {run}
