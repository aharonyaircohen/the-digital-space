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
  console.log('PASS PostgreSQL Google binding, session and admin unbind; passwordless learner provisioning and production password denial.')
} finally {
  await payload.destroy()
}
