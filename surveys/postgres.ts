import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { APIError, type PayloadRequest } from 'payload'
import { inTransaction, type Pool } from '../database/transaction'
import {
  afterSurveyOpen, defaultQuestions, readAnswers, submissionStatus, surveyEvent, surveyGates, surveyLearner,
  type Question, type ReportRow, type Stage,
} from './domain'

type Survey = {survey_enabled: boolean; survey_required: boolean; survey_after_opens_at: Date | null; questions: Question[] | null; locked: boolean}
const configuration = `
  SELECT c.survey_enabled, c.survey_required, c.survey_after_opens_at,
    COALESCE(first.questions, c.survey_questions) AS questions, first.questions IS NOT NULL AS locked
  FROM courses c LEFT JOIN LATERAL (
    SELECT questions FROM survey_responses WHERE course_id=c.id AND answers IS NOT NULL ORDER BY id LIMIT 1
  ) first ON true WHERE c.id=$1`

function version(questions: Question[]) {
  return createHash('sha256').update(JSON.stringify(questions.map(q =>
    q.kind === 'scale' ? [q.kind, q.label, q.low, q.high] : [q.kind, q.label]))).digest('hex')
}

type Reader = Pick<Pool, 'query'>

async function learnerState(db: Reader, userId: number, courseId: number, now: Date = new Date()) {
  const {rows: [row]} = await db.query<Survey & {before_resolved: boolean; after_submitted: boolean; completed: boolean}>(`
    SELECT s.*,
      EXISTS(SELECT 1 FROM survey_responses WHERE user_id=$2 AND course_id=$1 AND stage='before') AS before_resolved,
      EXISTS(SELECT 1 FROM survey_responses WHERE user_id=$2 AND course_id=$1 AND stage='after') AS after_submitted,
      EXISTS(SELECT 1 FROM domain_events WHERE idempotency_key=$3) AS completed
    FROM (${configuration}) s`, [courseId, userId, `course_completed:${userId}:${courseId}`])
  if (!row || (!row.survey_enabled && !row.locked)) return null
  const questions = row.questions ?? defaultQuestions
  return {questions, version: version(questions), beforeResolved: row.before_resolved, afterSubmitted: row.after_submitted,
    ...surveyGates(row.survey_required ?? true, row.before_resolved, afterSurveyOpen(row.completed, row.survey_after_opens_at, now), row.after_submitted)}
}

// Serialize with progress for the same learner and with first submissions across the course.
export async function submitSurvey(pool: Pool, actor: {id: number; role: string; disabled?: boolean | null},
  courseId: number, stage: Stage, input: {skip: boolean; answers: unknown; version: unknown}) {
  if (!surveyLearner(actor)) return 'forbidden'
  return inTransaction(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [actor.id, courseId])
    const active = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [actor.id])
    if (!active.rowCount) return 'forbidden'
    const grant = await db.query(`SELECT 1 FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND c.state='published' FOR SHARE OF e FOR NO KEY UPDATE OF c`, [actor.id, courseId])
    if (!grant.rowCount) return 'forbidden'
    const survey = await learnerState(db, actor.id, courseId)
    if (!survey) return 'forbidden'
    const status = submissionStatus(survey, stage, input.skip)
    if (status === 'replay') return 'ok'
    if (status === 'forbidden') return 'forbidden'
    if (!input.skip && survey.version !== input.version) return 'stale'
    const answers = input.skip ? null : readAnswers(survey.questions, input.answers)
    if (!input.skip && answers === null) return 'invalid'

    const inserted = await db.query(`INSERT INTO survey_responses(user_id,course_id,stage,questions,answers)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,course_id,stage) DO NOTHING`,
    [actor.id, courseId, stage, JSON.stringify(survey.questions), answers && JSON.stringify(answers)])
    if (inserted.rowCount && answers) {
      const {type, key} = surveyEvent(stage, actor.id, courseId)
      await db.query(`INSERT INTO domain_events(type,user_id,course_id,idempotency_key,payload)
        VALUES ($1,$2,$3,$4,'{}'::jsonb) ON CONFLICT (idempotency_key) DO NOTHING`, [type, actor.id, courseId, key])
    }
    return 'ok'
  })
}

export async function readableLessonCourses(db: Reader, userId: number) {
  const {rows} = await db.query<{id: number}>(`
    SELECT c.id FROM enrollments e JOIN courses c ON c.id=e.course_id
    WHERE e.revoked_at IS NULL AND e.user_id=$1 AND c.state='published' AND (
      EXISTS (SELECT 1 FROM survey_responses r WHERE r.user_id=$1 AND r.course_id=c.id AND r.stage='before')
      OR (c.survey_enabled IS NOT TRUE AND NOT EXISTS (
        SELECT 1 FROM survey_responses r WHERE r.course_id=c.id AND r.answers IS NOT NULL
      ))
    )`, [userId])
  return rows.map(row => row.id)
}

export const readLearnerSurvey = learnerState

export async function lockSurveyEdits(req: PayloadRequest, original: {id: number}, data: Record<string, unknown>) {
  if (!('surveyQuestions' in data) && data.surveyEnabled !== false) return
  const {rows: [row]} = await req.payload.db.pool.query<Survey>(configuration, [original.id])
  if (row?.locked && (data.surveyEnabled === false ||
      ('surveyQuestions' in data && !isDeepStrictEqual(data.surveyQuestions, row.questions)))) {
    throw new APIError('לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.', 400, null, true)
  }
}

export async function readSurveyReport(pool: Pool, courseId: number) {
  return inTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const {rows: [survey]} = await db.query<Survey>(configuration, [courseId])
    if (!survey) return null
    const {rows} = await db.query<ReportRow>(`
      SELECT u.name, u.email, b.answers AS before, a.answers AS after
      FROM users u
      LEFT JOIN survey_responses b ON b.user_id=u.id AND b.course_id=$1 AND b.stage='before'
      LEFT JOIN survey_responses a ON a.user_id=u.id AND a.course_id=$1 AND a.stage='after'
      WHERE u.role='learner' AND (
        b.answers IS NOT NULL OR a.answers IS NOT NULL OR EXISTS (
          SELECT 1 FROM enrollments e WHERE e.revoked_at IS NULL AND e.course_id=$1 AND e.user_id=u.id
        )
      ) ORDER BY u.name, u.email, u.id`, [courseId])
    return {questions: survey.questions ?? defaultQuestions, locked: survey.locked, rows}
  })
}
