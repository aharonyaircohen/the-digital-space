import assert from 'node:assert/strict'
import test from 'node:test'
import {
  latestMarketingOptInByEmail,
  pickLatestMarketingOptInByEmail,
} from '../landing/marketing-opt-in.ts'
import {
  createNormalizeEmailAddressFunctionSql, createSuppressionAddressLockSql,
  lockSuppressionAddressSql, normalizeEmailAddress, suppressionLockNamespace, tryLockSuppressionAddressSql,
} from '../emails/normalize-address.ts'
import {activeSuppressionSql, emailPattern, isSuppressionReason, normalizeSuppressionEmail} from '../emails/suppression.ts'

test('suppression emails are normalized and reasons are allowlisted', () => {
  assert.equal(normalizeSuppressionEmail('  S4-User@Example.INVALID  '), 's4-user@example.invalid')
  assert.equal(normalizeSuppressionEmail(''), '')
  assert.equal(emailPattern.test('s4-user@example.invalid'), true)
  assert.equal(emailPattern.test('not-an-email'), false)
  assert.equal(isSuppressionReason('manual'), true)
  assert.equal(isSuppressionReason('complaint'), true)
  assert.equal(isSuppressionReason('other'), false)
  assert.match(activeSuppressionSql('u.email'), /email_suppressions/)
  assert.match(activeSuppressionSql('u.email'), /cleared_at IS NULL/)
})

test('a later tick is cancelled by a global suppression in the pure picker', () => {
  const rows = [
    {email: 'S4-Tick@Example.invalid', marketingOptIn: true, createdAt: '2026-11-30T00:00:00.000Z', id: 2},
    {email: 's4-tick@example.invalid', marketingOptIn: false, createdAt: '2026-11-29T00:00:00.000Z', id: 1},
  ]
  const ticked = pickLatestMarketingOptInByEmail(rows)
  assert.deepEqual(ticked.get('s4-tick@example.invalid'), {email: 'S4-Tick@Example.invalid', optedIn: true})
  const blocked = pickLatestMarketingOptInByEmail(rows, [], ['  S4-TICK@example.invalid  '])
  assert.deepEqual(blocked.get('s4-tick@example.invalid'), {email: 'S4-Tick@Example.invalid', optedIn: false})
  const unsubscribed = pickLatestMarketingOptInByEmail(rows, ['s4-tick@example.invalid'], [])
  assert.equal(unsubscribed.get('s4-tick@example.invalid').optedIn, false)
  const onlySuppressed = pickLatestMarketingOptInByEmail([], [], ['s4-only@example.invalid'])
  assert.deepEqual(onlySuppressed.get('s4-only@example.invalid'), {email: 's4-only@example.invalid', optedIn: false})
})

test('the DB status lookup stays one query and includes suppressions', async () => {
  const calls = []
  const pool = {
    query: async (sql, params) => {
      calls.push({sql, params})
      return {rows: [{normalized_email: 's4-suppressed@example.invalid', address: 's4-suppressed@example.invalid', opted_in: false}]}
    },
  }
  const index = await latestMarketingOptInByEmail(pool, ['  S4-Suppressed@Example.INVALID  '])
  assert.equal(calls.length, 1)
  assert.match(calls[0].sql, /course_consents/)
  assert.match(calls[0].sql, /emails_unsubscribed_at/)
  assert.match(calls[0].sql, /email_suppressions/)
  assert.deepEqual(calls[0].params, [['s4-suppressed@example.invalid']])
  assert.deepEqual([...index], [['s4-suppressed@example.invalid', {email: 's4-suppressed@example.invalid', optedIn: false}]])
})

test('JS email normalization strips ASCII whitespace and ASCII case only', () => {
  const expected = 'user@example.invalid'
  assert.equal(normalizeEmailAddress('  User@Example.INVALID  '), expected)
  assert.equal(normalizeEmailAddress('\tUser@Example.INVALID\n'), expected)
  assert.equal(normalizeEmailAddress('User@Example.INVALID'), expected)
  assert.equal(normalizeSuppressionEmail('\tS4-User@Example.INVALID\n'), 's4-user@example.invalid')
  // Unicode whitespace is not trimmed; JS trim() would have removed these.
  assert.equal(normalizeEmailAddress('\u2003User@Example.INVALID\u2003'), '\u2003user@example.invalid\u2003')
  assert.equal(normalizeEmailAddress('\u00A0User@Example.INVALID\u00A0'), '\u00A0user@example.invalid\u00A0')
  // Non-ASCII letters stay unchanged so JS and SQL cannot diverge on Unicode case.
  assert.equal(normalizeEmailAddress('İÉß@Example.INVALID'), 'İÉß@example.invalid')
})

test('suppression SQL helpers share one namespace and install the lock trigger', () => {
  const namespace = String(suppressionLockNamespace)
  assert.equal(namespace, '2026113012')
  assert.match(createNormalizeEmailAddressFunctionSql, /CREATE OR REPLACE FUNCTION normalize_email_address/)
  assert.match(createNormalizeEmailAddressFunctionSql, /translate\(regexp_replace/)
  assert.match(createSuppressionAddressLockSql, /CREATE OR REPLACE FUNCTION lock_email_suppression_address/)
  assert.match(createSuppressionAddressLockSql, /BEFORE INSERT OR UPDATE ON "email_suppressions"/)
  assert.match(createSuppressionAddressLockSql, new RegExp(`pg_advisory_xact_lock\\(${namespace}::int`))
  assert.match(lockSuppressionAddressSql, new RegExp(`pg_advisory_xact_lock\\(${namespace}::int`))
  assert.match(tryLockSuppressionAddressSql, new RegExp(`pg_try_advisory_xact_lock\\(${namespace}::int`))
  assert.match(tryLockSuppressionAddressSql, /AS locked/)
})
