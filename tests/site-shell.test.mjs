import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require = createRequire(import.meta.url)
const {headerFailures, forbidden, publicPath, learnerPath, shardFor, mergeShardReports} = require('../ops/qa/site-shell.cjs')
const good = {logoLoaded: true, headers: 1, footers: 1, breadcrumbs: 1, logoHref: '/', currentBreadcrumb: true, headerHeight: 77, logoX: 1000, logoY: 0, containerX: 40, containerWidth: 1200}
test('all-pages gate rejects missing shells, learner logo regression and changed header geometry', () => {
  assert.deepEqual(headerFailures(good, good), [])
  for (const [key, value, reason] of [['logoLoaded', false, 'logo-image-not-loaded'], ['headers', 2, 'shell-landmarks'], ['footers', 0, 'shell-landmarks'], ['breadcrumbs', 0, 'shell-landmarks'], ['logoHref', '/learn', 'logo-home'], ['currentBreadcrumb', false, 'breadcrumb-label'], ['overflow', true, 'header-single-row'], ['controlsOutside', true, 'header-single-row'], ['duplicateCourses', true, 'duplicate-courses'], ['mast', true, 'duplicate-navigation'], ['innerMenu', true, 'duplicate-navigation'], ['logoX', 990, 'header-geometry-logoX'], ['containerWidth', 1000, 'header-geometry-containerWidth']]) {
    assert.ok(headerFailures({...good, [key]: value}, good).includes(reason), key)
  }
})
test('crawler never admits hidden course4, API writes or unrelated product routes', () => {
  for (const route of ['/learn/4', '/learn/4/10', '/learn/4/survey']) {assert.ok(forbidden(route)); assert.equal(learnerPath(route), false)}
  assert.ok(publicPath('/about')); assert.ok(publicPath('/new-cms-page/nested')); assert.equal(publicPath('/site/updates'), false)
  for (const route of ['/learn', '/learn/1', '/learn/2/1', '/account']) assert.ok(learnerPath(route))
  for (const route of ['/admin', '/admin/api/users', '/auth/logout', '/api/progress-action']) {assert.equal(publicPath(route), false); assert.equal(learnerPath(route), false)}
})
test('both public root layouts own the shell, with no second shell in page frames', () => {
  const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
  assert.match(source('app/global-not-found.tsx'), /<SiteChrome signedIn=\{signedIn\} links=\{primaryMenuLinks\}/)
  for (const layout of ['app/(learner)/layout.tsx', 'app/(landing)/layout.tsx']) assert.match(source(layout), /<SiteShell>\{children\}<\/SiteShell>/)
  for (const frame of ['site/renderer.tsx', 'site/article-pages.tsx', 'app/(learner)/_components/portal-frame.tsx', 'app/(learner)/learn/error.tsx']) assert.doesNotMatch(source(frame), /<SiteHeader|<SiteFooter|<SiteNav|<BrandFooter/)
  assert.match(source('ops/qa/post-deploy-qa'), /timeout 600 node "\$(?:SCRIPT_DIR|QA_ROOT)\/site-shell.cjs"/)
  assert.match(source('ops/qa/chi9-post-deploy-gate.sh'), /--site-shell true/)
  assert.match(source('ops/qa/chi9-post-deploy-gate.cjs'), /runShardedSiteShell\(outDir, 8, \{baseUrl, runnerSession,/)
  assert.match(source('ops/qa/chi9-post-deploy-gate.cjs'), /publicOnly: true/)
  assert.match(source('ops/qa/site-shell.cjs'), /publicOnly \? \[false\] : \[false, true\]/)
})

test('shards assign each source identity once and aggregation refuses missing coverage', () => {
  const count = 8
  for (const signedIn of [false, true]) for (const route of ['/', '/courses', '/learn/2', '/learn/2?lesson=1']) {
    const matches = Array.from({length: count}, (_, index) => index).filter(index => shardFor(route, signedIn, count) === index)
    assert.equal(matches.length, 1)
  }
  const report = index => ({shard: {index, count: 2}, pages: [], links: [], failures: [], otherBrokenLinks: [], notActivated: [], discovered: [], blockedWrites: 0})
  assert.equal(mergeShardReports([report(0), null], 2).ok, false)
  const first = report(0), second = report(1)
  first.discovered.push({route: '/', signedIn: false, status: 200})
  assert.equal(mergeShardReports([first, second], 2).ok, false)
  first.pages.push({route: '/', signedIn: false, width: 390, state: good})
  assert.equal(mergeShardReports([first, second], 2).ok, false, 'every viewport is required')
  for (const width of [320, 1280]) first.pages.push({route: '/', signedIn: false, width, state: good})
  assert.equal(mergeShardReports([first, second], 2).ok, true)
  second.pages.push({route: '/courses', signedIn: false, width: 390, state: {...good, logoX: 990}})
  assert.equal(mergeShardReports([first, second], 2).ok, false, 'geometry compared across shards')
  second.pages = []
  second.otherBrokenLinks.push({route: '/broken', status: 404})
  assert.equal(mergeShardReports([first, second], 2).ok, false)
})

test('shell gate accepts intentionally absent top-level breadcrumbs but rejects clutter', () => {
  const top = {...good, expectedBreadcrumbs: 0, breadcrumbs: 0, currentBreadcrumb: false}
  assert.deepEqual(headerFailures(top), [])
  assert.ok(headerFailures({...top, breadcrumbs: 1}).includes('shell-landmarks'))
})
