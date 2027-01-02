import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { journeyCopy, journeySeedCopy, seedJourney } from '../site/journey.ts'

const approvedExpected = 'המפגשים מתקיימים בשידור חי אונליין, וההקלטה של כל מפגש עולה לקורס בבוקר שאחריו.'
const stalePrefix = 'המפגשים מתקיימים בשידור חי אונליין'
const staleSuffix = '. עדיין לא נקבע אם יהיו הקלטות.'
const staleLiveAnswer = `${stalePrefix}${staleSuffix}`

const readRepoFile = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8')

const approvedJsonRaw = readRepoFile('content/journey-copy.json')
const legacyRaw = readRepoFile('landing/legacy/masa-banishima.tsx.txt')

test('content/journey-copy.json holds the exact approved tasks150 FAQ sentence', () => {
  const approved = JSON.parse(approvedJsonRaw)
  assert.equal(approved.faqLiveAnswer, approvedExpected)
  assert.ok(approvedJsonRaw.includes(approvedExpected))
  assert.ok(!approvedJsonRaw.includes(staleLiveAnswer))
})

test('legacy archival masa-banishima copy no longer contains the stale recording sentence', () => {
  assert.ok(legacyRaw.includes(approvedExpected))
  assert.ok(!legacyRaw.includes(staleLiveAnswer))
})

test('journeyCopy overrides only faqLiveAnswer for stale complete CMS data, including serialized input', () => {
  const baseline = journeyCopy(journeySeedCopy)
  const unrelatedKey = Object.keys(journeySeedCopy).find((key) => key !== 'faqLiveAnswer')
  assert.ok(unrelatedKey, 'journeySeedCopy must expose another copy field')

  const customEnglish = 'Recordings are posted to the course the following morning.'
  assert.notEqual(baseline[unrelatedKey], customEnglish)
  const stale = { ...journeySeedCopy, [unrelatedKey]: customEnglish, faqLiveAnswer: staleLiveAnswer }
  const before = structuredClone(stale)
  const rendered = journeyCopy(stale)

  assert.equal(rendered.faqLiveAnswer, approvedExpected)
  assert.equal(rendered[unrelatedKey], customEnglish)
  assert.deepEqual(stale, before)

  const serializedStale = JSON.stringify(stale)
  assert.ok(serializedStale.includes(staleLiveAnswer))
  assert.ok(serializedStale.includes(customEnglish))
  const fromSerialized = journeyCopy(serializedStale)
  assert.equal(fromSerialized.faqLiveAnswer, approvedExpected)
  assert.equal(fromSerialized[unrelatedKey], customEnglish)
  assert.ok(!JSON.stringify(fromSerialized).includes(staleLiveAnswer))
})

test('journeyCopy still rejects invalid CMS values', () => {
  assert.throws(() => journeyCopy(null))
  assert.throws(() => journeyCopy({}))
  const incomplete = { ...journeySeedCopy }
  delete incomplete.faqLiveAnswer
  assert.throws(() => journeyCopy(incomplete))
})

test('seedJourney never creates or updates when a site-journeys row already exists', async () => {
  let createCalls = 0
  let updateCalls = 0
  const existingDoc = { id: 'existing-site-journeys', copy: journeySeedCopy }
  const payload = {
    find: async () => ({ docs: [existingDoc], totalDocs: 1 }),
    create: async () => {
      createCalls += 1
      throw new Error('seedJourney must not create an existing row')
    },
    update: async () => {
      updateCalls += 1
      throw new Error('seedJourney must not update an existing row')
    },
  }

  await seedJourney(payload)

  assert.equal(createCalls, 0)
  assert.equal(updateCalls, 0)
})
