import assert from 'node:assert/strict'
import test from 'node:test'

import {
  contentIsVisible,
  courseContent,
  databaseNow,
  learnerViewer,
  lessonContent,
  systemViewer,
  visibilitySql,
  visibilityWhere,
} from '../content/visibility.ts'

// Fixed "now" so the matrix is deterministic.
const AT = new Date('2026-12-08T19:00:00.000Z')
const LEARNER = { kind: 'baseline', userId: 42 }

const publishAtCases = [
  { name: 'null', publishAt: null, released: true },
  { name: 'undefined', publishAt: undefined, released: true },
  { name: 'empty', publishAt: '', released: true },
  { name: 'past', publishAt: '2026-12-08T18:59:59.000Z', released: true },
  { name: 'equal', publishAt: '2026-12-08T19:00:00.000Z', released: true },
  { name: 'future', publishAt: '2026-12-08T19:00:00.001Z', released: false },
  { name: 'invalid', publishAt: 'not-a-date', released: false },
]

// Tiny Where evaluator for the operators this module emits.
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
  throw new Error(`unsupported Where operator: ${Object.keys(op).join(',')}`)
}

test('course state matrix (state-only descriptor)', () => {
  for (const viewer of [systemViewer, LEARNER]) {
    assert.equal(contentIsVisible(courseContent, { state: 'published' }, AT, viewer), true, 'published course')
    assert.equal(contentIsVisible(courseContent, { state: 'draft' }, AT, viewer), false, 'draft course')
    assert.equal(contentIsVisible(courseContent, {}, AT, viewer), false, 'missing state')
    assert.equal(contentIsVisible(courseContent, { state: null }, AT, viewer), false, 'null state')
    assert.equal(contentIsVisible(courseContent, { state: 'published', publishAt: '2099-01-01T00:00:00.000Z' }, AT, viewer), true,
      'course ignores publishAt (state-only descriptor)')
  }
})

test('lesson state/release matrix incl equality and invalid/empty timestamps', () => {
  for (const state of ['draft', 'published']) {
    for (const { name, publishAt, released } of publishAtCases) {
      const expected = state === 'published' && released
      assert.equal(
        contentIsVisible(lessonContent, { state, publishAt }, AT, LEARNER),
        expected,
        `lesson=${state} publishAt=${name}`,
      )
    }
  }

  // Missing/unknown state is never released.
  assert.equal(contentIsVisible(lessonContent, { publishAt: null }, AT, LEARNER), false, 'missing state')
  assert.equal(contentIsVisible(lessonContent, { state: null, publishAt: null }, AT, LEARNER), false, 'null state')

  // Date object boundary.
  assert.equal(contentIsVisible(lessonContent, { state: 'published', publishAt: new Date('2026-12-08T18:59:59.000Z') }, AT, LEARNER), true, 'past Date')
  assert.equal(contentIsVisible(lessonContent, { state: 'published', publishAt: new Date('2026-12-08T19:00:00.000Z') }, AT, LEARNER), true, 'equal Date')
  assert.equal(contentIsVisible(lessonContent, { state: 'published', publishAt: new Date('2026-12-08T19:00:00.001Z') }, AT, LEARNER), false, 'future Date')

  // DB-shaped row (snake_case column) is also accepted.
  assert.equal(contentIsVisible(lessonContent, { state: 'published', publish_at: '2026-12-08T18:59:59.000Z' }, AT, LEARNER), true, 'db-shaped past')
  assert.equal(contentIsVisible(lessonContent, { state: 'published', publish_at: '2026-12-08T19:00:00.001Z' }, AT, LEARNER), false, 'db-shaped future')
})

test('contentIsVisible consumes explicit viewer (baseline same for all in PR1)', () => {
  const row = { state: 'published', publishAt: null }
  const viewers = [systemViewer, LEARNER, { kind: 'baseline' }, { kind: 'baseline', userId: 999 }]
  for (const viewer of viewers) {
    assert.equal(contentIsVisible(lessonContent, row, AT, viewer), true)
  }
})

