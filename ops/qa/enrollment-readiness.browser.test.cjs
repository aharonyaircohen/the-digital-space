'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test')
const assert = require('node:assert/strict')
const {ORIGIN, admitRequest, waitForFirstVideo} = require('./enrollment-e2e.cjs')

test('offline Chromium waits for canonical commit and rejects speculative poisoning and mismatches', {
  timeout: 60000,
  skip: process.env.ENROLLMENT_BROWSER_FIXTURES !== 'true' ? 'Enable the offline Chromium fixtures explicitly' : false,
}, async t => {
  const browser = await require('playwright').chromium.launch({headless: true, args: [
    '--no-sandbox', '--disable-dev-shm-usage',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9',
  ]})
  try {
    for (const value of ['1', '2', '3', null]) for (const prefetchFirst of [true, false]) {
      await t.test(`prefetch ${value}, prefetchFirst=${prefetchFirst}, URL commit after networkidle`, async () => {
        const context = await browser.newContext({serviceWorkers: 'block'})
        const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
        const denied = []
        try {
          await context.route('**/*', async route => {
            const request = route.request()
            if (!await admitRequest(request, policy, {timeout: 1000})) {denied.push(request.url()); return route.abort()}
            // Every allowed request is fulfilled in memory; no network fallback.
            return route.fulfill({contentType: 'text/html', body: '<aside data-lesson-sidebar><ol><li><button aria-current="step">First video</button></li><li><button>Second video</button></li></ol></aside>'})
          })
          const page = await context.newPage()
          await page.goto(ORIGIN + '/learn/4')
          await page.evaluate(async ({value, prefetchFirst}) => {
            const prefetch = () => fetch('/learn/4?lesson=11&_rsc=next', {
              headers: value === null ? {RSC: '1'} : {'NeXt-RoUtEr-PrEfEtCh': value, RSC: '1'},
            }).catch(() => {})
            // Start reads first, without awaiting: mounted child effects run
            // independently even while the parent replacement/prefetch is pending.
            const pending = prefetchFirst ? prefetch() : fetch('/learn/4?lesson=10&_rsc=active', {headers: {RSC: '1'}})
            await new Promise(resolve => setTimeout(resolve, 40))
            await fetch('/api/progress-action', {method: 'POST', body: JSON.stringify({courseId: 4, lessonId: 10, action: 'view'})}).catch(() => {})
            await pending
            if (prefetchFirst) await fetch('/learn/4?lesson=10&_rsc=active', {headers: {RSC: '1'}})
            else await prefetch()
          }, {value, prefetchFirst})
          await page.waitForLoadState('networkidle')
          assert.equal(page.url(), ORIGIN + '/learn/4')
          // The old immediate check fails here even though the first button is selected.
          await page.evaluate(() => {
            const first = document.querySelector('button')
            first.disabled = true
            setTimeout(() => {first.disabled = false}, 75)
            setTimeout(() => history.replaceState(null, '', '/learn/4?lesson=10'), 150)
          })
          assert.equal(await waitForFirstVideo(page, policy, {timeout: 2000}), '10')
          assert.equal(policy.canonicalLesson, '10')
          assert.ok(denied.includes(ORIGIN + '/learn/4?lesson=11&_rsc=next'))
          await page.evaluate(() => fetch('/api/progress-action', {method: 'POST', body: JSON.stringify({courseId: 4, lessonId: 10, action: 'complete'})}).catch(() => {}))
          assert.ok(denied.includes(ORIGIN + '/api/progress-action'))
          assert.equal(policy.owned, false)
          assert.equal(policy.progress, 0)
        } finally {await context.close()}
      })
    }
    await t.test('cached canonical commit needs a blocked mounted view but no canonical GET', async () => {
      const context = await browser.newContext({serviceWorkers: 'block'})
      const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
      let canonicalGETs = 0
      try {
        await context.route('**/*', async route => {
          if (route.request().url().includes('?lesson=')) canonicalGETs++
          if (!await admitRequest(route.request(), policy, {timeout: 200})) return route.abort()
          return route.fulfill({contentType: 'text/html', body: '<aside data-lesson-sidebar><ol><li><button aria-current="step">First</button></li></ol></aside>'})
        })
        const page = await context.newPage()
        await page.goto(ORIGIN + '/learn/4')
        await page.evaluate(async () => {
          await fetch('/api/progress-action', {method: 'POST', body: JSON.stringify({courseId: 4, lessonId: 10, action: 'view'})}).catch(() => {})
          history.replaceState(null, '', '/learn/4?lesson=10')
        })
        assert.equal(await waitForFirstVideo(page, policy, {timeout: 500}), '10')
        assert.equal(canonicalGETs, 0)
        assert.equal(policy.owned, false)
        assert.equal(policy.progress, 0)
      } finally {await context.close()}
    })
    await t.test('cached URL before view waits for observation; absent view fails boundedly', async () => {
      const context = await browser.newContext({serviceWorkers: 'block'})
      try {
        await context.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<aside data-lesson-sidebar><ol><li><button aria-current="step">First</button></li></ol></aside>'}))
        const page = await context.newPage()
        await page.goto(ORIGIN + '/learn/4?lesson=10')
        const absent = {hydrating: true, owned: false, lessons: [], progress: 0}
        await assert.rejects(waitForFirstVideo(page, absent, {timeout: 100}), {name: 'TimeoutError'})
        const policy = {hydrating: true, owned: false, lessons: [], progress: 0}
        const readiness = waitForFirstVideo(page, policy, {timeout: 1000})
        // Observe through the real policy after URL commitment, with no navigation.
        await new Promise(resolve => setTimeout(resolve, 40))
        const {allowed} = require('./enrollment-e2e.cjs')
        assert.equal(allowed({url: () => ORIGIN + '/api/progress-action', method: () => 'POST',
          postData: () => JSON.stringify({courseId: 4, lessonId: 10, action: 'view'})}, policy), false)
        assert.equal(await readiness, '10')
        assert.equal(policy.owned, false)
        assert.equal(policy.progress, 0)
      } finally {await context.close()}
    })
    await t.test('wrong or absent URL commit, malformed query and changed selection fail closed', async () => {
      const context = await browser.newContext({serviceWorkers: 'block'})
      try {
        await context.route('**/*', route => route.fulfill({contentType: 'text/html', body: '<aside data-lesson-sidebar><ol><li><button aria-current="step">First</button></li><li><button>Second</button></li></ol></aside>'}))
        const page = await context.newPage()
        const policy = {hydrating: true, owned: false, canonicalLesson: '10', lessons: [], progress: 0}
        for (const target of ['/learn/4', '/learn/4?lesson=11', '/learn/2?lesson=10',
          '/learn/4?lesson=10&lesson=10', '/learn/4?lesson=0', '/learn/4?lesson=10&extra=1']) {
          await page.goto(ORIGIN + '/learn/4')
          await page.evaluate(target => history.replaceState(null, '', target), target)
          await assert.rejects(waitForFirstVideo(page, policy, {timeout: 150}), {name: 'TimeoutError'}, target)
        }
        await page.goto(ORIGIN + '/learn/4')
        let enteredURLWait
        const waiting = new Promise(resolve => {enteredURLWait = resolve})
        const readiness = waitForFirstVideo({
          locator: page.locator.bind(page), url: page.url.bind(page),
          waitForURL: (...args) => {enteredURLWait(); return page.waitForURL(...args)},
        }, policy, {timeout: 2000})
        await waiting
        await page.evaluate(() => {
          document.querySelector('[aria-current]').removeAttribute('aria-current')
          document.querySelectorAll('button')[1].setAttribute('aria-current', 'step')
          history.replaceState(null, '', '/learn/4?lesson=10')
        })
        await assert.rejects(readiness, /first-video-missing/)
        assert.deepEqual(policy, {hydrating: true, owned: false, canonicalLesson: '10', lessons: [], progress: 0})
      } finally {await context.close()}
    })
  } finally {await browser.close()}
})

test('video readiness needs only the local iframe mount; media stays blocked', {
  skip: process.env.ENROLLMENT_BROWSER_FIXTURES !== 'true',
}, async () => {
  const {waitForVideoPlayer} = require('./enrollment-e2e.cjs')
  const browser = await require('playwright').chromium.launch({headless: true, args: [
    '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://127.0.0.1:9',
  ]})
  try {
    const context = await browser.newContext()
    let blocked = 0
    await context.route('**/*', route => {
      if (route.request().url() !== ORIGIN + '/learn/4') {blocked++; return route.abort()}
      return route.fulfill({contentType: 'text/html', body: `<meta charset="utf-8"><div data-lesson-player>
        <button onclick="const f=document.createElement('iframe');f.src='https://www.youtube-nocookie.com/embed/abcdefghijk';this.parentElement.append(f);this.remove()">לצפייה בשיעור</button></div>`})
    })
    const page = await context.newPage()
    await page.goto(ORIGIN + '/learn/4')
    await waitForVideoPlayer(page, {timeout: 2000})
    assert.equal(await page.locator('video').count(), 0)
    assert.ok(blocked > 0)
    await context.close()
  } finally {await browser.close()}
})
