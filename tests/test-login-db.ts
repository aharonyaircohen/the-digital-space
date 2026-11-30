import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { handleTestLogin } from '../auth/test-login'
import { testLoginContext } from '../auth/test-login-guard'
import { createLocalReq } from 'payload'

process.env.APP_ENV = 'production'

const payload = await getPayload({ config })

async function countSessions(userId: number): Promise<number> {
  const { rows } = await payload.db.pool.query('SELECT count(*)::int AS n FROM users_sessions WHERE _parent_id = $1', [userId])
  return Number(rows[0].n)
}

function makeRequest(body: unknown, origin: string): Request {
  return new Request('http://test.example.invalid/auth/test-login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Origin': origin,
    },
    body: JSON.stringify(body),
  })
}

async function getUserRole(userId: number): Promise<string | null> {
  const { rows } = await payload.db.pool.query('SELECT role FROM users WHERE id = $1', [userId])
  return rows[0]?.role ?? null
}

async function getUserTestUser(userId: number): Promise<boolean | null> {
  const { rows } = await payload.db.pool.query('SELECT test_user FROM users WHERE id = $1', [userId])
  return rows[0]?.test_user ?? null
}

async function getUserDisabled(userId: number): Promise<boolean | null> {
  const { rows } = await payload.db.pool.query('SELECT disabled FROM users WHERE id = $1', [userId])
  return rows[0]?.disabled ?? null
}

