'use strict'
// Read-only crawl: login is the only allowed POST. Progress, surveys and messaging stay blocked.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {waitForHeaderReady} = require('./capture-readiness.cjs')
const forbidden = pathname => /^\/learn\/4(?:\/|$)/u.test(pathname)
const publicPath = pathname => ['/login', '/login/test', '/purchase/thanks'].includes(pathname) || ((pathname === '/' || /^\/[a-z0-9]+(?:[/-][a-z0-9]+)*$/u.test(pathname)) && !/^\/(?:admin|api|auth|login|learn|account|purchase|emails|surveys|site|healthz|robots\.txt|sitemap\.xml|_next)(?:\/|$)/u.test(pathname))
const learnerPath = pathname => !forbidden(pathname) && (/^\/learn(?:\/|$)/u.test(pathname) || pathname === '/account')
function headerFailures(state, reference) {
  const failures = []
  if (state.headers !== 1 || state.footers !== 1 || state.breadcrumbs !== (state.expectedBreadcrumbs ?? 1)) failures.push('shell-landmarks')
  if (state.logoHref !== '/') failures.push('logo-home')
  if (!state.logoLoaded) failures.push('logo-image-not-loaded')
  if ((state.expectedBreadcrumbs ?? 1) > 0 && !state.currentBreadcrumb) failures.push('breadcrumb-label')
  if (state.overflow || state.headerHeight !== 77 || state.controlsOutside) failures.push('header-single-row')
  if (state.duplicateCourses) failures.push('duplicate-courses')
  if (state.mast || state.innerMenu) failures.push('duplicate-navigation')
  if (reference) for (const key of ['logoX', 'logoY', 'containerX', 'containerWidth', 'headerHeight']) {
    if (Math.abs(state[key] - reference[key]) > 1) failures.push('header-geometry-' + key)
  }
  return failures
}
// A modified native click preserves the source page while still exercising
// hit testing and event handlers for every individual anchor occurrence.
async function activateLink(page, anchor, target, timeout = 15000) {
  const context = page.context()
  const requestUrl = new URL(target.href)
  requestUrl.hash = ''
  const [destination, request] = await Promise.all([
    context.waitForEvent('page', {timeout}),
    context.waitForEvent('request', {timeout, predicate: request => request.isNavigationRequest() && request.url() === requestUrl.href}),
    anchor.click({modifiers: ['Control'], timeout}),
  ])
  try {
    // The requested href must really activate, but valid redirects and client
    // lesson-query canonicalization may change the final destination URL.
    await destination.waitForURL(url => url.origin === target.origin, {timeout, waitUntil: 'domcontentloaded'})
    await destination.locator('[data-site-header]').waitFor({timeout})
    let finalRequest = request
    while (finalRequest.redirectedTo()) finalRequest = finalRequest.redirectedTo()
    const response = await finalRequest.response()
    assert.ok(response && response.status() < 400, 'clicked link destination must succeed')
    assert.equal(new URL(destination.url()).origin, target.origin, 'clicked link stays internal')
    if (learnerPath(target.pathname)) assert.notEqual(new URL(destination.url()).pathname, '/login', 'learner link must stay authenticated')
    return {href: destination.url(), status: response.status()}
  } finally {await destination.close()}
}

