import * as Sentry from '@sentry/nextjs'
import { appEnvironment } from '../staging/environment'
import { sentryDsn } from './config'
import { telemetryOptions } from './sentry'

export async function initialize() {
  const dsn = sentryDsn(process.env.SENTRY_DSN)
  if (!dsn) return
  Sentry.init({...telemetryOptions, dsn, environment: appEnvironment(), release: process.env.NEXT_PUBLIC_APP_RELEASE})
}

export function captureServerFailure(error: unknown, category: 'request') {
  if (process.env.SENTRY_DSN) Sentry.captureException(error, {tags: {category}})
}
