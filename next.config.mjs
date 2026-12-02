import { execFileSync } from 'node:child_process'
import { releaseSha, sentryDsn } from './ops/config.ts'
import { securityHeaderConfig } from './ops/security-headers.ts'
import { withPayload } from '@payloadcms/next/withPayload'

import { appEnvironment, proofDistDir, readAppConfig } from './staging/environment.ts'

if (appEnvironment() === 'production' || process.env.NODE_ENV === 'production') readAppConfig()

const dsn = sentryDsn(process.env.SENTRY_DSN)
let release = releaseSha(process.env)
if (dsn && !release) {
  try {
    release = releaseSha({SENTRY_RELEASE: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()})
  } catch {
    // Render supplies the git commit when source metadata is unavailable.
  }
}
export default withPayload({
  ...securityHeaderConfig(),
  env: {NEXT_PUBLIC_SENTRY_DSN: dsn || '', NEXT_PUBLIC_APP_ENV: appEnvironment(), NEXT_PUBLIC_APP_RELEASE: release || ''},
  logging: {incomingRequests: {ignore: [/^\/api\/webhooks\/grow\//, /^\/api\/webhooks\/brevo\//]}},
  reactStrictMode: true,
  agentRules: false,
  distDir: proofDistDir(),
  experimental: {globalNotFound: true},
})
