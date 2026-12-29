import {requireSurveyWritesOpen, surveyStagingAllowed} from '../staging/survey-operations.mjs'
import { insertLegacyResponse, surveyFence } from './phase2.mjs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { APIError, type PayloadRequest } from 'payload'
import { inTransaction, type Pool } from '../database/transaction'
import { courseContent, learnerViewer, systemViewer, visibilitySql } from '../content/visibility'
import { buildLearnerSurveyComparison, type SurveyComparison } from './comparison'
import {
  defaultQuestions, readAnswers, resolveEnvelope, submissionStatus, surveyEvent, surveyLearner,
  type Answer, type Envelope, type Question, type ReportRow, type Stage,
} from './domain'
import {alignSnapshotAnswers} from './report-snapshot.ts'
import { surveyReportEligiblePredicate } from './report-sql.ts'

type Survey = {
  survey_enabled: boolean; survey_closing_enabled: boolean; survey_required: boolean
  before_questions: Question[] | null; after_questions: Question[] | null; locked: boolean
  survey_before_title: string | null; survey_before_intro: string | null; survey_before_thanks: string | null
  survey_before_submit_label: string | null; survey_after_title: string | null; survey_after_intro: string | null
  survey_after_thanks: string | null; survey_after_submit_label: string | null
}
const legacyConfiguration = `
  SELECT c.survey_enabled, c.survey_closing_enabled, c.survey_required,
    COALESCE(first_before.questions, c.survey_questions) AS before_questions,
    COALESCE(first_after.questions, COALESCE(NULLIF(c.survey_questions_after, '[]'::jsonb), c.survey_questions)) AS after_questions,
    (first_before.questions IS NOT NULL OR first_after.questions IS NOT NULL) AS locked,
    c.survey_before_title, c.survey_before_intro, c.survey_before_thanks, c.survey_before_submit_label,
    c.survey_after_title, c.survey_after_intro, c.survey_after_thanks, c.survey_after_submit_label
  FROM courses c
  LEFT JOIN LATERAL (
    SELECT sr.questions FROM survey_responses sr
    JOIN users u ON u.id = sr.user_id
    WHERE sr.legacy_course_stage AND sr.course_id=c.id AND sr.stage='before' AND sr.answers IS NOT NULL AND NOT sr.preview AND NOT u.test_user
    ORDER BY sr.id LIMIT 1
  ) first_before ON true
  LEFT JOIN LATERAL (
    SELECT sr.questions FROM survey_responses sr
    JOIN users u ON u.id = sr.user_id
    WHERE sr.legacy_course_stage AND sr.course_id=c.id AND sr.stage='after' AND sr.answers IS NOT NULL AND NOT sr.preview AND NOT u.test_user
    ORDER BY sr.id LIMIT 1
  ) first_after ON true
  WHERE c.id=$1`

const configuration = `
 SELECT legacy.* FROM (${legacyConfiguration}) legacy
 WHERE (SELECT mode FROM survey_migration_state WHERE id=1)='legacy'
 UNION ALL
 SELECT b.enabled AS survey_enabled,a.enabled AS survey_closing_enabled,b.required AS survey_required,
   br.raw_questions AS before_questions,ar.raw_questions AS after_questions,
   EXISTS(SELECT 1 FROM survey_responses r JOIN users u ON u.id=r.user_id WHERE r.course_id=$1 AND r.legacy_course_stage AND r.answers IS NOT NULL AND NOT r.preview AND NOT u.test_user) AS locked,
   br.title,br.intro,br.thanks,br.submit_label,ar.title,ar.intro,ar.thanks,ar.submit_label
 FROM survey_assignments b JOIN survey_assignments a ON a.key='legacy-course-' || $1::text || '-after'
 JOIN survey_revisions br ON br.id=b.revision_id JOIN survey_revisions ar ON ar.id=a.revision_id
 WHERE b.key='legacy-course-' || $1::text || '-before' AND (SELECT mode FROM survey_migration_state WHERE id=1)='independent'`

export function version(questions: Question[]) {
  return createHash('sha256').update(JSON.stringify(questions.map(q => {
    if (q.kind === 'scale') return [q.kind, q.label, q.low, q.high, q.min ?? null, q.max ?? null, q.required ?? null, q.key ?? null]
    if (q.kind === 'choice') return [q.kind, q.label, q.options, q.placeholder ?? null, q.required ?? null, q.key ?? null]
    return [q.kind, q.label, q.help ?? null, q.required ?? null, q.key ?? null]
  }))).digest('hex')
}

