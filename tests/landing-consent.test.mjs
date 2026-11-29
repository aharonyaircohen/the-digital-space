import assert from 'node:assert/strict'
import test from 'node:test'
import {parseConsentForm} from '../landing/consent-parse.ts'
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
  }})
})

test('the shipped safety wording is the approved v1 sentence', () => {
  assert.equal(
    safetyWording,
    'הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.',
  )
})
