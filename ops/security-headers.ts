import { appEnvironment } from '../staging/environment.ts'

type SecurityHeader = {key: string, value: string}

export function securityHeaders(env = process.env): SecurityHeader[] {
  const mode = appEnvironment(env)
  const headers: SecurityHeader[] = [
    {key: 'X-Content-Type-Options', value: 'nosniff'},
    {key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin'},
    {key: 'Content-Security-Policy', value: "frame-ancestors 'self'"},
    {key: 'X-Frame-Options', value: 'SAMEORIGIN'},
  ]
  if (mode === 'staging' || mode === 'local') {
    headers.push({key: 'X-Robots-Tag', value: 'noindex, nofollow'})
  }
  if (mode === 'production') {
    headers.push({key: 'Strict-Transport-Security', value: 'max-age=31536000'})
  }
  return headers
}

export function securityHeaderConfig(env = process.env) {
  return {
    poweredByHeader: false,
    headers: async () => [
      {source: '/:path*', headers: securityHeaders(env)},
      // Next applies config headers over route responses; the later action rule must win.
      {source: '/waitlist/opt-out', headers: [{key: 'Referrer-Policy', value: 'no-referrer'}]},
    ],
  }
}
