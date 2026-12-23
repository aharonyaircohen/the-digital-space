import assert from 'node:assert/strict'
import test from 'node:test'
import { contentIsVisible, lessonContent, systemViewer, visibilityWhere } from '../content/visibility.ts'
import { formatLessonPublishAt } from '../app/(payload)/admin/_components/lesson-publish-at-format.ts'

const at = new Date('2026-12-08T19:00:00.000Z')

// Test-local wrappers delegate to the actual central API (no policy reimplementation).
const lessonIsReleased = (state, publishAt, now) =>
  contentIsVisible(lessonContent, { state, publishAt }, now, systemViewer)
const learnerReleasedWhere = (now) => visibilityWhere(lessonContent, now, systemViewer)

test('a published lesson with no publishAt is already released', () => {
  assert.equal(lessonIsReleased('published', null, at), true)
  assert.equal(lessonIsReleased('published', undefined, at), true)
  assert.equal(lessonIsReleased('published', '', at), true)
})

test('a published lesson is hidden before publishAt and visible at or after it', () => {
  assert.equal(lessonIsReleased('published', '2026-12-08T19:00:00.001Z', at), false)
  assert.equal(lessonIsReleased('published', new Date('2026-12-08T18:59:59.000Z'), at), true)
  assert.equal(lessonIsReleased('published', '2026-12-08T19:00:00.000Z', at), true)
  assert.equal(lessonIsReleased('published', '2026-12-08T20:00:00.000Z', at), false)
})

test('drafts stay hidden even when publishAt is in the past', () => {
  assert.equal(lessonIsReleased('draft', '2026-12-01T00:00:00.000Z', at), false)
  assert.equal(lessonIsReleased('draft', null, at), false)
  assert.equal(lessonIsReleased('published', 'not-a-date', at), false)
})

test('learner access predicate uses the supplied database clock', () => {
  assert.deepEqual(learnerReleasedWhere(at), {
    and: [
      {archivedAt: {exists: false}},
      { state: { equals: 'published' } },
      { or: [
        { publishAt: { exists: false } },
        { publishAt: { less_than_equal: '2026-12-08T19:00:00.000Z' } },
      ] },
    ],
  })
})

test('admin publishAt badge formats in Asia/Jerusalem regardless of host TZ', () => {
  const instant = '2026-12-08T19:00:00.000Z'
  const expected = 'Available on 08/12/2026, 21:00 (Israel time)'
  const realTZ = process.env.TZ
  try {
    process.env.TZ = 'UTC'
    assert.equal(formatLessonPublishAt(instant), expected)
    process.env.TZ = 'America/New_York'
    assert.equal(formatLessonPublishAt(new Date(instant)), expected)
  } finally {
    if (realTZ === undefined) delete process.env.TZ
    else process.env.TZ = realTZ
  }
  assert.match(formatLessonPublishAt(instant), /Israel time/)
})
