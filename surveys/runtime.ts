import {requireSurveyWritesOpen} from '../staging/survey-operations.mjs'
import {inTransaction, type Pool, type Connection} from '../database/transaction'
import {courseContent, lessonContent, learnerViewer, systemViewer, visibilitySql} from '../content/visibility'
import {readAnswers, type Question} from './domain'
import {readableLessonCourses} from './postgres'
import {surveyFence} from './phase2.mjs'

export type Placement = {id: number; revision_id: number; schema_hash: string; course_id: number | null; lesson_id: number | null; target_type: string; stage: string; required: boolean; raw_questions: Question[]; title: string | null; intro: string | null; thanks: string | null; submit_label: string | null; preview: boolean; token: string}
export type Scope = {assignment: number} | {standaloneSlug: string}

// Survey identities have no learner draft-preview grant. Reuse the canonical
// publication predicate with the baseline viewer for every placement kind.
const surveyIdentity = {...courseContent, kind: 'survey', stateField: '_status', stateColumn: '_status', excludeArchived: true}

async function scoped(db: Connection, userId: number, scope: Scope): Promise<Placement | null> {
  const active = await db.query("SELECT 1 FROM users WHERE id=$1 AND role='learner' AND NOT disabled FOR SHARE", [userId])
  if (!active.rowCount) return null
  const parameters: unknown[] = ['assignment' in scope ? scope.assignment : scope.standaloneSlug]
  const match = 'assignment' in scope ? 'a.id=$1' : "a.standalone_slug=$1 AND a.target_type='standalone'"
  const {rows: [row]} = await db.query<Placement & {audience: string}>(`SELECT a.id,a.revision_id,a.course_id,a.lesson_id,a.target_type,a.stage,a.required,a.audience,r.schema_hash,r.raw_questions,r.title,r.intro,r.thanks,r.submit_label
    FROM survey_assignments a JOIN survey_revisions r ON r.id=a.revision_id AND r.survey_id=a.survey_id
    JOIN surveys s ON s.id=a.survey_id
    WHERE ${match} AND a.enabled AND a.archived_at IS NULL AND ${visibilitySql(surveyIdentity, {alias:'s', parameters:[]}, systemViewer)} AND r.status='published'
      AND (a.opens_at IS NULL OR a.opens_at<=now()) AND (a.closes_at IS NULL OR a.closes_at>now())
      AND a.legacy_source IS NULL
      AND EXISTS(SELECT 1 FROM survey_migration_state WHERE id=1 AND mode='independent' AND epoch>=1)
    FOR SHARE OF a,s,r`, parameters)
  if (!row) return null
  row.preview = false
  if (row.target_type === 'standalone') {
    if (row.audience !== 'authenticated') return null
  } else {
    const viewer = await learnerViewer(db, userId)
    const values: unknown[] = [userId, row.course_id]
    const visible = visibilitySql(courseContent, {alias: 'c', parameters: values}, viewer)
    const baseline = visibilitySql(courseContent, {alias: 'c', parameters: []}, systemViewer)
    const grant = await db.query(`SELECT ${baseline} AS baseline FROM enrollments e JOIN courses c ON c.id=e.course_id
      WHERE e.user_id=$1 AND e.course_id=$2 AND e.revoked_at IS NULL AND ${visible} FOR SHARE OF e,c`, values)
    if (!grant.rowCount) return null
    row.preview = !grant.rows[0].baseline
    if (row.target_type === 'lesson') {
      if (!(await readableLessonCourses(db, userId)).includes(row.course_id!)) return null
      const args: unknown[] = [row.lesson_id, row.course_id]
      const lesson = await db.query(`SELECT ${visibilitySql(lessonContent, {alias:'l', parameters:[]}, systemViewer)} AS baseline
        FROM lessons l WHERE l.id=$1 AND l.course_id=$2 AND ${visibilitySql(lessonContent, {alias:'l', parameters:args}, viewer)} FOR SHARE`, args)
      if (!lesson.rowCount) return null
      row.preview ||= !lesson.rows[0].baseline
    }
  }
  // Includes assignment identity, pinned revision and hash even when skipping.
  row.token = `${row.id}:${row.revision_id}:${row.schema_hash}`
  // Construct the transport object as well as projecting SQL: internal policy
  // columns must never become learner fields when the query evolves.
  return {
    id: row.id, revision_id: row.revision_id, schema_hash: row.schema_hash,
    course_id: row.course_id, lesson_id: row.lesson_id, target_type: row.target_type,
    stage: row.stage, required: row.required, raw_questions: row.raw_questions,
    title: row.title, intro: row.intro, thanks: row.thanks, submit_label: row.submit_label,
    preview: row.preview, token: row.token,
  }
}

async function own(db: Connection, userId: number, assignment: number) {
  const {rows: [response]} = await db.query(`SELECT r.id,r.revision_id,r.definition_hash,r.questions,r.answers,r.status,r.context_snapshot,r.submitted_at,v.title,v.thanks
    FROM survey_responses r JOIN survey_revisions v ON v.id=r.revision_id WHERE r.user_id=$1 AND r.assignment_id=$2`, [userId, assignment])
  return response ?? null
}
export async function readPlacement(pool: Pool, userId: number, scope: Scope) {
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL statement_timeout='15s'")
    const placement = await scoped(db, userId, scope)
    return placement ? {placement, response: await own(db, userId, placement.id)} : null
  })
}
export async function submitPlacement(pool: Pool, userId: number, assignment: number, input: {version: unknown; skip: boolean; answers: unknown}) {
  requireSurveyWritesOpen()
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout='8s'")
    await db.query("SET LOCAL statement_timeout='30s'")
    await db.query(surveyFence)
    const placement = await scoped(db, userId, {assignment})
    if (!placement) return 'forbidden'
    if (await own(db, userId, assignment)) return 'ok'
    if (input.version !== placement.token) return 'stale'
    if (input.skip && placement.required) return 'forbidden'
    const answers = input.skip ? null : readAnswers(placement.raw_questions, input.answers)
    if (!input.skip && !answers) return 'invalid'
    await db.query(`INSERT INTO survey_responses(user_id,course_id,stage,assignment_id,revision_id,definition_hash,questions,answers,preview,legacy_course_stage)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,false) ON CONFLICT(user_id,assignment_id) DO NOTHING`,
    [userId, placement.course_id, placement.stage, assignment, placement.revision_id, placement.schema_hash, JSON.stringify(placement.raw_questions), answers === null ? null : JSON.stringify(answers), placement.preview])
    // Generic placements deliberately emit no legacy course event keys.
    return 'ok'
  })
}
export async function readPlacements(pool: Pool, userId: number, course: number, lesson?: number) {
  const {rows} = await pool.query<{id:number}>(`SELECT id FROM survey_assignments WHERE course_id=$1 AND lesson_id IS NOT DISTINCT FROM $2::integer
    AND legacy_source IS NULL AND archived_at IS NULL AND enabled ORDER BY id LIMIT 100`, [course, lesson ?? null])
  const result = []
  for (const row of rows) {
    const data = await readPlacement(pool, userId, {assignment: row.id})
    if (data) result.push(data)
  }
  return result
}