test('visibilityWhere: lesson shape is preserved exactly and evaluates storable timestamps', () => {
  const where = visibilityWhere(lessonContent, AT, LEARNER)

  assert.deepEqual(where, {
    and: [
      {archivedAt: {exists: false}},
      { state: { equals: 'published' } },
      { or: [
        { publishAt: { exists: false } },
        { publishAt: { less_than_equal: '2026-12-08T19:00:00.000Z' } },
      ] },
    ],
  })

  const storableCases = [
    { name: 'missing', publishAt: undefined, released: true },
    { name: 'null', publishAt: null, released: true },
    { name: 'past', publishAt: '2026-12-08T18:59:59.000Z', released: true },
    { name: 'equal', publishAt: '2026-12-08T19:00:00.000Z', released: true },
    { name: 'future', publishAt: '2026-12-08T19:00:00.001Z', released: false },
  ]

  for (const state of ['draft', 'published']) {
    for (const { name, publishAt, released } of storableCases) {
      const expected = state === 'published' && released
      assert.equal(matchesWhere({ state, publishAt }, where), expected, `Where: lesson=${state} publishAt=${name}`)
    }
  }

  assert.equal(matchesWhere({ publishAt: null }, where), false, 'Where: missing state')
  assert.equal(matchesWhere({ state: 'published', publishAt: new Date('2026-12-08T19:00:00.000Z') }, where), true, 'Where: equal Date')
  assert.equal(matchesWhere({ state: 'published', publishAt: new Date('2026-12-08T19:00:00.001Z') }, where), false, 'Where: future Date')
  // Empty string is not a storable DB timestamp; Where rejects it (exists true but not <=).
  assert.equal(matchesWhere({ state: 'published', publishAt: '' }, where), false, 'Where: empty publishAt not storable')
})

test('visibilityWhere: course shape is state-only', () => {
  const where = visibilityWhere(courseContent, AT, systemViewer)
  assert.deepEqual(where, { state: { equals: 'published' } })
  assert.equal(matchesWhere({ state: 'published' }, where), true)
  assert.equal(matchesWhere({ state: 'draft' }, where), false)
})

test('visibilitySql: released form matches existing strings and clock variants', () => {
  const viewer = systemViewer
  // Exact released lesson now() SQL contract (same string as legacy releasedToLearnersSql).
  assert.equal(
    visibilitySql(lessonContent, { alias: 'l', clock: 'now()', parameters: [] }, viewer),
    "l.archived_at IS NULL AND (l.state = 'published' AND (l.publish_at IS NULL OR l.publish_at <= now()))",
  )
  // clock_timestamp() variant (used by email worker SQL).
  assert.equal(
    visibilitySql(lessonContent, { alias: 'l', clock: 'clock_timestamp()', parameters: [] }, viewer),
    "l.archived_at IS NULL AND (l.state = 'published' AND (l.publish_at IS NULL OR l.publish_at <= clock_timestamp()))",
  )
  // CTE clock.t variant (used by progress snapshot).
  assert.equal(
    visibilitySql(lessonContent, { alias: 'l', clock: { cte: 'clock', column: 't' }, parameters: [] }, viewer),
    "l.archived_at IS NULL AND (l.state = 'published' AND (l.publish_at IS NULL OR l.publish_at <= clock.t))",
  )
  // Default clock is now().
  assert.equal(
    visibilitySql(lessonContent, { alias: 'l', parameters: [] }, viewer),
    visibilitySql(lessonContent, { alias: 'l', clock: 'now()', parameters: [] }, viewer),
  )
})

