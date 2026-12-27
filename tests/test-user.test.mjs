import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { surveyReportEligiblePredicate, surveyReportCountsCte } from '../surveys/report-sql.ts'
import { funnelQuery, emailTemplatesQuery, emailSentTotalsQuery } from '../admin/course-overview.ts'

const postgresSource = readFileSync(new URL('../surveys/postgres.ts', import.meta.url), 'utf8')
const endpointsSource = readFileSync(new URL('../progress/endpoints.ts', import.meta.url), 'utf8')
const workerSource = readFileSync(new URL('../integrations/worker.ts', import.meta.url), 'utf8')
const collectionsSource = readFileSync(new URL('../collections/index.ts', import.meta.url), 'utf8')
const routeSource = readFileSync(new URL('../app/auth/test-login/route.ts', import.meta.url), 'utf8')
const testLoginSource = readFileSync(new URL('../auth/test-login.ts', import.meta.url), 'utf8')

test('testLoginEligible matrix', async () => {
  const { testLoginEligible } = await import('../auth/test-login.ts')
  // admin -> false
  assert.equal(testLoginEligible({ role: 'admin', disabled: false, testUser: false }), false)
  // admin + testUser true -> false
  assert.equal(testLoginEligible({ role: 'admin', disabled: false, testUser: true }), false)
  // learner testUser false -> false
  assert.equal(testLoginEligible({ role: 'learner', disabled: false, testUser: false }), false)
  // learner testUser undefined -> false
  assert.equal(testLoginEligible({ role: 'learner', disabled: false, testUser: undefined }), false)
  // disabled test learner -> false
  assert.equal(testLoginEligible({ role: 'learner', disabled: true, testUser: true }), false)
  // enabled test learner -> true
  assert.equal(testLoginEligible({ role: 'learner', disabled: false, testUser: true }), true)
  // null -> false
  assert.equal(testLoginEligible(null), false)
  // undefined -> false
  assert.equal(testLoginEligible(undefined), false)
})

test('passwordLoginAllowed matrix (behavioural)', async () => {
  const { passwordLoginAllowed } = await import('../auth/user-access.ts')
  const originalEnv = process.env.APP_ENV
  const hadEnv = 'APP_ENV' in process.env
  try {
    // production admin -> true (testUser makes no difference)
    process.env.APP_ENV = 'production'
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: false}), true)
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: true}), true)
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: undefined}), true)

    // production learner -> false when testUser is false/undefined
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: false}), false)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: undefined}), false)

    // production learner testUser true -> true
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: true}), true)

    // production learner testUser true disabled -> false
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: true, testUser: true}), false)

    // staging admin -> true (testUser makes no difference)
    process.env.APP_ENV = 'staging'
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: false}), true)
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: true}), true)
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: undefined}), true)

    // staging learner -> true (testUser makes no difference in non-production)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: false}), true)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: true}), true)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: undefined}), true)

    // staging learner disabled -> false
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: true, testUser: false}), false)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: true, testUser: true}), false)

    // local admin -> true (testUser makes no difference)
    process.env.APP_ENV = 'local'
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: false}), true)
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: true}), true)
    assert.equal(passwordLoginAllowed({role: 'admin', disabled: false, testUser: undefined}), true)

    // local learner -> true (testUser makes no difference in non-production)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: false}), true)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: true}), true)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: false, testUser: undefined}), true)

    // local learner disabled -> false
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: true, testUser: false}), false)
    assert.equal(passwordLoginAllowed({role: 'learner', disabled: true, testUser: true}), false)
  } finally {
    if (hadEnv) process.env.APP_ENV = originalEnv
    else delete process.env.APP_ENV
  }
})

test('nativePasswordLoginAllowed matrix', async () => {
  const { nativePasswordLoginAllowed } = await import('../auth/user-access.ts')
  const { testLoginContext } = await import('../auth/test-login-guard.ts')

  // Production + admin without context: allowed
  assert.equal(nativePasswordLoginAllowed('admin', undefined, true), true)
  assert.equal(nativePasswordLoginAllowed('admin', {}, true), true)
  assert.equal(nativePasswordLoginAllowed('admin', {[testLoginContext]: false}, true), true)
  assert.equal(nativePasswordLoginAllowed('admin', {[testLoginContext]: true}, true), true)

  // Production + learner without context: refused
  assert.equal(nativePasswordLoginAllowed('learner', undefined, true), false)
  assert.equal(nativePasswordLoginAllowed('learner', {}, true), false)
  assert.equal(nativePasswordLoginAllowed('learner', {[testLoginContext]: false}, true), false)

  // Production + learner with context: allowed
  assert.equal(nativePasswordLoginAllowed('learner', {[testLoginContext]: true}, true), true)

  // Non-production + learner: allowed (context doesn't matter)
  assert.equal(nativePasswordLoginAllowed('learner', undefined, false), true)
  assert.equal(nativePasswordLoginAllowed('learner', {}, false), true)
  assert.equal(nativePasswordLoginAllowed('learner', {[testLoginContext]: false}, false), true)
  assert.equal(nativePasswordLoginAllowed('learner', {[testLoginContext]: true}, false), true)

  // Non-production + admin: allowed
  assert.equal(nativePasswordLoginAllowed('admin', undefined, false), true)
  assert.equal(nativePasswordLoginAllowed('admin', {}, false), true)
  assert.equal(nativePasswordLoginAllowed('admin', {[testLoginContext]: true}, false), true)
})

test('surveyReportEligiblePredicate excludes test_user', () => {
  const predicate = surveyReportEligiblePredicate('$1')
  assert.match(predicate, /AND NOT u\.test_user/)
})

