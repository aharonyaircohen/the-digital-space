'use strict'
const assert = require('node:assert/strict')
const AUTH_BLOCKED = 'BLOCKED: persistent authentication writes; no reviewed non-writing capability.'
function requireNonWritingAuthentication() { throw new Error(AUTH_BLOCKED) }
async function cleanPage(page, origin, path, response) {
  assert.equal(response?.status(), 200)
  assert.equal(new URL(page.url()).origin, origin)
  assert.equal(new URL(page.url()).pathname, path)
  await page.locator('main').first().waitFor({ state: 'visible' })
  const heading = page.locator('main h1').first()
  await heading.waitFor({ state: 'visible' })
  assert.ok((await heading.innerText()).trim())
  assert.ok(await page.evaluate(() => {
    const root = document.documentElement
    return root.lang === 'he' && root.dir === 'rtl' && getComputedStyle(root).direction === 'rtl' && root.scrollWidth <= innerWidth + 1 && document.body.scrollWidth <= innerWidth + 1
  }))
}
async function publicPagesJourney(browser, config, isolated) {
  for (const width of [1280, 390]) await isolated(browser, config, width, async page => {
    for (const path of ['/', '/courses', '/water', '/systems']) await cleanPage(page, config.origin, path, await page.goto(config.origin + path))
  })
}
async function learnerCourseJourney(browser, config, isolated) {
  requireNonWritingAuthentication() // Before any browser, credential fill or submission; no runtime bypass.
  for (const width of [1280, 390]) await isolated(browser, config, width, async page => assertLearnerCourse(page, config, width))
}
// Retained for a future independently reviewed non-writing capability. Never dispatched today.
async function assertLearnerCourse(page, config, width) {
  await cleanPage(page, config.origin, '/learn/4', await page.goto(config.origin + '/learn/4'))
  await page.locator('#course-heading-4').waitFor({ state: 'visible' })
  const heading = page.locator('h2[id$="-playing"]')
  await heading.waitFor({ state: 'visible' })
  const lessonId = () => new URL(page.url()).searchParams.get('lesson')
  await page.waitForURL(url => /^[1-9]\d*$/.test(url.searchParams.get('lesson') || ''))
  const before = lessonId()
  const beforeTitle = (await heading.innerText()).trim()
  const trigger = page.getByRole('button', { name: 'שיעורים', exact: true })
  if (width === 390) await trigger.click()
  // Accessible section name works for both aria-label and aria-labelledby source variants.
  let list = width === 390 ? page.getByRole('dialog', { name: 'שיעורי הווידאו' }) : page.getByRole('region', { name: 'שיעורי הווידאו', exact: true })
  await list.waitFor({ state: 'visible' })
  const current = list.locator('button[aria-current="step"][aria-pressed="true"]')
  assert.equal(await current.count(), 1)
  assert.ok((await current.innerText()).includes(beforeTitle))
  const oldIndex = await current.evaluate(el => [...el.closest('ol').querySelectorAll('button')].indexOf(el))
  const next = list.locator('button[aria-pressed="false"]:enabled').first()
  const chosenIndex = await next.evaluate(el => [...el.closest('ol').querySelectorAll('button')].indexOf(el))
  const chosenText = await next.innerText()
  await next.click()
  await page.waitForURL(url => url.pathname === '/learn/4' && /^[1-9]\d*$/.test(url.searchParams.get('lesson') || '') && url.searchParams.get('lesson') !== before)
  await page.waitForFunction(old => document.querySelector('h2[id$="-playing"]')?.textContent?.trim() !== old, beforeTitle)
  const selectedTitle = (await heading.innerText()).trim()
  assert.ok(selectedTitle && chosenText.includes(selectedTitle))
  if (width === 390) {
    await list.waitFor({ state: 'hidden' })
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    await page.waitForFunction(() => document.activeElement?.matches('h2[id$="-playing"]'))
    await trigger.click()
    list = page.getByRole('dialog', { name: 'שיעורי הווידאו' })
    await list.waitFor({ state: 'visible' })
  }
  const selected = list.locator('button[aria-current="step"][aria-pressed="true"]')
  assert.equal(await selected.count(), 1)
  assert.ok((await selected.innerText()).includes(selectedTitle))
  assert.equal(await list.locator('ol button').nth(chosenIndex).getAttribute('aria-current'), 'step')
  assert.equal(await list.locator('ol button').nth(oldIndex).getAttribute('aria-pressed'), 'false')
  if (width === 390) {
    await list.getByRole('button', { name: 'סגירת שיעורים', exact: true }).click()
    await list.waitFor({ state: 'hidden' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-haspopup') === 'dialog')
  }
  console.log('UNVERIFIED progress persistence and playback')
}
async function realCourseJourney(browser, config, isolated) {
  const path = '/courses/masa-banishima'
  for (const width of [1280, 390]) await isolated(browser, config, width, async page => {
    await cleanPage(page, config.origin, path, await page.goto(config.origin + path))
    const offered = await page.locator('main a[href]').evaluateAll(links => links.map(link => link.href))
    const waitlist = offered.map(value => new URL(value)).find(url => url.origin === config.origin && url.pathname === path + '/waitlist')
    if (!waitlist) { console.log('NOT_ACTIVE waitlist not offered'); return }
    // Policy validates query too; no sent=1 or synthetic confirmation pages.
    const link = page.locator('main a[href]:visible')
    let destination
    for (const candidate of await link.all()) {
      if (new URL(await candidate.getAttribute('href'), config.origin).href === waitlist.href) { destination = candidate; break }
    }
    assert.ok(destination)
    const [response] = await Promise.all([page.waitForNavigation(), destination.click()])
    await cleanPage(page, config.origin, path + '/waitlist', response)
    const card = page.locator('#waitlist-card')
    await card.waitFor({ state: 'visible' })
    await card.locator('.waitlist-context').waitFor({ state: 'visible' })
    assert.match(await page.locator('meta[name="robots"]').getAttribute('content'), /noindex/)
    const form = card.locator('form.waitlist-form')
    if (await form.count()) {
      await form.waitFor({ state: 'visible' })
      assert.equal(await form.getAttribute('action'), path + '/waitlist/submit')
      assert.equal(await form.getAttribute('method'), 'post')
      assert.equal(await form.getAttribute('aria-busy'), 'false')
      for (const [id, type] of [['waitlist-name', 'text'], ['waitlist-email', 'email'], ['waitlist-phone', 'tel']]) {
        const input = form.locator('#' + id)
        await input.waitFor({ state: 'visible' })
        assert.equal(await input.inputValue(), '')
        assert.equal(await input.evaluate(el => el.type), type)
        await form.locator(`label[for="${id}"]`).waitFor({ state: 'visible' })
      }
      assert.equal(await form.locator('#waitlist-name').getAttribute('required'), '')
      assert.ok(await form.locator('button[type="submit"]').isEnabled())
      console.log('VERIFIED active waitlist inspected without submission')
    } else {
      assert.equal((await card.getByRole('status').innerText()).trim(), 'ההרשמה סגורה כרגע.')
      console.log('NOT_ACTIVE waitlist closed')
    }
  })
}
async function adminJourney(browser, config, isolated) {
  requireNonWritingAuthentication()
  for (const width of [1280, 390]) await isolated(browser, config, width, async page => assertAdminChrome(page, config))
}
async function assertAdminChrome(page, config) {
  for (const [path, title] of [['/admin', null], ['/admin/collections/courses', 'Courses'], ['/admin/collections/lessons', 'Lessons']]) {
    const response = await page.goto(config.origin + path)
    assert.equal(response.status(), 200)
    assert.equal(new URL(page.url()).pathname, path)
    await page.getByRole('heading', title ? { name: title, exact: true } : {}).first().waitFor({ state: 'visible' })
    for (const collection of ['courses', 'lessons']) await page.locator(`nav a[href="/admin/collections/${collection}"]`).first().waitFor({ state: 'visible' })
    if (title) await page.locator('table, [role="table"], .collection-list__no-results').first().waitFor({ state: 'visible' })
    assert.ok(await page.evaluate(() => {
      const root = document.documentElement
      if (!root.lang.startsWith('en') || root.dir !== 'ltr' || getComputedStyle(root).direction !== 'ltr') return false
      // Exclude authored cell text only. Controls/attributes inside those cells still count as chrome.
      const selector = 'nav,header,footer,button,label,input,select,textarea,[role="status"],[role="alert"],[role="button"],h1,h2,.collection-list__header,.list-controls,[aria-label],[title],[placeholder]'
      const nodes = [...document.querySelectorAll(selector)].filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
      return nodes.length > 0 && nodes.every(original => {
        const el = original.cloneNode(true)
        for (const cell of el.querySelectorAll('td, [role="cell"]')) {
          const controls = [...cell.querySelectorAll('button,input,select,textarea,[role="button"],[aria-label],[title],[placeholder]')].map(node => node.cloneNode(true))
          cell.replaceChildren(...controls)
        }
        return !/[\u0590-\u05ff]/.test([el.textContent, el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder')].join(' '))
      })
    }))
  }
}
module.exports = { AUTH_BLOCKED, requireNonWritingAuthentication, publicPagesJourney, learnerCourseJourney, realCourseJourney, adminJourney }
