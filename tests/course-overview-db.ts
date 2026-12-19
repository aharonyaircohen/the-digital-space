import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {getPayload} from 'payload'
import config from '../payload.config'
import {loadCourseOverview, percent, type CourseOverview} from '../admin/course-overview'
import {enrollStudent} from '../students/postgres'
import {surveyReport} from '../surveys/domain'
import {readSurveyReport} from '../surveys/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const nonce = randomBytes(3).toString('hex')
const paidAt = new Date('2026-11-29T18:00:00.000Z')
const questions = JSON.stringify([{kind: 'scale', label: 'שאלה סינתטית', low: 'נמוך', high: 'גבוה', min: 0, max: 10}])

const emailOf = (label: string) => `s2-${label}-${stamp}-${nonce}@example.invalid`

async function learner(label: string, courseId: number) {
  const result = await enrollStudent(db, {
    email: emailOf(label), name: 'לומד סינתטי ' + label, source: 'manual', courseIds: [courseId],
  })
  assert.ok(result.studentId)
  return result.studentId
}

async function insertConsent(courseId: number, email: string) {
  await db.query(
    `INSERT INTO course_consents (first_name, last_name, email, course_id, slug, wording_version, wording, created_at, updated_at)
     VALUES ('סינתטי', 'בדיקה', $1, $2, 's2-overview', 'v1', 'synthetic wording', now(), now())`,
    [email, courseId],
  )
}

async function insertPayment(fields: {
  provider: 'grow' | 'coupon'
  transactionId: string
  courseId: number
  email: string
  paidAt: Date | null
  refundedAt?: Date | null
  outcome?: string
}) {
  await db.query(
    `INSERT INTO payments (
       provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id,
       outcome, approve_status, paid_at, refunded_at)
     VALUES ($1, $2, 's2-proof', 'לומד סינתטי', $3, $3, $4, $5, 'not_configured', $6, $7)`,
    [
      fields.provider, fields.transactionId, fields.email, fields.courseId,
      fields.outcome ?? 'enrolled', fields.paidAt, fields.refundedAt ?? null,
    ],
  )
}

function assertNoPii(value: unknown, emails: string[]) {
  const json = JSON.stringify(value)
  for (const email of emails) assert.equal(json.includes(email), false, 'overview leaked ' + email)
  assert.equal(/@example\.invalid/.test(json), false)
}