test('surveyReportCountsCte excludes test_user in both branches', () => {
  assert.match(surveyReportCountsCte, /JOIN users u ON u\.id = e\.user_id AND u\.role = 'learner' AND NOT u\.test_user/)
  assert.match(surveyReportCountsCte, /JOIN users u ON u\.id = sr\.user_id AND u\.role = 'learner' AND NOT u\.test_user/)
})

test('funnelQuery excludes test_user from active enrollments', () => {
  assert.match(funnelQuery, /JOIN users u ON u\.id = e\.user_id AND u\.role = 'learner' AND NOT u\.test_user/)
})

test('funnelQuery excludes payments whose user_id belongs to a test user', () => {
  assert.match(funnelQuery, /FROM payments[\s\S]*?AND NOT EXISTS \(SELECT 1 FROM users u WHERE u\.id = payments\.user_id AND u\.test_user\)/)
})

test('funnelQuery consents CTE excludes test users by normalized email', () => {
  assert.match(funnelQuery, /AND NOT EXISTS \(SELECT 1 FROM users u WHERE u\.test_user AND normalize_email_address\(u\.email\) = normalize_email_address\(course_consents\.email\)\)/)
})

test('emailTemplatesQuery excludes email_sends whose user_id belongs to a test user', () => {
  assert.match(emailTemplatesQuery, /FROM email_sends[\s\S]*?AND NOT EXISTS \(SELECT 1 FROM users u WHERE u\.id = email_sends\.user_id AND u\.test_user\)/)
})

test('emailSentTotalsQuery excludes email_sends whose user_id belongs to a test user', () => {
  assert.match(emailSentTotalsQuery, /FROM email_sends[\s\S]*?AND NOT EXISTS \(SELECT 1 FROM users u WHERE u\.id = email_sends\.user_id AND u\.test_user\)/)
})

test('configuration query in surveys/postgres.ts ignores test user responses for locking', () => {
  // The LATERAL subqueries for first_before and first_after should join users and filter NOT test_user
  assert.match(postgresSource, /LEFT JOIN LATERAL \([\s\S]*?JOIN users u ON u\.id = sr\.user_id[\s\S]*?AND NOT u\.test_user[\s\S]*?\) first_before/)
  assert.match(postgresSource, /LEFT JOIN LATERAL \([\s\S]*?JOIN users u ON u\.id = sr\.user_id[\s\S]*?AND NOT u\.test_user[\s\S]*?\) first_after/)
})

test('readableLessonCourses in surveys/postgres.ts ignores test user responses', () => {
  // The survey-response existence check should join users and filter NOT test_user
  assert.match(postgresSource, /readableLessonCourses[\s\S]*?c\.survey_closing_enabled IS NOT TRUE AND EXISTS \([\s\S]*?JOIN users u ON u\.id = r\.user_id[\s\S]*?WHERE r\.legacy_course_stage AND r\.course_id=c\.id AND r\.answers IS NOT NULL AND NOT r\.preview AND NOT u\.test_user/)
})

test('progress report endpoint excludes test users for course scope only', () => {
  // The report query should have NOT u.test_user only in the course scope branch (built into scopeFilter)
  assert.match(endpointsSource, /const scopeFilter = scope === 'course' \? 'c\.id=\$1 AND NOT u\.test_user' : 'u\.id=\$1'/)
  assert.match(endpointsSource, /WHERE e\.revoked_at IS NULL AND u\.role='learner' AND \$\{scopeFilter\}/)
})

test('integrations worker contactFor returns null for test users', () => {
  // The contactFor query should filter NOT test_user
  assert.match(workerSource, /FROM users WHERE id=\$1 AND role='learner' AND NOT disabled AND NOT test_user/)
})

test('collections/index.ts beforeLogin includes testLoginOnly guard', () => {
  // The Users collection hooks.beforeLogin should have a second hook that checks testLoginContext
  assert.match(collectionsSource, /testLoginContext/)
  assert.match(collectionsSource, /assertTestLoginEligible/)
  assert.match(collectionsSource, /beforeLogin: \[[\s\S]*?\{req, user\}[\s\S]*?async \(\{req, user\}\)/)
})

test('collections/index.ts beforeLogin uses passwordLoginAllowed and nativePasswordLoginAllowed helpers', () => {
  // The Users collection hooks.beforeLogin should use both passwordLoginAllowed and nativePasswordLoginAllowed helpers
  assert.match(collectionsSource, /passwordLoginAllowed/)
  assert.match(collectionsSource, /nativePasswordLoginAllowed/)
  assert.match(collectionsSource, /beforeLogin: \[[\s\S]*?passwordLoginAllowed\(/)
  assert.match(collectionsSource, /beforeLogin: \[[\s\S]*?nativePasswordLoginAllowed\(/)
})

test('auth/test-login.ts checks the committed state after payload.login and before commitTransaction', () => {
  const loginIndex = testLoginSource.indexOf('await payload.login(')
  const committedIndex = testLoginSource.indexOf('await assertCommittedTestLoginEligible(')
  const commitIndex = testLoginSource.indexOf('await commitTransaction(')
  assert.ok(loginIndex >= 0, 'payload.login call is missing')
  assert.ok(committedIndex > loginIndex, 'committed-state check must run after payload.login')
  assert.ok(commitIndex > committedIndex, 'committed-state check must run before commitTransaction')
})

test('app/auth/test-login/route.ts does not pass hooks argument to handleTestLogin', () => {
  // The route should call handleTestLogin with only payload and request
  assert.match(routeSource, /handleTestLogin\(payload, request\)/)
  assert.doesNotMatch(routeSource, /handleTestLogin\(payload, request,/)
})