import { execFileSync } from 'node:child_process'
import path from 'node:path'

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
const run = (args, settings = env) => execFileSync('npm', args, {stdio: 'inherit', env: settings, timeout: 45_000})
run(['run', 'migrate'])
run(['run', 'create-admin'], {...env, ADMIN_EMAIL: 'admin@proof.invalid', ADMIN_PASSWORD: process.env.PROOF_ADMIN_PASSWORD})
run(['exec', '--', 'payload', 'run', 'tests/google-registration-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/google-learner-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/test-login-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/students-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/progress-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/surveys-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/integrations-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/backup-proof.ts'])
run(['exec', '--', 'payload', 'run', 'tests/smoove-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/grow-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/emails-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/email-job-heartbeat-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/email-copy-set-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/payment-consent-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/landing-consent-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/email-suppression-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/brevo-webhook-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/unpaid-consents-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/course-overview-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/lesson-publish-at-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/playback-position-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/content-visibility-db.ts'])
run(['exec', '--', 'payload', 'run', 'tests/preview-drafts-db.ts'])

// System visibility proof needs an empty DB to avoid unrelated worker processing.
const systemDatabase = new URL(env.DATABASE_URL)
const systemName = 'visibility_system_proof'
execFileSync(path.join(process.env.PG_BIN, 'createdb'), [
  '-h', systemDatabase.hostname, '-p', systemDatabase.port, '-U', decodeURIComponent(systemDatabase.username), systemName,
], {stdio: 'inherit', env: {...process.env, PGPASSWORD: decodeURIComponent(systemDatabase.password)}})
systemDatabase.pathname = '/' + systemName
const systemEnv = {...env, DATABASE_URL: systemDatabase.href}
run(['run', 'migrate'], systemEnv)
run(['exec', '--', 'payload', 'run', 'tests/content-visibility-system-db.ts'], systemEnv)
