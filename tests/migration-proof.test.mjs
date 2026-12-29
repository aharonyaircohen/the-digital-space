import assert from 'node:assert/strict'
import test from 'node:test'
import {assertMigrationProofEnvironment, migrationProofBoundary, releaseBoundary} from './helpers/migration-proof.mjs'

const env = {DATABASE_URL:'postgres://proof:synthetic@127.0.0.1:55496/google_learner_proof',
  PROOF_PG_PORT:'55496', NODE_ENV:'production', APP_ENV:'production', EMAIL_SENDING_ENABLED:'false', PAYLOAD_MIGRATING:'true'}
test('proof initialization accepts only exact disposable loopback environments', () => {
  for (const name of ['google_learner_proof','preview_migration_proof','visibility_system_proof']) {
    assertMigrationProofEnvironment({...env,DATABASE_URL:env.DATABASE_URL.replace('google_learner_proof', name)})
  }
  for (const change of [{PROOF_PG_PORT:''},{PROOF_PG_PORT:'55495'},{NODE_ENV:'development'},
    {APP_ENV:'local'},{EMAIL_SENDING_ENABLED:'true'},{EMAIL_SENDING_ENABLED:undefined},{PAYLOAD_MIGRATING:undefined},
    ...['localhost:55496/google_learner_proof','127.0.0.1:55496/real','127.0.0.1:55496/google_learner_proof?options=x',
      'example.invalid:55496/google_learner_proof'].map(host => ({DATABASE_URL:'postgres://proof:synthetic@'+host}))]) {
    assert.throws(() => assertMigrationProofEnvironment({...env,...change}))
  }
})
test('named boundary preserves future migrations and rejects missing or ambiguous boundaries', () => {
  const prerequisite = {name:'20261221_150000_course_waitlist'}
  assert.equal(migrationProofBoundary([prerequisite,{name:releaseBoundary},{name:'future'}]),1)
  for (const chain of [[],[prerequisite],[{name:releaseBoundary}],[prerequisite,{name:releaseBoundary},{name:releaseBoundary}]]) {
    assert.throws(() => migrationProofBoundary(chain))
  }
})
