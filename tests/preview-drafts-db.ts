import {GRAPHQL_POST} from '@payloadcms/next/routes'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {getPayload, Forbidden, type FieldAccess} from 'payload'
import config from '../payload.config'
import {Users} from '../collections'
import {contentIsVisible, courseContent, learnerViewer, systemViewer, visibilitySql} from '../content/visibility'
import {store} from '../auth/google-store'
import {enrollStudent} from '../students/postgres'
import {progressEndpoints} from '../progress/endpoints'
import {readableLessonCourses, readLearnerSurvey, readSurveyReport, submitSurvey} from '../surveys/postgres'
import {surveyReportCountsCte} from '../surveys/report-sql'

if (new URL(process.env.DATABASE_URL!).hostname !== '127.0.0.1') throw new Error('Loopback DB only')
const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const password = 'Synthetic-preview-Only-129!'
try {
  // Migration rollback is tested separately on empty owned fixtures, never on
  // the retained preview evidence in this shared runtime-proof database.
  assert.equal((await db.query("SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='can_preview_drafts'")).rowCount,1)

  const field = Users.fields.find(field => 'name' in field && field.name === 'canPreviewDrafts')!
  assert.ok('access' in field)
  for (const operation of ['create', 'update', 'read'] as const) {
    const check: FieldAccess = field.access![operation]!
    assert.equal(await check({req: {user: {id: 7, role: 'learner'}}} as Parameters<typeof check>[0]), false)
    assert.equal(await check({req: {user: {id: 1, role: 'admin'}}} as Parameters<typeof check>[0]), true)
  }
  const course = await payload.create({collection: 'courses', data: {title: `Preview draft ${stamp}`, format: 'video', state: 'draft', surveyEnabled: false}})
  const lesson = await payload.create({collection: 'lessons', data: {course: course.id, title: 'Preview draft video lesson', position: 10, state: 'draft', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  const scheduled = await payload.create({collection: 'lessons', data: {course: course.id, title: 'Scheduled video', position: 20, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', publishAt: '2099-01-01T00:00:00Z'}})
  const actors = []
  for (const kind of ['regular', 'permitted', 'absent', 'revoked'] as const) {
    const enrolled = await enrollStudent(db, {email: `preview-${kind}-${stamp}@proof.invalid`, name: `Synthetic ${kind}`, source: 'manual', courseIds: kind === 'absent' ? [] : [course.id]})
    assert.ok(enrolled.studentId)
    const user = await payload.update({collection: 'users', id: enrolled.studentId, overrideAccess: true, data: {password, testUser: kind !== 'permitted', canPreviewDrafts: kind !== 'regular'}})
    if (kind === 'revoked') await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2', [user.id, course.id])
    actors.push({kind, user})
  }
  for (const {kind, user} of actors) {
    const allowed = kind === 'permitted'
    const viewer = await learnerViewer(db, user.id)
    assert.equal(contentIsVisible(courseContent, {...course}, new Date(), viewer), allowed, `${kind} pure predicate`)
    assert.equal(await store(payload).canReadCourse(user.id, course.id), allowed, `${kind} auth grant`)
    assert.equal((await readableLessonCourses(db, user.id)).includes(course.id), allowed)
    assert.equal(await readLearnerSurvey(db, user.id, course.id), null, 'disabled survey remains disabled')
    for (const collection of ['courses', 'lessons'] as const) {
      let docs: Array<{id: number}> = []
      try {
        docs = (await payload.find({collection, user, overrideAccess: false, depth: 0, pagination: false, where: collection === 'courses' ? {id: {equals: course.id}} : {course: {equals: course.id}}})).docs
      } catch (error) {if (!(error instanceof Forbidden)) throw error}
      assert.deepEqual(docs.map(doc => doc.id), allowed ? [collection === 'courses' ? course.id : lesson.id] : [], `${kind} Payload ${collection}`)
    }
    for (const [path, data] of [
      ['/progress-action', {action: 'complete'}],
      ['/progress-position', {positionSeconds: 30, capturedAt: Date.now() - 1000}],
      ['/lesson-duration', {durationSeconds: 120}],
    ] as const) {
      const invoke = async (lessonId: number) => {
        const body = JSON.stringify({courseId: course.id, lessonId, ...data})
        const endpoint = progressEndpoints.find(endpoint => endpoint.path === path)!
        const req = new Request(`https://test.example.invalid/api${path}`, {method: 'POST', headers: {'origin': 'https://test.example.invalid', 'content-type': 'application/json'}, body})
        return endpoint.handler({...req, url: req.url, headers: req.headers, body: req.body, user, payload} as Parameters<typeof endpoint.handler>[0])
      }
      if (allowed) assert.equal((await invoke(lesson.id)).status, 200, path)
      else await assert.rejects(() => invoke(lesson.id), (error: unknown) => (error as {status?: number}).status === 403, `${kind} ${path}`)
      await assert.rejects(() => invoke(scheduled.id), (error: unknown) => (error as {status?: number}).status === 403, `future lesson ${path}`)
    }
    await assert.rejects(() => payload.update({collection: 'users', id: user.id, user, overrideAccess: false, data: {canPreviewDrafts: true}}), `${kind} cannot self-update`)
    const own = await payload.findByID({collection: 'users', id: user.id, user, overrideAccess: false})
    assert.equal(Object.hasOwn(own, 'canPreviewDrafts'), false, 'capability hidden from learner read')
  }
  const permitted = actors.find(actor => actor.kind === 'permitted')!.user
  assert.equal((await db.query('SELECT 1 FROM domain_events WHERE course_id=$1', [course.id])).rowCount, 0, 'preview completion emits no system events')
  const parameters: unknown[] = [course.id]
  assert.equal((await db.query(`SELECT 1 FROM courses c WHERE c.id=$1 AND ${visibilitySql(courseContent, {alias: 'c', parameters}, systemViewer)}`, parameters)).rowCount, 0)
  for (const collection of ['courses', 'lessons'] as const) {
    await assert.rejects(() => payload.findByID({collection, id: collection === 'courses' ? course.id : lesson.id, overrideAccess: false}), 'anonymous draft read blocked')
  }
  // The app exposes REST routes only. Exercise Payload's real GraphQL handler
  // directly as well, so future route exposure cannot bypass collection access.
  const graphql = await GRAPHQL_POST(config)(new Request('https://test.example.invalid/admin/api/graphql', {
    method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({query: `{ Courses(where: {id: {equals: ${course.id}}}) {docs {id title}} Lessons(where: {course: {equals: ${course.id}}}) {docs {id title}} }`}),
  }))
  assert.equal(graphql.status, 200)
  const graph = await graphql.json()
  assert.ok(graph.data, JSON.stringify(graph))
  for (const field of ['Courses', 'Lessons']) {
    if (graph.data[field] === null) assert.ok(graph.errors?.some((error: {path?: string[]; message: string}) => error.path?.[0] === field && /allowed|permission|access|forbidden|הרשאה/i.test(error.message)))
    else assert.deepEqual(graph.data[field].docs, [])
  }
  console.log('PASS anonymous Payload GraphQL handler excludes draft course and lesson')
  assert.equal((await payload.findByID({collection: 'courses', id: course.id})).state, 'draft')
  // Immediate revocation must apply even when a caller holds an older user object.
  await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2', [permitted.id, course.id])
  assert.equal(await store(payload).canReadCourse(permitted.id, course.id), false)
  await db.query('UPDATE enrollments SET revoked_at=NULL WHERE user_id=$1 AND course_id=$2', [permitted.id, course.id])

  await db.query('UPDATE users SET can_preview_drafts=false WHERE id=$1', [permitted.id])
  assert.equal(await store(payload).canReadCourse(permitted.id, course.id), false, 'removed capability is immediately effective')
  await db.query('UPDATE users SET can_preview_drafts=true, disabled=true WHERE id=$1', [permitted.id])
  assert.equal(contentIsVisible(courseContent, {...course}, new Date(), await learnerViewer(db, permitted.id)), false, 'disabled user has no preview scope')
  await db.query('UPDATE users SET disabled=false WHERE id=$1', [permitted.id])
  await payload.update({collection: 'courses', id: course.id, data: {surveyEnabled: true, surveyRequired: false}})
  assert.equal((await readLearnerSurvey(db, permitted.id, course.id))?.showBefore, true, 'draft opening survey is available')
  for (const {kind, user} of actors) {
    assert.equal(await submitSurvey(db, user, course.id, 'before', {skip: true, version: null, answers: null}), kind === 'permitted' ? 'ok' : 'forbidden', `${kind} draft survey submission grant`)
  }
  // Actual non-test preview answers must not enter reports or lock configuration.
  const skipped = (await db.query('SELECT * FROM survey_responses WHERE user_id=$1 AND course_id=$2', [permitted.id,course.id])).rows
  assert.equal(skipped.length,1)
  const answerGrant = await enrollStudent(db, {email:`preview-answer-${stamp}@proof.invalid`,name:'Synthetic answer',source:'manual',courseIds:[course.id]})
  const answerer = await payload.update({collection:'users',id:answerGrant.studentId!,data:{canPreviewDrafts:true,testUser:false}})
  const form = (await readLearnerSurvey(db, answerer.id, course.id))!
  assert.equal(await submitSurvey(db, answerer, course.id, 'before', {skip: false, version: form.versions.before, answers: [3]}), 'ok')
  assert.deepEqual((await db.query('SELECT * FROM survey_responses WHERE user_id=$1 AND course_id=$2', [permitted.id,course.id])).rows,skipped,'skipped preview evidence retained byte-for-byte')
  assert.equal((await db.query('SELECT 1 FROM domain_events WHERE course_id=$1', [course.id])).rowCount, 0, 'preview survey emits no events')
  const report = await readSurveyReport(db, course.id)
  assert.deepEqual(report?.rows.map(row => row.before), [null,null], 'preview answer excluded from admin report and CSV source')
  assert.equal(report?.locked, false, 'preview answers do not freeze configuration')
  const counts = await db.query(`WITH ${surveyReportCountsCte} SELECT * FROM survey_report_counts WHERE course_id=$1`, [course.id])
  assert.equal(counts.rows[0].before_count, 0, 'preview answer excluded from overview funnel')
  assert.equal(counts.rows[0].eligible, 2, 'existing enrollment eligibility remains unchanged')
  await payload.update({collection: 'courses', id: course.id, data: {surveyEnabled: false, surveyBeforeTitle: 'Editable after preview'}})
  await payload.update({collection: 'courses', id: course.id, data: {surveyEnabled: true, surveyBeforeTitle: null}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  const publishedReport = await readSurveyReport(db, course.id)
  assert.equal(publishedReport?.locked, false, 'preview answer never freezes published configuration')
  assert.deepEqual(publishedReport?.rows.map(row => row.before), [null,null], 'preview answer never becomes a baseline answer after publication')
  const publishedCounts = (await db.query(`WITH ${surveyReportCountsCte} SELECT * FROM survey_report_counts WHERE course_id=$1`, [course.id])).rows[0]
  assert.equal(publishedCounts.before_count, 0, 'preview answers remain excluded after publication')
  await payload.update({collection: 'courses', id: course.id, data: {state: 'draft'}})
  assert.equal((await readableLessonCourses(db, permitted.id)).includes(course.id), true, 'resolved draft survey permits lessons')

  // Published baseline document/video fixtures for local production screenshots.
  const baseline = []
  for (const format of ['document', 'video'] as const) {
    const c = await payload.create({collection: 'courses', data: {title: `Preview baseline ${format}`, format, state: 'draft'}})
    const l = await payload.create({collection: 'lessons', data: {course: c.id, title: `Baseline ${format} lesson`, position: 10, state: 'published', ...(format === 'video' ? {youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'} : {body: {root: {type: 'root', version: 1, children: [{type: 'paragraph', version: 1, children: [{type: 'text', version: 1, text: 'Synthetic local document lesson', format: 0, detail: 0, mode: 'normal', style: ''}], direction: 'rtl', format: '', indent: 0}], direction: 'rtl', format: '', indent: 0}}})}})
    await payload.update({collection: 'courses', id: c.id, data: {state: 'published'}})
    for (const {user} of actors.filter(actor => ['permitted', 'regular'].includes(actor.kind))) await payload.create({collection: 'enrollments', data: {user: user.id, course: c.id}})
    baseline.push({format, courseId: c.id, lessonId: l.id})
  }
  // All survey isolation assertions above run with testUser=false. Only the
  // optional local screenshot fixture needs the existing test-login entry point.
  if (process.env.PREVIEW_FIXTURES_FILE) await payload.update({collection: 'users', id: permitted.id, data: {testUser: true}})
  if (process.env.PREVIEW_FIXTURES_FILE) writeFileSync(process.env.PREVIEW_FIXTURES_FILE, JSON.stringify({courseId: course.id, lessonId: lesson.id, title: course.title, actors: actors.map(({kind, user}) => ({kind, email: user.email, password})), baseline}), {mode: 0o600})
  console.log('PASS preview DB scenarios (a)-(g): grants, Payload, endpoints, scheduling, revocation, self-edit, event isolation and retained skip/answer evidence')
} finally {await payload.destroy()}
