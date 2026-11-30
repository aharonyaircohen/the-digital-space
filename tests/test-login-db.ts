import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { handleTestLogin } from '../auth/test-login'

process.env.APP_ENV = 'production'

const payload = await getPayload({ config })

async function countSessions(userId: number): Promise<number> {
  const { rows } = await payload.db.pool.query('SELECT count(*) FROM users_sessions WHERE _parent_id = $1', [userId])
  return Number(rows[0].count)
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

  console.log('PASS test-login-db: admin rejected, non-test learner rejected, disabled test learner rejected, wrong password rejected, foreign origin rejected, test learner accepted with cookie and session, admin login unchanged')
} finally {
  await payload.destroy()
}