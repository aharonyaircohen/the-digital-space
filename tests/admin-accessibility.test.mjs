import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { learnerIdentity, checkCell, main } = require('../ops/qa/chi9-admin-accessibility.cjs')
const baseline = require('../ops/qa/visual-baseline.cjs')
const { adminIdentity } = require('../ops/qa/visual-baseline-admin.cjs')

const emptyAxe = () => ({ violations: [], incomplete: [] })
const cell = (kind = 'admin', theme = 'dark') => ({
  kind, theme, appliedTheme: theme, status: 200,
  finalPath: kind === 'admin' ? '/admin' : '/admin/unauthorized', permissionOk: true,
  controls: Array.from({ length: kind === 'admin' ? 7 : 2 }, () => ({ width: 44, height: 44, disabled: false, keyboardReachable: true })),
  wcag: emptyAxe(), bestPractice: emptyAxe(),
})

test('implemented targets gate both permission views and themes', () => {
  for (const kind of ['admin', 'learner']) for (const theme of ['light', 'dark']) assert.deepEqual(checkCell(cell(kind, theme)), [])
})

test('axe target-size fails for arbitrary generated selectors, not just class/href text', () => {
  for (const kind of ['admin', 'learner']) for (const target of [['a'], ['a[aria-label="create"]']]) {
    const value = cell(kind)
    value.wcag.violations.push({ id: 'target-size', impact: 'serious', nodes: [{ target }] })
    assert(checkCell(value).includes('axe-target-size'))
  }
})

test('incomplete target audit cannot silently pass; blocked select defects are retained separately', () => {
  const value = cell()
  value.wcag.incomplete.push({ id: 'target-size' })
  assert(checkCell(value).includes('axe-target-size-incomplete'))
  value.wcag.incomplete = []
  value.wcag.violations.push({ id: 'label', impact: 'critical', nodes: [{ target: ['input'] }] })
  assert.deepEqual(checkCell(value), []) // target-only gate; fullAcceptance is false in runner output
})

test('missing controls, wrong view/route/theme, disabled, short and unreachable controls fail closed', () => {
  for (const change of [v => v.controls.pop(), v => { v.permissionOk = false }, v => { v.status = 404 },
    v => { v.finalPath = '/admin/login' }, v => { v.appliedTheme = 'light' },
    v => { v.controls[0].height = 23 }, v => { v.controls[0].disabled = true },
    v => { v.controls[0].keyboardReachable = false }]) {
    const value = cell(); change(value); assert(checkCell(value).length > 0)
  }
})

test('shared guards and exact origin refuse hostile origins before credential loading', async () => {
  for (const url of ['http://localhost.attacker.invalid', 'http://127.0.0.1.attacker.invalid',
    'https://my-breath.work', 'https://course-hub-private-preview.onrender.com.attacker.invalid', 'http://127.0.0.1:8080']) {
    await assert.rejects(main(url, '/unused'), /staging-origin-required/)
  }
  assert.equal(baseline.validateRedirectTarget({ location: 'https://attacker.invalid', fromUrl: baseline.STAGING_ORIGIN, baseOrigin: baseline.STAGING_ORIGIN }).ok, false)
  for (const url of ['/api/users/logout', '/admin/api/users/logout', '/learn/17530', '/learn/17532']) {
    assert(baseline.classifyRequest({ url: baseline.STAGING_ORIGIN + url, method: 'POST', baseOrigin: baseline.STAGING_ORIGIN }))
  }
})

test('shared identity rejects wrong-role, disabled and non-test admins', () => {
  const user = { email: 'synthetic@example.invalid', role: 'admin', disabled: false, testUser: true }
  assert(adminIdentity({ user }, user.email).ok)
  for (const patch of [{ role: 'learner' }, { disabled: true }, { testUser: false }]) {
    assert.equal(adminIdentity({ user: { ...user, ...patch } }, user.email).ok, false)
  }
})


test('supplemental learner identity pins fixture 6, role, test flag and enabled account', () => {
  const user = { id: 6, email: 'synthetic@example.invalid', role: 'learner', disabled: false, testUser: true }
  assert(learnerIdentity({ user }, user.email))
  for (const patch of [{ id: 2 }, { id: 4 }, { role: 'admin' }, { disabled: true }, { testUser: false }, { email: undefined }]) {
    assert.equal(learnerIdentity({ user: { ...user, ...patch } }, user.email), false)
  }
})
