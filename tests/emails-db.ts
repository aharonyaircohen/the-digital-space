import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import type { EmailConfig } from '../emails/config'
import { unsubscribeUrl, verifyUnsubscribe } from '../emails/links'
import { masaCycle2Emails } from '../emails/masa-cycle2'
import { logProvider, type EmailProvider, type SendResult } from '../emails/provider'
import { maxSendAttempts, unsubscribeEnrollment, workEmails } from '../emails/worker'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const secret = 'synthetic-email-link-secret-0123456789'
const settings: EmailConfig = {enabled: true, provider: 'brevo', allowlist: null, serverURL: 'https://test.example.invalid', linkSecret: secret}
const hour = 3_600_000

function fakeProvider(result: (to: string) => SendResult = () => ({ok: true, messageId: 'synthetic'})) {
  const sent: string[] = []
  const provider: EmailProvider = {name: 'fake', dryRun: false, async send(email) {
    sent.push(`${email.to.email}:${email.tags[1]}`)
    assert.match(email.html, /dir="rtl"/)
    assert.match(email.html, /\/emails\/unsubscribe\?u=/)
    return result(email.to.email)
  }}
  return {provider, sent}
}

try {
  const course = await payload.create({collection: 'courses', data: {title: 'Email proof', format: 'video', state: 'draft'}})
  await payload.create({collection: 'lessons', data: {course: course.id, title: 'Email lesson', position: 1, state: 'published',
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  const learner = async (name: string) => (await enrollStudent(db, {email: name + '@example.invalid', name: name + ' Fixture', source: 'manual', courseIds: [course.id]})).studentId!
  const [one, two, revoked, disabled] = [await learner('email-one'), await learner('email-two'), await learner('email-revoked'), await learner('email-disabled')]
  await db.query("UPDATE enrollments SET revoked_at=now() WHERE user_id=$1", [revoked])
  await db.query('UPDATE users SET disabled=true WHERE id=$1', [disabled])

  // Approving incomplete copy is rejected; drafts never send.
  const make = (data: Record<string, unknown>) => payload.create({collection: 'course-emails', overrideAccess: true,
    data: {course: course.id, subject: 'נושא', body: 'שלום {{firstName}}', ...data} as never})
  await assert.rejects(make({key: 'blocked', title: 'Blocked', trigger: 'enrollment', status: 'approved', body: 'זום: [[חסר]]'}), /אי אפשר לאשר/)
  await assert.rejects(make({key: 'no-time', title: 'No time', trigger: 'scheduled', status: 'draft'}), /מועד שליחה/)
  await make({key: 'draft', title: 'Draft', trigger: 'enrollment', status: 'draft'})
  const welcome = await make({key: 'welcome', title: 'Welcome', trigger: 'enrollment', status: 'approved', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'})

  // Learners enrolled before the welcome existed get it once (deliberate catch-up). Concurrent runs send
  // each enrollment email exactly once; reruns send nothing.
  const first = fakeProvider()
  await Promise.all([workEmails(db, settings, first.provider), workEmails(db, settings, first.provider), workEmails(db, settings, first.provider)])
  assert.deepEqual(first.sent.sort(), ['email-one@example.invalid:welcome', 'email-two@example.invalid:welcome'])
  const again = fakeProvider()
  await workEmails(db, settings, again.provider)
  assert.deepEqual(again.sent, [])
  const {rows: log} = await db.query('SELECT user_id, status, attempts, sent_at IS NOT NULL AS sent FROM email_sends WHERE course_email_id=$1 ORDER BY user_id', [welcome.id])
  assert.deepEqual(log, [{user_id: one, status: 'sent', attempts: 1, sent: true}, {user_id: two, status: 'sent', attempts: 1, sent: true}])

  // A new enrollment gets the welcome on the next run; disabled sending and dry runs record nothing.
  const late = await learner('email-late')
  assert.equal((await workEmails(db, {...settings, enabled: false}, fakeProvider().provider)).disabled, true)
  const dry = await workEmails(db, settings, logProvider)
  assert.equal(dry.dryRun, true)
  assert.equal(dry.templates[`${course.id}:welcome`].due, 1)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM email_sends WHERE user_id=$1', [late])).rows[0].n, 0)
  const allowlisted = fakeProvider()
  await workEmails(db, {...settings, allowlist: ['someone-else@example.invalid']}, allowlisted.provider)
  assert.deepEqual(allowlisted.sent, [])
  const lateRun = fakeProvider()
  await workEmails(db, {...settings, allowlist: ['email-late@example.invalid']}, lateRun.provider)
  assert.deepEqual(lateRun.sent, ['email-late@example.invalid:welcome'])

  // Scheduled emails wait for their time, reach everyone enrolled before the window closes, then stop.
  const now = Date.now()
  await make({key: 'opening', title: 'Opening', trigger: 'scheduled', status: 'approved',
    sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
  const early = fakeProvider()
  await workEmails(db, settings, early.provider, new Date(now - 2 * hour))
  assert.deepEqual(early.sent, [])
  const unsubscribed = await learner('email-unsubscribed')
  const link = new URL(unsubscribeUrl(settings.serverURL!, secret, unsubscribed, course.id))
  const verified = verifyUnsubscribe(secret, link.searchParams)!
  assert.equal(await unsubscribeEnrollment(db, verified.userId, verified.courseId), true)
  assert.equal(await unsubscribeEnrollment(db, verified.userId, verified.courseId), false)
  const onTime = fakeProvider()
  await workEmails(db, settings, onTime.provider)
  assert.deepEqual(onTime.sent.filter(item => item.endsWith(':opening')).sort(),
    ['email-late@example.invalid:opening', 'email-one@example.invalid:opening', 'email-two@example.invalid:opening'])
  assert.ok(!onTime.sent.some(item => item.startsWith('email-unsubscribed')))
  const catchUp = await learner('email-catch-up')
  const afterClose = fakeProvider()
  await workEmails(db, settings, afterClose.provider, new Date(now + 2 * hour))
  assert.deepEqual(afterClose.sent, ['email-catch-up@example.invalid:welcome'])
  const lateCatchUp = fakeProvider()
  await workEmails(db, settings, lateCatchUp.provider)
  assert.deepEqual(lateCatchUp.sent, ['email-catch-up@example.invalid:opening'])
  assert.ok(catchUp)

  // Transient failures retry after a delay up to the cap; permanent failures stop at once.
  await make({key: 'flaky', title: 'Flaky', trigger: 'enrollment', status: 'approved'})
  const flaky = fakeProvider(to => to.startsWith('email-one') ? {ok: false, code: 'http_400', permanent: true} : {ok: false, code: 'http_503', permanent: false})
  await workEmails(db, settings, flaky.provider)
  const statuses = async () => Object.fromEntries((await db.query(`SELECT u.email, s.status, s.attempts, s.last_error FROM email_sends s JOIN users u ON u.id=s.user_id
    JOIN course_emails t ON t.id=s.course_email_id WHERE t.key='flaky' AND t.course_id=$1`, [course.id])).rows.map(row => [row.email, row]))
  assert.equal((await statuses())['email-one@example.invalid'].status, 'dead')
  assert.equal((await statuses())['email-two@example.invalid'].status, 'failed')
  const immediate = fakeProvider()
  await workEmails(db, settings, immediate.provider)
  assert.ok(!immediate.sent.some(item => item.endsWith(':flaky')), 'retries wait for next_attempt_at')
  for (let attempt = 2; attempt <= maxSendAttempts + 1; attempt++) {
    await db.query("UPDATE email_sends SET next_attempt_at=now()-interval '1 second' WHERE status='failed'")
    await workEmails(db, settings, flaky.provider)
  }
  const final = (await statuses())['email-two@example.invalid']
  assert.deepEqual({status: final.status, attempts: final.attempts, last_error: final.last_error}, {status: 'dead', attempts: maxSendAttempts, last_error: 'http_503'})
  assert.equal(flaky.sent.filter(item => item === 'email-one@example.invalid:flaky').length, 1)

  // The cycle-2 seed data is valid for the collection as drafts.
  for (const email of masaCycle2Emails) {
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {course: course.id, key: 'seed-' + email.key, title: email.title,
      status: 'draft', trigger: email.trigger, sendAt: email.sendAt?.toISOString(), sendUntil: email.sendUntil?.toISOString(),
      subject: email.subject, body: email.body, ctaLabel: email.ctaLabel, ctaUrl: email.ctaUrl}})
  }
  assert.equal((await payload.count({collection: 'course-emails', where: {key: {like: 'seed-'}}, overrideAccess: true})).totalDocs, masaCycle2Emails.length)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM course_emails WHERE course_id=$1 AND status='approved' AND key LIKE 'seed-%'", [course.id])).rows[0].n, 0)
  console.log('PASS course emails: once-only delivery, late enrollees, windows, unsubscribe, allowlist, dry run, retries and cycle-2 drafts.')
} finally {
  await payload.destroy()
}
