import { releasedToLearnersSql } from '../collections/lesson-visibility'
import { readLearnerSurvey } from '../surveys/postgres'
import { inTransaction, type Pool } from '../database/transaction'
import { completionEventCandidates, summarizeProgress, transitionProgress, type ProgressAction, type ProgressStatus } from './domain'

type ProgressData = {
  lesson_id: number
  status: ProgressStatus
  first_viewed_at: Date | null
  completed_at: Date | null
  last_viewed_at: Date | null
}
function fromDatabase(row: ProgressData) {
  return {
    lessonId: row.lesson_id, status: row.status,
    firstViewedAt: row.first_viewed_at?.toISOString() ?? null,
    completedAt: row.completed_at?.toISOString() ?? null,
    lastViewedAt: row.last_viewed_at?.toISOString() ?? null,
  }
}

export function readCourseProgress(rows: Awaited<ReturnType<typeof learnerCourseProgress>>, courseId: number) {
  return rows.get(courseId) ?? summarizeProgress([], [])
}

async function scheduledPublishedCourseIds(pool: Pick<Pool, 'query'>, courseIds: number[]) {
  if (!courseIds.length) return new Set<number>()
  const {rows} = await pool.query<{course_id: number}>(`
    SELECT DISTINCT course_id FROM lessons
      WHERE course_id = ANY($1::int[])
        AND state = 'published'
        AND publish_at IS NOT NULL
        AND publish_at > now()
  `, [courseIds])
  return new Set(rows.map(row => row.course_id))
}

export async function learnerCourseProgress(pool: Pool, userId: number, courseIds: number[]) {
  const result = new Map<number, ReturnType<typeof summarizeProgress>>()
  if (!courseIds.length) return result
  const {rows} = await pool.query<ProgressData & {course_id: number; position: number | string}>(`
    SELECT l.course_id, l.id AS lesson_id, l.position, p.status, p.first_viewed_at, p.completed_at, p.last_viewed_at
      FROM enrollments e JOIN courses c ON c.id=e.course_id AND c.state='published'
      JOIN lessons l ON l.course_id=c.id AND ${releasedToLearnersSql}
      LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=ANY($2::int[])`, [userId, courseIds])
  const byCourse = new Map<number, typeof rows>()
  for (const row of rows) {
    const group = byCourse.get(row.course_id) ?? []
    group.push(row)
    byCourse.set(row.course_id, group)
  }
  const deferred = await scheduledPublishedCourseIds(pool, courseIds)
  for (const [courseId, group] of byCourse) {
    const summary = summarizeProgress(group.map(row => ({id: row.lesson_id, position: Number(row.position), published: true})),
      group.filter(row => row.status).map(fromDatabase))
    result.set(courseId, deferred.has(courseId) ? {...summary, complete: false} : summary)
  }
  return result
}

export async function writeProgress(pool: Pool, actor: {id: number; role: string}, courseId: number, lessonId: number, action: ProgressAction) {
  if (actor.role !== 'learner') return null
  return inTransaction(pool, async db => {
    // Serialize one learner's writes across lessons so only one reaches 100%.
    await db.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [actor.id, courseId])
    const active = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [actor.id])
    if (!active.rowCount) return null
    const grant = await db.query(`SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND c.state='published' FOR SHARE OF e,c`, [actor.id, courseId])
    if (!grant.rowCount) return null
    const survey = await readLearnerSurvey(db, actor.id, courseId)
    if (survey?.showBefore) return null
    const {rows: lessonRows} = await db.query<{id: number; position: number | string}>(`
      SELECT l.id, l.position FROM lessons l WHERE l.course_id=$1 AND ${releasedToLearnersSql} ORDER BY l.id FOR SHARE`, [courseId])
    if (!lessonRows.some(lesson => lesson.id === lessonId)) return null

    const lessons = lessonRows.map(lesson => ({id: lesson.id, position: Number(lesson.position), published: true}))
    const {rows} = await db.query<ProgressData>(`SELECT lesson_id, status, first_viewed_at, completed_at, last_viewed_at
      FROM lesson_progress WHERE user_id=$1 AND lesson_id=ANY($2::int[])`, [actor.id, lessons.map(lesson => lesson.id)])
    const progress = rows.map(fromDatabase)
    const previous = progress.find(row => row.lessonId === lessonId)
    const at = new Date().toISOString()
    const next = transitionProgress(previous, action, at)
    const deferred = await scheduledPublishedCourseIds(db, [courseId])
    const beforeRaw = summarizeProgress(lessons, progress)
    const before = deferred.has(courseId) ? {...beforeRaw, complete: false} : beforeRaw
    if (!next || next === previous) return {status: previous?.status ?? 'not_started', summary: before, offerAfterSurvey: false}

    await db.query(`INSERT INTO lesson_progress(user_id,lesson_id,status,first_viewed_at,completed_at,last_viewed_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(user_id,lesson_id) DO UPDATE SET status=excluded.status, first_viewed_at=excluded.first_viewed_at,
        completed_at=excluded.completed_at, last_viewed_at=excluded.last_viewed_at, updated_at=excluded.updated_at`,
    [actor.id, lessonId, next.status, next.firstViewedAt, next.completedAt, next.lastViewedAt, at])
    const summaryRaw = summarizeProgress(lessons, [...progress.filter(row => row.lessonId !== lessonId), {...next, lessonId}])
    const summary = deferred.has(courseId) ? {...summaryRaw, complete: false} : summaryRaw
    const candidates = completionEventCandidates({userId: actor.id, courseId, lessonId},
      previous?.status ?? 'not_started', next.status, before.complete, summary.complete)
    for (const {type, idempotencyKey} of candidates) {
      await db.query(`INSERT INTO domain_events(type,user_id,course_id,idempotency_key,payload,created_at,updated_at)
        VALUES($1,$2,$3,$4,$5,$6,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
      [type, actor.id, courseId, idempotencyKey,
        JSON.stringify({lessonId, completedLessons: summary.completed, totalLessons: summary.total}), at])
    }
    return {status: next.status, summary, offerAfterSurvey: action === 'complete' && !before.complete && summary.complete && !!survey && !survey.afterSubmitted}
  })
}

export type ProgressResult = NonNullable<Awaited<ReturnType<typeof writeProgress>>>