test('visibilitySql: three forms from one canonical rule', () => {
  const viewer = LEARNER
  const stateOnly = visibilitySql(lessonContent, { alias: 'future', clock: { cte: 'clock', column: 't' }, form: 'published_state', parameters: [] }, viewer)
  const released = visibilitySql(lessonContent, { alias: 'future', clock: { cte: 'clock', column: 't' }, form: 'released', parameters: [] }, viewer)
  const scheduled = visibilitySql(lessonContent, { alias: 'future', clock: { cte: 'clock', column: 't' }, form: 'scheduled', parameters: [] }, viewer)

  assert.equal(stateOnly, "future.archived_at IS NULL AND (future.state = 'published')")
  assert.equal(released, "future.archived_at IS NULL AND (future.state = 'published' AND (future.publish_at IS NULL OR future.publish_at <= clock.t))")
  assert.equal(scheduled, "future.archived_at IS NULL AND (future.state = 'published' AND future.publish_at IS NOT NULL AND future.publish_at > clock.t)")

  // Same canonical state expression is the prefix of every form.
  for (const fragment of [stateOnly, released, scheduled]) {
    assert.ok(fragment.startsWith("future.archived_at IS NULL AND (future.state = 'published'"), `expected "${fragment}" to start with canonical state predicate`)
  }
})

test('visibilitySql: course (state-only descriptor) forms', () => {
  const viewer = systemViewer
  assert.equal(visibilitySql(courseContent, { alias: 'c', parameters: [] }, viewer), "c.state = 'published'")
  assert.equal(visibilitySql(courseContent, { alias: 'c', form: 'published_state', parameters: [] }, viewer), "c.state = 'published'")
  assert.equal(visibilitySql(courseContent, { alias: 'c', form: 'released', parameters: [] }, viewer), "c.state = 'published'")
  // No schedule exists for a state-only descriptor.
  assert.equal(visibilitySql(courseContent, { alias: 'c', form: 'scheduled', parameters: [] }, viewer), 'FALSE')
})

test('visibilitySql: rejects injection in alias/columns/clock', () => {
  const viewer = systemViewer
  const params = []
  const badAliases = ['', 'l; DROP TABLE users', 'l--', '1l', 'l.name', 'l name', 'l\nname']
  for (const alias of badAliases) {
    assert.throws(() => visibilitySql(lessonContent, { alias, parameters: params }, viewer), /Invalid SQL alias/, `alias: ${alias}`)
  }

  // Bad clock.
  assert.throws(() => visibilitySql(lessonContent, { alias: 'l', clock: 'now(); DROP TABLE x', parameters: params }, viewer), /Invalid SQL clock/)
  assert.throws(() => visibilitySql(lessonContent, { alias: 'l', clock: { cte: 'clock;drop', column: 't' }, parameters: params }, viewer), /Invalid SQL clock cte/)
  assert.throws(() => visibilitySql(lessonContent, { alias: 'l', clock: { cte: 'clock', column: 't;drop' }, parameters: params }, viewer), /Invalid SQL clock column/)
  assert.throws(() => visibilitySql(lessonContent, { alias: 'l', clock: { cte: '1clock', column: 't' }, parameters: params }, viewer), /Invalid SQL clock cte/)

  // Bad descriptor columns/identifiers are rejected too.
  const badDescriptor = { ...lessonContent, stateColumn: 'state; DROP TABLE users' }
  assert.throws(() => visibilitySql(badDescriptor, { alias: 'l', parameters: params }, viewer), /Invalid SQL state column/)
  const badPublishAt = { ...lessonContent, publishAtColumn: 'publish_at;--' }
  assert.throws(() => visibilitySql(badPublishAt, { alias: 'l', parameters: params }, viewer), /Invalid SQL publishAt column/)

  // Unknown form rejected.
  assert.throws(() => visibilitySql(lessonContent, { alias: 'l', form: 'nope', parameters: params }, viewer), /Invalid visibility form/)
})

