import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeStudentCsv } from '../students/csv-encoding.ts'
import { normalizePhone } from '../students/phone.ts'
import { inspectSmoove, smooveRows } from '../students/smoove.ts'
import { smooveConsent } from '../students/enroll.ts'

test('recognizes Hebrew and English Smoove headers, not the generic CSV template', () => {
  assert.equal(inspectSmoove('name,email,smooveId\n').smoove, null)
  const en = inspectSmoove('First Name,Last Name,Email,Mobile,Contact ID,Subscription Status,Lists\nA,B,a@example.invalid,,1,active,Alpha;Beta')
  assert.deepEqual(en.smoove.tags, ['Alpha','Beta'])
  assert.equal(en.smoove.preset.id, 4)
  const hebrew = inspectSmoove('שם פרטי,שם משפחה,"כתובת דוא""ל",מזהה איש קשר,תגיות\nנועה,בדיקה,n@example.invalid,42,פיילוט')
  assert.equal(hebrew.smoove.preset.email, 2)
  assert.deepEqual(hebrew.smoove.tags, ['פיילוט'])
})

test('decodes UTF-8 with or without BOM and Windows-1255 synthetic Hebrew', () => {
  const sample = 'שם פרטי,שם משפחה,אימייל,מזהה איש קשר\nנועה,בדיקה,a@example.invalid,101'
  const legacy = Buffer.from([...sample].map(c => {
    const code = c.charCodeAt(0)
    return code >= 0x05d0 && code <= 0x05ea ? code - 0x05d0 + 0xe0 : code
  }))
  for (const [bytes, encoding] of [[Buffer.from(sample),'UTF-8'], [Buffer.from('\ufeff'+sample),'UTF-8'], [legacy,'Windows-1255']]) {
    const decoded = decodeStudentCsv(bytes)
    assert.equal(decoded.text, sample)
    assert.equal(decoded.encoding, encoding)
    assert.ok(inspectSmoove(decoded.text).smoove)
  }
})

test('normalizes Israeli dialing forms while preserving valid international numbers', () => {
  for (const [value,expected] of [
    ['050-123 4567','+972501234567'], ['972 50-123-4567','+972501234567'],
    ['+972-50-1234567','+972501234567'], ['03 123 4567','+97231234567'],
    ['00972 (050).123-4567','+972501234567'], ['+9720501234567','+972501234567'],
    ['9720501234567','+972501234567'], ['\u200f050.123.4567\u200e','+972501234567'],
    ['077-1234567','+972771234567'], ['+441234567890','+441234567890'],
    ['+972123','not-valid'], ['050-abc','not-valid'], ['+01234','not-valid'],
  ]) assert.equal(normalizePhone(value), expected === 'not-valid' ? null : expected, value)
})

test('preserves existing consent except for explicit unsubscribe or blocked status', () => {
  assert.equal(smooveConsent(false,false,true), true)
  assert.equal(smooveConsent(undefined,false,true), true)
  assert.equal(smooveConsent(true,true,true), false)
  assert.equal(smooveConsent(true,false,false), true)
  assert.equal(smooveConsent(undefined,false,false), false)
  const csv = 'First Name,Last Name,Email,Phone,Contact ID,Marketing Consent,Status,Blocked,Tags\n' +
    'Noa,Test,NOA@example.invalid,  invalid raw  ,abc,true,blocked,no,VIP;unmapped\n' +
    'Dana,Test,d@example.invalid,050-1234567,def,no,active,yes,VIP'
  const rows = smooveRows(csv,[{tag:' vip ',slug:'course-slug'}],new Map([['COURSE-SLUG',7]]))
  assert.equal(rows[0].input.name, 'Noa Test')
  assert.equal(rows[0].input.email, 'noa@example.invalid')
  assert.equal(rows[0].input.phone, 'invalid raw')
  assert.match(rows[0].warning, /invalid raw/)
  assert.equal(rows[0].input.smooveOptOut, true)
  assert.equal(rows[0].input.marketingConsent, false)
  assert.equal(rows[0].input.externalIds.smooveId, 'abc')
  assert.deepEqual(rows[0].input.courseIds,[7])
  assert.equal(rows[1].input.phone, '+972501234567')
  assert.equal(rows[1].input.smooveOptOut,true)
})

test('any non-benign opt-out signal revokes consent even in a second flag column', () => {
  const header = 'First Name,Email,Contact ID,Status,Blocked,Unsubscribed,Marketing Consent\n'
  for (const value of ['2026-01-05','free text','unknown','לא מנוי','inactive']) {
    const [row] = smooveRows(header + `Test,a@example.invalid,42,subscribed,false,${value},yes`,[],new Map())
    assert.equal(row.input.smooveOptOut,true,value)
    assert.equal(smooveConsent(row.input.marketingConsent,row.input.smooveOptOut,true),false)
    if (['2026-01-05','free text','unknown'].includes(value)) assert.match(row.warning,/לא מזוהה/)
  }
  for (const value of ['false','0','no','לא','active','subscribed','פעיל','מנוי']) {
    const [row] = smooveRows(header + `Test,a@example.invalid,42,active,,${value},yes`,[],new Map())
    assert.equal(row.input.smooveOptOut,false,value)
  }
})
