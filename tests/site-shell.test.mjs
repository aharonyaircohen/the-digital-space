import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
const require = createRequire(import.meta.url)
const {headerFailures, forbidden, publicPath, learnerPath, activationKey} = require('../ops/qa/site-shell.cjs')
const good = {headers: 1, footers: 1, breadcrumbs: 1, logoHref: '/', currentBreadcrumb: true, headerHeight: 77, logoX: 1000, logoY: 0, containerX: 40, containerWidth: 1200}
test('all-pages gate rejects missing shells, learner logo regression and changed header geometry', () => {
  assert.deepEqual(headerFailures(good, good), [])
  for (const [key, value, reason] of [['headers', 2, 'shell-landmarks'], ['footers', 0, 'shell-landmarks'], ['breadcrumbs', 0, 'shell-landmarks'], ['logoHref', '/learn', 'logo-home'], ['currentBreadcrumb', false, 'breadcrumb-label'], ['overflow', true, 'header-single-row'], ['controlsOutside', true, 'header-single-row'], ['duplicateCourses', true, 'duplicate-courses'], ['mast', true, 'duplicate-navigation'], ['innerMenu', true, 'duplicate-navigation'], ['logoX', 990, 'header-geometry-logoX'], ['containerWidth', 1000, 'header-geometry-containerWidth']]) {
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
  for (const gate of ['ops/qa/chi9-post-deploy-gate.sh', 'ops/qa/post-deploy-qa']) assert.match(source(gate), /timeout 600 node "\$(?:SCRIPT_DIR|QA_ROOT)\/site-shell.cjs"/)
})

test('shared navigation deduplication retains identity, viewport, area and full destination', () => {
  const target = new URL('https://example.invalid/login?next=%2Flearn')
  const key = activationKey(false, 390, 'header', target)
  assert.equal(activationKey(false, 390, 'header', new URL(target)), key)
  for (const candidate of [
    activationKey(true, 390, 'header', target),
    activationKey(false, 1280, 'header', target),
    activationKey(false, 390, 'footer', target),
    activationKey(false, 390, 'navigation', target),
    activationKey(false, 390, 'header', new URL('/login?next=%2Faccount', target)),
    activationKey(false, 390, 'header', new URL('/login?next=%2Flearn#help', target)),
  ]) assert.notEqual(candidate, key)
})