test('visibilitySql: invalid form throws consistently for course and lesson (before kind branching)', () => {
  const viewer = systemViewer
  const params = []
  // Course is state-only: invalid form must throw, not silently return FALSE.
  assert.throws(() => visibilitySql(courseContent, { alias: 'c', form: 'nope', parameters: params }, viewer), /Invalid visibility form/)
  assert.throws(() => visibilitySql(courseContent, { alias: 'c', form: 'releasedx', parameters: params }, viewer), /Invalid visibility form/)
  assert.throws(() => visibilitySql(lessonContent, { alias: 'l', form: 'nope', parameters: params }, viewer), /Invalid visibility form/)
  // Parameters remain untouched even on validation paths that throw after accepting options.
  assert.deepEqual(params, [])
})

test('visibilitySql: shared bind-values array is required, untouched, and output stays static in PR1', () => {
  const viewer = LEARNER
  const parameters = [42, 'keep-me', { nested: true }]

  const lessonSql = visibilitySql(lessonContent, { alias: 'l', clock: 'now()', parameters }, viewer)
  assert.equal(lessonSql, "l.archived_at IS NULL AND (l.state = 'published' AND (l.publish_at IS NULL OR l.publish_at <= now()))")

  const courseSql = visibilitySql(courseContent, { alias: 'c', form: 'released', parameters }, viewer)
  assert.equal(courseSql, "c.state = 'published'")

  // PR1 never appends/mutates the shared bind array (PR2 may append a bound value).
  assert.deepEqual(parameters, [42, 'keep-me', { nested: true }])
  assert.equal(parameters.length, 3)

  // Returned SQL contains only validated identifiers/static literals (no $N placeholders in PR1).
  assert.doesNotMatch(lessonSql, /\$\d+/)
  assert.doesNotMatch(courseSql, /\$\d+/)
})

test('learnerViewer: resolves authoritative capability instead of JWT claims', async () => {
  let calls = 0
  const db = { query: async () => { calls++; return { rows: [] } } }
  const viewer = await learnerViewer(db, 123)
  assert.deepEqual(viewer, { kind: 'learner', userId: 123, previewCourseIds: [] })
  assert.equal(calls, 1)
  // Returned viewer is accepted by decisions.
  assert.equal(contentIsVisible(lessonContent, { state: 'published', publishAt: null }, AT, viewer), true)
})

test('systemViewer is an explicit baseline constant (no user identity)', () => {
  assert.deepEqual(systemViewer, { kind: 'baseline' })
  assert.equal(Object.hasOwn(systemViewer, 'userId'), false)
})

test('databaseNow preserves query-time clock behavior', async () => {
  const fakeNow = new Date('2026-12-08T19:00:00.000Z')
  const calls = []
  const db = {
    async query(text) {
      calls.push(text)
      return { rows: [{ now: fakeNow }] }
    },
  }
  const result = await databaseNow(db)
  assert.deepEqual(calls, ['SELECT now() AS now'])
  assert.equal(result instanceof Date, true)
  assert.equal(result.toISOString(), fakeNow.toISOString())
  // Returns a Date instance (defensive copy like existing implementation).
  assert.notEqual(result, fakeNow)
})

test('third content kind can be added by descriptor only (no switch)', () => {
  const article = {
    kind: 'article',
    excludeArchived: true,
    stateField: 'state',
    stateColumn: 'state',
    publishAtField: 'publishAt',
    publishAtColumn: 'publish_at',
    courseIdField: 'course',
    courseIdColumn: 'course_id',
  }
  const viewer = systemViewer
  assert.equal(contentIsVisible(article, { state: 'published', publishAt: null }, AT, viewer), true)
  assert.equal(contentIsVisible(article, { state: 'published', publishAt: '2099-01-01T00:00:00.000Z' }, AT, viewer), false)
  assert.equal(contentIsVisible(article, { state: 'draft', publishAt: null }, AT, viewer), false)
  assert.deepEqual(visibilityWhere(article, AT, viewer), visibilityWhere(lessonContent, AT, viewer))
  assert.equal(
    visibilitySql(article, { alias: 'a', clock: 'now()', parameters: [] }, viewer),
    "a.archived_at IS NULL AND (a.state = 'published' AND (a.publish_at IS NULL OR a.publish_at <= now()))",
  )
})
