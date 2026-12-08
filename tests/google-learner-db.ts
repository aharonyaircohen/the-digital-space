import assert from 'node:assert/strict'
import { createLocalReq, getPayload } from 'payload'
import config from '../payload.config'
import { store } from '../auth/google-store'
import { googleSessionCookie } from '../auth/google-tokens'
import { googleBindingEndpoints } from '../auth/user-access'
import { handleTestLogin } from '../auth/test-login'
import { handleAccountNameUpdate } from '../auth/account-name.ts'

const payload = await getPayload({config})
try {
  const email = 'invited@example.invalid'
  const credentials = {email: 'admin@proof.invalid', password: process.env.PROOF_ADMIN_PASSWORD!}
  const admin = await payload.login({collection: 'users', data: credentials})
  assert.ok(admin.user)
  assert.equal(admin.user.role, 'admin')
  const learner = await payload.create({
    collection: 'users', overrideAccess: false, user: admin.user,
    data: {name: 'Invited learner', email: '  INVITED@example.invalid  ', role: 'learner', disabled: false, testUser: false},
  })
  assert.equal(learner.email, email)

  // Simulate a retained password from a local/staging learner without exposing such a UI in production.
  const oldPassword = 'old-learner-password-123'
  await payload.update({collection: 'users', id: learner.id, data: {password: oldPassword}})
  process.env.APP_ENV = 'local'
  const oldLogin = await payload.login({collection: 'users', data: {email, password: oldPassword}})
  process.env.APP_ENV = 'production'
  await assert.rejects(payload.login({collection: 'users', data: {email, password: oldPassword}}), /האימייל או הסיסמה שגויים|Invalid login credentials/)
  assert.equal((await payload.auth({headers: new Headers({authorization: 'JWT ' + oldLogin.token})})).user, null)

  // Create a test user learner and verify password login works in production ONLY via handleTestLogin
  const testUserEmail = 'qa-test-user@example.invalid'
  const testUserLearner = await payload.create({
    collection: 'users', overrideAccess: false, user: admin.user,
    data: {name: 'QA test user', email: testUserEmail, role: 'learner', disabled: false, testUser: false},
  })
  const testPassword = 'test-user-password-456'
  await payload.update({collection: 'users', id: testUserLearner.id, data: {password: testPassword, testUser: true}})

  // In production, native payload.login for testUser learner MUST be rejected
  await assert.rejects(payload.login({collection: 'users', data: {email: testUserEmail, password: testPassword}}), /האימייל או הסיסמה שגויים|Invalid login credentials/)

  // Positive testUser password login MUST go through handleTestLogin
  const serverOrigin = payload.config.serverURL || 'https://test.example.invalid'
  const testLoginResp = await handleTestLogin(payload, new Request('http://test.example.invalid/auth/test-login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'Origin': serverOrigin},
    body: JSON.stringify({email: testUserEmail, password: testPassword}),
  }))
  assert.equal(testLoginResp.status, 200)
  const setCookie = testLoginResp.headers.get('Set-Cookie')
  assert.ok(setCookie, 'Set-Cookie header is missing')
  const cookiePrefix = payload.config.cookiePrefix
  const expectedCookieName = `${cookiePrefix}-token`
  assert.ok(setCookie.startsWith(`${expectedCookieName}=`), `Set-Cookie does not start with ${expectedCookieName}=`)

  // Extract token from cookie and verify auth works
  const cookieMatch = setCookie.match(new RegExp(`${expectedCookieName}=([^;]+)`))
  assert.ok(cookieMatch, 'Token cookie not found in Set-Cookie')
  const token = cookieMatch[1]
  const authResult = await payload.auth({headers: new Headers({authorization: 'JWT ' + token})})
  assert.ok(authResult.user)
  assert.equal(authResult.user.id, testUserLearner.id)
  assert.equal(authResult.user.testUser, true)

  // Set testUser=false; handleTestLogin should be rejected, and auth with earlier JWT returns null
  await payload.update({collection: 'users', id: testUserLearner.id, data: {testUser: false}})
  const rejectedResp = await handleTestLogin(payload, new Request('http://test.example.invalid/auth/test-login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'Origin': serverOrigin},
    body: JSON.stringify({email: testUserEmail, password: testPassword}),
  }))
  assert.equal(rejectedResp.status, 401)
  assert.equal((await payload.auth({headers: new Headers({authorization: 'JWT ' + token})})).user, null)

  // The existing non-test learner still cannot log in with password in production (already asserted above; keep it)
  // Admin login still works exactly as before (no change from testUser flag)
  const adminLoginAgain = await payload.login({collection: 'users', data: credentials})
  assert.ok(adminLoginAgain.user)
  assert.equal(adminLoginAgain.user.role, 'admin')

  const sessions = store(payload)
  const identity = {sub: 'proof-sub', email: '  Invited@example.invalid ', email_verified: true}
  const [first, rival] = await Promise.all([
    sessions.signIn(identity, null),
    sessions.signIn({...identity, sub: 'rival-sub'}, null),
  ])
  const successes = [first, rival].filter(result => 'session' in result)
  assert.equal(successes.length, 1)
  const bound = successes[0]
  assert.ok('session' in bound)
  const boundIdentity = 'session' in first ? identity : {...identity, sub: 'rival-sub'}
  const auth = async (session: string) => payload.auth({headers: new Headers({cookie: googleSessionCookie + '=' + session})})
  assert.equal((await auth(bound.session)).user?.id, learner.id)

  // Real-Payload regression for the editable display name: the Google cookie
  // authenticates the strategy (which must project `name`), writes only that
  // learner's own name, and sees the change immediately on the next auth read.
  const originalName = (await auth(bound.session)).user?.name
  assert.equal(typeof originalName, 'string', 'Google auth must return the stored name')
  const nameRequest = (body: unknown, headers: Record<string, string> = {}) => new Request('http://test.example.invalid/account/name', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Origin: serverOrigin,
      cookie: googleSessionCookie + '=' + bound.session, ...headers},
    body: JSON.stringify(body),
  })
  const changedName = 'שם בדיקה qthree'
  let restored = false
  try {
    const changed = await handleAccountNameUpdate(payload, nameRequest({name: changedName}))
    assert.equal(changed.status, 200)
    const changedAuth = await auth(bound.session)
    assert.equal(changedAuth.user?.name, changedName)
    assert.equal(changedAuth.user?.email, email, 'the endpoint must never write email')

    // Extra fields and admin sessions must never reach the learner's record.
    const injected = await handleAccountNameUpdate(payload, nameRequest({name: 'שם אחר', email: credentials.email}))
    assert.equal(injected.status, 400)
    const adminAttempt = await handleAccountNameUpdate(payload, new Request('http://test.example.invalid/account/name', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Origin: serverOrigin, Authorization: 'JWT ' + admin.token},
      body: JSON.stringify({name: 'שם אחר'}),
    }))
    assert.equal(adminAttempt.status, 403)
    assert.equal((await auth(bound.session)).user?.name, changedName)
  } finally {
    const restore = await handleAccountNameUpdate(payload, nameRequest({name: originalName}))
    assert.equal(restore.status, 200, 'the original stored name must be restored')
    assert.equal((await auth(bound.session)).user?.name, originalName)
    restored = true
  }
  assert.equal(restored, true)

  const second = await sessions.signIn({...boundIdentity, email: credentials.email}, null)
  assert.ok('session' in second)
  assert.equal(second.id, learner.id)
  assert.deepEqual(await sessions.signIn({...identity, sub: 'admin-sub', email: credentials.email}, null), {reason: 'inactive_or_admin'})
  assert.deepEqual(await sessions.signIn({...identity, sub: 'other-sub'}, null), {reason: 'already_bound'})

  const req = await createLocalReq({user: admin.user, req: {
    method: 'POST', routeParams: {id: String(learner.id)}, headers: new Headers({origin: process.env.SERVER_URL!}),
  }}, payload)
  const handler = googleBindingEndpoints.find(endpoint => endpoint.method === 'post')!.handler
  assert.equal((await handler(req)).status, 200)
  assert.equal((await auth(bound.session)).user, null)
  const rebound = await sessions.signIn({...identity, sub: 'different-sub'}, null)
  assert.ok('session' in rebound)
  assert.equal((await auth(bound.session)).user, null)
  await payload.update({collection: 'users', id: learner.id, data: {disabled: true}})
  assert.equal((await auth(rebound.session)).user, null)
  assert.deepEqual(await sessions.signIn({...identity, sub: 'different-sub'}, null), {reason: 'inactive_or_admin'})
  console.log('PASS PostgreSQL Google binding, session and admin unbind; passwordless learner provisioning and production password denial; testUser password login only via handleTestLogin.')
} finally {
  await payload.destroy()
}