try {
  const credentials = { email: 'admin@proof.invalid', password: process.env.PROOF_ADMIN_PASSWORD! }
  const admin = await payload.login({ collection: 'users', data: credentials })
  assert.ok(admin.user)
  assert.equal(admin.user.role, 'admin')

  // Create test learner with testUser=true
  const testLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Test Learner', email: 'test-learner@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const testPassword = 'test-learner-password-123'
  await payload.update({ collection: 'users', id: testLearner.id, data: { password: testPassword }, overrideAccess: true })

  // Create non-test learner
  const regularLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Regular Learner', email: 'regular-learner@example.invalid', role: 'learner', disabled: false, testUser: false },
  })
  const regularPassword = 'regular-learner-password-123'
  await payload.update({ collection: 'users', id: regularLearner.id, data: { password: regularPassword }, overrideAccess: true })

  // Create disabled test learner
  const disabledTestLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Disabled Test Learner', email: 'disabled-test@example.invalid', role: 'learner', disabled: true, testUser: true },
  })
  const disabledPassword = 'disabled-test-password-123'
  await payload.update({ collection: 'users', id: disabledTestLearner.id, data: { password: disabledPassword }, overrideAccess: true })

  const serverOrigin = payload.config.serverURL || 'https://test.example.invalid'

  // 1. Admin credentials -> 401, no Set-Cookie, session count unchanged
  const adminSessionsBefore = await countSessions(admin.user.id)
  const adminResp = await handleTestLogin(payload, makeRequest({ email: credentials.email, password: credentials.password }, serverOrigin))
  assert.equal(adminResp.status, 401)
  assert.equal(adminResp.headers.get('Set-Cookie'), null)
  const adminSessionsAfter = await countSessions(admin.user.id)
  assert.equal(adminSessionsAfter, adminSessionsBefore)

  // 2. Non-test learner with correct password -> 401, no Set-Cookie, session count unchanged
  const regularSessionsBefore = await countSessions(regularLearner.id)
  const regularResp = await handleTestLogin(payload, makeRequest({ email: 'regular-learner@example.invalid', password: regularPassword }, serverOrigin))
  assert.equal(regularResp.status, 401)
  assert.equal(regularResp.headers.get('Set-Cookie'), null)
  const regularSessionsAfter = await countSessions(regularLearner.id)
  assert.equal(regularSessionsAfter, regularSessionsBefore)

  // 3. Disabled test learner -> 401, no session
  const disabledSessionsBefore = await countSessions(disabledTestLearner.id)
  const disabledResp = await handleTestLogin(payload, makeRequest({ email: 'disabled-test@example.invalid', password: disabledPassword }, serverOrigin))
  assert.equal(disabledResp.status, 401)
  assert.equal(disabledResp.headers.get('Set-Cookie'), null)
  const disabledSessionsAfter = await countSessions(disabledTestLearner.id)
  assert.equal(disabledSessionsAfter, disabledSessionsBefore)

  // 4. Test learner with wrong password -> 401
  const wrongPasswordResp = await handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: 'wrong-password' }, serverOrigin))
  assert.equal(wrongPasswordResp.status, 401)
  assert.equal(wrongPasswordResp.headers.get('Set-Cookie'), null)

  // 5. Foreign origin -> 403
  const foreignOriginResp = await handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: testPassword }, 'https://evil.example.invalid'))
  assert.equal(foreignOriginResp.status, 403)

  // 6. Test learner with correct password -> 200, Set-Cookie contains token cookie, session count increased
  const testSessionsBefore = await countSessions(testLearner.id)
  const successResp = await handleTestLogin(payload, makeRequest({ email: 'test-learner@example.invalid', password: testPassword }, serverOrigin))
  assert.equal(successResp.status, 200)
  const setCookie = successResp.headers.get('Set-Cookie')
  assert.ok(setCookie, 'Set-Cookie header is missing')
  const cookiePrefix = payload.config.cookiePrefix
  const expectedCookieName = `${cookiePrefix}-token`
  assert.ok(setCookie.startsWith(`${expectedCookieName}=`), `Set-Cookie does not start with ${expectedCookieName}=, got: ${setCookie}`)
  const testSessionsAfter = await countSessions(testLearner.id)
  assert.equal(testSessionsAfter, testSessionsBefore + 1)

  // 7. Admin can still log in via payload.login (existing path unchanged)
  const adminLogin = await payload.login({ collection: 'users', data: credentials })
  assert.ok(adminLogin.user)
  assert.equal(adminLogin.user.role, 'admin')

  // Race case A: eligible learner becomes admin between lookup and login
  const raceALearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race A Learner', email: 'race-a@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceAPassword = 'race-a-password-123'
  await payload.update({ collection: 'users', id: raceALearner.id, data: { password: raceAPassword }, overrideAccess: true })

  const raceASessionsBefore = await countSessions(raceALearner.id)
  const raceAResp = await handleTestLogin(payload, makeRequest({ email: 'race-a@example.invalid', password: raceAPassword }, serverOrigin), {
    afterLookup: async (req, userId) => {
      await payload.update({ collection: 'users', id: userId, data: { role: 'admin' }, req, overrideAccess: true })
    },
  })
  assert.equal(raceAResp.status, 401)
  assert.equal(raceAResp.headers.get('Set-Cookie'), null)
  const raceASessionsAfter = await countSessions(raceALearner.id)
  assert.equal(raceASessionsAfter, raceASessionsBefore)
  // Verify the user is still learner with testUser=true (transaction rolled back)
  assert.equal(await getUserRole(raceALearner.id), 'learner')
  assert.equal(await getUserTestUser(raceALearner.id), true)

  // Race case B: eligible learner gets testUser=false between lookup and login
  const raceBLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race B Learner', email: 'race-b@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceBPassword = 'race-b-password-123'
  await payload.update({ collection: 'users', id: raceBLearner.id, data: { password: raceBPassword }, overrideAccess: true })

  const raceBSessionsBefore = await countSessions(raceBLearner.id)
  const raceBResp = await handleTestLogin(payload, makeRequest({ email: 'race-b@example.invalid', password: raceBPassword }, serverOrigin), {
    afterLookup: async (req, userId) => {
      await payload.update({ collection: 'users', id: userId, data: { testUser: false }, req, overrideAccess: true })
    },
  })
  assert.equal(raceBResp.status, 401)
  assert.equal(raceBResp.headers.get('Set-Cookie'), null)
  const raceBSessionsAfter = await countSessions(raceBLearner.id)
  assert.equal(raceBSessionsAfter, raceBSessionsBefore)
  // Verify the user is still learner with testUser=true (transaction rolled back)
  assert.equal(await getUserRole(raceBLearner.id), 'learner')
  assert.equal(await getUserTestUser(raceBLearner.id), true)

  // Race case C: eligible learner gets disabled=true between lookup and login
  const raceCLearner = await payload.create({
    collection: 'users',
    overrideAccess: false,
    user: admin.user,
    data: { name: 'Race C Learner', email: 'race-c@example.invalid', role: 'learner', disabled: false, testUser: true },
  })
  const raceCPassword = 'race-c-password-123'
  await payload.update({ collection: 'users', id: raceCLearner.id, data: { password: raceCPassword }, overrideAccess: true })

  const raceCSessionsBefore = await countSessions(raceCLearner.id)
  const raceCResp = await handleTestLogin(payload, makeRequest({ email: 'race-c@example.invalid', password: raceCPassword }, serverOrigin), {
    afterLookup: async (req, userId) => {
      await payload.update({ collection: 'users', id: userId, data: { disabled: true }, req, overrideAccess: true })
    },
  })
  assert.equal(raceCResp.status, 401)
  assert.equal(raceCResp.headers.get('Set-Cookie'), null)
  const raceCSessionsAfter = await countSessions(raceCLearner.id)
  assert.equal(raceCSessionsAfter, raceCSessionsBefore)
  // Verify the user is still learner with testUser=true and not disabled (transaction rolled back)
  assert.equal(await getUserRole(raceCLearner.id), 'learner')
  assert.equal(await getUserTestUser(raceCLearner.id), true)
  assert.equal(await getUserDisabled(raceCLearner.id), false)

  // The same users without hooks still log in successfully (proves rollback left them intact)
  const raceASuccess = await handleTestLogin(payload, makeRequest({ email: 'race-a@example.invalid', password: raceAPassword }, serverOrigin))
  assert.equal(raceASuccess.status, 200)
  assert.ok(raceASuccess.headers.get('Set-Cookie'))
  assert.equal(await countSessions(raceALearner.id), raceASessionsBefore + 1)

  const raceBSuccess = await handleTestLogin(payload, makeRequest({ email: 'race-b@example.invalid', password: raceBPassword }, serverOrigin))
  assert.equal(raceBSuccess.status, 200)
  assert.ok(raceBSuccess.headers.get('Set-Cookie'))
  assert.equal(await countSessions(raceBLearner.id), raceBSessionsBefore + 1)

  const raceCSuccess = await handleTestLogin(payload, makeRequest({ email: 'race-c@example.invalid', password: raceCPassword }, serverOrigin))
  assert.equal(raceCSuccess.status, 200)
  assert.ok(raceCSuccess.headers.get('Set-Cookie'))
  assert.equal(await countSessions(raceCLearner.id), raceCSessionsBefore + 1)

  // Direct guard check: admin login with testLoginOnly context must reject
  const adminSessionsBeforeGuard = await countSessions(admin.user.id)
  const adminReq = await createLocalReq({ context: { [testLoginContext]: true } }, payload)
  try {
    await payload.login({ collection: 'users', data: credentials, req: adminReq })
    assert.fail('Expected admin login with testLoginOnly context to throw')
  } catch (error) {
    // Should throw APIError
    assert.ok(error instanceof Error)
  }
  const adminSessionsAfterGuard = await countSessions(admin.user.id)
  assert.equal(adminSessionsAfterGuard, adminSessionsBeforeGuard)

  // Same admin login without context still works
  const adminLogin2 = await payload.login({ collection: 'users', data: credentials })
  assert.ok(adminLogin2.user)
  assert.equal(adminLogin2.user.role, 'admin')

  console.log('PASS test-login-db: admin rejected, non-test learner rejected, disabled test learner rejected, wrong password rejected, foreign origin rejected, test learner accepted with cookie and session, admin login unchanged, race A/B/C rejected with rollback, direct guard check passed')
} finally {
  await payload.destroy()
}