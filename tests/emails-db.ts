import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import type { EmailConfig } from '../emails/config'
import { unsubscribeUrl, verifyUnsubscribe } from '../emails/links'
import { masaCycle2Emails } from '../emails/masa-cycle2'
import { logProvider, type EmailProvider, type SendResult } from '../emails/provider'
import { emailHealth, holdInterruptedSends, maxSendAttempts, resolveEmailSend, unsubscribeEnrollment, workEmails } from '../emails/worker'
import { down as courseEmailsDown } from '../migrations/20261129_174305_course_emails'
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

  // Clearly-not-accepted failures (429, connect refused) retry after a delay up to the cap and never
  // before next_attempt_at; rejections stop at once.
  await make({key: 'flaky', title: 'Flaky', trigger: 'enrollment', status: 'approved'})
  const flaky = fakeProvider(to => to.startsWith('email-one') ? {ok: false, code: 'http_400', outcome: 'rejected'} : {ok: false, code: 'http_429', outcome: 'retry'})
  await workEmails(db, settings, flaky.provider)
  const statuses = async (key: string) => Object.fromEntries((await db.query(`SELECT u.email, s.id, s.status, s.attempts, s.last_error, s.idempotency_key
    FROM email_sends s JOIN users u ON u.id=s.user_id JOIN course_emails t ON t.id=s.course_email_id WHERE t.key=$2 AND t.course_id=$1`, [course.id, key])).rows.map(row => [row.email, row]))
  assert.equal((await statuses('flaky'))['email-one@example.invalid'].status, 'dead')
  assert.equal((await statuses('flaky'))['email-two@example.invalid'].status, 'failed')
  const immediate = fakeProvider()
  await workEmails(db, settings, immediate.provider)
  assert.ok(!immediate.sent.some(item => item.endsWith(':flaky')), 'retries wait for next_attempt_at')
  // Even a run that believes it is later cannot claim a retry before the database clock reaches next_attempt_at.
  const futureRun = fakeProvider()
  await workEmails(db, settings, futureRun.provider, new Date(Date.now() + 2 * hour))
  assert.ok(!futureRun.sent.some(item => item.endsWith(':flaky')), 'the retry claim checks next_attempt_at against the current time')
  for (let attempt = 2; attempt <= maxSendAttempts + 1; attempt++) {
    await db.query("UPDATE email_sends SET next_attempt_at=now()-interval '1 second' WHERE status='failed'")
    await workEmails(db, settings, flaky.provider)
  }
  const final = (await statuses('flaky'))['email-two@example.invalid']
  assert.deepEqual({status: final.status, attempts: final.attempts, last_error: final.last_error}, {status: 'dead', attempts: maxSendAttempts, last_error: 'http_429'})
  assert.equal(flaky.sent.filter(item => item === 'email-one@example.invalid:flaky').length, 1)

  // Ambiguous outcomes are held as unknown: never retried, flagged in health, resolved by an admin.
  await make({key: 'ambiguous', title: 'Ambiguous', trigger: 'enrollment', status: 'approved'})
  const ambiguous = fakeProvider(to => to.startsWith('email-one') ? {ok: false, code: 'timeout', outcome: 'unknown'} : {ok: false, code: 'http_502', outcome: 'unknown'})
  await workEmails(db, settings, ambiguous.provider)
  const held = await statuses('ambiguous')
  assert.equal(held['email-one@example.invalid'].status, 'unknown')
  assert.equal(held['email-two@example.invalid'].last_error, 'http_502')
  await db.query("UPDATE email_sends SET next_attempt_at=now()-interval '1 hour' WHERE status='unknown'")
  const noResend = fakeProvider()
  await workEmails(db, settings, noResend.provider)
  assert.ok(!noResend.sent.some(item => item.endsWith(':ambiguous')), 'unknown outcomes are never resent automatically')
  assert.ok((await emailHealth(db)).unknown >= 2)
  assert.equal(await resolveEmailSend(db, held['email-one@example.invalid'].id, 'sent'), true)
  assert.equal(await resolveEmailSend(db, held['email-one@example.invalid'].id, 'resend'), false, 'a confirmed send cannot be released')
  assert.equal(await resolveEmailSend(db, held['email-two@example.invalid'].id, 'resend'), true)
  const released = fakeProvider()
  const keys: string[] = []
  released.provider.send = async email => { released.sent.push(`${email.to.email}:${email.tags[1]}`); keys.push(email.idempotencyKey); return {ok: true, messageId: 'synthetic'} }
  await workEmails(db, settings, released.provider)
  assert.ok(released.sent.includes('email-two@example.invalid:ambiguous'))
  assert.ok(!released.sent.includes('email-one@example.invalid:ambiguous'))
  assert.ok(keys.includes(held['email-two@example.invalid'].idempotency_key), 'a released send keeps its idempotency key')
  const resolved = await statuses('ambiguous')
  assert.deepEqual([resolved['email-one@example.invalid'].status, resolved['email-two@example.invalid'].status], ['sent', 'sent'])
  // A delivery interrupted mid-send is held as unknown after the stuck threshold, and health reports it until then.
  await db.query("UPDATE email_sends SET status='sending', updated_at=now()-interval '1 hour' WHERE id=$1", [resolved['email-one@example.invalid'].id])
  assert.equal((await emailHealth(db)).stuck, 1)
  assert.equal(await holdInterruptedSends(db), 1)
  assert.equal((await statuses('ambiguous'))['email-one@example.invalid'].last_error, 'interrupted')
  await db.query("UPDATE email_sends SET status='sent' WHERE status='unknown'")
  assert.deepEqual(await emailHealth(db), {unknown: 0, stuck: 0})

  // Eligibility and approval are rechecked when each delivery is claimed, not only when candidates are listed.
  await make({key: 'recheck', title: 'Recheck', trigger: 'enrollment', status: 'approved'})
  const recheck = fakeProvider()
  recheck.provider.send = async email => {
    recheck.sent.push(email.to.email)
    if (recheck.sent.length === 1) await db.query(`UPDATE enrollments SET emails_unsubscribed_at=now() WHERE course_id=$1
      AND user_id=(SELECT id FROM users WHERE email='email-two@example.invalid')`, [course.id])
    if (recheck.sent.length === 2) await db.query("UPDATE course_emails SET status='paused' WHERE key='recheck' AND course_id=$1", [course.id])
    return {ok: true, messageId: 'synthetic'}
  }
  await workEmails(db, settings, recheck.provider)
  assert.equal(recheck.sent.length, 2, 'pausing the template stops the rest of the run')
  assert.ok(!recheck.sent.includes('email-two@example.invalid'), 'an unsubscribe during the run is honored at claim')
  await db.query("UPDATE enrollments SET emails_unsubscribed_at=NULL WHERE course_id=$1", [course.id])

  // The window is checked against the current time at claim and again at send.
  const closing = Date.now()
  await make({key: 'closing', title: 'Closing', trigger: 'scheduled', status: 'approved',
    sendAt: new Date(closing - hour).toISOString(), sendUntil: new Date(closing + 5 * 60_000).toISOString()})
  const late2 = fakeProvider()
  await workEmails(db, settings, late2.provider, new Date(closing), () => new Date(closing + 10 * 60_000))
  assert.deepEqual(late2.sent.filter(item => item.endsWith(':closing')), [])
  const expired = (await db.query("SELECT DISTINCT s.status FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id WHERE t.key='closing' AND t.course_id=$1", [course.id])).rows
  assert.deepEqual(expired, [{status: 'expired'}])
  await db.query("UPDATE course_emails SET send_until=now()-interval '1 second' WHERE key='closing' AND course_id=$1", [course.id])
  await db.query("DELETE FROM email_sends WHERE course_email_id=(SELECT id FROM course_emails WHERE key='closing' AND course_id=$1)", [course.id])
  const staleRun = fakeProvider()
  await workEmails(db, settings, staleRun.provider, new Date(closing - 30 * 60_000))
  assert.deepEqual(staleRun.sent.filter(item => item.endsWith(':closing')), [], 'a run started before the deadline cannot claim after it')
  // The cycle-2 seed data is valid for the collection as drafts.
  for (const email of masaCycle2Emails) {
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {course: course.id, key: 'seed-' + email.key, title: email.title,
      status: 'draft', trigger: email.trigger, sendAt: email.sendAt?.toISOString(), sendUntil: email.sendUntil?.toISOString(),
      subject: email.subject, body: email.body, ctaLabel: email.ctaLabel, ctaUrl: email.ctaUrl}})
  }
  assert.equal((await payload.count({collection: 'course-emails', where: {key: {like: 'seed-'}}, overrideAccess: true})).totalDocs, masaCycle2Emails.length)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM course_emails WHERE course_id=$1 AND status='approved' AND key LIKE 'seed-%'", [course.id])).rows[0].n, 0)
  // Rolling the migration back refuses while send history or unsubscribes exist, and changes nothing.
  await assert.rejects(courseEmailsDown({db: payload.db.drizzle, payload, req: {} } as never), /Refusing to roll back course emails/)
  assert.ok((await db.query('SELECT count(*)::int AS n FROM email_sends')).rows[0].n > 0)
  console.log('PASS course emails: once-only delivery, claim-time eligibility, unknown outcomes held, windows at claim and send, unsubscribe, allowlist, dry run, retries, guarded rollback and cycle-2 drafts.')
} finally {
  await payload.destroy()
}
