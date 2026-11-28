import assert from 'node:assert/strict'
import test from 'node:test'
import { healthAuthorization } from '../ops/health-auth.ts'
import { sentryDsn, releaseSha } from '../ops/config.ts'
import { scrubError, scrubTransaction } from '../ops/sentry.ts'
import { expiredBackups } from '../ops/retention.ts'

test('deep health requires an exact bearer token and is hidden when unset', () => {
  assert.equal(healthAuthorization(undefined, 'Bearer secret'), 404)
  assert.equal(healthAuthorization('secret', null), 401)
  assert.equal(healthAuthorization('secret', 'Basic secret'), 401)
  assert.equal(healthAuthorization('secret', 'Bearer wrong'), 401)
  assert.equal(healthAuthorization('secret', 'Bearer secret more'), 401)
  assert.equal(healthAuthorization('secret', 'Bearer secret'), 200)
})

test('telemetry rejects malformed DSNs and recognizes valid git releases', () => {
  assert.equal(sentryDsn(''), undefined)
  assert.throws(() => sentryDsn('https://name:password@errors.example.invalid/42'), /SENTRY_DSN/)
  assert.throws(() => sentryDsn('http://abc@errors.example.invalid/42'), /SENTRY_DSN/)
  assert.equal(sentryDsn('https://abc@errors.example.invalid/42'), 'https://abc@errors.example.invalid/42')
  assert.equal(releaseSha({RENDER_GIT_COMMIT:'a'.repeat(40)}), 'a'.repeat(40))
  assert.equal(releaseSha({SENTRY_RELEASE:'unsafe release'}), undefined)
})

test('Sentry scrubber drops PII from nested request, context, exception and span fields', () => {
  const sensitive = 'PRIVATE learner@example.invalid +972500000000'
  const trace = {trace_id:'a'.repeat(32), span_id:'b'.repeat(16), op:'http.server', data:{name:sensitive}}
  const event = {
    message:sensitive, user:{email:sensitive, name:sensitive}, extra:{token:sensitive},
    request:{url:sensitive, cookies:sensitive, headers:{Authorization:sensitive}, data:sensitive},
    contexts:{trace, account:{owner:sensitive}}, breadcrumbs:[{message:sensitive}],
    tags:{category:'request', route:sensitive}, transaction:sensitive,
    exception:{values:[{value:sensitive, type:sensitive, stacktrace:{frames:[
      {filename:'https://example.invalid/_next/static/chunks/app.js', context_line:sensitive, function:sensitive, lineno:4},
      {filename:sensitive},
    ]}}]}, spans:[{description:sensitive, data:{name:sensitive}}],
  }
  const safe = scrubError(event)
  assert.doesNotMatch(JSON.stringify(safe), /PRIVATE|learner@|972500000000|Authorization|cookies/)
  assert.equal(safe.tags.category, 'request')
  assert.equal(safe.exception.values[0].stacktrace.frames[0].filename, '_next/static/chunks/app.js')
  const transaction = scrubTransaction(event)
  assert.doesNotMatch(JSON.stringify(transaction), /PRIVATE/)
  assert.equal(transaction.transaction, 'http.server')
  assert.equal(transaction.contexts.trace.trace_id, trace.trace_id)
})

test('retention removes only old recognized backup objects and preserves the new upload', () => {
  const prefix = 'postgres/production/'
  const now = Date.parse('2026-11-28T00:00:00Z')
  const key = (day, dir = prefix) => dir + `2026-10-${day}T00-00-00-000Z-00000000-0000-0000-0000-000000000000.dump`
  const objects = [
    {Key:key('01'), LastModified:new Date('2026-10-01')},
    {Key:key('02'), LastModified:new Date('2026-10-02')},
    {Key:key('29'), LastModified:new Date('2026-10-29')},
    {Key:key('04', 'media/'), LastModified:new Date('2026-10-04')},
    {Key:prefix + 'unrecognized.dump', LastModified:new Date('2026-10-05')},
  ]
  assert.deepEqual(expiredBackups(objects, prefix, key('02'), now), [key('01')])
})
