import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'
import {loadCourseOverview, overviewScenarios} from './helpers/course-overview-render.mjs'

const require = createRequire(import.meta.url)
const {config, validateAdminIdentity, runHeldEmailWarnings} = require('../ops/qa/held-email-warnings.cjs')

test('real overview components preserve group/table semantics across data, empty, error and loading states', () => {
  const component = loadCourseOverview()
  const window = new Window()
  try {
    for (const scenario of overviewScenarios()) {
      window.document.body.innerHTML = component.render(scenario.component, scenario.props)
      const field = window.document.querySelector('fieldset')
      assert.equal(field.dir, 'ltr', scenario.key)
      assert.ok(field.querySelector('legend')?.textContent.trim(), scenario.key)
      if (!scenario.key.endsWith('loading')) assert.equal(field.tabIndex, 0, 'scroll group is keyboard reachable')
      assert.equal(field.querySelectorAll('thead th[scope=col]').length, scenario.columns, scenario.key)
      if (scenario.key.includes('error')) assert.ok(field.querySelector('[role=alert]'), scenario.key)
      if (scenario.key.endsWith('loading')) assert.equal(field.getAttribute('aria-busy'), 'true')
      if (scenario.key === 'warnings') {
        const notes = field.querySelectorAll('[role=note]')
        assert.equal(notes.length, 1, 'exactly one warning for the unlinked day-N template')
        assert.match(notes[0].textContent, /day-3/)
        assert.match(notes[0].textContent, /This email is held because no recording lesson is linked/)
        assert.match(notes[0].textContent, /To release this email, publish the recording lesson in the same course and link it in the template requiresLesson/)
      } else {
        assert.equal(field.querySelectorAll('[role=note]').length, 0, scenario.key)
      }
      for (const anchor of field.querySelectorAll('a')) assert.ok(anchor.getAttribute('href').startsWith('/admin/collections/'))
    }
    for (const user of [null, {role: 'learner', disabled: false}, {role: 'admin', disabled: true}]) {
      component.setUser(user)
      assert.equal(component.render('DashboardCourseOverview'), '')
      assert.equal(component.render('CourseOverviewField'), '')
    }
  } finally {window.happyDOM.abort()}
})

const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const heldWarningsEnv = {
  HELD_WARNINGS_BASE_URL: STAGING_ORIGIN,
  HELD_WARNINGS_COURSE_ID: '7',
  HELD_WARNINGS_ADMIN_ID: '9',
  HELD_WARNINGS_EMAIL: 'admin@example.invalid',
  HELD_WARNINGS_PASSWORD: 'synthetic-password',
}

test('held email warnings config requires an unprotected synthetic admin id', () => {
  for (const adminId of [undefined, 'admin', '09', '4']) {
    assert.throws(() => config({...heldWarningsEnv, HELD_WARNINGS_ADMIN_ID: adminId}),
      {message: 'unprotected-admin-id-required'}, String(adminId))
  }
  const settings = config(heldWarningsEnv)
  assert.equal(settings.adminId, '9')
  assert.equal(settings.origin, STAGING_ORIGIN)
  assert.equal(settings.courseId, '7')
})

test('held email warnings accept only the declared enabled admin identity', () => {
  const admin = {id: 9, role: 'admin', disabled: false}
  assert.equal(validateAdminIdentity(admin, '9'), true)
  assert.equal(validateAdminIdentity({...admin, id: 4}, '4'), false)
  assert.equal(validateAdminIdentity(null, '9'), false)
  assert.equal(validateAdminIdentity(undefined, '9'), false)
  assert.equal(validateAdminIdentity({...admin, role: 'learner'}, '9'), false)
  assert.equal(validateAdminIdentity({...admin, disabled: true}, '9'), false)
  assert.equal(validateAdminIdentity({id: 9, role: 'admin'}, '9'), false)
  assert.equal(validateAdminIdentity(admin, '8'), false)
})

function mockedLoginBrowser(user) {
  const calls = {goto: [], requestGet: []}
  const page = {
    goto: async (url) => { calls.goto.push(url) },
    evaluate: async () => ({status: 200, user}),
    request: {get: async (url) => {
      calls.requestGet.push(url)
      return {status: () => 403}
    }},
  }
  const context = {route: async () => {}, newPage: async () => page, close: async () => {}}
  return {browser: {newContext: async () => context}, calls}
}

const heldWarningsSettings = {
  origin: STAGING_ORIGIN, courseId: '7', adminId: '9',
  email: 'admin@example.invalid', password: 'synthetic-password',
  evidenceDir: '/tmp/opencode/held-email-warnings-test',
}

async function runMockedLogin(user) {
  const {browser, calls} = mockedLoginBrowser(user)
  const records = []
  const result = await runHeldEmailWarnings({browser, settings: heldWarningsSettings,
    record: (entry) => records.push(entry), note: () => {}})
  return {result, records, calls}
}

test('held email warnings stop before reads and navigation for rejected identities', async () => {
  for (const user of [
    {id: 4, role: 'admin', disabled: false},
    null,
    {id: 9, role: 'learner', disabled: false},
    {id: 9, role: 'admin', disabled: true},
  ]) {
    const {result, records, calls} = await runMockedLogin(user)
    const identity = records.find((entry) => entry.name === 'admin identity')
    assert.ok(identity, 'admin identity record')
    assert.equal(identity.ok, false)
    assert.equal(identity.detail, 'authenticated identity is not the declared unprotected synthetic admin')
    assert.equal(result.ok, false)
    assert.equal(calls.requestGet.length, 0, 'no template read after rejected identity')
    assert.deepEqual(calls.goto, [STAGING_ORIGIN + '/admin/login'], 'only the login page was opened')
  }
})

test('held email warnings continue after the declared admin identity is accepted', async () => {
  const {result, records, calls} = await runMockedLogin({id: 9, role: 'admin', disabled: false})
  const identity = records.find((entry) => entry.name === 'admin identity')
  assert.ok(identity)
  assert.equal(identity.ok, true)
  assert.equal(result.ok, false)
  assert.equal(calls.requestGet.length, 1)
  assert.match(calls.requestGet[0], /\/admin\/api\/course-emails\?/)
  assert.equal(records.find((entry) => entry.name === 'read templates')?.ok, false)
})
