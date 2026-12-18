import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contentIsVisible,
  lessonContent,
  systemViewer,
  visibilitySql,
  visibilityWhere,
} from '../content/visibility.ts'

/**
 * Characterization of the lesson visibility rules (migrated to central content/visibility.ts).
 *
 * Scope / gates this small piece intentionally does NOT duplicate:
 * - Course/enrollment/attachment gates are already covered by existing DB-proof
 *   tests that PASS on unchanged develop with local disposable Postgres:
 *   tests/progress-db.ts, tests/surveys-db.ts, tests/google-learner-db.ts,
 *   tests/integrations-db.ts, tests/emails-db.ts, tests/lesson-publish-at-db.ts,
 *   tests/playback-position-db.ts.
 * - This file pins only the pure lesson-release predicate and the real Payload
 *   Where shape emitted for collection access. It uses no DB, no network, no app imports.
 *
 * Migration note: expectations remain the same; this file now calls the central
 * descriptor/predicate/Where/SQL API with an explicit systemViewer.
 */

// Test-local wrappers delegate to the actual central API (no policy reimplementation).
const lessonIsReleased = (state, publishAt, at) =>
  contentIsVisible(lessonContent, { state, publishAt }, at, systemViewer)
const learnerReleasedWhere = (at) => visibilityWhere(lessonContent, at, systemViewer)

// Fixed "now" so the truth table is deterministic and independent of host clock.
const AT = new Date('2026-12-08T19:00:00.000Z')

// Tiny Where evaluator over plain fixture docs. Supports only the operators that
// the current visibility rules emit (equals/exists/less_than_equal/and/or).
function matchesWhere(doc, where) {
  if ('and' in where) return where.and.every((clause) => matchesWhere(doc, clause))
  if ('or' in where) return where.or.some((clause) => matchesWhere(doc, clause))

  const entries = Object.entries(where)
  assert.equal(entries.length, 1, 'expected a single field clause')
  const [field, op] = entries[0]
  const value = doc[field]

  if ('equals' in op) return value === op.equals
  if ('exists' in op) {
    const exists = value !== undefined && value !== null
    return op.exists ? exists : !exists
  }
  if ('less_than_equal' in op) {
    if (value === undefined || value === null || value === '') return false
    const left = value instanceof Date ? value.getTime() : Date.parse(String(value))
    const right = op.less_than_equal instanceof Date
      ? op.less_than_equal.getTime()
      : Date.parse(String(op.less_than_equal))
    return Number.isFinite(left) && Number.isFinite(right) && left <= right
  }

  throw new Error(`unsupported Where operator in test evaluator: ${Object.keys(op).join(',')}`)
}

const publishAtCases = [
  { name: 'null', publishAt: null, releasedAtNow: true },
  { name: 'past', publishAt: '2026-12-08T18:59:59.000Z', releasedAtNow: true },
  { name: 'equal', publishAt: '2026-12-08T19:00:00.000Z', releasedAtNow: true },
  { name: 'future', publishAt: '2026-12-08T19:00:00.001Z', releasedAtNow: false },
  { name: 'empty', publishAt: '', releasedAtNow: true },
  { name: 'invalid', publishAt: 'not-a-date', releasedAtNow: false },
]

test('lessonIsReleased: pure predicate truth table (lesson state x publishAt)', () => {
  for (const lessonState of ['draft', 'published']) {
    for (const { name, publishAt, releasedAtNow } of publishAtCases) {
      const expected = lessonState === 'published' && releasedAtNow
      assert.equal(
        lessonIsReleased(lessonState, publishAt, AT),
        expected,
        `lesson=${lessonState} publishAt=${name}`,
      )
    }
  }

  // Missing/unknown state is never released.
  assert.equal(lessonIsReleased(undefined, null, AT), false, 'missing state')
  assert.equal(lessonIsReleased(null, null, AT), false, 'null state')

  // Undefined publishAt behaves like "no schedule" (field missing).
  assert.equal(lessonIsReleased('published', undefined, AT), true, 'published + undefined publishAt')
  assert.equal(lessonIsReleased('draft', undefined, AT), false, 'draft + undefined publishAt')

  // Date object boundary (same instants as string cases).
  assert.equal(lessonIsReleased('published', new Date('2026-12-08T18:59:59.000Z'), AT), true, 'published + past Date')
  assert.equal(lessonIsReleased('published', new Date('2026-12-08T19:00:00.000Z'), AT), true, 'published + equal Date')
  assert.equal(lessonIsReleased('published', new Date('2026-12-08T19:00:00.001Z'), AT), false, 'published + future Date')
})