async function guardContext(context, origin, report) {
  await context.route('**/*', route => {
        const request = route.request(), url = new URL(request.url())
        if (!['GET', 'HEAD'].includes(request.method())) {report.blockedWrites++; return route.abort()}
        return url.origin === origin && !forbidden(url.pathname) ? route.continue() : route.abort()
  })
}
async function snapshot(page) {
  await waitForHeaderReady(page)
  return page.evaluate(() => {
    const h = document.querySelector('[data-site-header]'), c = h?.querySelector('[data-site-header-container]'), logo = h?.querySelector('#learner-brand')
    const rect = node => node?.getBoundingClientRect() || {x: 0, y: 0, width: 0, height: 0}
    const hr = rect(h), cr = rect(c), lr = rect(logo)
    const visible = node => Boolean(node.getClientRects().length && getComputedStyle(node).visibility === 'visible')
    const controls = [...(h?.querySelectorAll('button,a') || [])].filter(visible)
    return {
      headers: document.querySelectorAll('[data-site-header]').length, footers: document.querySelectorAll('[data-site-footer]').length,
      breadcrumbs: document.querySelectorAll('[data-site-breadcrumbs]').length,
      expectedBreadcrumbs: location.pathname.replace(/\/+$/, '') === '/about' || /^\/(?:courses|articles|learn|systems)\/[^/]/.test(location.pathname) ? 1 : 0,
      currentBreadcrumb: Boolean(document.querySelector('[data-site-breadcrumbs] a')?.textContent?.trim()),
      logoLoaded: Boolean(logo?.querySelector('img')?.complete && logo?.querySelector('img')?.naturalWidth > 0),
      logoHref: logo?.getAttribute('href'), logoX: lr.x, logoY: lr.y, containerX: cr.x, containerWidth: cr.width, headerHeight: hr.height,
      overflow: document.documentElement.scrollWidth > innerWidth,
      controlsOutside: controls.some(node => {const r = rect(node); return r.x < 0 || r.right > innerWidth || r.top < hr.top || r.bottom > hr.bottom}),
      duplicateCourses: [...(h?.querySelectorAll('a[href="/courses"]') || [])].filter(visible).length > 1,
      mast: Boolean(document.querySelector('header.mast')), innerMenu: Boolean(document.querySelector('main > nav[aria-label="ניווט ראשי"]')),
    }
  })
}
function shardFor(route, signedIn, count) {
  let hash = 2166136261
  for (const char of String(signedIn) + ':' + route) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
  return hash % count
}
function mergeShardReports(reports, count) {
  const result = {pages: [], links: [], failures: [], otherBrokenLinks: [], notActivated: [], discovered: [], blockedWrites: 0}
  for (let index = 0; index < count; index++) {
    const report = reports[index]
    if (!report || report.shard?.index !== index || report.shard?.count !== count) {
      result.failures.push({reason: 'missing-or-invalid-shard', index}); continue
    }
    for (const key of ['pages', 'links', 'failures', 'otherBrokenLinks', 'notActivated', 'discovered']) result[key].push(...report[key])
    result.blockedWrites += report.blockedWrites
  }
  result.notActivated = [...new Set(result.notActivated)]
  result.discovered = [...new Map(result.discovered.map(entry => [JSON.stringify([entry.signedIn, entry.route]), entry])).values()]
  for (const entry of result.discovered) {
    if (entry.status < 400) for (const width of [320, 390, 1280]) {
      if (!result.pages.some(page => page.route === entry.route && page.signedIn === entry.signedIn && page.width === width)) {
        result.failures.push({route: entry.route, signedIn: entry.signedIn, width, reason: 'discovered-page-not-verified'})
      }
    }
  }
  const references = new Map()
  for (const page of result.pages) {
    const key = JSON.stringify([page.signedIn, page.width])
    if (!references.has(key)) references.set(key, page.state)
    for (const reason of headerFailures(page.state, references.get(key))) result.failures.push({route: page.route, width: page.width, signedIn: page.signedIn, reason})
  }
  for (const link of result.otherBrokenLinks) result.failures.push({...link, reason: 'broken-body-link'})
  return {...result, ok: result.failures.length === 0}
}
async function runShardedSiteShell(outDir, count = 8, options = null) {
  assert.ok(Number.isInteger(count) && count >= 1 && count <= 16, 'bounded shard count required')
  assert.ok(outDir, 'explicit output directory required')
  const {spawn} = require('node:child_process')
  const reports = await Promise.all(Array.from({length: count}, async (_, index) => {
    const childDir = path.join(outDir, 'shard-' + index)
    fs.mkdirSync(childDir, {recursive: true})
    if (options) return runSiteShell({...options, outDir: childDir, shardIndex: index, shardCount: count})
    const code = await new Promise(resolve => {
      const child = spawn(process.execPath, [__filename], {
        env: {...process.env, OUT_DIR: childDir, SHELL_SHARD_INDEX: String(index), SHELL_SHARD_COUNT: String(count)},
        stdio: ['ignore', 'inherit', 'inherit'], timeout: 570000,
      })
      child.once('error', () => resolve(-1)); child.once('close', resolve)
    })
    let report
    try {report = JSON.parse(fs.readFileSync(path.join(childDir, 'site-shell.json'), 'utf8'))} catch {return null}
    if (code !== 0) report.failures.push({reason: 'shard-process-failed', index})
    return report
  }))
  const result = mergeShardReports(reports, count)
  fs.writeFileSync(path.join(outDir, 'site-shell.json'), JSON.stringify(result, null, 2))
  return result
}
async function runSiteShell({baseUrl = process.env.BASE_URL, outDir = process.env.OUT_DIR, env = process.env, shardIndex = 0, shardCount = 1, runnerSession = null, publicOnly = false} = {}) {
  assert.ok(Number.isInteger(shardCount) && shardCount >= 1 && shardCount <= 16 && Number.isInteger(shardIndex) && shardIndex >= 0 && shardIndex < shardCount, 'valid bounded shard required')
  const selected = (route, signedIn) => shardFor(route, signedIn, shardCount) === shardIndex
  const origin = new URL(baseUrl).origin
  assert.ok(['http://127.0.0.1:8981', 'https://course-hub-private-preview.onrender.com'].includes(origin), 'staging or owned loopback only')
  const {chromium} = require(env.PLAYWRIGHT_CORE || 'playwright')
  const report = {pages: [], links: [], failures: [], otherBrokenLinks: [], notActivated: [], blockedWrites: 0, discovered: [], shard: {index: shardIndex, count: shardCount}}
  const browser = await chromium.launch(chromiumLaunchOptions())
  const started = Date.now()
  const budget = () => assert.ok(Date.now() - started < 540000, 'bounded 9-minute crawl exceeded')
  const contexts = []
  const destinationStatuses = new Map()
  try {
    for (const signedIn of (publicOnly ? [false] : [false, true])) {
      const context = await browser.newContext({serviceWorkers: 'block', reducedMotion: 'reduce'})
      contexts.push(context)
      if (runnerSession) await runnerSession.attachGate(context)
      let sessionToken = env.SHELL_TEST_TOKEN || null
      if (signedIn) {
        if (env.SHELL_TEST_TOKEN && origin.startsWith('http://127.0.0.1')) {
          await context.addCookies([{name: 'payload-token', value: env.SHELL_TEST_TOKEN, url: origin}])
        } else {
          assert.ok(env.SHELL_TEST_USER_EMAIL && env.SHELL_TEST_USER_PASSWORD, 'explicit learner3 credentials required')
          const response = await context.request.post(origin + '/admin/api/users/login', {headers: {Origin: origin}, data: {email: env.SHELL_TEST_USER_EMAIL, password: env.SHELL_TEST_USER_PASSWORD}, maxRedirects: 0})
          assert.equal(response.status(), 200, 'learner login')
          const session = await response.json()
          sessionToken = session.token
          assert.equal(session.user?.id, 3, 'staging learner must be user3')
          assert.equal(session.user?.role, 'learner')
          await context.addCookies([{name: 'payload-token', value: session.token, url: origin, httpOnly: true, secure: true, sameSite: 'Lax'}])
        }
      }
      await guardContext(context, origin, report)
      const page = await context.newPage()
      const ready = () => page.waitForFunction(() => document.querySelector('button[aria-label="ערכת צבעים"]')?.disabled === false)
      const seeds = signedIn ? ['/learn', '/account'] : ['/', '/courses', '/water', '/systems', '/articles', '/login', '/login/test', '/purchase/thanks', '/courses/masa-banishima', '/courses/masa-banishima/consent', '/courses/masa-banishima/screening', '/courses/masa-banishima/screening/stop', '/courses/masa-banishima/welcome']
      if (signedIn) {
        const authHeaders = {Authorization: 'JWT ' + sessionToken}
        const coursesResponse = await context.request.get(origin + '/admin/api/courses?pagination=false&depth=0&where[id][not_equals]=4&select[id]=true&select[format]=true', {headers: authHeaders})
        const lessonsResponse = await context.request.get(origin + '/admin/api/lessons?pagination=false&depth=0&where[course][not_equals]=4&select[id]=true&select[course]=true', {headers: authHeaders})
        assert.equal(coursesResponse.status(), 200, 'enumerate learner-accessible courses')
        assert.equal(lessonsResponse.status(), 200, 'enumerate learner-accessible lessons')
        const courses = (await coursesResponse.json()).docs
        for (const course of courses) if (course.id !== 4) seeds.push(`/learn/${course.id}`)
        for (const lesson of (await lessonsResponse.json()).docs) {
          const courseId = typeof lesson.course === 'object' ? lesson.course.id : lesson.course
          if (courseId === 4 || !courses.some(course => course.id === courseId)) continue
          seeds.push(`/learn/${courseId}/${lesson.id}`)
          if (courses.find(course => course.id === courseId)?.format === 'video') seeds.push(`/learn/${courseId}?lesson=${lesson.id}`)
        }
      }
      if (!signedIn) {
        const sitemap = await context.request.get(origin + '/sitemap.xml')
        assert.equal(sitemap.status(), 200)
        for (const match of (await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/gu)) {
          const url = new URL(match[1]); if (publicPath(url.pathname)) seeds.push(url.pathname)
        }
      }
      const pending = [...new Set(seeds)], required = new Set(seeds), seen = new Set()
      // Crawl actual main links, including all reachable learner lesson/survey variants.
      while (pending.length) {
        budget()
        const route = pending.shift(); if (seen.has(route)) continue; seen.add(route)
        console.log(JSON.stringify({phase: 'page', route, signedIn}))
        const response = await page.goto(origin + route, {waitUntil: 'domcontentloaded', timeout: 45000})
        const status = response.status(), destination = new URL(page.url())
        report.discovered.push({route, signedIn, status})
        if (status >= 400) {
          if (required.has(route) || signedIn || status >= 500) report.failures.push({route, signedIn, reason: 'required-page-status-' + status})
          else report.otherBrokenLinks.push({route, status})
          continue
        }
        await ready()
        if (signedIn) assert.notEqual(destination.pathname, '/login', 'learner must stay authenticated')
        const bodyLinks = await page.locator('main a[href]').evaluateAll(nodes => nodes.map(node => node.getAttribute('href')))
        for (const href of bodyLinks) {
          const url = new URL(href, origin + route)
          if (url.origin !== origin || forbidden(url.pathname)) continue
          const permitted = signedIn ? learnerPath(url.pathname) : publicPath(url.pathname)
          if (!permitted) continue
          // Anchors don't create pages; keep learner lesson/survey query variants.
          const candidate = url.pathname + (signedIn ? url.search : '')
          if (signedIn) required.add(candidate)
          if (!seen.has(candidate)) pending.push(candidate)
        }
        if (!selected(route, signedIn)) continue
        for (const width of [320, 390, 1280]) {
          budget(); await page.setViewportSize({width, height: 900}); await page.evaluate(() => scrollTo(0, 0))
          await page.locator('main h1').first().waitFor()
          const state = await snapshot(page), key = signedIn + ':' + width
          const reference = report.pages.find(entry => entry.key === key)?.state
          const failures = headerFailures(state, reference)
          report.pages.push({route, destination: destination.pathname, signedIn, width, key, status, state})
          failures.forEach(reason => report.failures.push({route, width, signedIn, reason}))
        }
        // Activate every rendered header/footer/menu link occurrence on desktop and mobile.
        await Promise.all([390, 1280].map(async width => {
          // Native modified clicks have no opener; isolate viewport contexts so
          // each context page event belongs to this one source and its click.
          const linkContext = await browser.newContext({serviceWorkers: 'block', reducedMotion: 'reduce', storageState: await context.storageState()})
          await guardContext(linkContext, origin, report)
          const page = await linkContext.newPage()
          const ready = () => page.waitForFunction(() => document.querySelector('button[aria-label="ערכת צבעים"]')?.disabled === false)
          const overlay = area => area === 'navigation' ? page.locator('#learner-mobile-nav[role="dialog"]') : page.getByRole('menu')
          try {
          await page.setViewportSize({width, height: 900})
          for (const area of ['header', 'navigation', ...(signedIn ? ['account'] : []), 'footer']) {
            if (page.url() !== origin + route) await page.goto(origin + route, {waitUntil: 'domcontentloaded', timeout: 45000})
            await ready()
            if (area === 'navigation' && width >= 900) continue
            if (area === 'navigation') {await page.locator('#learner-mobile-nav-trigger').click(); await overlay(area).waitFor()}
            if (area === 'account') {await page.getByRole('button', {name: 'תפריט חשבון', exact: true}).click(); await page.getByRole('menu').waitFor()}
            const scope = area === 'header' ? page.locator('[data-site-header]') : area === 'footer' ? page.locator('[data-site-footer]') : overlay(area)
            const links = await scope.locator('a[href]').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length).map(n => n.getAttribute('href')))
            if (signedIn) for (const href of links) {
              const url = new URL(href, origin + route)
              if (url.origin === origin && learnerPath(url.pathname)) {const candidate = url.pathname + url.search; required.add(candidate); if (!seen.has(candidate)) pending.push(candidate)}
            }
            if (area === 'navigation' || area === 'account') {await page.keyboard.press('Escape'); await overlay(area).waitFor({state: 'hidden'})}
            for (let index = 0; index < links.length; index++) {
              budget(); const href = links[index], target = new URL(href, origin + route)
              if (forbidden(target.pathname)) {report.failures.push({route, reason: 'forbidden-draft-link'}); continue}
              if (target.origin !== origin || !['http:', 'https:'].includes(target.protocol)) {
                // Contact schemes can compose messages; record targets without activating them.
                if (!report.notActivated.includes(href)) report.notActivated.push(href)
                continue
              }
              if (area === 'navigation') {await page.locator('#learner-mobile-nav-trigger').click(); await overlay(area).waitFor()}
              if (area === 'account') {await page.getByRole('button', {name: 'תפריט חשבון', exact: true}).click(); await page.getByRole('menu').waitFor()}
              const source = area === 'header' ? page.locator('[data-site-header]') : area === 'footer' ? page.locator('[data-site-footer]') : overlay(area)
              const anchor = source.locator('a[href]').filter({visible: true}).nth(index)
              console.log(JSON.stringify({phase: 'click', route, width, signedIn, area, href}))
              assert.equal(await anchor.getAttribute('href'), href, 'stable visible link inventory')
              await activateLink(page, anchor, target)
              if ((area === 'navigation' || area === 'account') && await overlay(area).isVisible()) {
                await page.keyboard.press('Escape'); await overlay(area).waitFor({state: 'hidden'})
              }
              // Cache only the HTTP read; every source occurrence above is clicked.
              const key = JSON.stringify([signedIn, target.href])
              if (!destinationStatuses.has(key)) {
                const check = await context.request.get(target.href, {maxRedirects: 0})
                destinationStatuses.set(key, check.status())
              }
              const targetStatus = destinationStatuses.get(key)
              report.links.push({route, width, signedIn, area, href, status: targetStatus})
              if (targetStatus >= 400) report.failures.push({route, href, reason: 'navigation-status-' + targetStatus})

            }
          }
          } finally {await linkContext.close()}
        }))
      }
      for (const route of required) if (selected(route, signedIn) && !report.pages.some(entry => entry.route === route && entry.signedIn === signedIn)) report.failures.push({route, signedIn, reason: 'required-page-not-verified'})
      assert.ok(report.discovered.filter(entry => entry.signedIn === signedIn).length >= (signedIn ? 2 : 10), 'minimum public and learner discovery coverage')
      // Click-only theme picker: hover, toggle, outside, Escape, all choices and persistence.
      await page.goto(origin + '/', {waitUntil: 'domcontentloaded'}); await ready()
      const theme = page.getByRole('button', {name: 'ערכת צבעים', exact: true})
      await theme.hover(); assert.equal(await page.locator('#site-theme-menu').count(), 0)
      await theme.click(); await page.locator('#site-theme-menu').waitFor()
      await theme.click(); await page.locator('#site-theme-menu').waitFor({state: 'detached'})
      await theme.click(); await page.mouse.click(1, 1); await page.locator('#site-theme-menu').waitFor({state: 'detached'})
      for (const choice of ['light', 'dark', 'system']) {
        await theme.click(); await page.locator(`#site-theme-menu [data-theme-mode="${choice}"]`).click()
        await page.reload({waitUntil: 'domcontentloaded'})
        assert.equal(await page.evaluate(() => localStorage.getItem('tdspace-preview-theme')), choice)
        await theme.click(); assert.equal(await page.locator(`#site-theme-menu [data-theme-mode="${choice}"]`).getAttribute('aria-checked'), 'true')
        await page.keyboard.press('Escape')
      }
    }
  } catch (error) {report.failures.push({reason: String(error.message).replace(/(Authorization: (?:JWT|Bearer) )[^\s]+/giu, '$1[REDACTED]').replace(/([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9.-]+\.[a-z]{2,})/giu, (_, l, d) => l.slice(0, 2) + '***@' + d)})}
  finally {
    await browser.close()
    if (outDir) {fs.mkdirSync(outDir, {recursive: true}); fs.writeFileSync(path.join(outDir, 'site-shell.json'), JSON.stringify(report, null, 2).replace(/([a-z0-9.!#$%&'*+/=?^_`{|}~-]+)@([a-z0-9.-]+\.[a-z]{2,})/giu, (_, l, d) => l.slice(0, 2) + '***@' + d))}
  }
  return {...report, ok: report.failures.length === 0}
}
module.exports = {loadShellCredentials, runShardedSiteShell, runSiteShell, headerFailures, forbidden, publicPath, learnerPath, activateLink, shardFor, mergeShardReports, snapshot}
function loadShellCredentials(env = process.env) {
  env = {...env}
  // Fixed VPS gates can use the established root-only learner3 files. Explicit
  // caller env remains supported; no credential reads occur for other origins.
  if (env.BASE_URL === 'https://course-hub-private-preview.onrender.com') {
    for (const [key, file] of [['SHELL_TEST_USER_EMAIL', '/root/.secrets/staging-u3-email'], ['SHELL_TEST_USER_PASSWORD', '/root/.secrets/staging-u3-password']]) {
      if (env[key]) continue
      const stat = fs.lstatSync(file)
      assert.ok(stat.isFile() && stat.uid === 0 && (stat.mode & 0o077) === 0, 'root-only learner3 credential file required')
      env[key] = fs.readFileSync(file, 'utf8').trim()
    }
  }
  return env
}
async function main() {
  Object.assign(process.env, loadShellCredentials())
  const report = process.env.SHELL_SHARD_INDEX === undefined
    ? await runShardedSiteShell(process.env.OUT_DIR)
    : await runSiteShell({shardIndex: Number(process.env.SHELL_SHARD_INDEX), shardCount: Number(process.env.SHELL_SHARD_COUNT)})
  console.log(JSON.stringify({ok: report.ok, pages: report.pages.length, links: report.links.length, failures: report.failures.length, otherBrokenLinks: report.otherBrokenLinks}))
  process.exitCode = report.ok ? 0 : 1
}
if (require.main === module) main().catch(() => {console.error('site-shell: execution failed'); process.exitCode = 1})
