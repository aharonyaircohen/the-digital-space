import assert from 'node:assert/strict'
import test from 'node:test'
import { getPathMatch } from 'next/dist/shared/lib/router/utils/path-match.js'
import { securityHeaderConfig, securityHeaders } from '../ops/security-headers.ts'

const production = {APP_ENV: 'production'}
const local = {APP_ENV: 'local'}
const staging = {APP_ENV: 'staging'}

const byKey = headers => Object.fromEntries(headers.map(({key, value}) => [key.toLowerCase(), value]))

test('baseline headers are sent on every path without a powered-by header', async () => {
  const config = securityHeaderConfig(production)
  assert.equal(config.poweredByHeader, false)
  const rules = await config.headers()
  assert.equal(rules.length, 2)
  assert.equal(rules[0].source, '/:path*')
  const headers = byKey(rules[0].headers)
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin')
  assert.equal(headers['x-frame-options'], 'SAMEORIGIN')
  assert.equal(headers['content-security-policy'], "frame-ancestors 'self'")
  assert.equal(headers['x-powered-by'], undefined)
  assert.deepEqual(Object.keys(headers).sort(), [
    'content-security-policy', 'referrer-policy', 'strict-transport-security',
    'x-content-type-options', 'x-frame-options',
  ])
  for (const env of [local, staging]) assert.equal(securityHeaderConfig(env).poweredByHeader, false)
})

test('HSTS is production-only and contains max-age alone', () => {
  const hsts = byKey(securityHeaders(production))['strict-transport-security']
  assert.equal(hsts, 'max-age=31536000')
  assert.doesNotMatch(hsts, /includeSubDomains/i)
  assert.doesNotMatch(hsts, /preload/i)
  for (const env of [local, staging]) {
    assert.equal(byKey(securityHeaders(env))['strict-transport-security'], undefined)
  }
  assert.deepEqual(securityHeaders(production), [
    ...securityHeaders(local).filter(({key}) => key !== 'X-Robots-Tag'),
    {key: 'Strict-Transport-Security', value: 'max-age=31536000'},
  ])
})

test('staging and local send noindex while production does not', () => {
  for (const env of [staging, local]) {
    const headers = byKey(securityHeaders(env))
    assert.equal(headers['x-robots-tag'], 'noindex, nofollow')
    assert.deepEqual(Object.keys(headers).sort(), [
      'content-security-policy', 'referrer-policy',
      'x-content-type-options', 'x-frame-options', 'x-robots-tag',
    ])
  }
  assert.equal(byKey(securityHeaders(production))['x-robots-tag'], undefined)
})

test('CSP contains only frame-ancestors self', () => {
  for (const env of [production, local, staging]) {
    const csp = byKey(securityHeaders(env))['content-security-policy']
    const directives = csp.split(';').map(part => part.trim()).filter(Boolean).map(part => part.split(/\s+/))
    assert.deepEqual(directives.map(parts => parts[0]), ['frame-ancestors'])
    assert.deepEqual(directives[0].slice(1), ["'self'"])
    for (const directive of [
      'default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src',
      'frame-src', 'form-action', 'base-uri', 'object-src', 'Permissions-Policy',
    ]) {
      assert.equal(csp.includes(directive), false)
    }
  }
})

// Use Next's matcher and last-matching-rule precedence, including query-bearing links.
test('opt-out overrides the global referrer policy without changing other routes', async () => {
  for (const env of [production, local, staging]) {
    const rules = await securityHeaderConfig(env).headers()
    const effectiveHeaders = path => byKey(rules
      .filter(rule => getPathMatch(rule.source)(new URL(path, 'http://localhost').pathname))
      .flatMap(rule => rule.headers))
    assert.deepEqual(rules[1], {
      source: '/waitlist/opt-out',
      headers: [{key: 'Referrer-Policy', value: 'no-referrer'}],
    })
    for (const path of ['/waitlist/opt-out', '/waitlist/opt-out?token=fixture', '/waitlist/opt-out/']) {
      const headers = effectiveHeaders(path)
      assert.equal(headers['referrer-policy'], 'no-referrer', path)
      assert.deepEqual(headers, {...byKey(securityHeaders(env)), 'referrer-policy': 'no-referrer'})
    }
    for (const path of ['/', '/courses/example/waitlist', '/waitlist/opt-out-other', '/waitlist/opt-out/child']) {
      assert.deepEqual(effectiveHeaders(path), byKey(securityHeaders(env)), path)
    }
  }
})