function surveyQuestions(row: Pick<Survey, 'before_questions' | 'after_questions'>) {
  const before = row.before_questions ?? defaultQuestions
  const after = row.after_questions
  // Reuse the opening array for a shared questionnaire so reports pair by position.
  return {beforeQuestions: before, afterQuestions: after && !isDeepStrictEqual(before, after) ? after : before}
}

function envelopes(row: Survey) {
  const before: Envelope = {title: row.survey_before_title, intro: row.survey_before_intro, thanks: row.survey_before_thanks, submitLabel: row.survey_before_submit_label}
  const after: Envelope = {title: row.survey_after_title, intro: row.survey_after_intro, thanks: row.survey_after_thanks, submitLabel: row.survey_after_submit_label}
  return {before: resolveEnvelope('before', before), after: resolveEnvelope('after', after)}
}

type Reader = Pick<Pool, 'query'>

async function learnerState(db: Reader, userId: number, courseId: number) {
  const {rows: [row]} = await db.query<Survey & {before_resolved: boolean; after_submitted: boolean}>(`
    SELECT s.*,
      EXISTS(SELECT 1 FROM survey_responses WHERE legacy_course_stage AND user_id=$2 AND course_id=$1 AND stage='before') AS before_resolved,
      EXISTS(SELECT 1 FROM survey_responses WHERE legacy_course_stage AND user_id=$2 AND course_id=$1 AND stage='after') AS after_submitted
    FROM (${configuration}) s`, [courseId, userId])
  const openingActive = row?.survey_enabled === true
  const closingActive = row?.survey_closing_enabled === true
  if (!row || (!openingActive && !closingActive && !row.locked)) return null
  const {beforeQuestions, afterQuestions} = surveyQuestions(row)
  const showBefore = openingActive && !row.before_resolved
  return {
    questions: beforeQuestions, beforeQuestions, afterQuestions,
    version: version(beforeQuestions), versions: {before: version(beforeQuestions), after: version(afterQuestions)},
    envelopes: envelopes(row),
    beforeResolved: row.before_resolved, afterSubmitted: row.after_submitted,
    showBefore, allowSkip: showBefore && !(row.survey_required ?? true), showAfter: closingActive && !row.after_submitted,
  }
}

export async function submitSurvey(pool: Pool, actor: {id: number; role: string; disabled?: boolean | null},
  courseId: number, stage: Stage, input: {skip: boolean; answers: unknown; version: unknown}) {
  requireSurveyWritesOpen()
  if (!surveyLearner(actor)) return 'forbidden'
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout='8s'")
    await db.query("SET LOCAL statement_timeout='30s'")
    await db.query(surveyFence)
    await db.query('SELECT pg_advisory_xact_lock($1::int, $2::int)', [actor.id, courseId])
    const active = await db.query("SELECT test_user FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [actor.id])
    if (!active.rowCount) return 'forbidden'
    const viewer = await learnerViewer(db, actor.id)
    const grantParameters = [actor.id, courseId]
    const grant = await db.query(`SELECT ${visibilitySql(courseContent, {alias: 'c', parameters: []}, systemViewer)} AS baseline FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND ${visibilitySql(courseContent, {alias: 'c', parameters: grantParameters}, viewer)} FOR SHARE OF e FOR NO KEY UPDATE OF c`, grantParameters)
    if (!grant.rowCount) return 'forbidden'
    const survey = await learnerState(db, actor.id, courseId)
    if (!survey) return 'forbidden'
    const status = submissionStatus(survey, stage, input.skip)
    if (status === 'replay') return 'ok'
    if (status === 'forbidden') return 'forbidden'
    const questions = stage === 'before' ? survey.beforeQuestions : survey.afterQuestions
    if (!input.skip && survey.versions[stage] !== input.version) return 'stale'
    const answers = input.skip ? null : readAnswers(questions, input.answers)
    if (!input.skip && answers === null) return 'invalid'

    const inserted = await insertLegacyResponse(db, {userId: actor.id, courseId, stage, questions, answers, preview: !grant.rows[0].baseline})
    if (inserted.rowCount && answers && grant.rows[0].baseline && !active.rows[0].test_user) {
      const {type, key} = surveyEvent(stage, actor.id, courseId)
      await db.query(`INSERT INTO domain_events(type,user_id,course_id,idempotency_key,payload)
        VALUES ($1,$2,$3,$4,'{}'::jsonb) ON CONFLICT (idempotency_key) DO NOTHING`, [type, actor.id, courseId, key])
    }
    return 'ok'
  })
}

