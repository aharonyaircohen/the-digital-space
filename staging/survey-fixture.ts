import type {Pool, Connection} from '../database/transaction'
import {defaultQuestions} from '../surveys/domain.ts'

type Environment = Readonly<Record<string, string | undefined>>
const slug = 'cms-phase3-qa'
const marker = 'cms-phase3-qa-fixture-v1'
const protectedCourses = [1, 2, 3, 17530, 17532]
const lessonBody = {root:{type:'root',version:1,direction:'rtl',format:'',indent:0,children:[{type:'paragraph',version:1,direction:'rtl',format:'',indent:0,children:[{type:'text',version:1,text:'Fixture',format:0,detail:0,mode:'normal',style:''}]}]}}

export function surveyFixtureAllowed(env: Environment = process.env) {
  try {
    const database = new URL(env.DATABASE_URL || '')
    const learner = Number(env.CMS_SURVEY_QA_LEARNER_ID)
    return env.APP_ENV === 'staging' && env.RENDER === 'true'
      && env.RENDER_SERVICE_ID === 'srv-dc3hk5gu01pc73emb7n0'
      && env.RENDER_EXTERNAL_HOSTNAME === 'course-hub-private-preview.onrender.com'
      && ['postgres:', 'postgresql:'].includes(database.protocol)
      && database.hostname === 'dpg-dc3hje8u01pc73em9lh0-a'
      && env.EMAIL_SENDING_ENABLED === 'false' && env.CMS_SURVEY_QA_FIXTURE_ENABLED === 'true'
      && Number.isSafeInteger(learner) && learner > 4 && learner <= 2147483647
  } catch { return false }
}

export class SurveyFixtureLearnerError extends Error {
  constructor() { super('Synthetic learner required') }
}

/** Keep the reserved-domain requirement identical for direct seeds and cutover preflight. */
export async function requireSurveyFixtureLearner(db: Connection, env: Environment = process.env) {
  if (!surveyFixtureAllowed(env)) throw new Error('Staging fixture disabled')
  const learner = Number(env.CMS_SURVEY_QA_LEARNER_ID)
  const test = await db.query(`SELECT id FROM users WHERE id=$1 AND role='learner' AND test_user AND NOT disabled
    AND email ~ '^[^@]+@example[.](test|invalid)$' FOR SHARE`, [learner])
  if (!test.rowCount) throw new SurveyFixtureLearnerError()
  return learner
}

async function fixtureResult(db: Connection, learner: number) {
  const {rows} = await db.query(`SELECT c.id AS course, l.id AS lesson, s.id AS survey, r.id AS revision,
      a.id AS standalone, b.id AS bound
    FROM courses c JOIN lessons l ON l.course_id=c.id
    JOIN surveys s ON s.slug=$1 JOIN survey_revisions r ON r.id=s.current_revision_id AND r.survey_id=s.id
    JOIN survey_assignments a ON a.survey_id=s.id AND a.key=$1 || '-standalone'
    JOIN survey_assignments b ON b.survey_id=s.id AND b.key=$1 || '-lesson'
    JOIN enrollments e ON e.course_id=c.id AND e.user_id=$4 AND e.revoked_at IS NULL
    WHERE c.slug=$1 AND c.description=$2 AND c.title='Fixture' AND c.state='published' AND c.format='document'
      AND c.archived_at IS NULL AND NOT c.survey_enabled
      AND l.title='Fixture' AND l.position=1 AND l.state='published' AND l.archived_at IS NULL
      AND l.publish_at IS NULL AND l.attachment_id IS NULL AND l.youtube_url IS NULL AND l.body=$3::jsonb
      AND s.title='Fixture' AND s._status='published' AND s.archived_at IS NULL AND s.legacy_identity IS NULL
      AND r.status='published' AND r.envelope_provenance=$2 AND r.raw_questions=$5::jsonb
      AND a.revision_id=r.id AND a.target_type='standalone' AND a.standalone_slug=$1
      AND a.stage='custom' AND a.audience='authenticated' AND a.enabled AND NOT a.required
      AND a.archived_at IS NULL AND a.opens_at IS NULL AND a.closes_at IS NULL AND a.legacy_source IS NULL
      AND b.revision_id=r.id AND b.target_type='lesson' AND b.course_id=c.id AND b.lesson_id=l.id
      AND b.stage='custom' AND b.audience='enrolled' AND b.enabled AND NOT b.required
      AND b.archived_at IS NULL AND b.opens_at IS NULL AND b.closes_at IS NULL AND b.legacy_source IS NULL`,
  [slug, marker, JSON.stringify(lessonBody), learner, JSON.stringify(defaultQuestions)])
  if (rows.length !== 1 || protectedCourses.includes(rows[0].course)) throw new Error('Fixture identity conflict')
  const row = rows[0]
  return {courseId:row.course, lessonId:row.lesson, surveyId:row.survey, revisionId:row.revision,
    standaloneAssignmentId:row.standalone, lessonAssignmentId:row.bound,
    standalonePath:`/surveys/${slug}`, lessonPath:`/learn/${row.course}/${row.lesson}`}
}

