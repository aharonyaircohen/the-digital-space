import * as Sentry from '@sentry/nextjs'
import { telemetryOptions } from './ops/sentry'

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN
if (dsn) Sentry.init({
  ...telemetryOptions, dsn,
  environment: process.env.NEXT_PUBLIC_APP_ENV,
  release: process.env.NEXT_PUBLIC_APP_RELEASE,
  replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0,
})

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart
