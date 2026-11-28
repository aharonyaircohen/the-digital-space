import type { Instrumentation } from 'next'

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SENTRY_DSN) {
    await (await import('./ops/sentry-server')).initialize()
  }
}

export const onRequestError: Instrumentation.onRequestError = async error => {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SENTRY_DSN) {
    const { captureServerFailure } = await import('./ops/sentry-server')
    captureServerFailure(error, 'request')
  }
}