try {
  const empty = await payload.create({collection: 'courses', data: {title: 'S2 empty ' + stamp, format: 'document', state: 'draft'}})
  const emptyOverview = await loadCourseOverview(db, empty.id as number)
  assert.equal(emptyOverview.elapsedMs < 300, true, 'empty course overview took ' + emptyOverview.elapsedMs + 'ms')
  assert.equal(emptyOverview.courses.length, 1)
  const blank = emptyOverview.courses[0]
  assert.equal(blank.id, empty.id)
  assert.deepEqual(blank.funnel, {
    consents: 0, growPayments: 0, couponPayments: 0, activeEnrollments: 0, signedIn: 0,
    beforeCount: 0, beforePercent: 0, afterCount: 0, afterPercent: 0, unsubscribed: 0,
  })
  assert.equal(blank.sentTotal, 0)
  assert.deepEqual(blank.templates, [])

  const course = await payload.create({collection: 'courses', data: {title: 'S2 funnel ' + stamp, format: 'document', state: 'draft'}})
  const other = await payload.create({collection: 'courses', data: {title: 'S2 other ' + stamp, format: 'document', state: 'draft'}})
  const courseId = course.id as number
  const otherId = other.id as number

  const bound = await learner('bound', courseId)
  const sessioned = await learner('session', courseId)
  const password = await learner('password', courseId)
  const plain = await learner('plain', courseId)
  const revoked = await learner('revoked', courseId)
  const skipFormer = await learner('skip-former', courseId)
  const otherLearner = await learner('other', otherId)

  await db.query('UPDATE users SET google_subject=$2, google_bound_at=now() WHERE id=$1', [bound, 's2-sub-' + stamp])
  const sessionHash = ('s2' + nonce + 'session').padEnd(64, '0').slice(0, 64)
  await db.query(
    `INSERT INTO google_learner_sessions (session_hash, user_id, session_generation, idle_until, expires_at)
     VALUES ($1, $2, $1, now() + interval '1 hour', now() + interval '1 day')`,
    [sessionHash, sessioned],
  )
  await db.query(
    `INSERT INTO users_sessions (_order, _parent_id, id, created_at, expires_at)
     VALUES (0, $1, $2, now(), now() + interval '1 day')`,
    [password, 's2-user-session-' + stamp],
  )
  await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2', [revoked, courseId])
  await db.query('UPDATE enrollments SET revoked_at=now() WHERE user_id=$1 AND course_id=$2', [skipFormer, courseId])
  await db.query('UPDATE enrollments SET emails_unsubscribed_at=now() WHERE user_id=$1 AND course_id=$2', [plain, courseId])

  await insertConsent(courseId, emailOf('consent-one'))
  await insertConsent(courseId, emailOf('consent-two'))
  await insertConsent(otherId, emailOf('consent-other'))

  await insertPayment({provider: 'grow', transactionId: `s2-grow-ok-${stamp}`, courseId, email: emailOf('pay-grow'), paidAt})
  await insertPayment({
    provider: 'grow', transactionId: `s2-grow-unpaid-${stamp}`, courseId, email: emailOf('pay-unpaid'),
    paidAt: null, outcome: 'not_paid',
  })
  await insertPayment({
    provider: 'grow', transactionId: `s2-grow-refund-${stamp}`, courseId, email: emailOf('pay-refund'),
    paidAt, refundedAt: new Date('2026-11-29T19:00:00.000Z'), outcome: 'refunded_access_kept',
  })
  await insertPayment({provider: 'coupon', transactionId: `coupon:${courseId}:${emailOf('pay-coupon')}`, courseId, email: emailOf('pay-coupon'), paidAt})
  await insertPayment({
    provider: 'grow', transactionId: `s2-grow-review-${stamp}`, courseId, email: emailOf('pay-review'),
    paidAt, outcome: 'needs_review',
  })
  await insertPayment({
    provider: 'grow', transactionId: `s2-grow-already-${stamp}`, courseId, email: emailOf('pay-already'),
    paidAt, outcome: 'already_enrolled',
  })
  await insertPayment({provider: 'grow', transactionId: `s2-grow-other-${stamp}`, courseId: otherId, email: emailOf('pay-other'), paidAt})

  await db.query(
    `INSERT INTO survey_responses (legacy_course_stage,user_id, course_id, stage, questions, answers) VALUES
      (true,$1, $5, 'before', $6, '[1]'),
      (true,$2, $5, 'before', $6, '[2]'),
      (true,$3, $5, 'after', $6, '[3]'),
      (true,$4, $5, 'before', $6, '[4]'),
      (true,$7, $8, 'before', $6, '[5]'),
      (true,$9, $5, 'before', $6, NULL),
      (true,$10, $5, 'before', $6, NULL)`,
    [bound, sessioned, bound, revoked, courseId, questions, otherLearner, otherId, password, skipFormer],
  )

  const welcome = await payload.create({
    collection: 'course-emails', overrideAccess: true,
    data: {course: courseId, key: 's2-welcome-' + stamp, title: 'ברוכים הבאים (סינתטי)', trigger: 'enrollment', status: 'draft', subject: 'נושא', body: 'שלום'},
  })
  const reminder = await payload.create({
    collection: 'course-emails', overrideAccess: true,
    data: {course: courseId, key: 's2-reminder-' + stamp, title: 'תזכורת (סינתטי)', trigger: 'enrollment', status: 'draft', subject: 'נושא', body: 'שלום'},
  })
  await payload.create({
    collection: 'course-emails', overrideAccess: true,
    data: {course: otherId, key: 's2-other-' + stamp, title: 'אחר (סינתטי)', trigger: 'enrollment', status: 'draft', subject: 'נושא', body: 'שלום'},
  })

  const insertSend = (templateId: number, userId: number, status: string) => db.query(
    `INSERT INTO email_sends (course_email_id, user_id, course_id, status, attempts)
     VALUES ($1, $2, $3, $4, 1)`,
    [templateId, userId, courseId, status],
  )
  await insertSend(welcome.id as number, bound, 'sent')
  await insertSend(welcome.id as number, sessioned, 'sending')
  await insertSend(welcome.id as number, password, 'failed')
  await insertSend(welcome.id as number, plain, 'dead')
  await insertSend(reminder.id as number, bound, 'unknown')
  await insertSend(reminder.id as number, sessioned, 'expired')

  const overview = await loadCourseOverview(db, courseId)
  assert.equal(overview.elapsedMs < 300, true, 'course overview took ' + overview.elapsedMs + 'ms')
  assert.equal(overview.courses.length, 1)
  const card: CourseOverview = overview.courses[0]
  assert.equal(card.id, courseId)
  assert.equal(card.funnel.consents, 2)
  assert.equal(card.funnel.growPayments, 2, 'enrolled + already_enrolled; needs_review is excluded')
  assert.equal(card.funnel.couponPayments, 1)
  assert.equal(card.funnel.activeEnrollments, 4)
  assert.equal(card.funnel.signedIn, 3)
  assert.equal(card.funnel.beforeCount, 3, 'includes the revoked enrollee; excludes skips')
  assert.equal(card.funnel.beforePercent, 60)
  assert.equal(card.funnel.afterCount, 1)
  assert.equal(card.funnel.afterPercent, 20)
  assert.equal(card.funnel.unsubscribed, 1)
  assert.equal(card.templates.length, 2)
  assert.equal(card.sentTotal, 1)

  const reportData = await readSurveyReport(db, courseId)
  assert.ok(reportData)
  const report = surveyReport(reportData.beforeQuestions, reportData.rows, reportData.afterQuestions)
  assert.equal(card.funnel.beforeCount, report.before.count)
  assert.equal(card.funnel.afterCount, report.after.count)
  assert.equal(card.funnel.beforePercent, percent(report.before.count, report.eligible))
  assert.equal(card.funnel.afterPercent, percent(report.after.count, report.eligible))
  const byKey = Object.fromEntries(card.templates.map(template => [template.title.includes('תזכורת') ? 'reminder' : 'welcome', template]))
  assert.deepEqual(
    {sent: byKey.welcome.sent, pending: byKey.welcome.pending, failed: byKey.welcome.failed, dead: byKey.welcome.dead, unknown: byKey.welcome.unknown, expired: byKey.welcome.expired},
    {sent: 1, pending: 1, failed: 1, dead: 1, unknown: 0, expired: 0},
  )
  assert.deepEqual(
    {sent: byKey.reminder.sent, pending: byKey.reminder.pending, failed: byKey.reminder.failed, dead: byKey.reminder.dead, unknown: byKey.reminder.unknown, expired: byKey.reminder.expired},
    {sent: 0, pending: 0, failed: 0, dead: 0, unknown: 1, expired: 1},
  )

  const emails = ['bound', 'session', 'password', 'plain', 'revoked', 'skip-former', 'other', 'consent-one', 'consent-two', 'consent-other', 'pay-grow', 'pay-unpaid', 'pay-refund', 'pay-coupon', 'pay-review', 'pay-already', 'pay-other'].map(emailOf)
  assertNoPii(overview, emails)

  const dashboard = await loadCourseOverview(db)
  assert.equal(dashboard.elapsedMs < 300, true, 'dashboard overview took ' + dashboard.elapsedMs + 'ms')
  const listed = dashboard.courses.find(row => row.id === courseId)
  assert.ok(listed)
  assert.deepEqual(listed.funnel, card.funnel)
  assert.deepEqual(listed.templates, [], 'dashboard must not load per-template detail')
  assert.equal(listed.sentTotal, card.sentTotal)
  assert.equal(listed.sentTotal, card.templates.reduce((total, template) => total + template.sent, 0))
  const isolated = dashboard.courses.find(row => row.id === otherId)
  assert.ok(isolated)
  assert.equal(isolated.funnel.consents, 1)
  assert.equal(isolated.funnel.growPayments, 1)
  assert.equal(isolated.funnel.couponPayments, 0)
  assert.equal(isolated.funnel.activeEnrollments, 1)
  assertNoPii(dashboard, emails)

  // Team test users (users.test_user) are excluded from every funnel count that
  // joins users or carries a user_id: enrollments, signed-in, unsubscribed,
  // survey counts and payments.
  const qaCourse = await payload.create({collection: 'courses', data: {title: 'S2 test user ' + stamp, format: 'document', state: 'draft'}})
  const qaCourseId = qaCourse.id as number
  await learner('qa-normal', qaCourseId)
  const qaTest = await learner('qa-test', qaCourseId)
  await db.query('UPDATE users SET test_user=true WHERE id=$1', [qaTest])
  await db.query('UPDATE enrollments SET emails_unsubscribed_at=now() WHERE user_id=$1 AND course_id=$2', [qaTest, qaCourseId])
  await db.query(
    `INSERT INTO survey_responses (legacy_course_stage,user_id, course_id, stage, questions, answers) VALUES
      (true,$1, $2, 'before', $3, '[7]'),
      (true,$1, $2, 'after', $3, '[8]')`,
    [qaTest, qaCourseId, questions],
  )
  await db.query(
    `INSERT INTO payments (provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id,
       user_id, outcome, approve_status, paid_at)
     VALUES ('grow', $1, 's2-proof', 'לומד סינתטי', $2, $2, $3, $4, 'enrolled', 'not_configured', $5)`,
    [`s2-qa-pay-${stamp}`, emailOf('qa-pay'), qaCourseId, qaTest, paidAt],
  )
  // Test user consent (by email) - should be excluded from funnel.consents
  await db.query(
    `INSERT INTO course_consents (first_name, last_name, email, course_id, slug, wording_version, wording, created_at, updated_at)
     VALUES ('סינתטי', 'בדיקה', $1, $2, 's2-overview', 'v1', 'synthetic wording', now(), now())`,
    [emailOf('qa-test'), qaCourseId],
  )
  // Test user email sends - should be excluded from templates and sentTotal
  const qaWelcome = await payload.create({
    collection: 'course-emails', overrideAccess: true,
    data: {course: qaCourseId, key: 's2-qa-welcome-' + stamp, title: 'QA Welcome (סינתטי)', trigger: 'enrollment', status: 'draft', subject: 'נושא', body: 'שלום'},
  })
  await db.query(
    `INSERT INTO email_sends (course_email_id, user_id, course_id, status, attempts)
     VALUES ($1, $2, $3, 'sent', 1)`,
    [qaWelcome.id as number, qaTest, qaCourseId],
  )
  const qaOverview = await loadCourseOverview(db, qaCourseId)
  const qaCard = qaOverview.courses.find(row => row.id === qaCourseId)
  assert.ok(qaCard)
  assert.deepEqual(qaCard.funnel, {
    consents: 0, growPayments: 0, couponPayments: 0, activeEnrollments: 1, signedIn: 0,
    beforeCount: 0, beforePercent: 0, afterCount: 0, afterPercent: 0, unsubscribed: 0,
  }, 'only the non-test enrollee is counted; the test user is excluded everywhere')
  // Verify test user email sends are excluded from template buckets and sentTotal
  assert.equal(qaCard.templates.length, 1, 'only the welcome template for qaCourseId')
  assert.equal(qaCard.templates[0].sent, 0, 'test user send excluded from template sent count')
  assert.equal(qaCard.sentTotal, 0, 'test user send excluded from course sentTotal')
  const qaReport = await readSurveyReport(db, qaCourseId)
  assert.ok(qaReport)
  assert.equal(qaReport.locked, false, 'a test-user response never locks the question set')
  assert.deepEqual(qaReport.rows.map(row => row.email), [emailOf('qa-normal')])
  assertNoPii(qaOverview, [emailOf('qa-normal'), emailOf('qa-test'), emailOf('qa-pay')])

  // Missing recording-link warnings: every unlinked day-N template, and only it.
  const warnCourse = await payload.create({collection: 'courses', data: {title: 'S2 warnings ' + stamp, format: 'document', state: 'draft'}})
  const warnCourseId = warnCourse.id as number
  const warnLesson = await payload.create({collection: 'lessons', data: {course: warnCourseId, title: 'Synthetic recording', position: 1,
    state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    body: {root: {type: 'root', direction: 'rtl', format: '', indent: 0, version: 1, children: [
      {type: 'paragraph', version: 1, children: [{type: 'text', version: 1, text: 'Synthetic lesson body'}]},
    ]}}}})
  const warningEmail = (key: string, extra: Record<string, unknown> = {}) => payload.create({
    collection: 'course-emails', overrideAccess: true,
    data: {course: warnCourseId, key, title: key + ' (סינתטי)', trigger: 'scheduled', status: 'draft',
      sendAt: new Date().toISOString(), subject: 'נושא', body: 'שלום', ...extra},
  })
  await warningEmail('day-1')
  await warningEmail('day-2', {requiresLesson: warnLesson.id})
  await warningEmail('day-3')
  await warningEmail('welcome')
  const warnOverview = await loadCourseOverview(db, warnCourseId)
  const warnCard = warnOverview.courses[0]
  const warnByKey = Object.fromEntries(warnCard.templates.map(template => [template.key, template]))
  assert.equal(warnByKey['day-1'].missingRecordingLink, true, 'an unlinked day-N template warns')
  assert.equal(warnByKey['day-2'].missingRecordingLink, false, 'a linked day-N template does not warn')
  assert.equal(warnByKey['day-3'].missingRecordingLink, true, 'draft/future day-N templates still warn')
  assert.equal(warnByKey.welcome.missingRecordingLink, false)
  assert.deepEqual(
    {sent: warnByKey['day-1'].sent, pending: warnByKey['day-1'].pending, failed: warnByKey['day-1'].failed,
      dead: warnByKey['day-1'].dead, unknown: warnByKey['day-1'].unknown, expired: warnByKey['day-1'].expired},
    {sent: 0, pending: 0, failed: 0, dead: 0, unknown: 0, expired: 0},
    'the warning adds no count bucket',
  )
  assertNoPii(warnOverview, [emailOf('qa-normal')])

  console.log('PASS course overview funnel, email buckets, zero-data card, timing and no PII.')
} finally {
  await payload.destroy()
}
