import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseScreeningAnswers,
  recordScreeningOutcome,
  screeningCourseSlug,
  screeningRecordCollection,
  verifyScreeningRecord,
} from '../landing/screening.ts'

// Synthetic questions and copy only. Nothing here is real course or legal text.
const version = 'synthetic-v1'
const config = {
  version,
  draft: false,
  intro: 'פתיחה סינתטית לבדיקה בלבד.',
  questions: [
    {id: 'q1', text: 'שאלת בדיקה 1'},
    {id: 'q2', text: 'שאלת בדיקה 2'},
  ],
  stopTitle: 'כותרת עצירה סינתטית',
  stopBody: 'גוף עצירה סינתטי לבדיקה בלבד.',
}

function form(entries) {
  const data = new FormData()
  for (const [name, value] of entries) data.append(name, value)
  return data
}

const validEntries = () => [
  ['version', version],
  ['answer_q1', 'no'],
  ['answer_q2', 'no'],
]

const tokenPayload = (overrides = {}) => ({recordId: 17, version, issuedAt: 1800000000, ...overrides})
const passedRecord = (overrides = {}) => ({
  id: 17,
  outcome: 'passed',
  wordingVersion: version,
  slug: 'masa-banishima',
  ...overrides,
})

test('screening records use the accepted collection and course slug', () => {
  assert.equal(screeningRecordCollection, 'course-screenings')
  assert.equal(screeningCourseSlug, 'masa-banishima')
})

test('screening answers accept one yes/no per question and return only anyYes', () => {
  const allNo = parseScreeningAnswers(form(validEntries()), config)
  assert.deepEqual(allNo, {ok: true, anyYes: false})
  assert.deepEqual(Object.keys(allNo).sort(), ['anyYes', 'ok'])

  const oneYes = parseScreeningAnswers(form([
    ['answer_q2', 'yes'],
    ['version', version],
    ['answer_q1', 'no'],
  ]), config)
  assert.deepEqual(oneYes, {ok: true, anyYes: true})
  assert.deepEqual(Object.keys(oneYes).sort(), ['anyYes', 'ok'])
})

test('screening answers reject missing, duplicate, invalid, unexpected and wrong-version fields', () => {
  const cases = {
    'empty form': [],
    'missing version': [['answer_q1', 'no'], ['answer_q2', 'no']],
    'wrong version': [['version', 'other-version'], ['answer_q1', 'no'], ['answer_q2', 'no']],
    'duplicate version': [...validEntries(), ['version', version]],
    'missing answer': [['version', version], ['answer_q1', 'no']],
    'duplicate answer': [...validEntries(), ['answer_q1', 'yes']],
    'invalid answer': [['version', version], ['answer_q1', 'maybe'], ['answer_q2', 'no']],
    'uppercase answer': [['version', version], ['answer_q1', 'YES'], ['answer_q2', 'no']],
    'unexpected answer': [...validEntries(), ['answer_q3', 'no']],
    'unexpected field': [...validEntries(), ['email', 'synthetic@example.test']],
  }
  for (const [label, entries] of Object.entries(cases)) {
    assert.deepEqual(parseScreeningAnswers(form(entries), config), {ok: false}, label)
  }
})

test('recording an outcome sends exactly the minimal create arguments', async () => {
  for (const [anyYes, outcome, id] of [[false, 'passed', 17], [true, 'stopped', 'synthetic-id']]) {
    const calls = []
    const returned = await recordScreeningOutcome(anyYes, config, async (args) => {
      calls.push(args)
      return {id}
    })
    assert.equal(returned, id)
    assert.deepEqual(calls, [{
      collection: 'course-screenings',
      overrideAccess: true,
      data: {outcome, wordingVersion: version, slug: 'masa-banishima'},
    }])
  }
})

test('verifying a screening record fetches it by id with access overridden and no depth', async () => {
  const calls = []
  const ok = await verifyScreeningRecord(tokenPayload(), async (args) => {
    calls.push(args)
    return passedRecord()
  })
  assert.equal(ok, true)
  assert.deepEqual(calls, [{
    collection: 'course-screenings',
    id: 17,
    overrideAccess: true,
    depth: 0,
  }])
})

test('verification rejects missing, failed, mismatched and errored records', async () => {
  const failures = [
    async () => null,
    async () => undefined,
    async () => passedRecord({outcome: 'stopped'}),
    async () => passedRecord({outcome: undefined}),
    async () => passedRecord({wordingVersion: 'other-version'}),
    async () => passedRecord({slug: 'other-course'}),
    async () => { throw new Error('synthetic database error') },
    async () => Promise.reject(new Error('synthetic database error')),
  ]
  for (const findByID of failures) {
    assert.equal(await verifyScreeningRecord(tokenPayload(), findByID), false)
  }
})

test('verification fails closed on an unusable token payload without querying the database', async () => {
  let calls = 0
  const findByID = async () => {
    calls += 1
    return passedRecord()
  }
  for (const payload of [null, undefined, tokenPayload({recordId: 0}), tokenPayload({recordId: 1.5}), tokenPayload({version: ''})]) {
    assert.equal(await verifyScreeningRecord(payload, findByID), false)
  }
  assert.equal(calls, 0)
})
