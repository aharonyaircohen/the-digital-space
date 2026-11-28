import { randomUUID } from 'node:crypto'
import { releaseSha, sentryDsn } from './config.ts'
import { appEnvironment } from '../staging/environment.ts'
import { opsLog } from './log.ts'
import { telemetryOptions } from './sentry.ts'

export async function runJob(name: 'outbox' | 'backup', work: () => Promise<void>) {
  const id = randomUUID()
  let monitoring: typeof import('@sentry/node') | undefined
  try {
    const dsn = sentryDsn(process.env.SENTRY_DSN)
    if (dsn) {
      monitoring = await import('@sentry/node')
      monitoring.init({...telemetryOptions, dsn, environment: appEnvironment(), release: releaseSha(process.env)})
    }
    await work()
    opsLog(name + '_complete', id, 200)
  } catch (error) {
    opsLog(name + '_failed', id, 500)
    if (monitoring) {
      monitoring.captureException(error, {tags: {category: name}})
      await monitoring.flush(2000)
    }
    process.exitCode = 1
  }
}