export async function readableLessonCourses(db: Reader, userId: number) {
  const viewer = await learnerViewer(db, userId)
  const parameters = [userId]
  const {rows} = await db.query<{id: number}>(`
    SELECT c.id FROM enrollments e JOIN courses c ON c.id=e.course_id
    WHERE e.revoked_at IS NULL AND e.user_id=$1 AND ${visibilitySql(courseContent, {alias: 'c', parameters}, viewer)} AND (
      EXISTS (SELECT 1 FROM survey_responses r WHERE r.legacy_course_stage AND r.user_id=$1 AND r.course_id=c.id AND r.stage='before')
      OR (c.survey_enabled IS NOT TRUE AND NOT (
        c.survey_closing_enabled IS NOT TRUE AND EXISTS (
          SELECT 1 FROM survey_responses r
          JOIN users u ON u.id = r.user_id
          WHERE r.legacy_course_stage AND r.course_id=c.id AND r.answers IS NOT NULL AND NOT r.preview AND NOT u.test_user
        )
      ))
    )`, parameters)
  return rows.map(row => row.id)
}

export const readLearnerSurvey = learnerState

const lockedFields = ['surveyQuestions', 'surveyQuestionsAfter', 'surveyBeforeTitle', 'surveyBeforeIntro',
  'surveyBeforeThanks', 'surveyBeforeSubmitLabel', 'surveyAfterTitle', 'surveyAfterIntro', 'surveyAfterThanks',
  'surveyAfterSubmitLabel']

