import assert from 'node:assert/strict'
import { createLocalReq, getPayload } from 'payload'
import config from '../payload.config'
import { store } from '../auth/google-store'
import { googleSessionCookie } from '../auth/google-tokens'
import { googleBindingEndpoints } from '../auth/user-access'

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

  // Create a test user learner and verify password login works in production only when testUser=true
  const testUserEmail = 'qa-test-user@example.invalid'
  const testUserLearner = await payload.create({
    collection: 'users', overrideAccess: false, user: admin.user,
    data: {name: 'QA test user', email: testUserEmail, role: 'learner', disabled: false, testUser: false},
  })
  const testPassword = 'test-user-password-456'
  await payload.update({collection: 'users', id: testUserLearner.id, data: {password: testPassword, testUser: true}})

  // In production, password login succeeds for testUser=true
  const testLogin = await payload.login({collection: 'users', data: {email: testUserEmail, password: testPassword}})
  assert.ok(testLogin.token)
  const authResult = await payload.auth({headers: new Headers({authorization: 'JWT ' + testLogin.token})})
  assert.ok(authResult.user)
  assert.equal(authResult.user.id, testUserLearner.id)
  assert.equal(authResult.user.testUser, true)

  // Set testUser=false; password login should be rejected with same regex, and auth with earlier JWT returns null
  await payload.update({collection: 'users', id: testUserLearner.id, data: {testUser: false}})
  await assert.rejects(payload.login({collection: 'users', data: {email: testUserEmail, password: testPassword}}), /האימייל או הסיסמה שגויים|Invalid login credentials/)
  assert.equal((await payload.auth({headers: new Headers({authorization: 'JWT ' + testLogin.token})})).user, null)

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
  console.log('PASS PostgreSQL Google binding, session and admin unbind; passwordless learner provisioning and production password denial; testUser password login verified.')
} finally {
  await payload.destroy()
}
