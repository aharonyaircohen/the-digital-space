import assert from 'node:assert/strict'
import { sql } from '@payloadcms/db-postgres'
import { getPayload } from 'payload'
import config from '../payload.config'
import type { EmailConfig } from '../emails/config'
import { unsubscribeUrl, verifyUnsubscribe } from '../emails/links'
import { seedDraftEmail } from '../emails/seed-draft'
import { masaCycle2Emails } from '../emails/masa-cycle2'
import { logProvider, type EmailProvider, type SendResult } from '../emails/provider'
import { sendTestEmail, testSendStore, testSendUnresolvedAfterMs } from '../emails/test-send'
import { dedupeWindowMinutes, emailHealth, holdInterruptedSends, maxSendAttempts, resolveEmailSend, unsubscribeEnrollment, workEmails } from '../emails/worker'
import { down as courseEmailsDown } from '../migrations/20261129_174305_course_emails'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const secret = 'synthetic-email-link-secret-0123456789'
const settings: EmailConfig = {enabled: true, provider: 'brevo', allowlist: null, serverURL: 'https://test.example.invalid', allowedTypes: ['enrollment-confirmation'], enrollmentCutoff: new Date(0), linkSecret: secret}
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
  await assert.rejects(make({key: 'blocked', title: 'Blocked', trigger: 'enrollment', status: 'approved', body: 'זום: [[חסר]]'}), /Cannot approve this email/)
  await assert.rejects(make({key: 'no-time', title: 'No time', trigger: 'scheduled', status: 'draft'}), /Scheduled emails require a send time/)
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
  const adminId = await learner('email-admin')
  await db.query("UPDATE users SET role='admin' WHERE id=$1", [adminId])
  const audit = async (id: number) => (await db.query(`SELECT status, resolved_by_id, resolved_at IS NOT NULL AS resolved, resend_confirmed_not_delivered AS confirmed,
    dedupe_until, first_attempted_at, last_error FROM email_sends WHERE id=$1`, [id])).rows[0]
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
  assert.equal(await resolveEmailSend(db, held['email-one@example.invalid'].id, {resolution: 'sent', adminId}), 'resolved')
  assert.deepEqual([(await audit(held['email-one@example.invalid'].id)).resolved_by_id, (await audit(held['email-one@example.invalid'].id)).resolved], [adminId, true])
  assert.equal(await resolveEmailSend(db, held['email-one@example.invalid'].id, {resolution: 'resend', adminId, confirmedNotDelivered: true}), 'unchanged',
    'a confirmed send cannot be released')
  // Within the dedupe window of the first attempt a resend may rely on the idempotency key alone.
  assert.equal(await resolveEmailSend(db, held['email-two@example.invalid'].id, {resolution: 'resend', adminId}), 'resolved')
  const unconfirmed = await audit(held['email-two@example.invalid'].id)
  assert.equal(unconfirmed.confirmed, false)
  assert.equal(unconfirmed.dedupe_until.getTime() - unconfirmed.first_attempted_at.getTime(), dedupeWindowMinutes * 60_000)
  // Use a slightly-future `now` so the candidate query picks up the row even if JS clock lags PG clock.
  const released = fakeProvider()
  const keys: string[] = []
  released.provider.send = async email => { released.sent.push(`${email.to.email}:${email.tags[1]}`); keys.push(email.idempotencyKey); return {ok: true, messageId: 'synthetic'} }
  await workEmails(db, settings, released.provider, new Date(Date.now() + 1000))
  assert.ok(released.sent.includes('email-two@example.invalid:ambiguous'))
  assert.ok(!released.sent.includes('email-one@example.invalid:ambiguous'))
  assert.ok(keys.includes(held['email-two@example.invalid'].idempotency_key), 'a released send keeps its idempotency key')
  const resolved = await statuses('ambiguous')
  assert.deepEqual([resolved['email-one@example.invalid'].status, resolved['email-two@example.invalid'].status], ['sent', 'sent'])
  // After the dedupe window, releasing an unknown delivery needs the admin's confirmation that the
  // Brevo log shows it was not delivered; the confirmation, admin and time are stored on the row.
  const twoId = held['email-two@example.invalid'].id
  await db.query("UPDATE email_sends SET status='unknown', first_attempted_at=now()-interval '1 hour', dedupe_until=NULL WHERE id=$1", [twoId])
  assert.equal(await resolveEmailSend(db, twoId, {resolution: 'resend', adminId}), 'confirmation_required')
  assert.equal((await audit(twoId)).status, 'unknown')
  assert.equal(await resolveEmailSend(db, twoId, {resolution: 'resend', adminId, confirmedNotDelivered: true}), 'resolved')
  const confirmed = await audit(twoId)
  assert.deepEqual([confirmed.status, confirmed.confirmed, confirmed.dedupe_until, confirmed.resolved_by_id, confirmed.resolved],
    ['failed', true, null, adminId, true])
  // Use a slightly-future `now` so the candidate query picks up the row even if JS clock lags PG clock.
  const afterConfirm = fakeProvider()
  await workEmails(db, settings, afterConfirm.provider, new Date(Date.now() + 1000))
  assert.ok(afterConfirm.sent.includes('email-two@example.invalid:ambiguous'))
  // Regression: a just-released confirmed resend must be claimed even when workEmails is called with a JS `now`
  // 1ms behind the release. The candidate filter uses GREATEST(js_now, clock_timestamp()) so the DB clock wins.
  const twoIdForRegression = (await db.query("SELECT id FROM email_sends WHERE user_id=$1 AND course_email_id=(SELECT id FROM course_emails WHERE key='ambiguous' AND course_id=$2)", [two, course.id])).rows[0].id
  await db.query("UPDATE email_sends SET status='unknown', first_attempted_at=now()-interval '1 hour', dedupe_until=NULL WHERE id=$1", [twoIdForRegression])
  assert.equal(await resolveEmailSend(db, twoIdForRegression, {resolution: 'resend', adminId, confirmedNotDelivered: true}), 'resolved')
  const regressionRun = fakeProvider()
  // Read the row's next_attempt_at set by resolveEmailSend and pass 1ms before it to simulate JS clock lagging behind PG clock.
  const {rows: [regRow]} = await db.query("SELECT next_attempt_at FROM email_sends WHERE id=$1", [twoIdForRegression])
  await workEmails(db, settings, regressionRun.provider, new Date(regRow.next_attempt_at.getTime() - 1))
  assert.ok(regressionRun.sent.includes('email-two@example.invalid:ambiguous'), '1ms-behind JS clock still picks up a row due on DB clock')
  // An unconfirmed release that is not retried before Brevo stops deduplicating lapses back to unknown.
  await db.query("UPDATE email_sends SET status='unknown', first_attempted_at=now()-interval '20 minutes', dedupe_until=NULL WHERE id=$1", [twoId])
  assert.equal(await resolveEmailSend(db, twoId, {resolution: 'resend', adminId}), 'resolved')
  await db.query("UPDATE email_sends SET dedupe_until=now()-interval '1 second' WHERE id=$1", [twoId])
  const lapsedRun = fakeProvider()
  await workEmails(db, settings, lapsedRun.provider)
  assert.ok(!lapsedRun.sent.includes('email-two@example.invalid:ambiguous'), 'a lapsed unconfirmed release is not sent')
  assert.deepEqual([(await audit(twoId)).status, (await audit(twoId)).last_error], ['unknown', 'resend_window_passed'])
  await db.query("UPDATE email_sends SET status='sent' WHERE id=$1", [twoId])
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
  // Delivery uses only what the claim statement returned: changes made after the batch read but
  // before the claim (address, template copy, allowlist, deadline) are what count.
  const racing = (mutate: () => Promise<unknown>) => {
    let done = false
    return new Proxy(db, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return async (text: string, params?: unknown[]) => {
            if (!done && text.includes('WITH k AS')) { done = true; await mutate() }
            return target.query(text, params)
          }
        }
        return Reflect.get(target, prop, receiver)
      },
    })
  }
  await make({key: 'fresh', title: 'Fresh', trigger: 'enrollment', status: 'approved', subject: 'נושא ישן', body: 'גוף ישן'})
  const fresh = fakeProvider()
  const seen: Array<{to: string; subject: string; text: string}> = []
  fresh.provider.send = async email => { seen.push({to: email.to.email, subject: email.subject, text: email.text}); return {ok: true, messageId: 'synthetic'} }
  await workEmails(racing(async () => {
    await db.query("UPDATE course_emails SET subject='נושא חדש', body='גוף חדש' WHERE key='fresh' AND course_id=$1", [course.id])
    await db.query("UPDATE users SET email='email-moved@example.invalid' WHERE email='email-one@example.invalid'")
  }), {...settings, allowlist: ['email-one@example.invalid', 'email-moved@example.invalid']}, fresh.provider)
  assert.deepEqual(seen, [{to: 'email-moved@example.invalid', subject: 'נושא חדש', text: seen[0]?.text}])
  assert.match(seen[0].text, /גוף חדש/)
  assert.doesNotMatch(seen[0].text, /גוף ישן/)
  await db.query("UPDATE users SET email='email-one@example.invalid' WHERE email='email-moved@example.invalid'")
  // The allowlist decision is made at claim: an address that leaves the allowlist after the batch read gets nothing.
  await make({key: 'allow-race', title: 'Allow race', trigger: 'enrollment', status: 'approved'})
  const allowRace = fakeProvider()
  await workEmails(racing(() => db.query("UPDATE users SET email='email-gone@example.invalid' WHERE email='email-two@example.invalid'")),
    {...settings, allowlist: ['email-two@example.invalid']}, allowRace.provider)
  assert.deepEqual(allowRace.sent, [])
  assert.equal((await db.query("SELECT count(*)::int AS n FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id WHERE t.key='allow-race'")).rows[0].n, 0)
  await db.query("UPDATE users SET email='email-two@example.invalid' WHERE email='email-gone@example.invalid'")
  // The deadline used at send is the one returned by the claim.
  const raceStart = Date.now()
  await make({key: 'deadline-race', title: 'Deadline race', trigger: 'scheduled', status: 'approved',
    sendAt: new Date(raceStart - hour).toISOString(), sendUntil: new Date(raceStart + hour).toISOString()})
  const deadlineRace = fakeProvider()
  await workEmails(racing(() => db.query("UPDATE course_emails SET send_until=now()+interval '2 minutes' WHERE key='deadline-race' AND course_id=$1", [course.id])),
    {...settings, allowlist: ['email-one@example.invalid']}, deadlineRace.provider, new Date(raceStart), () => new Date(raceStart + 10 * 60_000))
  assert.deepEqual(deadlineRace.sent.filter(item => item.endsWith(':deadline-race')), [])
  assert.deepEqual((await db.query("SELECT s.status FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id WHERE t.key='deadline-race'")).rows, [{status: 'expired'}])
  // A 'dead' delivery was refused by the provider, so it can be released without the confirmation.
  const deadRow = (await statuses('flaky'))['email-one@example.invalid']
  assert.equal(deadRow.status, 'dead')
  assert.equal(await resolveEmailSend(db, deadRow.id, {resolution: 'resend', adminId}), 'resolved')
  assert.equal((await audit(deadRow.id)).dedupe_until, null)
  await db.query("UPDATE email_sends SET status='dead' WHERE id=$1", [deadRow.id])
  // Uncertainty survives retry failures: an unknown delivery released inside the dedupe window
  // without confirmation that then goes dead (Brevo rejects it, or retries run out) is still
  // unresolved. Outside the window it needs the confirmation again, and health keeps flagging it.
  await make({key: 'sticky', title: 'Sticky', trigger: 'enrollment', status: 'approved'})
  const stickyOutcome: Record<string, SendResult> = {}
  const sticky: EmailProvider = {name: 'fake', dryRun: false, async send(email) {
    if (email.tags[1] !== 'sticky') return {ok: true, messageId: 'synthetic'}
    return stickyOutcome[email.to.email] ?? {ok: false, code: 'timeout', outcome: 'unknown'}
  }}
  const stickySettings = {...settings, allowlist: ['email-one@example.invalid', 'email-two@example.invalid']}
  const uncertain = async (id: number) => (await db.query('SELECT status, delivery_uncertain, dedupe_until FROM email_sends WHERE id=$1', [id])).rows[0]
  await workEmails(db, stickySettings, sticky)
  const stickyRows = await statuses('sticky')
  const [rejectedId, exhaustedId] = [stickyRows['email-one@example.invalid'].id, stickyRows['email-two@example.invalid'].id]
  assert.deepEqual([(await uncertain(rejectedId)).status, (await uncertain(rejectedId)).delivery_uncertain], ['unknown', true])
  for (const id of [rejectedId, exhaustedId]) {
    assert.equal(await resolveEmailSend(db, id, {resolution: 'resend', adminId}), 'resolved', 'in-window resend relies on the idempotency key')
    const released = await uncertain(id)
    assert.equal(released.delivery_uncertain, true, 'an unconfirmed in-window resend keeps the uncertainty')
    assert.ok(released.dedupe_until)
  }
  stickyOutcome['email-one@example.invalid'] = {ok: false, code: 'http_400', outcome: 'rejected'}
  stickyOutcome['email-two@example.invalid'] = {ok: false, code: 'http_429', outcome: 'retry'}
  await workEmails(db, stickySettings, sticky)
  for (let attempt = 2; attempt <= maxSendAttempts; attempt++) {
    await db.query("UPDATE email_sends SET next_attempt_at=now()-interval '1 second' WHERE id=$1 AND status='failed'", [exhaustedId])
    await workEmails(db, stickySettings, sticky)
  }
  for (const id of [rejectedId, exhaustedId]) {
    const dead = await uncertain(id)
    assert.deepEqual([dead.status, dead.delivery_uncertain], ['dead', true], 'dead after unknown stays uncertain')
  }
  assert.equal((await audit(exhaustedId)).last_error, 'http_429')
  assert.equal((await emailHealth(db)).unknown, 2, 'health counts dead-after-unknown rows as unresolved')
  await db.query("UPDATE email_sends SET first_attempted_at=now()-interval '1 hour' WHERE id = ANY($1)", [[rejectedId, exhaustedId]])
  for (const id of [rejectedId, exhaustedId]) {
    assert.equal(await resolveEmailSend(db, id, {resolution: 'resend', adminId}), 'confirmation_required',
      'a resend outside the window still needs the not-delivered confirmation')
    assert.equal((await uncertain(id)).status, 'dead')
    assert.equal(await resolveEmailSend(db, id, {resolution: 'sent', adminId}), 'resolved')
    assert.equal((await uncertain(id)).delivery_uncertain, false, 'marking it sent resolves the uncertainty')
  }
  assert.deepEqual(await emailHealth(db), {unknown: 0, stuck: 0})
  // The cycle-2 seed data is valid for the collection as drafts.
  for (const email of masaCycle2Emails) {
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {course: course.id, key: 'seed-' + email.key, title: email.title,
      status: 'draft', trigger: email.trigger, sendAt: email.sendAt?.toISOString(), sendUntil: email.sendUntil?.toISOString(),
      subject: email.subject, body: email.body, ctaLabel: email.ctaLabel, ctaUrl: email.ctaUrl}})
  }
  assert.equal((await payload.count({collection: 'course-emails', where: {key: {like: 'seed-'}}, overrideAccess: true})).totalDocs, masaCycle2Emails.length)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM course_emails WHERE course_id=$1 AND status='approved' AND key LIKE 'seed-%'", [course.id])).rows[0].n, 0)
  // Keep an approval uncommitted while a second connection attempts to refresh the draft.
  const seed = {key: 'draft-race', title: 'Synthetic draft', trigger: 'enrollment' as const,
    subject: 'Original subject', body: 'Original body'}
  assert.equal(await seedDraftEmail(db, course.id, seed), 'created')
  assert.equal(await seedDraftEmail(db, course.id, {...seed, subject: 'Reviewed subject'}), 'updated')
  const approver = await db.connect()
  const seeder = await db.connect()
  try {
    const {rows: [backend]} = await seeder.query('SELECT pg_backend_pid() AS pid')
    await approver.query('BEGIN')
    await approver.query("UPDATE course_emails SET status='approved' WHERE course_id=$1 AND key=$2", [course.id, seed.key])
    const refresh = seedDraftEmail(seeder, course.id, {...seed, subject: 'Unreviewed refresh'})
    let blocked = false
    for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
      const {rows: [activity]} = await db.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1', [backend.pid])
      blocked = activity?.wait_event_type === 'Lock'
      if (!blocked) await new Promise(resolve => setTimeout(resolve, 20))
    }
    await approver.query('COMMIT')
    assert.equal(await refresh, 'skipped')
    assert.ok(blocked, 'the seed write must overlap the uncommitted approval')
    const {rows: [approved]} = await db.query('SELECT status, subject FROM course_emails WHERE course_id=$1 AND key=$2', [course.id, seed.key])
    assert.deepEqual(approved, {status: 'approved', subject: 'Reviewed subject'})
  } finally {
    await approver.query('ROLLBACK')
    approver.release()
    seeder.release()
  }

  // A draft template can be test-sent: an audit row is written and email-sends is left untouched.
  const draftForTest = await make({key: 'test-send-draft', title: 'Test send draft', trigger: 'enrollment', status: 'draft'})
  const sendsBefore = (await db.query('SELECT count(*)::int AS n FROM email_sends')).rows[0].n
  const testStore = testSendStore(db)
  const testAdmin = {id: one, email: 'email-one@example.invalid', name: 'Email One Fixture'}
  const testInput = {templateId: Number(draftForTest.id), to: testAdmin.email, admin: testAdmin}
  assert.equal((await sendTestEmail({config: {enabled: false, extraRecipients: []}, store: testStore, provider: logProvider, input: testInput})).status, 404)
  assert.equal((await sendTestEmail({config: {enabled: true, extraRecipients: []}, store: testStore, provider: logProvider,
    input: {...testInput, to: 'other@example.invalid'}})).status, 403)
  const testSent = await sendTestEmail({config: {enabled: true, extraRecipients: []}, store: testStore, provider: logProvider, input: testInput})
  assert.equal(testSent.status, 200)
  assert.equal(testSent.message, 'נשלח (סימולציה)')
  assert.equal((await db.query('SELECT count(*)::int AS n FROM email_sends')).rows[0].n, sendsBefore, 'test send must not write email-sends')
  const {rows: [testAudit]} = await db.query(
    'SELECT course_email_id, admin_id, recipient, status FROM email_test_sends WHERE course_email_id=$1', [draftForTest.id])
  assert.equal(Number(testAudit.course_email_id), Number(draftForTest.id))
  assert.equal(Number(testAudit.admin_id), one)
  assert.equal(testAudit.recipient, 'email-one@example.invalid')
  assert.equal(testAudit.status, 'sent')
  assert.equal((await db.query('SELECT count(*)::int AS n FROM email_test_sends WHERE course_email_id=$1', [draftForTest.id])).rows[0].n, 1)

  // Concurrent sends by one admin reserve slots atomically: exactly five get through, the rest get 429.
  const concurrentAdmin = {id: two, email: 'email-two@example.invalid', name: 'Email Two Fixture'}
  const concurrentInput = {templateId: Number(draftForTest.id), to: concurrentAdmin.email, admin: concurrentAdmin}
  const enabled = {enabled: true, extraRecipients: []}
  const calls = await Promise.all(Array.from({length: 7}, () =>
    sendTestEmail({config: enabled, store: testStore, provider: logProvider, input: concurrentInput})))
  assert.deepEqual(calls.map(call => call.status).sort((a, b) => a - b), [200, 200, 200, 200, 200, 429, 429])
  const {rows: concurrentRows} = await db.query('SELECT status, provider_message_id FROM email_test_sends WHERE admin_id=$1', [two])
  assert.equal(concurrentRows.length, 5)
  assert.ok(concurrentRows.every(row => row.status === 'sent'))
  assert.equal((await sendTestEmail({config: enabled, store: testStore, provider: logProvider, input: concurrentInput})).status, 429)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM email_test_sends WHERE admin_id=$1', [two])).rows[0].n, 5,
    'a 429 must not insert a sixth row')

  // Ambiguous and thrown provider outcomes all consume a slot and leave unknown audit rows; only a
  // clear provider rejection is failed.
  const failingAdminId = await learner('email-test-fail')
  const failingProvider: EmailProvider = {name: 'fake-fail', dryRun: false,
    async send() { return {ok: false, code: 'http_500', outcome: 'unknown'} }}
  const throwingProvider: EmailProvider = {name: 'fake-throw', dryRun: false,
    async send() { throw new Error('synthetic provider failure') }}
  const failingInput = {templateId: Number(draftForTest.id), to: 'email-test-fail@example.invalid',
    admin: {id: failingAdminId, email: 'email-test-fail@example.invalid'}}
  for (let n = 0; n < 4; n++) {
    assert.equal((await sendTestEmail({config: enabled, store: testStore, provider: failingProvider, input: failingInput})).status, 502)
  }
  assert.equal((await sendTestEmail({config: enabled, store: testStore, provider: throwingProvider, input: failingInput})).status, 502)
  assert.equal((await sendTestEmail({config: enabled, store: testStore, provider: logProvider, input: failingInput})).status, 429)
  const {rows: unknownRows} = await db.query('SELECT status, provider_message_id FROM email_test_sends WHERE admin_id=$1', [failingAdminId])
  assert.equal(unknownRows.length, 5)
  assert.ok(unknownRows.every(row => row.status === 'unknown' && row.provider_message_id === null))
  const rejectingAdminId = await learner('email-test-reject')
  const rejectingProvider: EmailProvider = {name: 'fake-reject', dryRun: false,
    async send() { return {ok: false, code: 'http_400', outcome: 'rejected'} }}
  assert.equal((await sendTestEmail({config: enabled, store: testStore, provider: rejectingProvider, input: {
    templateId: Number(draftForTest.id), to: 'email-test-reject@example.invalid',
    admin: {id: rejectingAdminId, email: 'email-test-reject@example.invalid'},
  }})).status, 502)
  const {rows: [rejectedRow]} = await db.query('SELECT status, provider_message_id FROM email_test_sends WHERE admin_id=$1', [rejectingAdminId])
  assert.deepEqual(rejectedRow, {status: 'failed', provider_message_id: null})

  // Deleting the draft template keeps the audit row and clears its relation instead of blocking the delete.
  const disposable = await make({key: 'test-send-delete', title: 'Disposable test draft', trigger: 'enrollment', status: 'draft'})
  const deleteAdminId = await learner('email-test-delete')
  await sendTestEmail({config: enabled, store: testStore, provider: logProvider, input: {
    templateId: Number(disposable.id), to: 'email-test-delete@example.invalid',
    admin: {id: deleteAdminId, email: 'email-test-delete@example.invalid'},
  }})
  await payload.delete({collection: 'course-emails', id: disposable.id, overrideAccess: true})
  const {rows: [keptAudit]} = await db.query(
    'SELECT course_email_id, status FROM email_test_sends WHERE course_email_id IS NULL AND admin_id=$1 ORDER BY created_at DESC LIMIT 1',
    [deleteAdminId])
  assert.equal(keptAudit.course_email_id, null)
  assert.equal(keptAudit.status, 'sent')

  // A displayStatus-only select must still resolve stale pending rows; forceSelect keeps status/createdAt.
  const stalePendingAt = new Date(Date.now() - testSendUnresolvedAfterMs - 60_000).toISOString()
  const {rows: [stalePendingRow]} = await db.query(
    `INSERT INTO email_test_sends (recipient, status, created_at, updated_at)
     VALUES ($1, 'pending', $2, $2) RETURNING id`,
    ['stale-pending@example.invalid', stalePendingAt],
  )
  const stalePending = await payload.findByID({
    collection: 'email-test-sends',
    id: stalePendingRow.id,
    select: {displayStatus: true},
    overrideAccess: true,
  })
  assert.equal(stalePending.displayStatus, 'unresolved')

  // requiresLesson gate DB tests - replacement block (replaces block deleted from after rollback-refusal tests)
