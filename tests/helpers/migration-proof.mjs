import assert from 'node:assert/strict'

export const releaseBoundary = '20261229_210000_masa_waitlist_no_headline'

export function assertMigrationProofEnvironment(env) {
  const url = new URL(env.DATABASE_URL || '')
  assert.ok(['postgres:', 'postgresql:'].includes(url.protocol))
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(env.PROOF_PG_PORT || '', /^[1-9][0-9]{0,4}$/)
  assert.equal(url.port, env.PROOF_PG_PORT)
  assert.ok(['/google_learner_proof', '/preview_migration_proof', '/visibility_system_proof'].includes(url.pathname))
  assert.equal(url.search, '')
  assert.equal(url.hash, '')
  assert.equal(env.NODE_ENV, 'production')
  assert.equal(env.APP_ENV, 'production')
  assert.equal(env.EMAIL_SENDING_ENABLED, 'false')
  assert.equal(env.PAYLOAD_MIGRATING, 'true')
  return url
}

export function migrationProofBoundary(migrations) {
  const matches = migrations.flatMap((migration, index) => migration.name === releaseBoundary ? [index] : [])
  assert.equal(matches.length, 1, 'Expected exactly one strict release migration')
  assert.ok(matches[0] > 0, 'Strict release requires prerequisite migrations')
  assert.ok(migrations.slice(0, matches[0]).some(m => m.name === '20261221_150000_course_waitlist'))
  return matches[0]
}
