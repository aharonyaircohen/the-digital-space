// Thin PostgreSQL adapter. It receives an already-created pg client so no
// connection string ever appears in this module or in an error message.
import {EXCLUDED_COURSE_IDS, N1Error, fail} from './errors.mjs'
import {
  LESSON_SCHEDULED_COLUMNS, MASA_SLUG, buildPlan, canonicalJson, verifySavedPlan,
} from './planner.mjs'
import {normalizeTimestamp} from './time.mjs'

const COURSE_COLUMNS = 'id, slug, survey_enabled, survey_closing_enabled, survey_required, survey_after_opens_at'
const EMAIL_COLUMNS = 'id, key, trigger, status, send_at, send_until, not_before, requires_lesson_id'
const LESSON_BASE_COLUMNS = ['id', 'course_id', 'state', 'position', 'publish_at']
const UPDATE_ALLOWLIST = Object.freeze({
  courses: ['survey_after_opens_at', 'survey_required'],
  course_emails: ['send_at', 'send_until', 'not_before', 'requires_lesson_id'],
  lessons: [...LESSON_SCHEDULED_COLUMNS],
})

async function query(client, text, params) {
  try {
    return await client.query(text, params)
  } catch {
    fail('DB_QUERY_FAILED')
  }
}

function normalizeCourse(row) {
  return {
    id: Number(row.id),
    slug: String(row.slug),
    survey_enabled: row.survey_enabled ?? null,
    survey_closing_enabled: row.survey_closing_enabled ?? null,
    survey_required: row.survey_required ?? null,
    survey_after_opens_at: normalizeTimestamp(row.survey_after_opens_at),
  }
}

function normalizeEmail(row) {
  return {
    id: Number(row.id),
    key: String(row.key),
    trigger: String(row.trigger),
    status: String(row.status),
    send_at: normalizeTimestamp(row.send_at),
    send_until: normalizeTimestamp(row.send_until),
    not_before: normalizeTimestamp(row.not_before),
    requires_lesson_id: row.requires_lesson_id === null || row.requires_lesson_id === undefined ? null : Number(row.requires_lesson_id),
  }
}

function normalizeLesson(row, columns) {
  const lesson = {id: Number(row.id), course_id: Number(row.course_id), state: String(row.state), position: Number(row.position)}
  for (const column of columns) lesson[column] = normalizeTimestamp(row[column])
  return lesson
}

export async function readCourse(client, slug = MASA_SLUG, {lock = false} = {}) {
  const rows = (await query(client,
    `SELECT ${COURSE_COLUMNS} FROM courses WHERE slug=$1 AND id NOT IN ($2,$3) ORDER BY id${lock ? ' FOR UPDATE' : ''}`,
    [slug, ...EXCLUDED_COURSE_IDS])).rows ?? []
  if (rows.length > 1) fail('COURSE_AMBIGUOUS')
  if (rows.length === 0) {
    const existing = (await query(client, 'SELECT id FROM courses WHERE slug=$1 ORDER BY id', [slug])).rows ?? []
    if (existing.some(row => EXCLUDED_COURSE_IDS.includes(Number(row.id)))) fail('COURSE_EXCLUDED')
    fail('COURSE_NOT_FOUND')
  }
  return normalizeCourse(rows[0])
}

export async function readEmails(client, courseId, {lock = false} = {}) {
  const rows = (await query(client,
    `SELECT ${EMAIL_COLUMNS} FROM course_emails WHERE course_id=$1 ORDER BY key, id${lock ? ' FOR UPDATE' : ''}`,
    [courseId])).rows ?? []
  return rows.map(normalizeEmail)
}

