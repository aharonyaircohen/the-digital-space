import {siteOrigin} from './site/seo.ts'
import {resolveBuildSha} from './ops/build-sha.ts'
import { execFileSync } from 'node:child_process'
import { releaseSha, sentryDsn } from './ops/config.ts'
import { securityHeaderConfig } from './ops/security-headers.ts'
import { withPayload } from '@payloadcms/next/withPayload'

import { appEnvironment, proofDistDir, readAppConfig } from './staging/environment.ts'

// next.config.mjs is loaded by the Node CLI during `next build` and `next start`, so this assertion
// aborts Next startup with a configuration error and a nonzero process exit when capture config is
// unsafe. It does not promise to stop Next before its Ready banner or any brief listener bind:
// Next 16 can log Ready (and briefly bind) before the config is loaded. Unset/empty is a true no-op:
// nothing is imported and no new validation runs. instrumentation.ts also asserts the same guard at
// Node runtime as defense in depth for the running server.
const emailTransport = process.env.EMAIL_TRANSPORT
if (emailTransport !== undefined && emailTransport !== '') {
  const { assertCaptureBootConfig } = await import('./emails/capture.ts')
  assertCaptureBootConfig()
}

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
const buildSha = resolveBuildSha()
const security = securityHeaderConfig()
export default withPayload({
  ...security,
  async redirects() {
    return [
      {source: '/courses/masa-banishima/waitlist', destination: '/courses/masa-banishima', statusCode: 308},
      {source: '/courses/chronic-dehydration-1', destination: '/courses/chronic-dehydration/enroll', statusCode: 308},
      {source: '/courses/chronic-dehydration-1/enroll', destination: '/courses/chronic-dehydration/enroll', statusCode: 308},
      {source: '/courses/chronic-dehydration-1/enroll/submit', destination: '/courses/chronic-dehydration/enroll/submit', statusCode: 308},
    ]
  },
  async headers() {
    return [...(await security.headers()).map(rule => ({...rule, headers: [...rule.headers, {key: 'X-Build-Sha', value: buildSha}]})),
      {source:'/sw.js', headers:[{key:'Cache-Control',value:'no-cache, no-store, must-revalidate'}, {key:'Content-Type',value:'application/javascript; charset=utf-8'}, {key:'X-Content-Type-Options',value:'nosniff'}]},
      {source:'/manifest.webmanifest', headers:[{key:'Content-Type',value:'application/manifest+json'}]},
      {source:'/images/systems/manual-ro-vortex-hero-v3.jpg', headers:[{key:'Cache-Control',value:'public, max-age=31536000, immutable'}]}]
  },
  env: {NEXT_PUBLIC_LINK_ORIGIN: siteOrigin(), NEXT_PUBLIC_BUILD_SHA: buildSha, NEXT_PUBLIC_SENTRY_DSN: dsn || '', NEXT_PUBLIC_APP_ENV: appEnvironment(), NEXT_PUBLIC_APP_RELEASE: release || ''},
  logging: {incomingRequests: {ignore: [/^\/api\/webhooks\/grow(?:-make)?\//, /^\/api\/webhooks\/brevo\//]}},
  reactStrictMode: true,
  agentRules: false,
  distDir: proofDistDir(),
  // Prevent optimizer caches from retaining flag-protected testimonial originals.
  images: {localPatterns: [{pathname: '!/courses/masa-banishima/testimonials/**'}]},
  outputFileTracingIncludes: {'/courses/masa-banishima/testimonials/*': ['./content/masa-testimonials/images/*']},
  experimental: {globalNotFound: true},
})
