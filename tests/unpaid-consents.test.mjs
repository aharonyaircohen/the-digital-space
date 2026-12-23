import assert from 'node:assert/strict'
import test from 'node:test'
import {APIError} from 'payload'
import {
  UNPAID_CONSENTS_COLUMNS,
  UNPAID_CONSENT_NOTICE,
  buildUnpaidConsentsCsv,
  listUnpaidConsents,
  marketingOptInLabel,
} from '../landing/unpaid-consents.ts'
import {requireUnpaidConsentsAdmin} from '../landing/unpaid-consents-endpoints.ts'

test('the unpaid-consents notice and columns are the approved admin labels', () => {
  assert.equal(UNPAID_CONSENT_NOTICE, 'For personal follow-up only. Do not send marketing email without marketing consent.')
  assert.deepEqual([...UNPAID_CONSENTS_COLUMNS], ['Name', 'Email', 'Phone', 'Consent date', 'Course', 'Marketing consent'])
})

test('the marketing column uses opted-in address, otherwise No', () => {
  assert.equal(marketingOptInLabel({email: 'Dana@Example.INVALID', optedIn: true}), 'Yes, Dana@Example.INVALID')
  assert.equal(marketingOptInLabel({email: 'dana@example.invalid', optedIn: false}), 'No')
  assert.equal(marketingOptInLabel(undefined), 'No')
})

test('the list and the CSV share one helper that issues exactly one query', async () => {
  const consentRows = [{
    id: 11,
    name: 'נועה בדיקה',
    email: 'S3@Example.INVALID',
    phone: '0500000000',
    created_at: '2026-11-01T10:00:00.000Z',
    course: 'מסע בנשימה',
    normalized_email: 's3@example.invalid',
    address: 'S3@Example.INVALID',
    opted_in: true,
  }]
  const sql = []
  const pool = {
    async query(text, params) {
      sql.push({text: String(text), params})
      assert.equal(params, undefined)
      return {rows: consentRows}
    },
  }
  const rows = await listUnpaidConsents(pool)
  assert.equal(sql.length, 1)
  assert.match(sql[0].text, /unpaid-consents/)
  assert.match(sql[0].text, /marketing_status/)
  assert.match(sql[0].text, /emails_unsubscribed_at/)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'נועה בדיקה')
  assert.equal(rows[0].email, 'S3@Example.INVALID')
  assert.equal(rows[0].marketingOptIn, 'Yes, S3@Example.INVALID')

  const before = sql.length
  const csv = await buildUnpaidConsentsCsv(pool)
  assert.equal(sql.length - before, 1)
  assert.match(csv, /"Name","Email","Phone","Consent date","Course","Marketing consent"/)
  assert.match(csv, /"נועה בדיקה","S3@Example.INVALID","0500000000","2026-11-01T10:00:00.000Z","מסע בנשימה","Yes, S3@Example.INVALID"/)
  assert.equal(csv.includes(UNPAID_CONSENT_NOTICE), false)
})

test('the unpaid-consents endpoints reject anyone who is not an enabled admin', () => {
  assert.throws(() => requireUnpaidConsentsAdmin({user: null}), APIError)
  assert.throws(() => requireUnpaidConsentsAdmin({user: {role: 'learner'}}), /You do not have permission to perform this action/)
  assert.throws(() => requireUnpaidConsentsAdmin({user: {role: 'admin', disabled: true}}), /You do not have permission to perform this action/)
  assert.doesNotThrow(() => requireUnpaidConsentsAdmin({user: {role: 'admin', disabled: false}}))
})
