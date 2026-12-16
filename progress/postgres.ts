import { readLearnerSurvey } from '../surveys/postgres'
import { youtubeVideoId } from '../collections/youtube-url'
import { inTransaction, type Pool } from '../database/transaction'
import { contentIsVisible, courseContent, learnerViewer, lessonContent, systemViewer, visibilitySql } from '../content/visibility'
import {
  completionEventCandidates, normalizeDurationSeconds, normalizePositionSeconds, summarizeProgress, transitionProgress,
  type ProgressAction, type ProgressStatus,
} from './domain'
import { CAPTURE_CLOCK_SKEW_MS, normalizeCapturedAt } from './playback'

type ProgressData = {
  lesson_id: number
  status: ProgressStatus
  first_viewed_at: Date | null
  completed_at: Date | null
  last_viewed_at: Date | null
  last_position_seconds?: number | null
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

type SnapshotRow = ProgressData & {
  course_id: number
  lesson_id: number
  position: number | string
  scheduled_published: boolean
  last_position_captured_at?: Date | null
}

/**
 * Released lessons and courses with a still-scheduled published lesson come
 * from one statement and one clock, so a lesson crossing publishAt between two
 * statements cannot disappear from both sets. `lock` keeps the write path's
 * FOR SHARE without changing the snapshot shape.
 */
export async function releasedLessonProgressSnapshot(db: Pick<Pool, 'query'>, userId: number, courseIds: number[], lock = false) {
  if (!courseIds.length) return {lessons: [] as SnapshotRow[], scheduledCourseIds: new Set<number>()}
  const parameters = [userId, courseIds]
  const viewer = await learnerViewer(db, userId)
  const coursePublished = visibilitySql(courseContent, { alias: 'c', form: 'released', parameters }, viewer)
  const lessonReleased = visibilitySql(lessonContent, { alias: 'l', form: 'released', clock: { cte: 'clock', column: 't' }, parameters }, viewer)
  const futureScheduled = visibilitySql(lessonContent, { alias: 'future', form: 'scheduled', clock: { cte: 'clock', column: 't' }, parameters }, viewer)
  const {rows} = await db.query<SnapshotRow>(`
    WITH clock AS (SELECT now() AS t)
    SELECT l.course_id, l.id AS lesson_id, l.position,
      EXISTS (
        SELECT 1 FROM lessons future
          WHERE future.course_id=l.course_id AND ${futureScheduled}
      ) AS scheduled_published,
      p.status, p.first_viewed_at, p.completed_at, p.last_viewed_at, p.last_position_seconds,
      p.last_position_captured_at
      FROM clock
      JOIN enrollments e ON e.user_id=$1 AND e.revoked_at IS NULL AND e.course_id=ANY($2::int[])
      JOIN courses c ON c.id=e.course_id AND ${coursePublished}
      JOIN lessons l ON l.course_id=c.id AND ${lessonReleased}
      LEFT JOIN lesson_progress p ON p.lesson_id=l.id AND p.user_id=e.user_id
      ORDER BY l.course_id, l.id
      ${lock ? 'FOR SHARE OF l' : ''}
  `, parameters)
  const scheduledCourseIds = new Set<number>()
  for (const row of rows) {
    if (row.scheduled_published) scheduledCourseIds.add(row.course_id)
  }
  return {lessons: rows, scheduledCourseIds}
}

/** Saved positions keyed by lesson id, for the video course page only. */
export function lessonPlaybackSeconds(rows: readonly Pick<SnapshotRow, 'lesson_id' | 'last_position_seconds'>[]) {
  const positions = new Map<number, number>()
  for (const row of rows) {
    const seconds = normalizePositionSeconds(row.last_position_seconds)
    if (seconds !== null) positions.set(row.lesson_id, seconds)
  }
  return positions
}

export async function learnerCourseProgress(pool: Pool, userId: number, courseIds: number[]) {
  const result = new Map<number, ReturnType<typeof summarizeProgress>>()
  if (!courseIds.length) return result
  const {lessons, scheduledCourseIds} = await releasedLessonProgressSnapshot(pool, userId, courseIds)
  const byCourse = new Map<number, typeof lessons>()
  for (const row of lessons) {
    const group = byCourse.get(row.course_id) ?? []
    group.push(row)
    byCourse.set(row.course_id, group)
  }
  for (const [courseId, group] of byCourse) {
    const summary = summarizeProgress(group.map(row => ({id: row.lesson_id, position: Number(row.position), published: true})),
      group.filter(row => row.status).map(fromDatabase))
    result.set(courseId, scheduledCourseIds.has(courseId) ? {...summary, complete: false} : summary)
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
    const viewer = await learnerViewer(db, actor.id)
    const grantParameters = [actor.id, courseId]
    const grant = await db.query<{state: string}>(`SELECT c.state FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND ${visibilitySql(courseContent, { alias: 'c', form: 'released', parameters: grantParameters }, viewer)} FOR SHARE OF e,c`, grantParameters)
    if (!grant.rowCount) return null
    const survey = await readLearnerSurvey(db, actor.id, courseId)
    if (survey?.showBefore) return null
    const {lessons: lessonRows, scheduledCourseIds: deferred} = await releasedLessonProgressSnapshot(db, actor.id, [courseId], true)
    if (!lessonRows.some(lesson => lesson.lesson_id === lessonId)) return null

    const lessons = lessonRows.map(lesson => ({id: lesson.lesson_id, position: Number(lesson.position), published: true}))
    const progress = lessonRows.filter(row => row.status).map(fromDatabase)
    const previous = progress.find(row => row.lessonId === lessonId)
    const at = new Date().toISOString()
    const next = transitionProgress(previous, action, at)
    const beforeRaw = summarizeProgress(lessons, progress)
    const before = deferred.has(courseId) ? {...beforeRaw, complete: false} : beforeRaw
    if (!next || next === previous) return {status: previous?.status ?? 'not_started', summary: before, offerAfterSurvey: false}

    // The column list deliberately omits both playback columns so view,
    // complete and undo keep the learner's saved position and capture time.
    await db.query(`INSERT INTO lesson_progress(user_id,lesson_id,status,first_viewed_at,completed_at,last_viewed_at,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(user_id,lesson_id) DO UPDATE SET status=excluded.status, first_viewed_at=excluded.first_viewed_at,
        completed_at=excluded.completed_at, last_viewed_at=excluded.last_viewed_at, updated_at=excluded.updated_at`,
    [actor.id, lessonId, next.status, next.firstViewedAt, next.completedAt, next.lastViewedAt, at])
    const summaryRaw = summarizeProgress(lessons, [...progress.filter(row => row.lessonId !== lessonId), {...next, lessonId}])
    const summary = deferred.has(courseId) ? {...summaryRaw, complete: false} : summaryRaw
    // Preview progress is personal bookkeeping; it must never drive system deliveries.
    const candidates = contentIsVisible(courseContent, grant.rows[0], new Date(), systemViewer) ? completionEventCandidates({userId: actor.id, courseId, lessonId},
      previous?.status ?? 'not_started', next.status, before.complete, summary.complete) : []
    const insertedTypes = new Set<string>()
    for (const {type, idempotencyKey} of candidates) {
      const inserted = await db.query<{type: string}>(`
        INSERT INTO domain_events(type,user_id,course_id,idempotency_key,payload,created_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING type`,
      [type, actor.id, courseId, idempotencyKey,
        JSON.stringify({lessonId, completedLessons: summary.completed, totalLessons: summary.total}), at])
      if (inserted.rowCount) insertedTypes.add(inserted.rows[0].type)
    }
    // Offer the closing survey only when the course just completed and the closing
    // survey is currently available to show; undo/redo replay the same key and must not offer it again.
    return {status: next.status, summary,
      offerAfterSurvey: insertedTypes.has('course_completed') && !!survey && survey.showAfter && !survey.showBefore}
  })
}

