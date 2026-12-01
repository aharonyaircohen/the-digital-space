import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'
import config from '@payload-config'
import { getPayload } from 'payload'
import { migrations } from '../../../../migrations'
import { healthAuthorization } from '../../../../ops/health-auth'
import { opsLog, requestId } from '../../../../ops/log'
import { emailHealth } from '../../../../emails/worker'
import { countActiveSuppressions } from '../../../../emails/suppression'
import { readJobHeartbeat, type HeartbeatReader, type JobLastRun } from '../../../../emails/job-heartbeat'
import { deepHealthOk, migrationLedgerStatus } from '../../../../ops/deep-health'
import { captureServerFailure } from '../../../../ops/sentry-server'
import { isRenderStaging, readMediaStorage } from '../../../../staging/environment'
import { r2ClientConfig } from '../../../../storage/s3'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control': 'private, no-store'}
const probe = (text: string) => ({text, query_timeout: 3000})

async function storageStatus() {
  const storage = readMediaStorage()
  if (storage.kind === 'disk') return 'not_configured'
  const client = new S3Client({...r2ClientConfig(storage), maxAttempts: 1})
  try {
    await client.send(new HeadBucketCommand({Bucket: storage.bucket}), {abortSignal: AbortSignal.timeout(3000)})
    return 'ok'
  } catch (error) {
    captureServerFailure(error, 'request')
    return 'unavailable'
  } finally {
    client.destroy()
  }
}

export async function GET(request: Request) {
  const auth = healthAuthorization(process.env.HEALTH_TOKEN, request.headers.get('authorization'))
  if (auth !== 200) return Response.json({status: auth === 404 ? 'not_found' : 'unauthorized'}, {status: auth, headers})
  const id = requestId(request.headers)
  const r2 = storageStatus()
  let database = 'unavailable'
  let migrated = false
  let migrationExtras: string[] = []
  let outbox: {pending: number; dead: number; overdue: number} | null = null
  let emails: {unknown: number; stuck: number; suppressed?: number} | null = null
  let lastRun: JobLastRun | null = null
  let queryFailed = false
  try {
    const {db} = await getPayload({config})
    await db.pool.query(probe('SELECT 1'))
    database = 'ok'
    const ledger = await db.pool.query(probe('SELECT name FROM payload_migrations WHERE batch >= 0'))
    const status = migrationLedgerStatus(ledger.rows.map(row => row.name), migrations.map(({name}) => name))
    migrated = status.migrated
    migrationExtras = status.extras
    if (migrated) {
      const {rows} = await db.pool.query(probe(`
        SELECT count(*) FILTER (WHERE status IN ('pending','failed'))::int AS pending,
          count(*) FILTER (WHERE status='dead')::int AS dead,
          count(*) FILTER (WHERE status IN ('pending','failed') AND next_attempt_at < now() - interval '15 minutes')::int AS overdue
        FROM domain_events`))
      outbox = rows[0]
      const healthQuery = {query: (text: string) => db.pool.query(probe(text))}
      emails = {
        ...await emailHealth(healthQuery),
        suppressed: await countActiveSuppressions(healthQuery),
      }
      const heartbeatReader: HeartbeatReader = {query: (text, values) => db.pool.query(probe(text), values)}
      lastRun = await readJobHeartbeat(heartbeatReader)
    }
  } catch (error) {
    queryFailed = true
    captureServerFailure(error, 'request')
  }
  const storage = await r2
  const ok = deepHealthOk({database, migrated, outbox, emails, storage, lastRun, queryFailed}, isRenderStaging())
  const status = ok ? 200 : 503
  opsLog('deep_health', id, status)
  return Response.json({status: ok ? 'ok' : 'degraded', database, migrations: migrated ? 'current' : 'unverified_or_stale',
    migrationExtras, outbox, emails, lastRun, r2: storage}, {status, headers})
}