async function discoverLessonColumns(client) {
  const rows = (await query(client,
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema='public' AND table_name='lessons' AND data_type LIKE 'timestamp%'
     ORDER BY column_name`)).rows ?? []
  const discovered = rows.map(row => String(row.column_name)).filter(name => LESSON_SCHEDULED_COLUMNS.includes(name))
  return [...new Set(['publish_at', ...discovered])]
}

export async function readLessons(client, courseId, {lock = false} = {}) {
  const columns = await discoverLessonColumns(client)
  const extras = columns.filter(column => !LESSON_BASE_COLUMNS.includes(column))
  const select = [...LESSON_BASE_COLUMNS, ...extras].join(', ')
  const rows = (await query(client,
    `SELECT ${select} FROM lessons WHERE course_id=$1 ORDER BY position, id${lock ? ' FOR UPDATE' : ''}`,
    [courseId])).rows ?? []
  return rows.map(row => normalizeLesson(row, columns))
}

export async function readSnapshot(client, {lock = false} = {}) {
  const course = await readCourse(client, MASA_SLUG, {lock})
  const emails = await readEmails(client, course.id, {lock})
  const lessons = await readLessons(client, course.id, {lock})
  return {course, emails, lessons}
}

function compareRows(saved, current, keyOf, label) {
  const savedMap = new Map(saved.map(row => [keyOf(row), row]))
  const currentMap = new Map(current.map(row => [keyOf(row), row]))
  if ([...savedMap.keys()].some(key => !currentMap.has(key))) fail('SNAPSHOT_MISSING_ROWS')
  if ([...currentMap.keys()].some(key => !savedMap.has(key))) fail('SNAPSHOT_EXTRA_ROWS')
  for (const [key, row] of savedMap) {
    if (canonicalJson(row) !== canonicalJson(currentMap.get(key))) fail('STALE_VALUES')
  }
  if (saved.length !== current.length) fail('SNAPSHOT_MISMATCH')
  return label
}

function assertSnapshotMatches(plan, current) {
  if (canonicalJson(plan.snapshot.course) !== canonicalJson(current.course)) fail('STALE_VALUES')
  compareRows(plan.snapshot.emails, current.emails, row => `${row.id}:${row.key}`, 'course_emails')
  compareRows(plan.snapshot.lessons, current.lessons, row => `${row.id}`, 'lessons')
}

function assertStepTargets(plan, current) {
  const currentById = {
    courses: new Map([[current.course.id, current.course]]),
    course_emails: new Map(current.emails.map(row => [row.id, row])),
    lessons: new Map(current.lessons.map(row => [row.id, row])),
  }
  for (const step of plan.steps) {
    const allowed = UPDATE_ALLOWLIST[step.table]
    if (!allowed || !allowed.includes(step.column)) fail('UPDATE_OUT_OF_SCOPE')
    const row = currentById[step.table]?.get(Number(step.id))
    if (!row) fail('SNAPSHOT_MISSING_ROWS')
    const currentValue = row[step.column] ?? null
    if (canonicalJson(currentValue) !== canonicalJson(step.old)) fail('STALE_VALUES')
  }
}

function updateGroups(steps) {
  const groups = new Map()
  for (const step of steps) {
    if (!UPDATE_ALLOWLIST[step.table]?.includes(step.column)) fail('UPDATE_OUT_OF_SCOPE')
    const key = `${step.table}:${step.id}`
    if (!groups.has(key)) groups.set(key, {table: step.table, id: Number(step.id), values: new Map()})
    groups.get(key).values.set(step.column, step.new)
  }
  return [...groups.values()].sort((a, b) => `${a.table}:${a.id}`.localeCompare(`${b.table}:${b.id}`))
}

async function runUpdates(client, plan, courseId) {
  const groups = updateGroups(plan.steps)
  for (const group of groups) {
    const columns = UPDATE_ALLOWLIST[group.table].filter(column => group.values.has(column))
    const values = columns.map(column => group.values.get(column))
    const assignments = columns.map((column, index) => `${column}=$${index + 1}`).join(', ')
    if (group.table === 'courses') {
      if (group.id !== courseId) fail('WRONG_COURSE')
      const result = await query(client, `UPDATE courses SET ${assignments} WHERE id=$${columns.length + 1}`, [...values, group.id])
      if (result.rowCount !== 1) fail('STALE_VALUES')
    } else if (group.table === 'course_emails') {
      const result = await query(client, `UPDATE course_emails SET ${assignments} WHERE id=$${columns.length + 1} AND course_id=$${columns.length + 2}`, [...values, group.id, courseId])
      if (result.rowCount !== 1) fail('STALE_VALUES')
    } else if (group.table === 'lessons') {
      const result = await query(client, `UPDATE lessons SET ${assignments} WHERE id=$${columns.length + 1} AND course_id=$${columns.length + 2}`, [...values, group.id, courseId])
      if (result.rowCount !== 1) fail('STALE_VALUES')
    } else {
      fail('UPDATE_OUT_OF_SCOPE')
    }
  }
  return groups.length
}

export async function dbDryRun({client, input, options}) {
  let began = false
  let rolledBack = false
  let failure = null
  let plan = null
  try {
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
      began = true
    } catch {
      fail('DB_BEGIN_FAILED')
    }
    const readOnly = (await query(client, 'SHOW transaction_read_only')).rows?.[0]
    if (String(readOnly?.transaction_read_only ?? '').toLowerCase() !== 'on') fail('DB_NOT_READ_ONLY')
    const snapshot = await readSnapshot(client)
    plan = buildPlan({input, options, snapshot})
  } catch (error) {
    failure = error
  } finally {
    if (began) {
      try {
        await client.query('ROLLBACK')
        rolledBack = true
      } catch {
        failure = new N1Error('DB_ROLLBACK_FAILED')
        rolledBack = false
      }
    }
  }
  if (failure) throw failure
  return {plan, doneLine: rolledBack ? 'N1-DRYRUN-DONE readOnly=true rolledBack=true' : null}
}

export async function dbApply({client, plan, confirm, allowApply, now = new Date()}) {
  if (allowApply !== 'yes') fail('APPLY_NOT_ALLOWED')
  const rebuilt = verifySavedPlan(plan, {confirm, now})
  if (EXCLUDED_COURSE_IDS.includes(Number(rebuilt.snapshot.course.id))) fail('COURSE_EXCLUDED')
  let began = false
  let updated = 0
  let noOp = false
  let failure = null
  try {
    try {
      await client.query('BEGIN')
      began = true
    } catch {
      fail('DB_BEGIN_FAILED')
    }
    const courseRows = (await query(client,
      `SELECT ${COURSE_COLUMNS} FROM courses WHERE id=$1 FOR UPDATE`, [Number(rebuilt.snapshot.course.id)])).rows ?? []
    if (courseRows.length !== 1) fail('COURSE_NOT_FOUND')
    const course = normalizeCourse(courseRows[0])
    if (EXCLUDED_COURSE_IDS.includes(course.id)) fail('COURSE_EXCLUDED')
    if (course.id !== Number(rebuilt.snapshot.course.id) || course.slug !== MASA_SLUG) fail('WRONG_COURSE')
    const current = {
      course,
      emails: await readEmails(client, course.id, {lock: true}),
      lessons: await readLessons(client, course.id, {lock: true}),
    }
    assertSnapshotMatches(rebuilt, current)
    assertStepTargets(rebuilt, current)
    updated = await runUpdates(client, rebuilt, course.id)
    noOp = updated === 0
    try {
      await client.query('COMMIT')
    } catch {
      fail('DB_COMMIT_FAILED')
    }
  } catch (error) {
    failure = error
  }
  if (failure) {
    if (began) {
      try {
        await client.query('ROLLBACK')
      } catch {
        throw new N1Error('DB_ROLLBACK_FAILED')
      }
    }
    throw failure
  }
  return {hash: rebuilt.hash, updated, noOp}
}
