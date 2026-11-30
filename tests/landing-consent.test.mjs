import assert from 'node:assert/strict'
import test from 'node:test'
import {parseConsentForm} from '../landing/consent-parse.ts'
import {
  marketingOptInVersion,
  marketingOptInVersionS8,
  marketingOptInWording,
  marketingOptInWordingS8,
  marketingSenderName,
  latestMarketingOptInByEmail,
  normalizeMarketingEmail,
  pickLatestMarketingOptInByEmail,
} from '../landing/marketing-opt-in.ts'
import {safetyWording} from '../landing/site.ts'

function parse(fields) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return parseConsentForm(data)
}

test('consent requires the unchecked safety box, a name and a valid email', () => {
  assert.equal(parse({firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid'}).ok, false)
  assert.equal(parse({safety:'on', firstName:'', lastName:'בדיקה', email:'dana@example.invalid'}).ok, false)
  assert.equal(parse({safety:'on', firstName:'דנה', lastName:'בדיקה', email:'not-an-email'}).ok, false)
  const saved = parse({
    safety:'on', firstName:'  דנה  ', lastName:'בדיקה', email:' Dana@Example.invalid ', phone:'050-0000000',
  })
  assert.deepEqual(saved, {ok:true, value:{
    firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', phone:'+972500000000',
    scholarshipCode:null, marketingOptIn:false,
  }})
})

test('an empty scholarship field is ignored; a valid code is normalized; junk is rejected', () => {
  const empty = parse({
    safety:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', scholarshipCode:'  ',
  })
  assert.equal(empty.ok, true)
  assert.equal(empty.value.scholarshipCode, null)
  const saved = parse({
    safety:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', scholarshipCode:'  full-1 ',
  })
  assert.deepEqual(saved, {ok:true, value:{
    firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', phone:null, scholarshipCode:'FULL-1',
    marketingOptIn:false,
  }})
  const bad = parse({
    safety:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', scholarshipCode:'not a code!',
  })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /קוד המלגה/)
})

test('the shipped safety wording is the approved v1 sentence', () => {
  assert.equal(
    safetyWording,
    'הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.',
  )
})

test('the marketing box is optional, off by default, and does not block a valid submit', () => {
  const missing = parse({safety:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid'})
  assert.equal(missing.ok, true)
  assert.equal(missing.value.marketingOptIn, false)
  const off = parse({
    safety:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', marketing:'',
  })
  assert.equal(off.ok, true)
  assert.equal(off.value.marketingOptIn, false)
  const on = parse({
    safety:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid', marketing:'on',
  })
  assert.equal(on.ok, true)
  assert.equal(on.value.marketingOptIn, true)
  assert.equal(parse({marketing:'on', firstName:'דנה', lastName:'בדיקה', email:'dana@example.invalid'}).ok, false)
})

test('the shipped marketing wording is the approved v1 sentence, with the S8 variant ready', () => {
  assert.equal(marketingOptInVersion, 'v1')
  assert.equal(
    marketingOptInWording,
    'כן, אני רוצה לקבל מיילים על קורסים ומפגשים חדשים של אהרון כהן (כולל דיוור שיווקי). אפשר להסיר בכל רגע.',
  )
  assert.equal(marketingOptInVersionS8, 's8')
  assert.equal(
    marketingOptInWordingS8,
    'כן, אני רוצה לקבל מיילים על הקורס הזה ועל קורסים נוספים ומפגשים חדשים של אהרון כהן (כולל דיוור שיווקי). אפשר להסיר בכל רגע.',
  )
  assert.equal(marketingSenderName, 'המרחב הדיגיטלי')
})

test('latest marketing opt-in is per normalized email across courses, latest by createdAt then id', () => {
  const email = '  Person@Example.INVALID '
  const index = pickLatestMarketingOptInByEmail([
    {email, marketingOptIn: true, createdAt: '2026-11-01T10:00:00.000Z', id: 10},
    {email: 'person@example.invalid', marketingOptIn: false, createdAt: '2026-11-02T10:00:00.000Z', id: 11},
  ])
  assert.deepEqual(index.get(normalizeMarketingEmail(email)), {email: 'person@example.invalid', optedIn: false})
})

test('latest marketing opt-in uses id as tie-break when timestamps are equal', () => {
  const at = '2026-11-01T10:00:00.000Z'
  const index = pickLatestMarketingOptInByEmail([
    {email: 'tie@example.invalid', marketingOptIn: true, createdAt: at, id: 5},
    {email: ' TIE@Example.invalid ', marketingOptIn: false, createdAt: at, id: 6},
  ])
  assert.deepEqual(index.get('tie@example.invalid'), {email: 'TIE@Example.invalid', optedIn: false})
})

test('unsubscribe wins over a ticked latest marketing consent', () => {
  const index = pickLatestMarketingOptInByEmail(
    [{email: 'unsub@example.invalid', marketingOptIn: true, createdAt: '2026-11-03T10:00:00.000Z', id: 7}],
    [' UNSUB@example.invalid '],
  )
  assert.deepEqual(index.get('unsub@example.invalid'), {email: 'unsub@example.invalid', optedIn: false})
})

test('the DB status lookup issues exactly one query and keeps unsubscribe-only entries', async () => {
  const calls = []
  const pool = {
    query: async (sql, params) => {
      calls.push({sql, params})
      return {rows: [{normalized_email: 'only-unsub@example.invalid', address: 'only-unsub@example.invalid', opted_in: false}]}
    },
  }
  const index = await latestMarketingOptInByEmail(pool, ['  Only-Unsub@Example.INVALID  '])
  assert.equal(calls.length, 1)
  assert.match(calls[0].sql, /course_consents/)
  assert.match(calls[0].sql, /emails_unsubscribed_at/)
  assert.match(calls[0].sql, /email_suppressions/)
  assert.deepEqual(calls[0].params, [['only-unsub@example.invalid']])
  assert.deepEqual([...index], [['only-unsub@example.invalid', {email: 'only-unsub@example.invalid', optedIn: false}]])
})
