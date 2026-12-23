// Isolated screenshots of real custom components; no database, network or mutations.
// This complements the native Admin runner; it does not certify native Payload screens.
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = process.env.ADMIN_EN_REPO_ROOT || process.cwd()
const require = createRequire('/srv/ops/qa/package.json')
const {chromium} = require('playwright')
const {loadCourseOverview, overviewScenarios} = await import(pathToFileURL(path.join(root, 'tests/helpers/course-overview-render.mjs')))
const {mountCourseEmailPreview, previewResponse} = await import(pathToFileURL(path.join(root, 'tests/helpers/course-email-preview-render.mjs')))
const output = process.env.ADMIN_EN_EVIDENCE_DIR
assert.ok(output, 'Set ADMIN_EN_EVIDENCE_DIR')
mkdirSync(output, {recursive: true})
const overview = loadCourseOverview()
const scenarios = overviewScenarios().map(scenario => ({key: scenario.key, html: overview.render(scenario.component, scenario.props)}))
const preview = await mountCourseEmailPreview({response: previewResponse({title: 'כותרת מקורית', subject: 'נושא מקורי', text: 'תוכן מקורי', html: '<html lang="he" dir="rtl"><body>תוכן מקורי</body></html>', heldReason: 'The closing survey is disabled; the email is held until it is enabled.'})})
try {
  await preview.submit()
  scenarios.push({key: 'authored-preview', html: preview.document.body.innerHTML})
} finally {await preview.close()}
const css = readFileSync(path.join(root, 'app/(payload)/admin/admin-color-tokens.css'), 'utf8')
const browser = await chromium.launch({headless: true, executablePath: '/opt/google/chrome/chrome', args: ['--no-sandbox','--disable-dev-shm-usage']})
const results = []
try {
  for (const width of [390,1280]) for (const theme of ['light','dark']) {
    const page = await browser.newPage({viewport: {width,height:844}, colorScheme:theme})
    // A concrete mocked origin avoids Chromium's sandboxed-srcdoc about:blank crash.
    await page.route('**/*', route => route.request().isNavigationRequest() && route.request().frame() === page.mainFrame()
      ? route.fulfill({contentType:'text/html', body:'<!doctype html><html></html>'}) : route.abort())
    await page.goto('http://127.0.0.1:19876/')
    for (const scenario of scenarios) {
      console.log(`Checking ${scenario.key} ${width} ${theme}`)
      await page.setContent(`<html lang="en" dir="ltr" data-theme="${theme}"><head><style>${css}</style></head><body>${scenario.html}</body></html>`)
      const state = await page.evaluate(() => {
        const chrome = document.body.cloneNode(true)
        chrome.querySelectorAll('[data-admin-content],iframe,script,style').forEach(node => node.remove())
        return {overflow: document.documentElement.scrollWidth > innerWidth + 1, hebrewChrome: /[\u0590-\u05ff]/u.test(chrome.textContent), authored: document.querySelector('pre')?.textContent}
      })
      assert.equal(state.overflow, false, `${scenario.key} ${width} overflow`)
      assert.equal(state.hebrewChrome, false, scenario.key)
      if (scenario.key === 'authored-preview') assert.equal(state.authored, 'תוכן מקורי')
      const screenshot = `${scenario.key}-${width}-${theme}.png`
      await page.screenshot({path:path.join(output,screenshot), fullPage:true, animations:'disabled'})
      results.push({scenario:scenario.key,width,theme,...state,screenshot})
    }
    await page.close()
  }
} finally {await browser.close()}
writeFileSync(path.join(output,'component-results.json'), JSON.stringify({scope:'Isolated real custom components; native Payload and database editing unverified',results},null,2)+'\n')
console.log(`PASS ${results.length} custom Admin component screenshots`)
