import type { Instrumentation } from 'next'

export async function register() {
  // Next can only prune Node-only code from the Edge bundle when it statically sees the
  // `NEXT_RUNTIME === 'nodejs'` condition directly enclosing the dynamic import, so all
  // Node-specific work stays positively inside this block rather than behind an early return.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const transport = process.env.EMAIL_TRANSPORT
    // Unset or empty transport is a true no-op: no capture import and no config validation. The
    // dynamic import keeps Node builtins out of the Edge runtime; any nonempty value is validated
    // even when sending is disabled.
    if (transport !== undefined && transport !== '') {
      const { assertCaptureBootConfig } = await import('./emails/capture.ts')
      assertCaptureBootConfig()
    }
    if (process.env.SENTRY_DSN) {
      await (await import('./ops/sentry-server')).initialize()
    }
  }
}

export const onRequestError: Instrumentation.onRequestError = async error => {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SENTRY_DSN) {
    const { captureServerFailure } = await import('./ops/sentry-server')
    captureServerFailure(error, 'request')
  }
}
