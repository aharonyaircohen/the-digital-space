import type { Payload } from 'payload'
import { stripGoogleAdminCookies } from '../auth/google-admin-config'

export function requireSurveyQaDatabase() {
  if (process.env.NODE_ENV === 'production' || process.env.RENDER || process.env.PAYLOAD_RENDER_STAGING ||
      process.env.SURVEY_NATIVE_LOCAL_PROOF !== '1') throw new Error('Native survey fixture disabled')
  const configured = new URL(process.env.DATABASE_URL ?? 'invalid:')
  if (!['postgres:', 'postgresql:'].includes(configured.protocol) || configured.hostname !== '127.0.0.1' ||
      !configured.port || configured.search || configured.hash || !/^\/course_survey_qa_[a-z0-9_]+$/.test(configured.pathname)) {
    throw new Error('Native survey requires a disposable loopback database')
  }
  return configured.pathname.slice(1)
}

/** Synthetic local-only adapter, not registered in Payload or exposed by a route. */
export async function submitNativeSurvey(payload: Payload, headers: Headers, input: {assignmentId: unknown; score: unknown}) {
  const db = requireSurveyQaDatabase()
  const { assignmentId, score } = input
  if (typeof assignmentId !== 'number' || !Number.isInteger(assignmentId) || assignmentId < 1 || assignmentId > 2_147_483_647 ||
      typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) return 'invalid'

  const client = await payload.db.pool.connect()
  try {
    const identity = await client.query<{name:string; host:string}>(
      'SELECT current_database() AS name, host(inet_server_addr()) AS host',
    )
    if (identity.rows[0]?.name !== db || identity.rows[0]?.host !== '127.0.0.1') {
      throw new Error('Native survey connection did not match the disposable database')
    }
    const { user } = await payload.auth({ headers: stripGoogleAdminCookies(new Headers(headers)) })
    if (user?.role !== 'learner' || typeof user.id !== 'number') return 'unavailable'
    const result = await client.query<{outcome:string}>(
      'SELECT survey_pilot_qa.submit($1::int, $2::int, $3::int) AS outcome', [assignmentId, user.id, score],
    )
    const outcome = result.rows[0]?.outcome
    if (outcome === 'inserted' || outcome === 'duplicate' || outcome === 'unavailable' || outcome === 'invalid') return outcome
    throw new Error('Unexpected native survey fixture response')
  } finally {
    client.release()
  }
}

export function surveyNativePilotEnabled() {
  try { requireSurveyQaDatabase(); return true } catch { return false }
}

export type SurveyCard = { id: number; label: string; question: string; submitted: boolean }
export async function readNativeSurveyCards(payload: Payload, headers: Headers, courseId: number): Promise<SurveyCard[]> {
  const db = requireSurveyQaDatabase()
  if (!Number.isInteger(courseId) || courseId < 1 || courseId > 2_147_483_647) return []
  const client = await payload.db.pool.connect()
  try {
    const identity = await client.query<{name:string; host:string}>('SELECT current_database() AS name, host(inet_server_addr()) AS host')
    if (identity.rows[0]?.name !== db || identity.rows[0]?.host !== '127.0.0.1') throw new Error('Unexpected disposable survey database')
    const { user } = await payload.auth({ headers: stripGoogleAdminCookies(new Headers(headers)) })
    if (user?.role !== 'learner' || typeof user.id !== 'number') return []
    const rows = await client.query<{id:number; question:string; phase:'before'|'after'; submitted:boolean}>(`
      SELECT a.id, b.question, a.phase, EXISTS (
        SELECT 1 FROM survey_pilot_qa.answer x WHERE x.assignment_id=a.id AND x.enrollment_id=e.id
      ) AS submitted
      FROM survey_pilot_qa.assignment a
      JOIN survey_pilot_qa.basis b ON b.id=a.basis_id
      JOIN public.courses c ON c.id=b.course_id AND c.state='published'
      JOIN public.enrollments e ON e.course_id=c.id AND e.id=ANY(b.eligible_enrollment_ids)
      WHERE a.is_open AND c.id=$1 AND e.user_id=$2
      ORDER BY b.version,a.phase DESC`, [courseId,user.id])
    return rows.rows.map(({id,question,phase,submitted})=>({ id, question, label: phase === 'before' ? 'לפני הקורס' : 'אחרי הקורס', submitted }))
  } finally { client.release() }
}

/** Internal aggregate only. Existing Payload admin role is checked server-side; there is no new admin route. */
export const SYNTHETIC_SURVEY_REPORT_FIXTURE = { course: 'Synthetic survey course', question: 'Synthetic scale', cohort: 1, version: 1 } as const

export function surveyNativeAdminReportEnabled() {
  return process.env.SURVEY_NATIVE_ADMIN_PROOF === '1' && surveyNativePilotEnabled()
}

export async function readNativeSurveyAggregate(payload: Payload, headers: Headers) {
  const db = requireSurveyQaDatabase()
  if (!surveyNativeAdminReportEnabled()) return null
  const client = await payload.db.pool.connect()
  try {
    const identity = await client.query<{name:string; host:string}>('SELECT current_database() AS name, host(inet_server_addr()) AS host')
    if (identity.rows[0]?.name !== db || identity.rows[0]?.host !== '127.0.0.1') throw new Error('Unexpected disposable survey database')
    const { user } = await payload.auth({ headers })
    if (user?.role !== 'admin') return null
    const {course, question, cohort, version} = SYNTHETIC_SURVEY_REPORT_FIXTURE
    const result = await client.query<{
      eligible:number;before_count:number;after_count:number;paired_count:number;
      before_average:number|null;after_average:number|null;paired_before:number|null;paired_after:number|null
    }>(`
      WITH selection AS (
        SELECT b.id,b.eligible_enrollment_ids FROM survey_pilot_qa.basis b
        JOIN public.courses c ON c.id=b.course_id
        WHERE c.title=$1 AND c.state='published' AND b.question=$2 AND b.cohort_id=$3 AND b.version=$4
        LIMIT 2
      ), answers AS (
        SELECT x.enrollment_id, a.phase, x.score FROM survey_pilot_qa.answer x
        JOIN survey_pilot_qa.assignment a ON x.assignment_id=a.id
        JOIN selection s ON s.id=a.basis_id AND x.enrollment_id=ANY(s.eligible_enrollment_ids)
      ), pairs AS (
        SELECT p.score AS before_score, q.score AS after_score FROM answers p JOIN answers q
        ON p.enrollment_id=q.enrollment_id AND p.phase='before' AND q.phase='after'
      )
      SELECT cardinality(b.eligible_enrollment_ids) AS eligible,
        (SELECT count(*)::int FROM answers WHERE phase='before') AS before_count,
        (SELECT avg(score)::float8 FROM answers WHERE phase='before') AS before_average,
        (SELECT count(*)::int FROM answers WHERE phase='after') AS after_count,
        (SELECT avg(score)::float8 FROM answers WHERE phase='after') AS after_average,
        (SELECT count(*)::int FROM pairs) AS paired_count,
        (SELECT avg(before_score)::float8 FROM pairs) AS paired_before,
        (SELECT avg(after_score)::float8 FROM pairs) AS paired_after
      FROM selection b WHERE (SELECT count(*) FROM selection)=1`, [course,question,cohort,version])
    return result.rows[0] ?? null
  } finally { client.release() }
}