export async function lockSurveyEdits(req: PayloadRequest, original: {id: number}, data: Record<string, unknown>) {
  const touchesToggle = 'surveyEnabled' in data || 'surveyClosingEnabled' in data
  if (!lockedFields.some(field => field in data) && !touchesToggle) return
  const {rows: [row]} = await req.payload.db.pool.query<Survey>(configuration, [original.id])
  if (!row?.locked) return
  // Match the DB trigger: only true -> false turns a stage off; an unchanged draft is allowed.
  const toggleOff = (data.surveyEnabled === false && row.survey_enabled === true)
    || (data.surveyClosingEnabled === false && row.survey_closing_enabled === true)
  if (toggleOff) {
    throw new APIError(req.user?.role === 'admin' ? 'Surveys cannot be disabled or edited after responses have been received.' : 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.', 400, null, true)
  }
  const currentBefore = row.before_questions
  const currentAfter = row.after_questions
  if ('surveyQuestions' in data && !isDeepStrictEqual(data.surveyQuestions, currentBefore)) {
    throw new APIError(req.user?.role === 'admin' ? 'Surveys cannot be disabled or edited after responses have been received.' : 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.', 400, null, true)
  }
  const incomingAfter = data.surveyQuestionsAfter
  const afterQuestions = Array.isArray(incomingAfter) && incomingAfter.length === 0 ? currentBefore : incomingAfter ?? currentBefore
  if ('surveyQuestionsAfter' in data && !isDeepStrictEqual(afterQuestions, currentAfter)) {
    throw new APIError(req.user?.role === 'admin' ? 'Surveys cannot be disabled or edited after responses have been received.' : 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.', 400, null, true)
  }
  const envelopeMap: Record<string, keyof Survey> = {
    surveyBeforeTitle: 'survey_before_title', surveyBeforeIntro: 'survey_before_intro',
    surveyBeforeThanks: 'survey_before_thanks', surveyBeforeSubmitLabel: 'survey_before_submit_label',
    surveyAfterTitle: 'survey_after_title', surveyAfterIntro: 'survey_after_intro',
    surveyAfterThanks: 'survey_after_thanks', surveyAfterSubmitLabel: 'survey_after_submit_label',
  }
  for (const [field, column] of Object.entries(envelopeMap)) {
    if (field in data && (data[field] || null) !== (row[column] || null)) {
      throw new APIError(req.user?.role === 'admin' ? 'Surveys cannot be disabled or edited after responses have been received.' : 'לא ניתן לכבות את הסקר או לשנות את השאלות לאחר שהתקבלו תשובות.', 400, null, true)
    }
  }
}

export async function readSurveyReport(pool: Pool, courseId: number) {
  return inTransaction(pool, async db => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const {rows: [survey]} = await db.query<Survey>(configuration, [courseId])
    if (!survey) return null
    const {beforeQuestions, afterQuestions} = surveyQuestions(survey)
    const {rows} = await db.query<ReportRow & {before_snapshot: Question[] | null; after_snapshot: Question[] | null}>(`
      SELECT u.name, u.email, b.answers AS before, a.answers AS after, b.questions AS before_snapshot, a.questions AS after_snapshot
      FROM users u
      LEFT JOIN survey_responses b ON b.legacy_course_stage AND b.user_id=u.id AND b.course_id=$1 AND b.stage='before' AND NOT b.preview
      LEFT JOIN survey_responses a ON a.legacy_course_stage AND a.user_id=u.id AND a.course_id=$1 AND a.stage='after' AND NOT a.preview
      WHERE u.role='learner' AND ${surveyReportEligiblePredicate('$1')}
      ORDER BY u.name, u.email, u.id`, [courseId])
    // Keep legacy report values outside the exact staging deployment.
    const projectSnapshots = surveyStagingAllowed()
    return {questions: beforeQuestions, beforeQuestions, afterQuestions, locked: survey.locked, rows: rows.map(row => ({
      name: row.name, email: row.email,
      before: projectSnapshots ? alignSnapshotAnswers(beforeQuestions, row.before_snapshot, row.before) : row.before,
      after: projectSnapshots ? alignSnapshotAnswers(afterQuestions, row.after_snapshot, row.after) : row.after,
    }))}
  })
}

export async function readLearnerSurveyComparison(
  pool: Pool, actor: {id: number; role: string; disabled?: boolean | null} | null | undefined, courseId: number,
): Promise<SurveyComparison | null> {
  if (!actor || !surveyLearner(actor)) return null
  const userId = actor.id
  return inTransaction(pool, async db => {
    const active = await db.query("SELECT test_user FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [userId])
    if (!active.rowCount) return null
    const viewer = await learnerViewer(db, userId)
    const grantParameters = [userId, courseId]
    const grant = await db.query(`SELECT ${visibilitySql(courseContent, {alias: 'c', parameters: []}, systemViewer)} AS baseline FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.revoked_at IS NULL AND e.user_id=$1 AND e.course_id=$2 AND ${visibilitySql(courseContent, {alias: 'c', parameters: grantParameters}, viewer)} FOR SHARE OF e FOR SHARE OF c`, grantParameters)
    if (!grant.rowCount) return null
    const {rows: [survey]} = await db.query<Survey>(configuration, [courseId])
    if (!survey || (!survey.survey_enabled && !survey.survey_closing_enabled && !survey.locked)) return null
    const {beforeQuestions, afterQuestions} = surveyQuestions(survey)
    // Own data only: every response row is filtered by the authenticated user id.
    const {rows} = await db.query<{stage: Stage; questions: Question[] | null; answers: Answer[] | null}>(`
      SELECT stage, questions, answers FROM survey_responses
      WHERE legacy_course_stage AND user_id=$1 AND course_id=$2 AND stage IN ('before','after')`, [userId, courseId])
    const before = rows.find(row => row.stage === 'before') ?? null
    const after = rows.find(row => row.stage === 'after') ?? null
    if (!after) return null
    return buildLearnerSurveyComparison({before, after, beforeQuestions, afterQuestions})
  })
}

/**
 * Reads the current configured survey questions and envelope for a course,
 * for preview mode. This ignores surveyEnabled, open dates, and previous answers.
 * Returns the questions and envelope for both stages.
 */
export type SurveyPreview = {
  beforeQuestions: Question[]
  afterQuestions: Question[]
  beforeEnvelope: Envelope
  afterEnvelope: Envelope
}

export async function readSurveyPreview(db: Pick<Pool, 'query'>, courseId: number): Promise<SurveyPreview | null> {
  const {rows: [survey]} = await db.query<Survey>(configuration, [courseId])
  if (!survey) return null
  const {beforeQuestions, afterQuestions} = surveyQuestions(survey)
  const {before, after} = envelopes(survey)
  return {beforeQuestions, afterQuestions, beforeEnvelope: before, afterEnvelope: after}
}