// 1. day-1-unlinked: scheduled, open window, no requiresLesson → 0 sends
const day1Unlinked = await make({key: 'day-11', title: 'Day 1 Unlinked', trigger: 'scheduled', status: 'approved',
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const unlinkedProvider = fakeProvider()
await workEmails(db, settings, unlinkedProvider.provider)
const unlinkedLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [day1Unlinked.id])
assert.equal(unlinkedLog.rows[0].n, 0, 'day-1 unlinked must hold')

// 2. day-1-draft: linked to a draft lesson on course.id → 0 sends
const draftLesson = await payload.create({collection: 'lessons', data: {course: course.id, title: 'Draft Lesson', position: 20, state: 'draft'}})
const withDraft = await make({key: 'day-1-draft', title: 'Day 1 Draft', trigger: 'scheduled', status: 'approved', requiresLesson: draftLesson.id,
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const draftProvider = fakeProvider()
await workEmails(db, settings, draftProvider.provider)
const draftLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [withDraft.id])
assert.equal(draftLog.rows[0].n, 0, 'day-1 with draft requiresLesson must hold')

// 3. day-1-future: linked to a published future-publishAt lesson on course.id → 0 sends
const futureLesson = await payload.create({collection: 'lessons', data: {course: course.id, title: 'Future Lesson', position: 21, state: 'published', publishAt: new Date(Date.now() + 86400000).toISOString(), youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
const withFuture = await make({key: 'day-1-future', title: 'Day 1 Future', trigger: 'scheduled', status: 'approved', requiresLesson: futureLesson.id,
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const futureProvider = fakeProvider()
await workEmails(db, settings, futureProvider.provider)
const futureLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [withFuture.id])
assert.equal(futureLog.rows[0].n, 0, 'day-1 with future publishAt requiresLesson must hold')

// 4. day-1-released: linked to a released same-course lesson → sends
const approvedLesson = await payload.create({collection: 'lessons', data: {course: course.id, title: 'Approved Lesson', position: 22, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
const withReleased = await make({key: 'day-1-released', title: 'Day 1 Released', trigger: 'scheduled', status: 'approved', requiresLesson: approvedLesson.id,
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const releasedProvider = fakeProvider()
await workEmails(db, settings, releasedProvider.provider)
const releasedLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [withReleased.id])
assert.ok(releasedLog.rows[0].n > 0, 'day-1 with released same-course lesson should send')

// 5. day-1-other: linked to a published lesson on a different course → 0 sends
const otherCourse = await payload.create({collection: 'courses', data: {title: 'Other Course', format: 'video', state: 'draft'}})
const otherCourseLesson = await payload.create({collection: 'lessons', data: {course: otherCourse.id, title: 'Other Course Lesson', position: 23, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
await payload.update({collection: 'courses', id: otherCourse.id, data: {state: 'published'}})
const otherCourseTemplate = await make({key: 'day-1-other', title: 'Day 1 Other Course', trigger: 'scheduled', status: 'approved', requiresLesson: otherCourseLesson.id,
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const otherCourseProvider = fakeProvider()
await workEmails(db, settings, otherCourseProvider.provider)
const otherLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [otherCourseTemplate.id])
assert.equal(otherLog.rows[0].n, 0, 'day-1 with lesson from other course must hold')

// 6. welcome without requiresLesson still sends
const welcomeNoRL = await make({key: 'welcome-no-rl', title: 'Welcome No RL', trigger: 'enrollment', status: 'approved', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'})
assert.ok(welcomeNoRL.id > 0, 'template ID must be positive')
const welcomeNoRLProvider = fakeProvider()
await workEmails(db, settings, welcomeNoRLProvider.provider)
const welcomeNoRLLog = await db.query('SELECT u.email, s.status FROM email_sends s JOIN users u ON u.id=s.user_id JOIN course_emails t ON t.id=s.course_email_id WHERE t.key=$2 AND t.course_id=$1', [course.id, 'welcome-no-rl'])
assert.ok(welcomeNoRLLog.rows.length > 0, 'welcome without requiresLesson should send')
assert.ok(welcomeNoRLLog.rows.some(r => r.status === 'sent'), 'welcome without requiresLesson should be sent')

// 7. reminder-wait: scheduled, open window, requiresLesson = draft lesson → 0 sends
const reminderWithDraft = await make({key: 'reminder-wait', title: 'Reminder Wait', trigger: 'scheduled', status: 'approved', requiresLesson: draftLesson.id,
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const reminderWithDraftProvider = fakeProvider()
await workEmails(db, settings, reminderWithDraftProvider.provider)
const reminderWithDraftLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [reminderWithDraft.id])
assert.equal(reminderWithDraftLog.rows[0].n, 0, 'reminder with draft requiresLesson must hold')

// 8. day-1-closed: window already closed, no requiresLesson → 0 sends
const closedTemplate = await make({key: 'day-1-closed', title: 'Day 1 Closed', trigger: 'scheduled', status: 'approved', sendAt: new Date(Date.now() - 86400000).toISOString(), sendUntil: new Date(Date.now() - 43200000).toISOString()})
const closedProvider = fakeProvider()
await workEmails(db, settings, closedProvider.provider, new Date(Date.now() + 86400000))
const closedLog = await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [closedTemplate.id])
assert.equal(closedLog.rows[0].n, 0, 'window closed leaves no email_sends row')

// 9. claim-time unpublish recheck
const recheckTemplate = await make({key: 'day-1-recheck', title: 'Day 1 Recheck', trigger: 'scheduled', status: 'approved', requiresLesson: approvedLesson.id,
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const racingDb = racing(async () => {
  await db.query("UPDATE lessons SET state='draft' WHERE id=$1", [approvedLesson.id])
})
const recheckProvider = fakeProvider()
await workEmails(racingDb, settings, recheckProvider.provider)
const recheckLog = await db.query('SELECT status FROM email_sends WHERE course_email_id=$1', [recheckTemplate.id])
const validStatuses = ['unknown', 'expired', 'failed']
assert.ok(!recheckLog.rows.length || validStatuses.includes(recheckLog.rows[0].status), 'claim recheck must respect lesson unpublished state: ' + (recheckLog.rows[0]?.status || 'no rows'))
// End of requiresLesson gate DB tests replacement block

// Closing-survey hold: the course toggle gates the preflight and both atomic claims.
const closingSurveyTemplate = await make({key: 'closing-survey', title: 'Closing survey', trigger: 'scheduled', status: 'approved',
  sendAt: new Date(now - hour).toISOString(), sendUntil: new Date(now + hour).toISOString()})
const closingCount = async () => (await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1', [closingSurveyTemplate.id])).rows[0].n
const closingHeld = fakeProvider()
await workEmails(db, settings, closingHeld.provider)
assert.deepEqual(closingHeld.sent.filter(item => item.endsWith(':closing-survey')), [], 'closing survey disabled must hold')
assert.equal(await closingCount(), 0, 'a held closing survey writes no send row')
await payload.update({collection: 'courses', id: course.id, data: {surveyClosingEnabled: true}})
const closingReleased = fakeProvider()
await workEmails(db, settings, closingReleased.provider)
assert.ok(closingReleased.sent.some(item => item.endsWith(':closing-survey')), 'an active closing survey sends')
const releasedCount = await closingCount()
assert.ok(releasedCount > 0)
const closingAgain = fakeProvider()
await workEmails(db, settings, closingAgain.provider)
assert.deepEqual(closingAgain.sent.filter(item => item.endsWith(':closing-survey')), [], 'closing survey sends once per learner')
assert.equal(await closingCount(), releasedCount)

// The initial claim rechecks the toggle atomically: it can turn off after the batch read.
const closingRaceLearner = await learner('closing-race')
const closingClaimRace = fakeProvider()
await workEmails(racing(() => db.query('UPDATE courses SET survey_closing_enabled=false WHERE id=$1', [course.id])), settings, closingClaimRace.provider)
assert.ok(!closingClaimRace.sent.includes('email-closing-race@example.invalid:closing-survey'), 'claim must reject a disabled closing survey')
assert.equal((await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1 AND user_id=$2', [closingSurveyTemplate.id, closingRaceLearner])).rows[0].n, 0)
await payload.update({collection: 'courses', id: course.id, data: {surveyClosingEnabled: true}})

// The retry claim rechecks it too.
const closingRetryLearner = await learner('closing-retry')
await db.query(`INSERT INTO email_sends (course_email_id, user_id, course_id, status, attempts, next_attempt_at, first_attempted_at)
  VALUES ($1, $2, $3, 'failed', 1, now() - interval '1 minute', now())`, [closingSurveyTemplate.id, closingRetryLearner, course.id])
const closingRetryRace = fakeProvider()
await workEmails(racing(() => db.query('UPDATE courses SET survey_closing_enabled=false WHERE id=$1', [course.id])), settings, closingRetryRace.provider)
assert.ok(!closingRetryRace.sent.includes('email-closing-retry@example.invalid:closing-survey'), 'retry claim must reject a disabled closing survey')
assert.equal((await db.query('SELECT status FROM email_sends WHERE course_email_id=$1 AND user_id=$2', [closingSurveyTemplate.id, closingRetryLearner])).rows[0].status, 'failed')
await payload.update({collection: 'courses', id: course.id, data: {surveyClosingEnabled: true}})

// A closed window stays closed even after the toggle is enabled.
await db.query("UPDATE course_emails SET send_until=now()-interval '1 minute' WHERE id=$1", [closingSurveyTemplate.id])
const closingExpiredLearner = await learner('closing-expired')
const closingExpired = fakeProvider()
await workEmails(db, settings, closingExpired.provider, new Date(Date.now() + 2 * hour))
assert.ok(!closingExpired.sent.includes('email-closing-expired@example.invalid:closing-survey'), 'a closed window is not revived')
assert.equal((await db.query('SELECT count(*)::int AS n FROM email_sends WHERE course_email_id=$1 AND user_id=$2', [closingSurveyTemplate.id, closingExpiredLearner])).rows[0].n, 0)

// Rolling the migration back refuses while send history or unsubscribes exist, and changes nothing.
  const drizzle = payload.db.drizzle as unknown as {transaction: (run: (tx: unknown) => Promise<void>) => Promise<void>}
  const rollBack = (before?: (tx: {execute: (query: unknown) => Promise<unknown>}) => Promise<unknown>) =>
    drizzle.transaction(async tx => { await before?.(tx as never); await courseEmailsDown({db: tx, payload, req: {}} as never) })
  await assert.rejects(rollBack(), /Refusing to roll back course emails/)
  // It locks the history tables before checking them: a writer holding email_sends blocks the rollback.
  const writer = await db.connect()
  try {
    await writer.query('BEGIN')
    await writer.query("UPDATE email_sends SET updated_at=now() WHERE id=$1", [deadRow.id])
    await assert.rejects(rollBack(tx => tx.execute(sql`SET LOCAL lock_timeout = '300ms'`)),
      (error: {cause?: {code?: string}}) => error.cause?.code === '55P03', 'the rollback waits for the history lock')
  } finally {
    await writer.query('ROLLBACK')
    writer.release()
  }
  assert.ok((await db.query('SELECT count(*)::int AS n FROM email_sends')).rows[0].n > 0)



console.log('PASS course emails: once-only delivery, claim-time eligibility, unknown outcomes held, windows at claim and send, unsubscribe, allowlist, dry run, retries, claim-returned delivery values, confirmed resends with audit, uncertainty kept through retry failures, locked guarded rollback, cycle-2 drafts, draft test-send audit, atomic concurrent rate limiting, failed attempts counted and null-on-delete audit.')
} finally {
  await payload.destroy()
}
