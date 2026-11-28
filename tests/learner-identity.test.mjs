import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveLearnerIdentity } from '../auth/learner-identity.ts'

const byDefault = {id: 1, role: 'learner', disabled: false, google_subject: null, email: 'Learner@example.com'}
const identity = {sub: 'google-123', email: 'learner@example.com', email_verified: true}

function records(rows) {
  const bindings = []
  return {
    bindings,
    bySubject: async sub => rows.find(row => row.google_subject === sub),
    byEmail: async email => rows.filter(row => row.email.trim().toLowerCase() === email),
    async bind(id, sub) {
      bindings.push([id, sub])
      rows.find(row => row.id === id).google_subject = sub
    },
  }
}

test('a verified first login binds only an existing learner, matching case and whitespace', async () => {
  const db = records([{...byDefault}])
  assert.deepEqual(await resolveLearnerIdentity({...identity, email: '  LEARNER@example.COM  '}, db), {id: 1})
  assert.deepEqual(db.bindings, [[1, identity.sub]])
})

test('re-login uses only the bound subject even when Google changes the email', async () => {
  const db = records([{...byDefault, google_subject: identity.sub}, {...byDefault, id: 2, email: 'new@example.com'}])
  assert.deepEqual(await resolveLearnerIdentity({...identity, email: 'new@example.com'}, db), {id: 1})
  assert.deepEqual(db.bindings, [])
})

const denied = [
  ['unknown email', [], {}, 'unknown_email'],
  ['unverified email', [{...byDefault, google_subject: identity.sub}], {email_verified: false}, 'unverified'],
  ['disabled learner by email', [{...byDefault, disabled: true}], {}, 'inactive_or_admin'],
  ['disabled learner by subject', [{...byDefault, disabled: true, google_subject: identity.sub}], {}, 'inactive_or_admin'],
  ['different bound subject', [{...byDefault, google_subject: 'another-sub'}], {}, 'already_bound'],
  ['admin by email', [{...byDefault, role: 'admin'}], {}, 'inactive_or_admin'],
  ['admin by subject', [{...byDefault, role: 'admin', google_subject: identity.sub}], {}, 'inactive_or_admin'],
  ['ambiguous normalized email', [{...byDefault}, {...byDefault, id: 2}], {}, 'unknown_email'],
]
for (const [description, users, claims, reason] of denied) {
  test('refuses ' + description + ' without writing a binding', async () => {
    const db = records(users)
    assert.deepEqual(await resolveLearnerIdentity({...identity, ...claims}, db), {reason})
    assert.deepEqual(db.bindings, [])
  })
}
