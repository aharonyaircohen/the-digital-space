import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startS3Fixture } from './r2-fixture.mjs'

const { endpoint, server } = await startS3Fixture()
try {
  const env = {
    ...process.env,
    APP_ENV: 'local',
    R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    R2_BUCKET: 'private-media',
    R2_ACCESS_KEY_ID: 'fixture-key',
    R2_SECRET_ACCESS_KEY: 'fixture-secret',
    R2_LOCAL_ENDPOINT: endpoint,
  }
  const runMigration = () => promisify(execFile)('npm', ['run', 'media:migrate-to-r2'], { env, timeout: 45_000 })
  assert.match((await runMigration()).stdout, /Copied: 1\. Already present: 0/)
  assert.match((await runMigration()).stdout, /Copied: 0\. Already present: 1/)
  console.log('PASS copied existing PostgreSQL-referenced disk media to private S3 and verified the rerun.')
} finally {
  await new Promise(resolve => server.close(resolve))
}
