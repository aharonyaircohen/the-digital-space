import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'
import { getPayload, type PayloadRequest } from 'payload'
import { surveyEndpoints } from '../surveys/endpoints'
import config from '../payload.config'
import { writeProgress } from '../progress/postgres'
import { enrollStudent } from '../students/postgres'
import { defaultQuestions, surveyReport, type Stage } from '../surveys/domain'
import { readableLessonCourses, readLearnerSurvey, readLearnerSurveyComparison, readSurveyReport, submitSurvey } from '../surveys/postgres'
import { surveyReportCountsCte } from '../surveys/report-sql.ts'

const payload = await getPayload({config})
const db = payload.db.pool
const questions = [...defaultQuestions, {kind: 'text', label: 'משוב'}]
const lockError = {code: '23514', constraint: 'courses_survey_response_lock'}
try {
  const course = await payload.create({collection: 'courses', data: {
    title: 'Survey proof', format: 'video', state: 'draft', surveyEnabled: true, surveyQuestions: questions, surveyQuestionsAfter: [],
  }})
  assert.equal(course.surveyRequired, true)
  assert.deepEqual((await db.query('SELECT survey_questions_after FROM courses WHERE id=$1', [course.id])).rows[0]?.survey_questions_after, [])
  const lesson = await payload.create({collection: 'lessons', data: {
    course: course.id, title: 'Survey lesson', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  const learner = async (email: string, enrolled: boolean) => ({
    id: (await enrollStudent(db, {email: email + '@example.invalid', name: email, source: 'manual',
      courseIds: enrolled ? [course.id] : []})).studentId!, role: 'learner',
  })
  const actor = await learner('survey-enrolled', true)
  const optional = await learner('survey-skippable', true)
  const outsider = await learner('survey-unenrolled', false)
  const form = (await readLearnerSurvey(db, actor.id, course.id))!
  assert.deepEqual(form.afterQuestions, form.beforeQuestions, 'an empty closing list reuses the opening questions')
  assert.equal(form.versions.after, form.versions.before)
  const submit = (stage: Stage, answers: unknown, skip = false) =>
    submitSurvey(db, actor, course.id, stage, {answers, skip, version: form.versions[stage]})
  const progress = (action: 'view' | 'complete' | 'undo') => writeProgress(db, actor, course.id, lesson.id, action)
  assert.equal(await submit('before', [2, '=cmd']), 'forbidden')
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  assert.equal(await submitSurvey(db, outsider, course.id, 'before', {...form, skip: false, answers: [2, '']}), 'forbidden')
  assert.equal(await submitSurvey(db, {...actor, role: 'admin'}, course.id, 'before', {...form, skip: false, answers: [2, '']}), 'forbidden')
  assert.equal(await submitSurvey(db, actor, course.id, 'before', {skip: false, version: 'old', answers: [2, '']}), 'stale')
  assert.equal(await submit('before', [10, '']), 'invalid')
  assert.equal(await submit('before', null, true), 'forbidden')
  assert.equal(await submit('after', [1, '']), 'forbidden')
  assert.equal(await progress('view'), null)
  assert.deepEqual(await readableLessonCourses(db, actor.id), [])
  assert.deepEqual(await Promise.all(Array.from({length: 4}, () => submit('before', [2, '=cmd']))), Array(4).fill('ok'))
  assert.equal(await submit('before', [5, '']), 'ok')
  assert.deepEqual(await readableLessonCourses(db, actor.id), [course.id])
  await assert.rejects(payload.update({collection: 'courses', id: course.id,
    data: {surveyQuestions: [{...defaultQuestions[0], label: 'Different label'}]}}), /לא ניתן לכבות/)
  await assert.rejects(payload.update({collection: 'courses', id: course.id, data: {surveyEnabled: false}}), /לא ניתן לכבות/)
  await payload.update({collection: 'courses', id: course.id, data: {surveyRequired: false}})
  assert.equal(await submitSurvey(db, optional, course.id, 'before', {skip: true, answers: null, version: null}), 'ok')
  assert.equal(await submitSurvey(db, optional, course.id, 'before', {skip: true, answers: null, version: null}), 'ok')
  assert.equal((await readLearnerSurvey(db, optional.id, course.id))?.showBefore, false)
  assert.equal((await progress('complete'))?.offerAfterSurvey, false)
  await progress('undo')
  assert.equal((await readLearnerSurvey(db, actor.id, course.id))?.showAfter, false)
  // A course-level opening date does not open the closing survey; the closing toggle does.
  const pending = () => readLearnerSurvey(db, optional.id, course.id)
  const submitAfter = () => submitSurvey(db, optional, course.id, 'after', {skip: false, answers: [4, ''], version: form.versions.after})
  assert.equal((await pending())?.showAfter, false)
  assert.equal(await submitAfter(), 'forbidden')
  await payload.update({collection: 'courses', id: course.id, data: {surveyAfterOpensAt: new Date(Date.now() - 3_600_000).toISOString()}})
  assert.equal((await pending())?.showAfter, false)
  assert.equal(await submitAfter(), 'forbidden')
  await payload.update({collection: 'courses', id: course.id, data: {surveyClosingEnabled: true}})
  assert.equal((await readLearnerSurvey(db, actor.id, course.id))?.showAfter, true)
  assert.deepEqual(await Promise.all(Array.from({length: 4}, () => submit('after', [1, '']))), Array(4).fill('ok'))
  assert.equal((await readLearnerSurvey(db, actor.id, course.id))?.showAfter, false)
  await progress('complete')
  const report = await readSurveyReport(db, course.id)
  assert.deepEqual(report?.rows.map(({before, after}) => [before, after]), [[[2, '=cmd'], [1, null]], [null, null]])
  const reportHandler = surveyEndpoints.find(endpoint => endpoint.path === '/survey-report')!.handler
  const requestReport = async (user: unknown, exportCsv: boolean, courseId = course.id) => reportHandler({
    payload, user, url: `https://test.example.invalid/admin/api/survey-report?id=${courseId}${exportCsv ? '&export=csv' : ''}`,
  } as PayloadRequest)
  const admin = {role: 'admin', disabled: false}
  for (const exportCsv of [false, true]) {
    await assert.rejects(requestReport(admin, exportCsv, 2147483647), {status: 404, message: 'Course not found.'})
    for (const user of [actor, null, {...admin, disabled: true}]) {
      await assert.rejects(requestReport(user, exportCsv), {status: 403})
    }
  }
  const json = await requestReport(admin, false)
  assert.equal(json.status, 200)
  const results = (await json.json()).questions
  assert.equal(results[0].paired.delta, -1)
  assert.equal(results.length, 2)
  assert.deepEqual(results[1].answers.map(({before, after}: {before: string; after: string | null}) => [before, after]), [['=cmd', null]])
  const csv = await requestReport(admin, true)
  assert.equal(csv.status, 200)
  assert.match(csv.headers.get('content-type') ?? '', /^text\/csv/)
  const bytes = Buffer.from(await csv.arrayBuffer())
  assert.deepEqual(bytes.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]))
  const [header] = bytes.toString('utf8').split('\r\n')
  const label = defaultQuestions[0].label
  assert.equal(header, `\uFEFF"Name","Email","Before: ${label}","After: ${label}","Change: ${label}","Before: משוב","After: משוב"`)
  assert.match(bytes.toString('utf8'), /,2,1,-1,"'=cmd",""\r\n/)
  const {rows: events} = await db.query("SELECT idempotency_key, payload FROM domain_events WHERE course_id=$1 AND type IN ('survey_before_submitted','survey_after_submitted') ORDER BY id", [course.id])
  assert.deepEqual(events, [
    {idempotency_key: `survey_before_submitted:${actor.id}:${course.id}`, payload: {}},
    {idempotency_key: `survey_after_submitted:${actor.id}:${course.id}`, payload: {}},
  ])
  assert.equal((await pending())?.showAfter, true)
  assert.equal(await submitSurvey(db, outsider, course.id, 'after', {skip: false, answers: [4, ''], version: form.versions.after}), 'forbidden')
  assert.equal(await submitAfter(), 'ok')
  assert.equal((await pending())?.showAfter, false)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM domain_events WHERE idempotency_key=$1", [`survey_after_submitted:${optional.id}:${course.id}`])).rows[0].n, 1)
  await payload.update({collection: 'users', id: actor.id, data: {disabled: true}})
  assert.equal(await submit('after', [1, '']), 'forbidden')

  const split = await payload.create({collection: 'courses', data: {
    title: 'Split survey proof', format: 'video', state: 'draft', surveyEnabled: true, surveyClosingEnabled: true, surveyRequired: false,
    surveyBeforeTitle: 'פתיחה מותאמת', surveyBeforeSubmitLabel: 'שליחה והמשך',
    surveyQuestions: [
      {kind: 'scale', label: 'רוגע', low: 'אין', high: 'רב', min: 0, max: 10, required: false},
      {kind: 'text', label: 'עוד משהו', required: false},
    ],
    surveyQuestionsAfter: [
      {kind: 'scale', label: 'רוגע', low: 'אין', high: 'רב', min: 0, max: 10, required: false},
      {kind: 'choice', label: 'המשך', options: ['כן', 'לא'], placeholder: 'בחירה', required: false},
    ],
  }})
  await payload.create({collection: 'lessons', data: {
    course: split.id, title: 'Split lesson', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  await payload.update({collection: 'courses', id: split.id, data: {state: 'published'}})
  const splitLearner = {id: (await enrollStudent(db, {email: 'survey-split@example.invalid', name: 'survey-split', source: 'manual',
    courseIds: [split.id]})).studentId!, role: 'learner'}
  const splitForm = (await readLearnerSurvey(db, splitLearner.id, split.id))!
  assert.equal(splitForm.envelopes.before.title, 'פתיחה מותאמת')
  assert.equal(splitForm.envelopes.before.submitLabel, 'שליחה והמשך')
  assert.equal(await submitSurvey(db, splitLearner, split.id, 'before', {skip: false, answers: [0, 'הערה'], version: splitForm.versions.before}), 'ok')
  assert.equal(await submitSurvey(db, splitLearner, split.id, 'after', {skip: false, answers: [10, 'כן'], version: splitForm.versions.after}), 'ok')
  const splitReport = await readSurveyReport(db, split.id)
  const splitJson = surveyReport(splitReport!.beforeQuestions, splitReport!.rows, splitReport!.afterQuestions)
  const scale = splitJson.questions[0]
  assert.equal(scale.kind, 'scale')
  assert.ok('paired' in scale && scale.kind === 'scale')
  if (!('paired' in scale) || scale.kind !== 'scale') throw new Error('expected paired scale')
  assert.deepEqual(scale.paired, {before: 0, after: 10, delta: 10})
  assert.equal(scale.scores[0], 0)
  const beforeText = splitJson.questions[1]
  const afterChoice = splitJson.questions[2]
  assert.ok(beforeText && 'answers' in beforeText && beforeText.answers?.[0])
  assert.ok(afterChoice && 'answers' in afterChoice && afterChoice.answers?.[0])
  assert.equal(beforeText.answers?.[0]?.before, 'הערה')
  assert.equal(afterChoice.answers?.[0]?.after, 'כן')
  await assert.rejects(payload.update({collection: 'courses', id: split.id,
    data: {surveyQuestionsAfter: [{kind: 'scale', label: 'אחר', low: 'א', high: 'ב'}]}}), /לא ניתן לכבות/)
  // Direct SQL must hit the same lock as lockSurveyEdits: both question sets and the envelope
  // are guarded, and an envelope-only UPDATE must still fire the trigger.
  await assert.rejects(
    db.query('UPDATE courses SET survey_questions_after=$1::jsonb WHERE id=$2',
      [JSON.stringify([{kind: 'text', label: 'שאלת סיום חדשה'}]), split.id]), lockError,
  )
  await assert.rejects(
    db.query("UPDATE courses SET survey_before_title='כותרת חדשה' WHERE id=$1", [split.id]), lockError,
  )
  await assert.rejects(
    db.query("UPDATE courses SET survey_after_submit_label='שליחה חדשה' WHERE id=$1", [split.id]), lockError,
  )
  await assert.rejects(
    db.query("UPDATE courses SET survey_questions=jsonb_set(survey_questions, '{0,max}', '11') WHERE id=$1", [split.id]), lockError,
  )
  await assert.rejects(
    db.query("UPDATE courses SET survey_questions_after=jsonb_set(survey_questions_after, '{0,max}', '11') WHERE id=$1", [split.id]), lockError,
  )
  await assert.rejects(payload.update({collection: 'courses', id: split.id, data: {surveyClosingEnabled: false}}), /לא ניתן לכבות/)
  await assert.rejects(db.query('UPDATE courses SET survey_closing_enabled=false WHERE id=$1', [split.id]), lockError)

  const comparisonCourse = await payload.create({collection: 'courses', data: {
    title: 'Survey comparison proof', format: 'video', state: 'draft', surveyEnabled: true, surveyClosingEnabled: true, surveyRequired: false,
    surveyQuestions: [
      {kind: 'scale', label: 'גופני', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'physical'},
      {kind: 'scale', label: 'רגשי', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'emotional'},
      {kind: 'scale', label: 'רוגע', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'calm'},
      {kind: 'scale', label: 'נינוחות', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'body-ease'},
      {kind: 'scale', label: 'נשימה', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'breath'},
      {kind: 'scale', label: 'בהירות', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'clarity'},
      {kind: 'scale', label: 'ריכוז', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'focus'},
      {kind: 'scale', label: 'חיוניות', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'vitality'},
      {kind: 'scale', label: 'שינה', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'sleep'},
      {kind: 'text', label: 'הערה פתיחה', required: false},
    ],
    surveyQuestionsAfter: [
      {kind: 'scale', label: 'גופני', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'physical'},
      {kind: 'scale', label: 'רגשי', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'emotional'},
      {kind: 'scale', label: 'רוגע', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'calm'},
      {kind: 'scale', label: 'נינוחות', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'body-ease'},
      {kind: 'scale', label: 'נשימה', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'breath'},
      {kind: 'scale', label: 'בהירות', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'clarity'},
      {kind: 'scale', label: 'ריכוז', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'focus'},
      {kind: 'scale', label: 'חיוניות', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'vitality'},
      {kind: 'scale', label: 'שינה', low: 'נמוך', high: 'גבוה', min: 0, max: 10, required: false, key: 'sleep'},
      {kind: 'choice', label: 'בחירה', options: ['כן', 'לא'], required: false},
      {kind: 'text', label: 'הערה סיום', required: false},
    ],
  }})
  await payload.create({collection: 'lessons', data: {
    course: comparisonCourse.id, title: 'Comparison lesson', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  await payload.update({collection: 'courses', id: comparisonCourse.id, data: {state: 'published'}})
  const comparisonLearner = await learner('survey-comparison', true)
  const comparisonOther = await learner('survey-comparison-other', true)
  const comparisonOutsider = await learner('survey-comparison-outsider', false)
  await enrollStudent(db, {email: 'survey-comparison@example.invalid', name: 'survey-comparison', source: 'manual', courseIds: [comparisonCourse.id]})
  await enrollStudent(db, {email: 'survey-comparison-other@example.invalid', name: 'survey-comparison-other', source: 'manual', courseIds: [comparisonCourse.id]})
  const comparisonForm = (await readLearnerSurvey(db, comparisonLearner.id, comparisonCourse.id))!
  assert.equal(await readLearnerSurveyComparison(db, comparisonLearner, comparisonCourse.id), null)
  assert.equal(await readLearnerSurveyComparison(db, comparisonOutsider, comparisonCourse.id), null)
  assert.equal(await submitSurvey(db, comparisonLearner, comparisonCourse.id, 'before', {
    skip: false, version: comparisonForm.versions.before, answers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 'פתיחה'],
  }), 'ok')
  assert.equal(await readLearnerSurveyComparison(db, comparisonLearner, comparisonCourse.id), null, 'no comparison before closing submit')
  assert.equal(await submitSurvey(db, comparisonLearner, comparisonCourse.id, 'after', {
    skip: false, version: comparisonForm.versions.after, answers: [10, 9, 8, 7, 6, 5, 4, 3, null, 'כן', 'סיום'],
  }), 'ok')
  const comparison = await readLearnerSurveyComparison(db, comparisonLearner, comparisonCourse.id)
  assert.ok(comparison)
  assert.equal(comparison.beforeMissing, false)
  assert.equal(comparison.pairs.length, 9)
  assert.deepEqual(comparison.pairs.map(pair => pair.key), ['physical', 'emotional', 'calm', 'body-ease', 'breath', 'clarity', 'focus', 'vitality', 'sleep'])
  assert.deepEqual(comparison.pairs[0], {key: 'physical', label: 'גופני', min: 0, max: 10, before: 1, after: 10, beforeIndex: 0, afterIndex: 0})
  assert.deepEqual(comparison.pairs[8], {key: 'sleep', label: 'שינה', min: 0, max: 10, before: 9, after: null, beforeIndex: 8, afterIndex: 8})
  assert.equal(await readLearnerSurveyComparison(db, comparisonOther, comparisonCourse.id), null)
  const otherForm = (await readLearnerSurvey(db, comparisonOther.id, comparisonCourse.id))!
  assert.equal(await submitSurvey(db, comparisonOther, comparisonCourse.id, 'before', {
    skip: false, version: otherForm.versions.before, answers: [0, 0, 0, 0, 0, 0, 0, 0, 0, 'אחר'],
  }), 'ok')
  assert.equal(await submitSurvey(db, comparisonOther, comparisonCourse.id, 'after', {
    skip: false, version: otherForm.versions.after, answers: [1, 1, 1, 1, 1, 1, 1, 1, 1, 'כן', ''],
  }), 'ok')
  const otherComparison = await readLearnerSurveyComparison(db, comparisonOther, comparisonCourse.id)
  assert.deepEqual(otherComparison?.pairs.map(pair => [pair.before, pair.after]), Array(9).fill([0, 1]))
  assert.deepEqual(comparison.pairs[0], {key: 'physical', label: 'גופני', min: 0, max: 10, before: 1, after: 10, beforeIndex: 0, afterIndex: 0})
  assert.equal(await readLearnerSurveyComparison(db, comparisonOutsider, comparisonCourse.id), null)
  assert.equal(await readLearnerSurveyComparison(db, {id: comparisonOther.id, role: 'admin'}, comparisonCourse.id), null)
  const missingOpeningLearner = {id: (await enrollStudent(db, {email: 'survey-comparison-missing@example.invalid', name: 'survey-comparison-missing', source: 'manual',
    courseIds: [comparisonCourse.id]})).studentId!, role: 'learner'}
  const missingForm = (await readLearnerSurvey(db, missingOpeningLearner.id, comparisonCourse.id))!
  assert.equal(await submitSurvey(db, missingOpeningLearner, comparisonCourse.id, 'before', {
    skip: true, answers: null, version: null,
  }), 'ok')
  assert.equal(await readLearnerSurveyComparison(db, missingOpeningLearner, comparisonCourse.id), null)
  assert.equal(await submitSurvey(db, missingOpeningLearner, comparisonCourse.id, 'after', {
    skip: false, version: missingForm.versions.after, answers: [0, 1, 2, 3, 4, 5, 6, 7, 8, 'לא', ''],
  }), 'ok')
  const missingOpening = await readLearnerSurveyComparison(db, missingOpeningLearner, comparisonCourse.id)
  assert.ok(missingOpening)
  assert.equal(missingOpening.beforeMissing, true)
  assert.deepEqual(missingOpening.pairs.map(pair => pair.before), [null, null, null, null, null, null, null, null, null])
  assert.deepEqual(missingOpening.pairs.map(pair => pair.after), [0, 1, 2, 3, 4, 5, 6, 7, 8])

  const race = await payload.create({collection: 'courses', data: {
    title: 'First survey response race', format: 'video', state: 'draft', surveyEnabled: true, surveyQuestions: questions,
  }})
  const writer = await db.connect()
  const editor = await db.connect()
  try {
    const {rows: [{pid}]} = await editor.query('SELECT pg_backend_pid() as pid')
    await writer.query('BEGIN')
    // Match submitSurvey's course row lock and keep the first response uncommitted.
    await writer.query('SELECT id FROM courses WHERE id=$1 FOR NO KEY UPDATE', [race.id])
    await writer.query(`INSERT INTO survey_responses(legacy_course_stage,user_id,course_id,stage,questions,answers)
      VALUES (true,$1,$2,'before',$3,$4)`, [optional.id, race.id, JSON.stringify(questions), '[2,""]'])
    const queuedEdit = assert.rejects(
      editor.query("UPDATE courses SET survey_questions='[]' WHERE id=$1", [race.id]), lockError,
    )
    // Attach a rejection handler before waiting for the editor to block.
    void queuedEdit.catch(() => {})
    let blocked = false
    for (let attempt = 0; attempt < 300 && !blocked; attempt++) {
      const {rows: [row]} = await writer.query('SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked', [pid])
      blocked = row.blocked
      if (!blocked) await setTimeout(10)
    }
    assert.ok(blocked, 'Admin edit must already be waiting when the response commits')
    await writer.query('COMMIT')
    await queuedEdit
    await assert.rejects(editor.query('UPDATE courses SET survey_enabled=false WHERE id=$1', [race.id]), lockError)
  } finally {
    await writer.query('ROLLBACK')
    writer.release()
    editor.release()
  }

  // Test user exclusion from survey reports and locking
  const testUserCourse = await payload.create({collection: 'courses', data: {
    title: 'Test user exclusion', format: 'video', state: 'draft', surveyEnabled: true, surveyClosingEnabled: true, surveyQuestions: questions, surveyQuestionsAfter: [],
  }})
  await payload.create({collection: 'lessons', data: {
    course: testUserCourse.id, title: 'Test lesson', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  await payload.update({collection: 'courses', id: testUserCourse.id, data: {state: 'published'}})

  const testLearner = {id: (await enrollStudent(db, {email: 'test-user@example.invalid', name: 'Test User', source: 'manual',
    courseIds: [testUserCourse.id]})).studentId!, role: 'learner', testUser: true}
  await db.query('UPDATE users SET test_user=true WHERE id=$1', [testLearner.id])

  const normalLearner = {id: (await enrollStudent(db, {email: 'normal-user@example.invalid', name: 'Normal User', source: 'manual',
    courseIds: [testUserCourse.id]})).studentId!, role: 'learner'}

  const testForm = (await readLearnerSurvey(db, testLearner.id, testUserCourse.id))!
  const normalFormBeforeEdit = (await readLearnerSurvey(db, normalLearner.id, testUserCourse.id))!

  // Test user submits before+after
  assert.equal(await submitSurvey(db, testLearner, testUserCourse.id, 'before', {skip: false, answers: [2, 'test feedback'], version: testForm.versions.before}), 'ok')
  assert.equal(await submitSurvey(db, testLearner, testUserCourse.id, 'after', {skip: false, answers: [1, 'test feedback'], version: testForm.versions.after}), 'ok')

  // Test user responses should NOT lock the survey: admin can still edit questions
  // and readLearnerSurvey still works for normal learner
  assert.ok(normalFormBeforeEdit)
  await payload.update({collection: 'courses', id: testUserCourse.id, data: {surveyQuestions: [{kind: 'scale', label: 'New question', low: 'Low', high: 'High', min: 0, max: 10}]}})

  // Re-read versions after the edit
  const normalFormAfterEdit = (await readLearnerSurvey(db, normalLearner.id, testUserCourse.id))!
  assert.ok(normalFormAfterEdit)
  assert.notEqual(normalFormAfterEdit.versions.before, normalFormBeforeEdit.versions.before)

  // Normal learner submits before+after with the current versions (single scale question after admin edit)
  assert.equal(await submitSurvey(db, normalLearner, testUserCourse.id, 'before', {skip: false, answers: [7], version: normalFormAfterEdit.versions.before}), 'ok')
  assert.equal(await submitSurvey(db, normalLearner, testUserCourse.id, 'after', {skip: false, answers: [8], version: normalFormAfterEdit.versions.after}), 'ok')

  // NOW the course IS locked (normal learner's responses count)
  await assert.rejects(payload.update({collection: 'courses', id: testUserCourse.id,
    data: {surveyQuestions: [{kind: 'scale', label: 'Another question', low: 'Low', high: 'High', min: 0, max: 10}]}}), /לא ניתן לכבות/)

  // readSurveyReport should exclude test user
  const testUserReport = await readSurveyReport(db, testUserCourse.id)
  assert.ok(testUserReport)
  // Only normal learner should be in the report
  assert.equal(testUserReport.rows.length, 1)
  assert.equal(testUserReport.rows[0].email, 'normal-user@example.invalid')
  assert.deepEqual(testUserReport.rows[0].before, [7])
  assert.deepEqual(testUserReport.rows[0].after, [8])

  // Survey report counts CTE should exclude test user
  const {rows: [counts]} = await db.query(`WITH ${surveyReportCountsCte} SELECT eligible, before_count, after_count FROM survey_report_counts WHERE course_id=$1`, [testUserCourse.id])
  assert.equal(counts.eligible, 1)
  assert.equal(counts.before_count, 1)
  assert.equal(counts.after_count, 1)

  // readableLessonCourses behaviour is not affected by test-user answers when survey is disabled
  const noSurveyCourse = await payload.create({collection: 'courses', data: {
    title: 'No survey course', format: 'video', state: 'draft', surveyEnabled: false, surveyQuestions: questions, surveyQuestionsAfter: [],
  }})
  await payload.create({collection: 'lessons', data: {
    course: noSurveyCourse.id, title: 'No survey lesson', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  }})
  await payload.update({collection: 'courses', id: noSurveyCourse.id, data: {state: 'published'}})

  const otherTestLearner = {id: (await enrollStudent(db, {email: 'other-test@example.invalid', name: 'Other Test', source: 'manual',
    courseIds: [noSurveyCourse.id]})).studentId!, role: 'learner', testUser: true}
  await db.query('UPDATE users SET test_user=true WHERE id=$1', [otherTestLearner.id])

  const otherNormalLearner = {id: (await enrollStudent(db, {email: 'other-normal@example.invalid', name: 'Other Normal', source: 'manual',
    courseIds: [noSurveyCourse.id]})).studentId!, role: 'learner'}

  // Insert a test user answer directly via SQL (stage 'before', answers non-null)
  await db.query(`INSERT INTO survey_responses(legacy_course_stage,user_id,course_id,stage,questions,answers) VALUES (true,$1,$2,'before',$3,$4)`,
    [otherTestLearner.id, noSurveyCourse.id, JSON.stringify(questions), JSON.stringify([5, 'test'])])

  // The normal enrolled learner with no responses should still get the course from readableLessonCourses
  const readable = await readableLessonCourses(db, otherNormalLearner.id)
  assert.deepEqual(readable, [noSurveyCourse.id])

  // New required cases
  {
    // Opening active + closing draft: showBefore works, showAfter false even after completion and even if date set
    const c1 = await payload.create({collection: 'courses', data: {
      title: 'Case opening-on closing-off', format: 'video', state: 'draft', surveyEnabled: true, surveyClosingEnabled: false,
      surveyQuestions: questions, surveyQuestionsAfter: [],
      surveyAfterOpensAt: new Date(Date.now() - 1000).toISOString(),
    }})
    const l1 = await payload.create({collection: 'lessons', data: {course: c1.id, title: 'L', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: c1.id, data: {state: 'published'}})
    const a1 = {id: (await enrollStudent(db, {email: 'case1a@example.invalid', name: 'case1a', source: 'manual', courseIds: [c1.id]})).studentId!, role: 'learner'}
    const s1 = await readLearnerSurvey(db, a1.id, c1.id)
    assert.ok(s1?.showBefore)
    assert.equal(s1?.showAfter, false)
    assert.equal(await submitSurvey(db, a1, c1.id, 'before', {skip: false, answers: [2, ''], version: s1!.versions.before}), 'ok')
    await writeProgress(db, a1, c1.id, l1.id, 'complete')
    const s1After = await readLearnerSurvey(db, a1.id, c1.id)
    assert.equal(s1After?.showAfter, false)
    // A real opening answer locks edits, but keeping closing in draft is not a toggle-off.
    await payload.update({collection: 'courses', id: c1.id, data: {
      surveyEnabled: true, surveyClosingEnabled: false,
      surveyQuestions: structuredClone(questions), surveyQuestionsAfter: [],
    }})
    await assert.rejects(payload.update({collection: 'courses', id: c1.id, data: {surveyEnabled: false}}), /לא ניתן לכבות/)
  }

  {
    // Opening draft + closing active: no opening form, no lesson gate; showAfter true immediately
    const c2 = await payload.create({collection: 'courses', data: {
      title: 'Case opening-off closing-on', format: 'video', state: 'draft', surveyEnabled: false, surveyClosingEnabled: true,
      surveyQuestions: questions, surveyQuestionsAfter: [],
    }})
    await payload.create({collection: 'lessons', data: {course: c2.id, title: 'L2', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: c2.id, data: {state: 'published'}})
    const a2 = {id: (await enrollStudent(db, {email: 'case2a@example.invalid', name: 'case2a', source: 'manual', courseIds: [c2.id]})).studentId!, role: 'learner'}
    const s2 = await readLearnerSurvey(db, a2.id, c2.id)
    assert.ok(s2)
    assert.equal(s2.showBefore, false)
    assert.equal(s2.showAfter, true)
    const readable2 = await readableLessonCourses(db, a2.id)
    assert.ok(readable2.includes(c2.id))
    assert.equal(await submitSurvey(db, a2, c2.id, 'before', {skip: false, answers: [2, ''], version: s2.versions.before}), 'forbidden')
    const {rows: [opening]} = await db.query("SELECT count(*)::int AS n FROM survey_responses WHERE user_id=$1 AND course_id=$2 AND stage='before'", [a2.id, c2.id])
    assert.equal(opening.n, 0, 'a draft opening survey must not create a response')
    assert.equal(await submitSurvey(db, a2, c2.id, 'after', {skip: false, answers: [4, ''], version: s2.versions.after}), 'ok')
    // A real closing answer locks edits, but an unchanged draft opening toggle is still allowed.
    await payload.update({collection: 'courses', id: c2.id, data: {
      surveyEnabled: false, surveyClosingEnabled: true,
      surveyQuestions: structuredClone(questions), surveyQuestionsAfter: [],
    }})
    await assert.rejects(payload.update({collection: 'courses', id: c2.id, data: {surveyClosingEnabled: false}}), /לא ניתן לכבות/)
  }

  {
    // Both draft: neither form, no lesson gate (unless locked - follow existing readableLessonCourses rules)
    const c3 = await payload.create({collection: 'courses', data: {
      title: 'Case both-off', format: 'video', state: 'draft', surveyEnabled: false, surveyClosingEnabled: false,
      surveyQuestions: questions, surveyQuestionsAfter: [],
    }})
    await payload.create({collection: 'lessons', data: {course: c3.id, title: 'L3', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: c3.id, data: {state: 'published'}})
    const a3 = {id: (await enrollStudent(db, {email: 'case3a@example.invalid', name: 'case3a', source: 'manual', courseIds: [c3.id]})).studentId!, role: 'learner'}
    const s3 = await readLearnerSurvey(db, a3.id, c3.id)
    assert.equal(s3, null)
    const readable3 = await readableLessonCourses(db, a3.id)
    assert.ok(readable3.includes(c3.id))
    // Locked (real response exists) + both draft: follow existing readableLessonCourses rules.
    const locker = {id: (await enrollStudent(db, {email: 'case3-locker@example.invalid', name: 'case3-locker', source: 'manual', courseIds: [c3.id]})).studentId!, role: 'learner'}
    await db.query(`INSERT INTO survey_responses(legacy_course_stage,user_id,course_id,stage,questions,answers) VALUES (true,$1,$2,'before',$3,$4)`,
      [locker.id, c3.id, JSON.stringify(questions), JSON.stringify([5, 'x'])])
    const readable3Locked = await readableLessonCourses(db, a3.id)
    assert.equal(readable3Locked.includes(c3.id), false)
  }

  {
    // Both active, opening not resolved: opening shown first; after submit forbidden
    const c4 = await payload.create({collection: 'courses', data: {
      title: 'Case both-on', format: 'video', state: 'draft', surveyEnabled: true, surveyClosingEnabled: true,
      surveyQuestions: questions, surveyQuestionsAfter: [],
    }})
    await payload.create({collection: 'lessons', data: {course: c4.id, title: 'L4', position: 1, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: c4.id, data: {state: 'published'}})
    const a4 = {id: (await enrollStudent(db, {email: 'case4a@example.invalid', name: 'case4a', source: 'manual', courseIds: [c4.id]})).studentId!, role: 'learner'}
    const s4 = await readLearnerSurvey(db, a4.id, c4.id)
    assert.ok(s4?.showBefore)
    assert.equal(s4?.showAfter, true)
    assert.equal(await submitSurvey(db, a4, c4.id, 'after', {skip: false, answers: [1, ''], version: s4!.versions.after}), 'forbidden')
  }

  console.log('PASS PostgreSQL survey gating, immutable question set, concurrent submissions and admin edits, report handler access, CSV and once-ever outbox keys, test user exclusion.')
} finally {
  await payload.destroy()
}
