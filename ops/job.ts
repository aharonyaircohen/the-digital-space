import { randomUUID } from 'node:crypto'
import { releaseSha, sentryDsn } from './config.ts'
import { appEnvironment } from '../staging/environment.ts'
import { JobError } from './job-error.ts'
import { opsLog } from './log.ts'
import { telemetryOptions } from './sentry.ts'

export async function runJob(name: 'outbox' | 'backup', work: () => Promise<void>) {
  const id = randomUUID()
  let step: 'config' | 'work' = 'config'
  let monitoring: typeof import('@sentry/node') | undefined
  try {
    const dsn = sentryDsn(process.env.SENTRY_DSN)
    if (dsn) {
      monitoring = await import('@sentry/node')
      monitoring.init({...telemetryOptions, dsn, environment: appEnvironment(), release: releaseSha(process.env)})
    }
    step = 'work'
    await work()
    opsLog(name + '_complete', id, 200)
  } catch (error) {
    const detail = error instanceof JobError ? error : new JobError(step === 'config' ? 'CONFIG_INVALID' : 'STEP_FAILED', step, error)
    console.error(JSON.stringify({time: new Date().toISOString(), event: name + '_failed', requestId: id,
      status: 500, code: detail.code, step: detail.step}))
    if (monitoring) {
      monitoring.captureException(detail.cause ?? detail, {tags: {category: name}})
      await monitoring.flush(2000)
    }
    process.exitCode = 1
  }
}
