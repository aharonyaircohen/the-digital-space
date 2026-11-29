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
  assert.equal(UNPAID_CONSENT_NOTICE, 'לפנייה אישית בלבד; לא לשלוח דיוור בלי הסכמה לדיוור')
  assert.deepEqual([...UNPAID_CONSENTS_COLUMNS], ['שם', 'אימייל', 'טלפון', 'מועד הסכמה', 'קורס', 'הסכמה לדיוור'])
})

test('the marketing column uses opted-in address, otherwise לא', () => {
  assert.equal(marketingOptInLabel({email: 'Dana@Example.INVALID', optedIn: true}), 'כן, Dana@Example.INVALID')
  assert.equal(marketingOptInLabel({email: 'dana@example.invalid', optedIn: false}), 'לא')
  assert.equal(marketingOptInLabel(undefined), 'לא')
})

test('the list and the CSV share one helper and one list query plus the marketing helper', async () => {
  const consentRows = [{
    id: 11,
    name: 'נועה בדיקה',
    email: 'S3@Example.INVALID',
    phone: '0500000000',
    created_at: '2026-11-01T10:00:00.000Z',
    course: 'מסע בנשימה',
  }]
  const sql = []
  const pool = {
    async query(text, params) {
      sql.push(String(text))
      if (String(text).includes('unpaid-consents')) {
        assert.equal(params, undefined)
        return {rows: consentRows}
      }
      return {rows: [{
        normalized_email: 's3@example.invalid',
        address: 'S3@Example.INVALID',
        opted_in: true,
      }]}
    },
  }
  const rows = await listUnpaidConsents(pool)
  assert.equal(sql.filter(text => text.includes('unpaid-consents')).length, 1)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].name, 'נועה בדיקה')
  assert.equal(rows[0].email, 'S3@Example.INVALID')
  assert.equal(rows[0].marketingOptIn, 'כן, S3@Example.INVALID')

  const before = sql.length
  const csv = await buildUnpaidConsentsCsv(pool)
  assert.equal(sql.slice(before).filter(text => text.includes('unpaid-consents')).length, 1)
  assert.match(csv, /"שם","אימייל","טלפון","מועד הסכמה","קורס","הסכמה לדיוור"/)
  assert.match(csv, /"נועה בדיקה","S3@Example.INVALID","0500000000","2026-11-01T10:00:00.000Z","מסע בנשימה","כן, S3@Example.INVALID"/)
  assert.equal(csv.includes(UNPAID_CONSENT_NOTICE), false)
})

test('the unpaid-consents endpoints reject anyone who is not an enabled admin', () => {
  assert.throws(() => requireUnpaidConsentsAdmin({user: null}), APIError)
  assert.throws(() => requireUnpaidConsentsAdmin({user: {role: 'learner'}}), /אין הרשאה לפעולה זו/)
  assert.throws(() => requireUnpaidConsentsAdmin({user: {role: 'admin', disabled: true}}), /אין הרשאה לפעולה זו/)
  assert.doesNotThrow(() => requireUnpaidConsentsAdmin({user: {role: 'admin', disabled: false}}))
})
