import type { Payload } from 'payload'
import { stripGoogleAdminCookies } from '../auth/google-admin-config'
import { readProgress, type Completion } from '../collections/learner-progress'
import { youtubeVideoId } from '../collections/youtube-url'

import type { PoolClient as Client } from 'pg'
type Input = {courseId: unknown; lessonId: unknown; command: unknown}
type Row = {id: number; position: number | null; youtube_url: string | null; revision: string}
const isId = (id: unknown): id is number =>
  typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= 2147483647

export function requireProgressQaDatabase() {
  if (process.env.NODE_ENV === 'production' || process.env.RENDER || process.env.PAYLOAD_RENDER_STAGING ||
      process.env.PROGRESS_NATIVE_LOCAL_PROOF !== '1') throw new Error('Native progress fixture disabled')
  const url = new URL(process.env.DATABASE_URL ?? 'invalid:')
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== '127.0.0.1' ||
      !url.port || url.search || url.hash || !/^\/course_progress_qa_[a-z0-9_]+$/.test(url.pathname)) {
    throw new Error('Native progress requires a disposable loopback database')
  }
  return url.pathname.slice(1)
}

async function actorFor(payload: Payload, client: Client, headers: Headers, db: string) {
  const current = await client.query<{name:string;host:string}>(
    'SELECT current_database() AS name, host(inet_server_addr()) AS host',
  )
  if (current.rows[0]?.name !== db || current.rows[0]?.host !== '127.0.0.1') {
    throw new Error('Native progress connection did not match the disposable database')
  }
  const {user} = await payload.auth({headers:stripGoogleAdminCookies(new Headers(headers))})
  return user?.role === 'learner' && isId(user.id) ? user.id : null
}

async function scope(client: Client, userId: number, courseId: number, lock = false) {
  const grant = await client.query<{id:number;format:string}>(`
    SELECT e.id,c.format FROM public.enrollments e JOIN public.courses c ON c.id=e.course_id
    WHERE e.user_id=$1 AND c.id=$2 AND c.state='published' LIMIT 2 ${lock ? 'FOR SHARE OF e,c' : ''}`, [userId,courseId])
  if (grant.rows.length !== 1) return null
  const {id, format} = grant.rows[0]
  const lessons = await client.query<Row>(`
    SELECT id,position,youtube_url,updated_at::text AS revision
    FROM public.lessons WHERE course_id=$1 ORDER BY position NULLS LAST,id`, [courseId])
  return {
    enrollment: {id,userId,courseId,active:true as const},
    lessons: lessons.rows.filter(lesson => format !== 'video' || youtubeVideoId(lesson.youtube_url))
      .map(lesson => ({id:lesson.id,courseId,position:lesson.position ?? 100,available:true as const,revision:lesson.revision})),
  }
}

/** Synthetic only: returns the current learner's progress as of one consistent SQL snapshot. */
export async function readNativeProgressSnapshot(payload: Payload, headers: Headers, courseId: unknown) {
  const db = requireProgressQaDatabase()
  if (!isId(courseId)) return null
  const client = await payload.db.pool.connect()
  try {
    const actor = await actorFor(payload,client,headers,db)
    if (actor === null) return null
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    try {
      const context = await scope(client,actor,courseId)
      const result = context ? await client.query<Completion>(`
        SELECT enrollment_id AS "enrollmentId", user_id AS "userId",
          course_id AS "courseId", lesson_id AS "lessonId" FROM learner_progress_qa.completion
        WHERE enrollment_id=$1 AND user_id=$2 AND course_id=$3`, [context.enrollment.id,actor,courseId]) : null
      await client.query('COMMIT')
      if (!context || !result) return null
      const progress = readProgress(context.enrollment,context.lessons,result.rows)
      return progress ? { enrollmentId: context.enrollment.id, progress } : null
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  } finally { client.release() }
}

export async function readNativeProgress(payload: Payload, headers: Headers, courseId: unknown) {
  return (await readNativeProgressSnapshot(payload,headers,courseId))?.progress ?? null
}

/** The database rechecks the server resolved grant and lesson version atomically before writing. */
export async function changeNativeProgress(payload: Payload, headers: Headers, input: Input, renderedEnrollmentId?: number) {
  const db = requireProgressQaDatabase()
  const {courseId, lessonId, command} = input
  if (!isId(courseId) || !isId(lessonId) || (command !== 'mark' && command !== 'unmark')) return 'unavailable'
  const client = await payload.db.pool.connect()
  try {
    const actor = await actorFor(payload,client,headers,db)
    if (actor === null) return 'unavailable'
    await client.query('BEGIN')
    try {
    const context = await scope(client,actor,courseId,true)
    const lesson = context?.lessons.find(item => item.id === lessonId)
    if (!context || !lesson || (renderedEnrollmentId !== undefined && renderedEnrollmentId !== context.enrollment.id)) { await client.query('ROLLBACK'); return 'unavailable' }
    const result = await client.query<{outcome:string}>(
      'SELECT learner_progress_qa.apply($1::int,$2::int,$3::int,$4::int,$5::timestamptz,$6::bool) AS outcome',
      [actor, context.enrollment.id, courseId, lessonId, lesson.revision, command === 'mark'],
    )
    const outcome = result.rows[0]?.outcome
    if (outcome !== 'marked' && outcome !== 'unmarked' && outcome !== 'unavailable') {
      throw new Error('Unexpected native progress fixture response')
    }
    await client.query('COMMIT')
    return outcome
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    }
  } finally { client.release() }
}
