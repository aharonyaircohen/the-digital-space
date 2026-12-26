'use strict'
const assert = require('node:assert/strict')
const { LOGIN_PATHS } = require('./request-policy.cjs')
const { waitForIdleUI } = require('./context.cjs')
const SETTLED_UI_TIMEOUT = 8000
async function settled(page, state) {
  await waitForIdleUI(page, SETTLED_UI_TIMEOUT)
  await state.settleRequests()
}
async function forViewports(browser, config, isolated, work) {
  const failed = []
  for (const width of [1280, 390]) {
    try { await isolated(browser, config, width, (page, state) => work(page, state, width)) }
    catch (cause) { failed.push(new Error(`Viewport ${width} journey failed.`, { cause })) }
  }
  if (failed.length) throw new AggregateError(failed, 'Viewport journey checks failed.')
}
// Browser fetches pass through the same context route as every page request.
async function authenticate(page, config, state, scope) {
  const email = scope === 'learner' ? config.learnerEmail : config.adminEmail
  state.loginScope = scope
  try {
    const valid = await page.evaluate(async ({ path, email, password, role }) => {
      const response = await fetch(path, { method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })
      if (response.status !== 200) return false
      const { user } = await response.json()
      return user?.email?.toLowerCase() === email.toLowerCase() && user.role === role && user.disabled !== true
    }, { path: LOGIN_PATHS[scope], email, password: config[scope + 'Password'] ?? config.secret, role: scope })
    assert.equal(valid, true, 'Authentication identity check failed.')
    assert.ok((await page.context().cookies(config.origin)).some(cookie => cookie.name === 'payload-token' && cookie.value))
  } finally { state.loginScope = null }
}
async function logout(page, config, state) {
  if (state.readScope === 'admin') {
    // Payload table relationships load on a debounce after visible UI settles.
    // Leave the Admin document before draining, while its auth cookie is valid.
    const response = await page.goto(config.origin + '/')
    assert.equal(response?.status(), 200)
    await settled(page, state)
  }
  state.loginScope = 'logout'
  try {
    const status = await page.evaluate(async path => {
      const response = await fetch(path, {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
      })
      await response.arrayBuffer()
      return response.status
    }, LOGIN_PATHS.logout)
    assert.equal(status, 200, 'Logout failed.')
    assert.ok(!(await page.context().cookies(config.origin)).some(cookie => cookie.name === 'payload-token' && cookie.value))
  } finally { state.loginScope = null }
}
async function authenticatedJourney(browser, config, isolated, scope, work) {
  await forViewports(browser, config, isolated, async (page, state, width) => {
    state.readScope = scope
    let authenticated = false
    const errors = []
    try {
      await authenticate(page, config, state, scope)
      authenticated = true
      await work(page, config, width, state)
    } catch (error) { errors.push(error) }
    finally {
      try {
        try { await settled(page, state) } catch (error) { errors.push(error) }
        // A failed login has no authenticated session to revoke. Cleanup must
        // retain the primary failure, even when draining or logout also fails.
        if (authenticated) {
          try { await logout(page, config, state) } catch (error) { errors.push(error) }
        }
      } finally { state.readScope = null }
    }
    if (errors.length === 1) throw errors[0]
    if (errors.length > 1) throw new AggregateError(errors, 'Authenticated journey and cleanup failed.')
  })
}
async function cleanPage(page, state, origin, path, response) {
  assert.equal(response?.status(), 200)
  assert.equal(new URL(page.url()).origin, origin)
  assert.equal(new URL(page.url()).pathname, path)
  await page.locator('main').first().waitFor({ state: 'visible' })
  const heading = page.locator('main h1').first()
  await heading.waitFor({ state: 'visible' })
  await settled(page, state)
  assert.match((await heading.innerText()).trim(), /[\u0590-\u05ff]/)
  assert.ok(await page.evaluate(() => {
    const root = document.documentElement
    return root.lang === 'he' && root.dir === 'rtl' && getComputedStyle(root).direction === 'rtl' && root.scrollWidth <= innerWidth + 1 && document.body.scrollWidth <= innerWidth + 1
  }))
}
async function publicPagesJourney(browser, config, isolated) {
  await forViewports(browser, config, isolated, async (page, state) => {
    for (const path of ['/', '/courses', '/water', '/systems']) await cleanPage(page, state, config.origin, path, await page.goto(config.origin + path))
  })
}
async function learnerCourseJourney(browser, config, isolated) {
  await authenticatedJourney(browser, config, isolated, 'learner', assertLearnerCourse)
}
async function assertLearnerCourse(page, config, width, state) {
  await cleanPage(page, state, config.origin, '/learn/4', await page.goto(config.origin + '/learn/4'))
  await page.locator('#course-heading-4').waitFor({ state: 'visible' })
  const heading = page.locator('h2[id$="-playing"]')
  await heading.waitFor({ state: 'visible' })
  const lessonId = () => new URL(page.url()).searchParams.get('lesson')
  await page.waitForURL(url => /^[1-9]\d*$/.test(url.searchParams.get('lesson') || ''))
  await settled(page, state)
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
  await settled(page, state)
  console.log('UNVERIFIED progress persistence and playback')
}
async function realCourseJourney(browser, config, isolated) {
  const path = '/courses/masa-banishima'
  await forViewports(browser, config, isolated, async (page, state) => {
    await cleanPage(page, state, config.origin, path, await page.goto(config.origin + path))
    const offered = await page.locator('main a[href]').evaluateAll(links => links.map(link => link.href))
    const waitlist = offered.map(value => new URL(value)).find(url => url.origin === config.origin && url.pathname === path + '/waitlist')
    assert.ok(waitlist, 'Real course waitlist CTA missing.')
    // Policy validates query too; no sent=1 or synthetic confirmation pages.
    const link = page.locator('main a[href]:visible')
    let destination
    for (const candidate of await link.all()) {
      if (new URL(await candidate.getAttribute('href'), config.origin).href === waitlist.href) { destination = candidate; break }
    }
    assert.ok(destination)
    await settled(page, state)
    const [response] = await Promise.all([page.waitForNavigation(), destination.click()])
    await cleanPage(page, state, config.origin, path + '/waitlist', response)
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
    await settled(page, state)
  })
}
async function adminJourney(browser, config, isolated) {
  await authenticatedJourney(browser, config, isolated, 'admin', assertAdminChrome)
}
async function assertAdminDashboardReady(page, state) {
  const overview = page.locator('fieldset[data-course-overview="compact"]')
  await overview.waitFor({ state: 'visible' })
  await page.locator('fieldset[aria-busy="true"]').first().waitFor({ state: 'hidden' })
  for (const collection of ['courses', 'users']) await page.locator(`a[href="/admin/collections/${collection}"]:visible`).first().waitFor({ state: 'visible' })
  await settled(page, state)
}
async function assertAdminView(page, state, path, title, response) {
  assert.equal(response?.status(), 200)
  assert.equal(new URL(page.url()).pathname, path)
  await page.getByRole('heading', title ? { name: title, exact: true } : {}).first().waitFor({ state: 'visible' })
  if (title) await page.locator('table, [role="table"], .collection-list__no-results').first().waitFor({ state: 'visible' })
  await settled(page, state)
  assert.equal(await page.locator('fieldset[data-course-overview="compact"] [role="alert"]').count(), 0,
    'Admin compact overview must have zero alerts.')
  const alertCount = await page.locator('[role="alert"]:visible').evaluateAll((alerts, path) => alerts.filter(alert => {
    const text = alert.textContent.trim()
    // Payload mounts an empty live region; Staging's dashboard heartbeat has no email runs.
    const emptyLiveRegion = alert.tagName === 'DIV' && text === '' && alert.children.length === 0 &&
      !['aria-label', 'aria-labelledby', 'title'].some(name => alert.hasAttribute(name))
    return !emptyLiveRegion && !(path === '/admin' && text === 'No runs recorded' &&
      !alert.closest('fieldset[data-course-overview="compact"]'))
  }).length, path)
  assert.equal(alertCount, 0, 'Admin view must have zero unexpected visible alerts.')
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
async function assertAdminChrome(page, config, _width, state) {
  const dashboard = await page.goto(config.origin + '/admin')
  assert.equal(dashboard?.status(), 200)
  await assertAdminDashboardReady(page, state)
  await assertAdminView(page, state, '/admin', null, dashboard)
  // Discover the optional collection only from the real settled dashboard navigation.
  const views = [['/admin/collections/courses', 'Courses'], ['/admin/collections/users', 'Users']]
  const waitlist = page.locator('a[href="/admin/collections/course-waitlist-entries"]')
  if (await waitlist.count()) views.push(['/admin/collections/course-waitlist-entries', 'Waitlist entries'])
  else console.log('NOT_ACTIVE Admin waitlist view absent')
  for (const [path, title] of views) {
    await assertAdminView(page, state, path, title, await page.goto(config.origin + path))
  }
}
module.exports = { authenticate, logout, authenticatedJourney, publicPagesJourney, learnerCourseJourney, realCourseJourney, adminJourney }
