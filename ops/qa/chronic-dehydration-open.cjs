'use strict'
// Synthetic provider / real Staging app. Reuses KOD-134 state-bound seam.
/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const path = require('node:path')
const seam = require('./google-registration.cjs')
const {chronicDehydrationCopy: copy} = require('../../site/chronic-dehydration-draft-copy.ts')
const entryPath = '/courses/chronic-dehydration-1/enroll'

async function runChronicDehydrationOpenCase({browser, origin, outDir, courseID, lastLessonID, expectedSHA, attest}) {
  assert.ok(seam.checkQaOrigin(origin).ok)
  assert.ok(path.isAbsolute(outDir))
  assert.match(expectedSHA, /^[a-f0-9]{40}$/)
  assert.ok(Number.isSafeInteger(courseID) && courseID > 0)
  assert.ok(Number.isSafeInteger(lastLessonID) && lastLessonID > 0)
  // Caller must verify deployed runtime/config and DB deltas through its existing
  // trusted operator channel. No public identity/debug endpoint is added.
  assert.equal(typeof attest, 'function')
  const cells = []
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const runID = seam.newRunID(), entry = 'course'
    const identity = seam.syntheticEmail(runID, entry)
    const before = await attest({phase: 'before', runID, identity})
    assert.equal(before.sha, expectedSHA)
    assert.equal(before.serviceID, seam.SERVICE_ID)
    assert.equal(before.capabilityReady, true)
    assert.equal(before.googleSeamReady, true)
    assert.equal(before.emailSendingEnabled, false)
    assert.equal(before.learnerCount, 0)
    const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 900}, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block'})
    const capture = seam.authorizeCapture()
    let attempts = 0, submissions = 0
    try {
      await context.addCookies([{name: 'tdspace-theme', value: theme, url: origin}])
      await context.addInitScript(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
      await context.route('**/*', route => {
        const req = route.request(), url = new URL(req.url()), method = req.method()
        if (url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') {capture.set(url); return route.abort()}
        if (url.origin !== origin || url.username || url.password || url.pathname.includes('masa-banishima')) return route.abort()
        if (method === 'GET') {
          const allowed = ['/', '/courses', entryPath, '/courses/mayim-marvim/waitlist', `/learn/${courseID}`, `/learn/${courseID}/${lastLessonID}`].includes(url.pathname)
            || /^\/(?:_next\/static|assets|fonts)\/[A-Za-z0-9_./%~-]+$/.test(url.pathname)
          if (url.pathname === '/auth/google/callback') {
            const state = url.searchParams.get('state')
            if (/^[\w-]{43}$/.test(state || '') && url.searchParams.get('code') === seam.mockCode(runID, entry, state)) return route.continue()
          }
          if (allowed) return route.continue()
        }
        if (method === 'POST' && url.pathname === '/auth/google/attempt' && attempts === 0 && !req.postData() && url.searchParams.get('next') === entryPath && [...url.searchParams.keys()].length === 1) {attempts++; return route.continue()}
        if (method === 'POST' && url.pathname === '/courses/mayim-marvim/waitlist/submit' && submissions === 0 && !url.search) {
          const data = new URLSearchParams(req.postData() || '')
          if ([...data.keys()].every(k => ['fullName', 'email', 'source', 'honeypot'].includes(k)) && data.get('fullName') === 'QA Learner' && data.get('email') === identity && data.get('source') === 'course_page' && !data.get('honeypot')) {submissions++; return route.continue()}
        }
        return route.abort()
      })
      const page = await context.newPage()
      const shot = name => seam.screenshot(page, outDir, `synthetic-${name}-${width}-${theme}.png`)
      for (const surface of ['/', '/courses']) {
        await page.goto(origin + surface, {waitUntil: 'networkidle'})
        assert.equal(await page.locator(`.site-course-card a[href="${entryPath}"]`).count(), 1)
        await shot(surface === '/' ? 'home' : 'catalog')
      }
      await page.locator(`.site-course-card a[href="${entryPath}"]`).click()
      await page.waitForURL('**' + entryPath)
      await shot('entry')
      await page.getByRole('button', {name: copy['entry.button'], exact: true}).click({noWaitAfter: true})
      let authorize
      for (let n = 0; n < 100 && !authorize; n++) {authorize = capture.take(); if (!authorize) await new Promise(resolve => setTimeout(resolve, 100))}
      assert.ok(authorize)
      assert.equal(authorize.searchParams.get('redirect_uri'), origin + '/auth/google/callback')
      const state = authorize.searchParams.get('state')
      await page.goto(origin + '/auth/google/callback?' + new URLSearchParams({state, code: seam.mockCode(runID, entry, state)}), {waitUntil: 'networkidle'})
      assert.equal(new URL(page.url()).pathname, `/learn/${courseID}`)
      assert.equal(await page.locator('[data-water-referral]').count(), 0)
      await shot('first-lesson')
      await page.goto(`${origin}/learn/${courseID}/${lastLessonID}`, {waitUntil: 'networkidle'})
      const referral = page.locator('[data-water-referral]')
      assert.equal(await referral.count(), 1)
      assert.ok((await referral.innerText()).includes(copy['referral.title']))
      await shot('last-lesson')
      await referral.getByRole('link').click()
      await page.waitForURL('**/courses/mayim-marvim/waitlist?source=course_page')
      assert.equal(await page.locator('input[name="phone"]').count(), 0)
      assert.equal(await page.locator('input[name="email"]').getAttribute('required'), '')
      assert.ok((await page.locator('.waitlist-submit').innerText()).includes(copy['waitlist.price']))
      assert.equal(await page.locator('html').getAttribute('dir'), 'rtl')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      const submit = page.getByRole('button', {name: copy['waitlist.cta'], exact: true})
      await submit.focus()
      assert.ok(await submit.evaluate(el => document.activeElement === el))
      assert.ok((await submit.boundingBox()).height >= 44)
      await shot('waitlist')
      await page.goto(origin + '/courses/mayim-marvim/waitlist?sent=1', {waitUntil: 'networkidle'})
      assert.equal(await page.locator('input[name="email"]').count(), 1)
      await page.locator('input[name="fullName"]').fill('QA Learner')
      await page.locator('input[name="email"]').fill(identity)
      await page.getByRole('button', {name: copy['waitlist.cta'], exact: true}).click()
      await page.getByRole('heading', {name: copy['waitlist.confirmation'], exact: true}).waitFor()
      await shot('confirmation')
      await page.goto(origin + entryPath, {waitUntil: 'networkidle'})
      assert.equal(new URL(page.url()).pathname, `/learn/${courseID}`)
      const after = await attest({phase: 'after', runID, identity})
      assert.equal(after.learnerCount, 1)
      assert.deepEqual(after.activeCourseIDs, [courseID])
      assert.equal(after.waitlistEntryCount, 1)
      assert.equal(after.emailDelta, 0)
      assert.equal(after.jobDelta, 0)
      assert.equal(attempts, 1); assert.equal(submissions, 1)
      cells.push({width, theme, provider: 'synthetic', ok: true})
    } finally {await context.close()}
  }
  return {ok: true, cells, provider: 'synthetic; live Google not verified'}
}
module.exports = {runChronicDehydrationOpenCase}
