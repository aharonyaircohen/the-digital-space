import { execFileSync } from 'node:child_process'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import pg from 'pg'
import assert from 'node:assert/strict'
import {assertRestrictedRuntime} from '../cms/runtime-role.ts'

// These disposable database proofs exercise the opt-in strict role boundary.
process.env.ENFORCE_RESTRICTED_DB_ROLE = 'true'

// The dev-smoke DB uses schema push. Test OAuth against committed migrations,
// which also provision the raw session tables that schema push does not manage.
const database = new URL(process.env.DATABASE_URL)
const name = 'google_learner_proof'
execFileSync(path.join(process.env.PG_BIN, 'createdb'), [
  '-h', database.hostname, '-p', database.port, '-U', decodeURIComponent(database.username), name,
], {stdio: 'inherit', env: {...process.env, PGPASSWORD: decodeURIComponent(database.password)}})
database.pathname = '/' + name
const env = {
  ...process.env,
  APP_ENV: 'production',
  NODE_ENV: 'production',
  DATABASE_URL: database.href,
  SERVER_URL: 'https://test.example.invalid',
  GOOGLE_CLIENT_ID: 'production-test-fixture',
  GOOGLE_CLIENT_SECRET: 'production-test-fixture-secret',
}
let runtimeEnv
const run = (args, settings = runtimeEnv) => execFileSync('npm', args, {stdio: 'inherit', env: settings, timeout: 45_000})
run(['exec', '--', 'payload', 'run', 'tests/initialize-migration-proof.ts'], {...env, PAYLOAD_MIGRATING:'true'})
run(['run', 'create-admin'], {...env, ADMIN_EMAIL: 'admin@proof.invalid', ADMIN_PASSWORD: process.env.PROOF_ADMIN_PASSWORD})
runtimeEnv = {...await restrictedProofEnvironment(env),PROOF_OWNER_DATABASE_URL:env.DATABASE_URL}
run(['exec', '--', 'payload', 'run', 'tests/google-registration-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/google-learner-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/test-login-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/students-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/progress-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/surveys-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/integrations-db.ts'])
// Backup/restore requires its own privileged maintenance principal, not the app role.
run(['exec', '--', 'payload', 'run', 'tests/backup-proof.ts'], env)
run(['exec', '--', 'payload', 'run', 'tests/smoove-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/grow-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/emails-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/email-job-heartbeat-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/email-copy-set-db.ts'],
  {...runtimeEnv, PROOF_OWNER_DATABASE_URL:env.DATABASE_URL})
run(['exec', '--', 'payload', 'run', 'tests/payment-consent-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/landing-consent-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/email-suppression-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/brevo-webhook-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/unpaid-consents-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/course-overview-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/lesson-publish-at-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/playback-position-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/content-visibility-db.ts'])
const previewDatabase = new URL(env.DATABASE_URL)
previewDatabase.pathname = '/preview_migration_proof'
execFileSync(path.join(process.env.PG_BIN,'createdb'), ['-h',database.hostname,'-p',database.port,
  '-U',decodeURIComponent(database.username),'preview_migration_proof'],
  {stdio:'inherit',env:{...process.env,PGPASSWORD:decodeURIComponent(database.password)}})
const previewEnv = {...env,DATABASE_URL:previewDatabase.href}
run(['exec', '--', 'payload', 'run', 'tests/initialize-migration-proof.ts'], {...previewEnv, PAYLOAD_MIGRATING:'true'})
run(['exec','--','payload','run','tests/preview-drafts-migration-db.ts'],previewEnv)
run(['exec', '--', 'payload', 'run', 'tests/preview-drafts-db.ts'])

// System visibility proof needs an empty DB to avoid unrelated worker processing.
const systemDatabase = new URL(env.DATABASE_URL)
const systemName = 'visibility_system_proof'
execFileSync(path.join(process.env.PG_BIN, 'createdb'), [
  '-h', systemDatabase.hostname, '-p', systemDatabase.port, '-U', decodeURIComponent(systemDatabase.username), systemName,
], {stdio: 'inherit', env: {...process.env, PGPASSWORD: decodeURIComponent(systemDatabase.password)}})
systemDatabase.pathname = '/' + systemName
const systemEnv = {...env, DATABASE_URL: systemDatabase.href}
run(['exec', '--', 'payload', 'run', 'tests/initialize-migration-proof.ts'], {...systemEnv, PAYLOAD_MIGRATING:'true'})
run(['exec', '--', 'payload', 'run', 'tests/content-visibility-system-db.ts'], await restrictedProofEnvironment(systemEnv))


// Match the deployed role boundary on these owned, migrated loopback fixtures.
async function restrictedProofEnvironment(ownerEnv) {
  const ownerURL = new URL(ownerEnv.DATABASE_URL)
  if (ownerURL.hostname !== '127.0.0.1' || ownerURL.port !== process.env.PROOF_PG_PORT ||
      !['/google_learner_proof','/visibility_system_proof'].includes(ownerURL.pathname)) {
    throw new Error('Restricted role setup requires the disposable proof database')
  }
  const role = 'proof_runtime_' + randomBytes(8).toString('hex')
  const password = randomBytes(24).toString('hex')
  const owner = new pg.Client({connectionString:ownerURL.href})
  try {
    await owner.connect()
    await assert.rejects(assertRestrictedRuntime(owner), /Unsafe CMS runtime/)
    await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`)
    await owner.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT CONNECT ON DATABASE ${ownerURL.pathname.slice(1)} TO ${role};
      GRANT USAGE ON SCHEMA public TO ${role};
      GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role};
      REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON cms_lifecycle_audit FROM ${role};
      REVOKE UPDATE,DELETE,TRUNCATE ON article_media_bytes FROM ${role};
      GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`)
  } finally { await owner.end() }
  ownerURL.username = role
  ownerURL.password = password
  const runtime = new pg.Client({connectionString:ownerURL.href})
  try {
    await runtime.connect()
    await assertRestrictedRuntime(runtime)
  } finally { await runtime.end() }
  console.log('PASS disposable migrated database: owner startup rejected, restricted runtime accepted.')
  return {...ownerEnv,DATABASE_URL:ownerURL.href}
}