/**
 * Saves a video position without touching completion. It repeats every access
 * check from writeProgress and returns null for the endpoint's 403 path.
 */
export async function writePlaybackPosition(
  pool: Pool, actor: {id: number; role: string}, courseId: number, lessonId: number, positionSeconds: number,
  capturedAt: unknown,
) {
  const seconds = normalizePositionSeconds(positionSeconds)
  const captured = normalizeCapturedAt(capturedAt)
  if (seconds === null || captured === null || actor.role !== 'learner') return null
  return inTransaction(pool, async db => {
    const active = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [actor.id])
    if (!active.rowCount) return null
    const viewer = await learnerViewer(db, actor.id)
    const grantParameters = [actor.id, courseId]
    const grant = await db.query<{state: string}>(`SELECT c.state FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND ${visibilitySql(courseContent, { alias: 'c', form: 'released', parameters: grantParameters }, viewer)} FOR SHARE OF e,c`, grantParameters)
    if (!grant.rowCount) return null
    const survey = await readLearnerSurvey(db, actor.id, courseId)
    if (survey?.showBefore) return null
    // Lock only the requested released video lesson, using the player's URL
    // parser so a position cannot be saved for content the player cannot play.
    const targetParameters = [lessonId, courseId]
    const target = await db.query<{youtube_url: string | null}>(`
      SELECT l.youtube_url FROM lessons l
        JOIN courses c ON c.id=l.course_id
        WHERE l.id=$1 AND l.course_id=$2 AND ${visibilitySql(courseContent, { alias: 'c', form: 'released', parameters: targetParameters }, viewer)} AND c.format='video' AND ${visibilitySql(lessonContent, { alias: 'l', form: 'released', parameters: targetParameters }, viewer)}
        FOR SHARE OF l`, targetParameters)
    if (!target.rowCount || youtubeVideoId(target.rows[0].youtube_url) === null) return null

    const serverNow = Date.now()
    const at = new Date(serverNow).toISOString()
    const storedPosition = async () => {
      const stored = await db.query<{last_position_seconds: number | null, last_position_captured_at: Date | null}>(
        'SELECT last_position_seconds, last_position_captured_at FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2',
        [actor.id, lessonId])
      return {
        lastPositionSeconds: stored.rows[0]?.last_position_seconds ?? null,
        persistedCapturedAt: stored.rows[0]?.last_position_captured_at?.toISOString() ?? null,
        serverNow
      }
    }
    if (Date.parse(captured) > serverNow + CAPTURE_CLOCK_SKEW_MS) return storedPosition()

    // A new row is an in-progress view. An existing row keeps its status and
    // completedAt; only the position and view timestamps move. Capture time,
    // not arrival order, decides whether a write is newer, so backward seeks
    // still apply while stale in-flight saves are ignored.
    const applied = await db.query<{last_position_seconds: number | null, last_position_captured_at: Date | null}>(`
      INSERT INTO lesson_progress(user_id,lesson_id,status,first_viewed_at,completed_at,last_viewed_at,last_position_seconds,last_position_captured_at,updated_at)
        VALUES($1,$2,'in_progress',$3,NULL,$3,$4,$5,$3)
        ON CONFLICT(user_id,lesson_id) DO UPDATE SET last_position_seconds=excluded.last_position_seconds,
          last_position_captured_at=excluded.last_position_captured_at,
          last_viewed_at=excluded.last_viewed_at, updated_at=excluded.updated_at
        WHERE lesson_progress.last_position_captured_at IS NULL
          OR excluded.last_position_captured_at > lesson_progress.last_position_captured_at
        RETURNING last_position_seconds, last_position_captured_at`, [actor.id, lessonId, at, seconds, captured])
    if (applied.rowCount) {
      const row = applied.rows[0]
      return {
        lastPositionSeconds: row.last_position_seconds,
        persistedCapturedAt: row.last_position_captured_at?.toISOString() ?? null,
        serverNow
      }
    }
    return storedPosition()
  })
}

