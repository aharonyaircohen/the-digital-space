import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require = createRequire(import.meta.url)
const seam = require('../ops/qa/google-registration.cjs')
const {runChronicDehydrationOpenCase} = require('../ops/qa/chronic-dehydration-open.cjs')
const {chronicDehydrationCopy: copy} = await import('../site/chronic-dehydration-draft-copy.ts')
const origin = 'https://course-hub-private-preview.onrender.com'
const entry = '/courses/chronic-dehydration-1/enroll'

test('one gated context/identity, anonymous matrix first, resource/referral captures and attributed submission', async () => {
  const events = [], cookies = [], shots = [], visits = []
  let guard, current = '', signedIn = false, identity, runID, closed = false
  const routeRequest = async (url, method = 'GET', body = null, resourceType = 'document') => {
    let outcome
    await guard({request: () => ({url: () => url, method: () => method, postData: () => body, resourceType: () => resourceType}), continue: () => {outcome = 'continue'}, abort: () => {outcome = 'abort'}})
    return outcome
  }
  const locator = selector => ({
    count: async () => selector === '.free-course-entry > a' ? 0 : selector === '[data-water-referral]' ? (current === '/learn/101/110' ? 1 : 0) : selector.includes('phone') ? 0 : 1,
    innerText: async () => selector === '[data-water-referral]' ? copy['referral.title'] : copy['waitlist.price'],
    getAttribute: async name => name === 'dir' ? 'rtl' : '',
    getByRole: (...args) => role(...args),
    scrollIntoViewIfNeeded: async () => {},
    focus: async () => {}, evaluate: async () => true,
    boundingBox: async () => ({height: 52, width: 300, y: selector === '.waitlist-submit bdi' ? 0 : 60}), waitFor: async () => {},
    fill: async value => {if (selector.includes('email')) assert.equal(value, identity)},
    click: async () => {current = entry; visits.push(current)},
  })
  const role = (kind, {name, level} = {}) => ({...locator('role'), evaluate: async () => level === 1 ? 40 : level === 2 ? 20 : true, click: async () => {
    if (name === copy['entry.button']) {
      events.push('sign-in')
      assert.equal(visits.filter(path => path === entry).length, 4)
      assert.equal(await routeRequest(origin + '/auth/google/attempt?next=' + encodeURIComponent(entry), 'POST'), 'continue')
      const state = 'a'.repeat(43)
      await routeRequest('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({state, redirect_uri: origin + '/auth/google/callback'}))
    } else if (name === copy['waitlist.cta']) {
      assert.equal(current, '/courses/mayim-marvim/waitlist?source=course_page')
      assert.ok(visits.includes('/courses/mayim-marvim/waitlist?sent=1'))
      const body = new URLSearchParams({fullName: 'QA Learner', email: identity, source: 'course_page', honeypot: ''}).toString()
      assert.equal(await routeRequest(origin + '/courses/mayim-marvim/waitlist/submit', 'POST', body), 'continue')
      assert.equal(await routeRequest(origin + '/courses/mayim-marvim/waitlist/submit', 'POST', body), 'abort')
    } else current = '/courses/mayim-marvim/waitlist?source=course_page'
  }})
  const page = {
    setViewportSize: async () => {}, emulateMedia: async () => {},
    evaluate: async () => true,
    locator, getByRole: role, waitForURL: async () => {},
    url: () => origin + current,
    goto: async url => {
      assert.equal(await routeRequest(url), 'continue')
      const parsed = new URL(url)
      current = parsed.pathname + parsed.search
      if (parsed.pathname === '/auth/google/callback') {signedIn = true; current = '/learn/101'}
      if (parsed.pathname === entry && signedIn) current = '/learn/101'
      visits.push(current)
    },
  }
  const context = {
    addCookies: async values => cookies.push(...values), addInitScript: async () => {},
    route: async (_, fn) => {guard = fn}, newPage: async () => page,
    close: async () => {closed = true},
  }
  let contexts = 0
  const original = seam.screenshot
  seam.screenshot = async (_, __, name, options) => {
    shots.push({name, options, signedIn})
    if (name.includes('entry-')) assert.equal(signedIn, false)
    if (name.includes('resource-lesson')) assert.equal(current, '/learn/101/107')
  }
  try {
    const result = await runChronicDehydrationOpenCase({
      browser: {newContext: async () => {contexts++; return context}}, origin, outDir: '/tmp/t76-shots',
      courseID: 101, lastLessonID: 110, resourceLessonID: 107, expectedSHA: 'a'.repeat(40),
      stagingGateCookies: [{name: 'staging-gate', value: 'test', url: origin}],
      attest: async args => {
        if (args.phase === 'before') {
          identity = args.identity; runID = args.runID
          return {sha: 'a'.repeat(40), serviceID: seam.SERVICE_ID, capabilityReady: true, googleSeamReady: true, emailSendingEnabled: false, learnerCount: 0}
        }
        assert.equal(args.identity, identity); assert.equal(args.runID, runID)
        return {learnerCount: 1, activeCourseIDs: [101], waitlistEntryCount: 1, emailDelta: 0, jobDelta: 0}
      },
    })
    assert.equal(result.cells.length, 4); assert.equal(contexts, 1); assert.equal(closed, true)
    assert.ok(cookies.some(cookie => cookie.name === 'staging-gate'))
    assert.equal(events.length, 1)
    assert.equal(shots.filter(shot => shot.name.includes('resource-lesson')).length, 4)
    assert.equal(shots.filter(shot => shot.name.includes('-referral-') && shot.options.fullPage === false).length, 4)
    for (const [url, type, expected] of [
      [origin + '/admin/api/media/file/image.webp', 'image', 'continue'],
      [origin + '/media/video.mp4', 'media', 'continue'],
      [origin + '/_next/image?url=%2Fmedia%2Fa.jpg&w=640&q=75', 'image', 'continue'],
      ['https://external.example.invalid/image.webp', 'image', 'abort'],
      [origin + '/admin/api/users', 'fetch', 'abort'],
      [origin + '/courses/masa-banishima/design.css', 'stylesheet', 'continue'],
      [origin + '/courses/masa-banishima/consent.css', 'stylesheet', 'continue'],
      [origin + '/courses/masa-banishima/consent', 'document', 'abort'],
    ]) assert.equal(await routeRequest(url, 'GET', null, type), expected)
    assert.equal(await routeRequest(origin + '/media/a.webp', 'POST', null, 'image'), 'abort')
  } finally {seam.screenshot = original}
})

test('privacy screenshots blur focus, retain empty controls and allow viewport captures', () => {
  const source = readFileSync(new URL('../ops/qa/google-registration.cjs', import.meta.url), 'utf8')
  assert.match(source, /if \(element.value\) push\(element.getBoundingClientRect\(\)\)/)
  assert.match(source, /document.activeElement.blur\(\)/)
  assert.match(source, /fullPage = true/)
})