/** Fixed synthetic records only. No user creation, provider calls, migration or repair. */
export async function seedSurveyFixture(pool: Pool, admin: number, env: Environment = process.env) {
  if (!surveyFixtureAllowed(env)) throw new Error('Staging fixture disabled')
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    await db.query("SET LOCAL lock_timeout='3s'")
    await db.query("SET LOCAL statement_timeout='15s'")
    await db.query("SET LOCAL idle_in_transaction_session_timeout='20s'")
    const result = await seedSurveyFixtureInTransaction(db, admin, env)
    await db.query('COMMIT')
    return result
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {})
    throw error
  } finally { db.release() }
}

/** Caller owns the transaction; fixture authorization and identity checks remain mandatory. */
export async function seedSurveyFixtureInTransaction(db: Connection, admin: number, env: Environment = process.env) {
  if (!surveyFixtureAllowed(env)) throw new Error('Staging fixture disabled')
  // Same order as native course/survey authoring; serialize all fixture retries.
  await db.query('SELECT pg_advisory_xact_lock(724021,2)')
  const active = await db.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled FOR SHARE", [admin])
  if (!active.rowCount) throw new Error('Forbidden')
  const learner = await requireSurveyFixtureLearner(db, env)
  const state = await db.query("SELECT id FROM survey_migration_state WHERE id=1 AND mode='independent' AND epoch>=1 FOR SHARE")
  if (!state.rowCount) throw new Error('Independent mode required')
  await db.query("SELECT set_config('cms.actor',$1,true)", [String(admin)])
  const occupied = await db.query(`SELECT 1 FROM courses WHERE slug=$1 UNION ALL SELECT 1 FROM surveys WHERE slug=$1
    UNION ALL SELECT 1 FROM survey_assignments WHERE key IN ($1 || '-standalone',$1 || '-lesson') OR standalone_slug=$1`, [slug])
  if (!occupied.rowCount) {
    const course = (await db.query(`INSERT INTO courses(slug,title,description,format,state,survey_enabled)
      VALUES($1,'Fixture',$2,'document','draft',false) RETURNING id`, [slug, marker])).rows[0].id
    if (protectedCourses.includes(course)) throw new Error('Protected fixture id')
    const lesson = (await db.query(`INSERT INTO lessons(course_id,title,position,state,body)
      VALUES($1,'Fixture',1,'published',$2::jsonb) RETURNING id`, [course, JSON.stringify(lessonBody)])).rows[0].id
    await db.query("UPDATE courses SET state='published' WHERE id=$1", [course])
    const survey = (await db.query("INSERT INTO surveys(slug,title,_status) VALUES($1,'Fixture','published') RETURNING id", [slug])).rows[0].id
    const revision = (await db.query('SELECT cms_survey_revision($1,$2::jsonb,$3::jsonb,$4) AS id',
      [survey, JSON.stringify(defaultQuestions), '{}', marker])).rows[0].id
    await db.query('UPDATE surveys SET current_revision_id=$2 WHERE id=$1', [survey, revision])
    await db.query(`INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,standalone_slug,stage,audience,enabled,required)
      VALUES($1 || '-standalone',$2,$3,'standalone',$1,'custom','authenticated',true,false)`, [slug,survey,revision])
    await db.query(`INSERT INTO survey_assignments(key,survey_id,revision_id,target_type,course_id,lesson_id,stage,audience,enabled,required)
      VALUES($1 || '-lesson',$2,$3,'lesson',$4,$5,'custom','enrolled',true,false)`, [slug,survey,revision,course,lesson])
    await db.query('INSERT INTO enrollments(user_id,course_id) VALUES($1,$2)', [learner,course])
    await db.query(`INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof)
      SELECT 'staging-qa-fixture',checkpoint,epoch,jsonb_build_object('actor',$1::int,'survey',$2::int,'course',$3::int)
      FROM survey_migration_state WHERE id=1`, [admin,survey,course])
  }
  const result = await fixtureResult(db, learner)
  return result
}
