import assert from 'node:assert/strict'
import test from 'node:test'
import {parseConsentForm} from '../landing/consent-parse.ts'
import {
  marketingOptInVersion,
  marketingOptInVersionS8,
  marketingOptInWording,
  marketingOptInWordingS8,
  marketingSenderName,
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
