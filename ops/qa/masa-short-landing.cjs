/* eslint-disable @typescript-eslint/no-require-imports -- Standalone QA runner. */
// GET-only actual-app acceptance. Run against owned local restore with flag ON/OFF ports.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require('/srv/ops/qa/node_modules/playwright')
const root = process.env.MASA_REPO || path.resolve(__dirname, '../..')
const shots = process.env.MASA_SHOTS
const enabled = process.env.MASA_ON_ORIGIN || 'http://127.0.0.1:8877'
const disabled = process.env.MASA_OFF_ORIGIN || 'http://127.0.0.1:8878'
const route = '/courses/masa-banishima'
const time = 'כל ערב בשעה 21:00, אונליין בגוגל מיט'
const source = fs.readFileSync(path.join(root, 'content/masa-testimonials/source.md'), 'utf8')
const quotes = source.split('\n## ').slice(1).map(part => {
  const split = part.indexOf('\n')
  const body = part.slice(split + 1).replace(/!\[[^\]]*\]\([^)]*\)\n/g, '').replace(/^\n+|\n+$/g, '').split('\n\nלעדויות')[0].replace(/\n+$/g, '')
  return {name: part.slice(0, split), text: body.split('\n').map(line => line.replace(/  $/, '')).join('\n')}
})
;(async () => {
  const browser = await chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
  try {
    for (const width of [390, 1280, 1440]) for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({viewport: {width, height: 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
      await page.route('**/*', r => [enabled, disabled].includes(new URL(r.request().url()).origin) && r.request().method() === 'GET' ? r.continue() : r.abort())
      for (const origin of [enabled, disabled]) for (const image of ['tali.jpg', 'pnina.png', 'yardena.png']) {
        const optimized = await page.request.get(origin + '/_next/image?' + new URLSearchParams({url: route + '/testimonials/' + image, w: '640', q: '75'}))
        assert.equal(optimized.status(), 400)
      }
      await page.goto(enabled + route)
      await page.evaluate(() => document.fonts.ready)
      const actual = await page.locator('#testimonials figure').evaluateAll(elements => elements.map(el => ({name: el.querySelector('figcaption span').textContent, text: el.querySelector('blockquote').textContent})))
      assert.deepEqual(actual, quotes)
      assert.equal(await page.locator('#testimonials h2').textContent(), 'מה כתבו משתתפות בסבבים הקודמים של התהליך')
      assert.deepEqual(await page.locator('#learner-main > section').evaluateAll(elements => elements.map(el => el.id || el.className)), ['hero', 'journey', 'guide', 'previous-results', 'testimonials', 'faq', 'details'])
      assert.equal(await page.getByText(time, {exact: true}).count(), 2)
      assert.equal(await page.locator('#faq details').count(), 5)
      assert.equal(await page.locator('#practice, #research, #silence-levels, .course-overview').count(), 0)
      const shortJourney = await page.locator('#journey').textContent()
      assert.doesNotMatch(shortJourney, /לא צריך להגיע רגוע כדי להתחיל\./)
      assert.equal(await page.locator('#details .label').count(), 0)
      assert.equal(await page.locator('.hero-copy a.button.secondary').getAttribute('href'), '#journey')
      assert.equal(await page.locator('#journey').count(), 1)
      const seed = JSON.parse(fs.readFileSync(path.join(root, 'content/journey-copy.json'), 'utf8'))
      await page.locator('#faq details').first().locator('summary').click()
      assert.equal(await page.locator('#faq details').first().locator('p').textContent(), seed.faqExperienceAnswer.replace(', ואפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע', ''))
      assert.equal(await page.locator('#faq details').nth(3).locator('p').textContent(), seed.faqStopAnswer)
      await page.locator('.hero-copy a.button.secondary').click()
      assert.equal(new URL(page.url()).hash, '#journey')

      const shortParagraphs = await page.locator('#journey .journey-copy > p').allTextContents()
      assert.doesNotMatch(shortJourney, /נפגשים בכל ערב|יאיר מסביר על עבודת הנשימה ומנחה תרגול קבוצתי|בכל ערב אני מסביר ומנחה תרגול קבוצתי בשידור חי, עד שעה\./)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      // Scroll every reveal section into view before capturing the full page.
      for (const section of await page.locator('#learner-main > section').all()) await section.scrollIntoViewIfNeeded()
      const images = page.locator('#testimonials img')
      assert.equal(await images.count(), 3)
      for (const image of await images.all()) {await image.scrollIntoViewIfNeeded(); await image.evaluate(img => img.decode())}
      assert.ok(await images.evaluateAll(elements => elements.every(img => img.naturalWidth > 0)))
      assert.equal(await page.locator('#journey a').filter({hasText: 'לאתר המחקרים'}).count(), 1)
      for (const a of await page.locator('nav.nav a[href^="#"]').all()) assert.equal(await page.locator(await a.getAttribute('href')).count(), 1)
      await page.evaluate(() => scrollTo(0, 0))
      await page.waitForTimeout(600)
      if (shots) {fs.mkdirSync(shots, {recursive: true}); await page.screenshot({path: path.join(shots, `landing-${width}-${theme}.png`), fullPage: true})}
      const ctas = page.locator('a[aria-describedby$="waitlist-note"]')
      assert.equal(await ctas.count(), 2)
      const destinations = await ctas.evaluateAll(elements => elements.map(a => a.getAttribute('href')))
      assert.deepEqual(destinations, [route + '/waitlist', route + '/waitlist'])
      await ctas.first().click()
      await page.waitForURL(enabled + route + '/waitlist')
      await page.goto(disabled + route)
      const practiceBody = await page.locator('#practice .practice-stage p').textContent()
      for (const sentence of practiceBody.match(/[^.!?]+[.!?]?/g)) assert.ok(!shortJourney.includes(sentence.trim()), 'practiceBody sentence leaked into journey')
      const originalParagraphs = await page.locator('#journey .journey-copy > p').allTextContents()
      const researchLink = await page.locator('#research .guide-copy a').textContent()
      assert.deepEqual(shortParagraphs, [...originalParagraphs.slice(0, -1), researchLink], 'journey must keep only original copy minus meetings, plus existing research link')
      assert.equal(await page.locator('#testimonials').count(), 0)
      assert.equal(await page.locator('#practice, #research, .course-overview').count(), 3)
      assert.equal(await page.getByText(time, {exact: true}).count(), 0)
      for (const image of ['tali.jpg', 'pnina.png', 'yardena.png', 'unknown.png']) {
        const response = await page.request.get(disabled + route + '/testimonials/' + image)
        assert.equal(response.status(), 404)
        assert.match(response.headers()['cache-control'], /no-store/)
      }
      await page.close()
    }
    console.log('PASS actual app: exact six quotes/names/line breaks; 3 images; order/removals/override; FAQ; anchors; CTA navigation; off images 404; no overflow; full-page 390/1280/1440 light/dark')
  } finally {await browser.close()}
})().catch(error => {console.error(error); process.exitCode = 1})