test('learnerReleasedWhere: emitted Where shape and storable timestamp states', () => {
  const lessonWhere = learnerReleasedWhere(AT)

  // Pin the emitted Where shape (the contract collection access relies on).
  assert.deepEqual(lessonWhere, {
    and: [
      {archivedAt: {exists: false}},
      { state: { equals: 'published' } },
      { or: [
        { publishAt: { exists: false } },
        { publishAt: { less_than_equal: '2026-12-08T19:00:00.000Z' } },
      ] },
    ],
  })

  // Storable DB timestamp representations only (missing/null/past/equal/future).
  // Empty/invalid strings are not storable DB timestamps, so they are not
  // compared as in-memory-vs-Where equivalence (see empty-string contract below).
  const storableCases = [
    { name: 'missing', publishAt: undefined, releasedByWhere: true },
    { name: 'null', publishAt: null, releasedByWhere: true },
    { name: 'past', publishAt: '2026-12-08T18:59:59.000Z', releasedByWhere: true },
    { name: 'equal', publishAt: '2026-12-08T19:00:00.000Z', releasedByWhere: true },
    { name: 'future', publishAt: '2026-12-08T19:00:00.001Z', releasedByWhere: false },
  ]

  for (const lessonState of ['draft', 'published']) {
    for (const { name, publishAt, releasedByWhere } of storableCases) {
      const expected = lessonState === 'published' && releasedByWhere
      assert.equal(
        matchesWhere({ state: lessonState, publishAt }, lessonWhere),
        expected,
        `Where: lesson=${lessonState} publishAt=${name}`,
      )
    }
  }

  // Missing lesson state is never released by the Where.
  assert.equal(matchesWhere({ publishAt: null }, lessonWhere), false, 'Where: missing state')
  assert.equal(matchesWhere({ state: null, publishAt: null }, lessonWhere), false, 'Where: null state')

  // Date object boundary: the Where evaluator compares Date values like ISO strings.
  assert.equal(
    matchesWhere({ state: 'published', publishAt: new Date('2026-12-08T19:00:00.000Z') }, lessonWhere),
    true,
    'Where: equal boundary as Date object',
  )
  assert.equal(
    matchesWhere({ state: 'published', publishAt: new Date('2026-12-08T19:00:00.001Z') }, lessonWhere),
    false,
    'Where: future boundary as Date object',
  )

  // Empty string: not a storable DB timestamp. The emitted Where does not match it
  // (exists is true for '', and less_than_equal rejects ''). The in-memory predicate
  // contract for '' is characterized separately in the predicate truth-table test.
  assert.equal(
    matchesWhere({ state: 'published', publishAt: '' }, lessonWhere),
    false,
    'Where: empty publishAt is not a stored DB timestamp',
  )
  assert.equal(
    matchesWhere({ state: 'draft', publishAt: '' }, lessonWhere),
    false,
    'Where: draft + empty publishAt',
  )
})

// Focused SQL contract test: the central builder emits the same now() string the old
// releasedToLearnersSql constant exported (expectation fixed; API migrated to central builder).
test('visibilitySql released lesson contract (central builder, now() clock)', () => {
  assert.equal(
    visibilitySql(lessonContent, { alias: 'l', clock: 'now()', parameters: [] }, systemViewer),
    `l.archived_at IS NULL AND (l.state = 'published' AND (l.publish_at IS NULL OR l.publish_at <= now()))`,
  )
})