/**
 * Cache the duration reported by the existing IFrame player. There is no API
 * key or scraped HTML: only an enrolled learner's player can fill the column,
 * and the value is written once when empty or corrected when it changed.
 */
export async function writeLessonDuration(
  pool: Pool, actor: {id: number; role: string}, courseId: number, lessonId: number, durationSeconds: number,
) {
  const duration = normalizeDurationSeconds(durationSeconds)
  if (duration === null || actor.role !== 'learner') return null
  return inTransaction(pool, async db => {
    const active = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [actor.id])
    if (!active.rowCount) return null
    const viewer = await learnerViewer(db, actor.id)
    const grantParameters = [actor.id, courseId]
    const grant = await db.query<{state: string}>(`SELECT c.state FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND ${visibilitySql(courseContent, { alias: 'c', form: 'released', parameters: grantParameters }, viewer)} FOR SHARE OF e,c`, grantParameters)
    if (!grant.rowCount) return null
    const survey = await readLearnerSurvey(db, actor.id, courseId)
    if (survey?.showBefore) return null
    // Lock the target lesson only: taking FOR SHARE of every released lesson
    // made two concurrent duration writes in one course deadlock. The lesson
    // must still be released right now — published course, published lesson,
    // publishAt not in the future — which is the snapshot's own condition.
    const targetParameters = [lessonId, courseId]
    const target = await db.query<{id: number}>(`
      SELECT l.id FROM lessons l
        JOIN courses c ON c.id=l.course_id
        WHERE l.id=$1 AND l.course_id=$2 AND ${visibilitySql(courseContent, { alias: 'c', form: 'released', parameters: targetParameters }, viewer)} AND ${visibilitySql(lessonContent, { alias: 'l', form: 'released', parameters: targetParameters }, viewer)}
        FOR UPDATE OF l`, targetParameters)
    if (!target.rowCount) return null

    const updated = await db.query<{duration_seconds: number | null}>(`
      UPDATE lessons SET duration_seconds=$1, updated_at=now()
        WHERE id=$2 AND (duration_seconds IS NULL OR duration_seconds <> $1)
        RETURNING duration_seconds`, [duration, lessonId])
    if (updated.rowCount) return {durationSeconds: updated.rows[0].duration_seconds}
    const stored = await db.query<{duration_seconds: number | null}>(
      'SELECT duration_seconds FROM lessons WHERE id=$1', [lessonId])
    return {durationSeconds: stored.rows[0]?.duration_seconds ?? null}
  })
}

export type ProgressResult = NonNullable<Awaited<ReturnType<typeof writeProgress>>>
