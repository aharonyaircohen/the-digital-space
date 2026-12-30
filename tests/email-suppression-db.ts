import assert from 'node:assert/strict'
import pg from 'pg'
import { getPayload, handleEndpoints } from 'payload'
import config from '../payload.config'
import type { EmailConfig } from '../emails/config'
import { logProvider, type EmailProvider, type SendResult } from '../emails/provider'
import {
  addSuppression, clearSuppression, countActiveSuppressions, findActiveSuppression,
} from '../emails/suppression'
import { lockSuppressionAddressSql, normalizeEmailAddress } from '../emails/normalize-address'
import { holdInterruptedSends, stuckSendingMinutes, workEmails } from '../emails/worker'
import { buildPayersCsv } from '../landing/export'
import { latestMarketingOptInByEmail, marketingOptInVersion, marketingOptInWording } from '../landing/marketing-opt-in'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const settings: EmailConfig = {
  enabled: true, provider: 'brevo', allowlist: null,
  serverURL: 'https://test.example.invalid', allowedTypes: ['enrollment-confirmation'], enrollmentCutoff: new Date(0), linkSecret: 'synthetic-email-link-secret-0123456789',
}

function fakeProvider(result: (to: string) => SendResult = () => ({ok: true, messageId: 'synthetic'})) {
  const sent: string[] = []
  const provider: EmailProvider = {name: 'fake', dryRun: false, async send(email) {
    sent.push(`${email.to.email}:${email.tags[1]}`)
    return result(email.to.email)
  }}
  return {provider, sent}
}

try {
  const course = await payload.create({collection: 'courses', data: {
    title: 'S4 suppression ' + stamp, format: 'video', state: 'draft',
    slug: 's4-suppression-' + stamp,
  }})
  await payload.create({collection: 'lessons', data: {course: course.id, title: 'S4 lesson', position: 1, state: 'published',
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})

  const openEmail = `s4-open-${stamp}@example.invalid`
  const blockedEmail = `s4-blocked-${stamp}@example.invalid`
  const tickEmail = `s4-tick-${stamp}@example.invalid`
  const complaintEmail = `s4-complaint-${stamp}@example.invalid`
  const openId = (await enrollStudent(db, {email: openEmail, name: 'פתוח', source: 'manual', courseIds: [course.id]})).studentId!
  const blockedId = (await enrollStudent(db, {email: blockedEmail, name: 'חסום', source: 'manual', courseIds: [course.id]})).studentId!
  await enrollStudent(db, {email: tickEmail, name: 'מסומן', source: 'manual', courseIds: [course.id]})
  await enrollStudent(db, {email: complaintEmail, name: 'תלונה', source: 'manual', courseIds: [course.id]})

  await payload.create({collection: 'course-emails', overrideAccess: true, data: {
    course: course.id, key: 'welcome', title: 'Welcome', trigger: 'enrollment', status: 'approved',
    subject: 'נושא', body: 'שלום {{firstName}}', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}',
  } as never})

  const beforeActive = await countActiveSuppressions(db)
  const added = await addSuppression(db, {email: `  ${blockedEmail.toUpperCase()}  `, reason: 'manual', note: 'בדיקה סינתטית'})
  assert.equal(added.email, blockedEmail)
  assert.equal(added.reason, 'manual')
  assert.equal((await findActiveSuppression(db, blockedEmail))?.id, added.id)
  assert.equal(await countActiveSuppressions(db), beforeActive + 1)
  await assert.rejects(addSuppression(db, {email: blockedEmail, reason: 'manual'}), /כבר ברשימת החסימה/)

  const first = fakeProvider()
  await workEmails(db, settings, first.provider)
  assert.ok(first.sent.includes(`${openEmail}:welcome`))
  assert.ok(!first.sent.includes(`${blockedEmail}:welcome`))
  const {rows: sends} = await db.query('SELECT user_id, status FROM email_sends WHERE user_id = ANY($1::int[])', [[openId, blockedId]])
  assert.equal(sends.filter(row => row.user_id === blockedId).length, 0)
  assert.equal(sends.filter(row => row.user_id === openId && row.status === 'sent').length, 1)

  await clearSuppression(db, {id: added.id, note: 'שוחרר בבדיקה'})
  assert.equal(await findActiveSuppression(db, blockedEmail), null)
  assert.equal(await countActiveSuppressions(db), beforeActive)
  const {rows: [audit]} = await db.query('SELECT cleared_at, cleared_note FROM email_suppressions WHERE id=$1', [added.id])
  assert.ok(audit.cleared_at)
  assert.equal(audit.cleared_note, 'שוחרר בבדיקה')

  const second = fakeProvider()
  await workEmails(db, settings, second.provider)
  assert.deepEqual(second.sent, [`${blockedEmail}:welcome`])

  const readded = await addSuppression(db, {email: blockedEmail, reason: 'manual'})
  assert.notEqual(readded.id, added.id)
  const {rows: history} = await db.query('SELECT id, cleared_at IS NULL AS active FROM email_suppressions WHERE email=$1 ORDER BY id', [blockedEmail])
  assert.equal(history.length, 2)
  assert.deepEqual(history.map(row => row.active), [false, true])

  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, course_id, slug, wording_version, wording,
       marketing_opt_in, marketing_wording_version, marketing_wording)
     VALUES ('דנה', 'בדיקה', $1, $2, 'masa-banishima', 'v1', 'synthetic wording', true, $3, $4)`,
    [tickEmail, course.id, marketingOptInVersion, marketingOptInWording],
  )
  const ticked = await latestMarketingOptInByEmail(db, [tickEmail])
  assert.deepEqual(ticked.get(tickEmail), {email: tickEmail, optedIn: true})
  await addSuppression(db, {email: tickEmail, reason: 'invalid'})
  let statusQueries = 0
  const countingDb = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (...args: unknown[]) => {
          statusQueries++
          return Reflect.apply(target.query as (...queryArgs: unknown[]) => unknown, target, args)
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
  const suppressedTick = await latestMarketingOptInByEmail(countingDb, [`  ${tickEmail.toUpperCase()}  `])
  assert.equal(statusQueries, 1)
  assert.deepEqual(suppressedTick.get(tickEmail), {email: tickEmail, optedIn: false})

  await db.query(
    `INSERT INTO payments (
       provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id,
       outcome, approve_status, paid_at)
     VALUES ('grow', $1, $2, 'לומד סינתטי', $3, $3, $4, 'enrolled', 'not_configured', now())`,
    [`s4-csv-${stamp}`, `s4-csv-${stamp}`, tickEmail, course.id],
  )
  const csv = await buildPayersCsv(db)
  assert.match(csv, new RegExp(`${tickEmail.replace('.', '\\.')}".*,"No"`))

  await clearSuppression(db, {email: tickEmail})
  const clearedTick = await latestMarketingOptInByEmail(db, [tickEmail])
  assert.deepEqual(clearedTick.get(tickEmail), {email: tickEmail, optedIn: true})

  await addSuppression(db, {email: complaintEmail, reason: 'complaint', note: 'תלונה סינתטית'})
  await assert.rejects(clearSuppression(db, {email: complaintEmail}), /תלונת ספאם/)
  assert.ok(await findActiveSuppression(db, complaintEmail))
  await clearSuppression(db, {email: complaintEmail, confirm: true, note: 'אושר בבדיקה'})
  assert.equal(await findActiveSuppression(db, complaintEmail), null)
  const {rows: [complaintAudit]} = await db.query(
    'SELECT cleared_at IS NOT NULL AS kept, cleared_note FROM email_suppressions WHERE email=$1', [complaintEmail])
  assert.equal(complaintAudit.kept, true)
  assert.equal(complaintAudit.cleared_note, 'אושר בבדיקה')

  await assert.rejects(addSuppression(db, {email: 'not-an-email', reason: 'manual'}), /כתובת המייל אינה תקינה/)
  await workEmails(db, settings, logProvider)

  const expectedNormalized = 'user@example.invalid'
  const parity = [
    ['  User@Example.INVALID  ', expectedNormalized],
    ['\tUser@Example.INVALID\n', expectedNormalized],
    ['User@Example.INVALID', expectedNormalized],
    ['\u2003User@Example.INVALID\u2003', '\u2003user@example.invalid\u2003'],
    ['\u00A0User@Example.INVALID\u00A0', '\u00A0user@example.invalid\u00A0'],
    ['İÉß@Example.INVALID', 'İÉß@example.invalid'],
  ] as const
  for (const [sample, expected] of parity) {
    const {rows: [row]} = await db.query<{v: string | null}>('SELECT normalize_email_address($1) AS v', [sample])
    assert.equal(row.v, normalizeEmailAddress(sample), sample)
    assert.equal(row.v, expected, sample)
  }

  const raceEmail = `s4-race-${stamp}@example.invalid`
  const raceId = (await enrollStudent(db, {email: raceEmail, name: 'מירוץ', source: 'manual', courseIds: [course.id]})).studentId!
  const raceProvider = fakeProvider()
  await workEmails(db, settings, raceProvider.provider, new Date(), () => new Date(), {
    afterClaim: async claim => {
      if (normalizeEmailAddress(claim.email) === raceEmail) {
        await addSuppression(db, {email: raceEmail, reason: 'manual', note: 'אחרי claim לפני send'})
      }
    },
  })
  assert.equal(raceProvider.sent.includes(`${raceEmail}:welcome`), false)
  const {rows: [raceSend]} = await db.query<{status: string; last_error: string | null}>(
    'SELECT status, last_error FROM email_sends WHERE user_id=$1', [raceId])
  assert.equal(raceSend.status, 'skipped')
  assert.equal(raceSend.last_error, 'suppressed')

  // The REST collection route runs afterError, so a duplicate must surface as a public 409 with
  // the Hebrew message rather than a raw 23505 or a 400 ValidationError. Local API skips that
  // hook, so use Payload's REST handler directly (no Next server). Production blocks creating an
  // admin except through create-admin, so log in as that bootstrap admin.
  const restAdminEmail = process.env.ADMIN_EMAIL || 'admin@proof.invalid'
  const restAdminPassword = process.env.ADMIN_PASSWORD || process.env.PROOF_ADMIN_PASSWORD
  assert.ok(restAdminPassword, 'PROOF_ADMIN_PASSWORD is required for the collection 409 test')
  const {token} = await payload.login({collection: 'users', data: {email: restAdminEmail, password: restAdminPassword}})
  const restHeaders = new Headers({
    'content-type': 'application/json', authorization: `JWT ${token}`, origin: settings.serverURL!,
  })
  const restCreateSuppression = async (email: string, note: string) => {
    const response = await handleEndpoints({
      config,
      path: '/admin/api/email-suppressions',
      request: new Request(`${settings.serverURL!}/admin/api/email-suppressions`, {
        method: 'POST', headers: restHeaders, body: JSON.stringify({email, reason: 'manual', note}),
      }),
    })
    const body = await response.json() as {
      email?: string; message?: string; doc?: {email?: string}; errors?: Array<{message?: string}>
    }
    const message = body.message ?? body.errors?.[0]?.message
    if (!response.ok) {
      const error = new Error(String(message ?? `REST create failed (${response.status})`)) as Error & {status?: number}
      error.status = response.status
      throw error
    }
    return {email: body.email ?? body.doc?.email, message}
  }
  const restEmail = `s4-rest-${stamp}@example.invalid`
  const restCreated = await restCreateSuppression(restEmail, 'מסלול REST')
  assert.equal(restCreated.email, restEmail)
  await assert.rejects(
    restCreateSuppression(`  ${restEmail.toUpperCase()}  `, 'כפילות REST'),
    (error: Error & {status?: number}) => error?.status === 409 && error.message === 'The address is already suppressed.',
  )

  // A collection write must wait on the same advisory lock dispatch takes. Hold it on a second
  // connection, confirm the create has not settled during a short wait, then let it through.
  const waitEmail = `s4-collection-lock-${stamp}@example.invalid`
  const holder = await db.connect()
  let holderOpen = true
  try {
    await holder.query('BEGIN')
    await holder.query(lockSuppressionAddressSql, [waitEmail])
    const creating = payload.create({collection: 'email-suppressions', overrideAccess: true,
      data: {email: waitEmail, reason: 'manual', note: 'ממתין למנעול'}})
    const settled = await Promise.race([
      creating.then(() => 'settled', () => 'settled'),
      new Promise<'waiting'>(resolve => setTimeout(() => resolve('waiting'), 250)),
    ])
    assert.equal(settled, 'waiting', 'a collection write must wait on the dispatch lock')
    await holder.query('COMMIT')
    holderOpen = false
    const created = await creating as {email: string}
    assert.equal(created.email, waitEmail)
  } finally {
    if (holderOpen) await holder.query('ROLLBACK').catch(() => {})
    holder.release()
  }

  // A concurrent pair for one address is still a uniqueness invariant: exactly one active row.
  const collectionEmail = `s4-collection-${stamp}@example.invalid`
  const collectionAttempts = await Promise.allSettled([
    payload.create({collection: 'email-suppressions', overrideAccess: true,
      data: {email: `  ${collectionEmail.toUpperCase()}  `, reason: 'manual', note: 'מסלול אוסף'}}),
    payload.create({collection: 'email-suppressions', overrideAccess: true,
      data: {email: collectionEmail, reason: 'manual', note: 'מסלול אוסף'}}),
  ])
  assert.equal(collectionAttempts.filter(item => item.status === 'fulfilled').length, 1)
  assert.equal(collectionAttempts.filter(item => item.status === 'rejected').length, 1)
  const {rows: collectionRows} = await db.query('SELECT id FROM email_suppressions WHERE email=$1 AND cleared_at IS NULL', [collectionEmail])
  assert.equal(collectionRows.length, 1)

  // Deadlines that were still open at claim time must be rechecked after the lock, just before send.
  const windowEmail = `s4-window-${stamp}@example.invalid`
  const windowId = (await enrollStudent(db, {email: windowEmail, name: 'חלון', source: 'manual', courseIds: [course.id]})).studentId!
  const windowStart = Date.now()
  let windowClock = windowStart
  await payload.create({collection: 'course-emails', overrideAccess: true, data: {
    course: course.id, key: 'window-lock', title: 'Window lock', trigger: 'scheduled', status: 'approved',
    subject: 'חלון', body: 'גוף', sendAt: new Date(windowStart - 3_600_000).toISOString(),
    sendUntil: new Date(windowStart + 10 * 60_000).toISOString(),
  }})
  const windowProvider = fakeProvider()
  await workEmails(db, {...settings, allowlist: [windowEmail]}, windowProvider.provider,
    new Date(windowStart), () => new Date(windowClock), {
      afterClaim: async claim => {
        if (normalizeEmailAddress(claim.email) === windowEmail) windowClock = windowStart + 20 * 60_000
      },
    })
  assert.equal(windowProvider.sent.includes(`${windowEmail}:window-lock`), false)
  const {rows: [windowSend]} = await db.query<{status: string; last_error: string | null}>(
    'SELECT s.status, s.last_error FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id WHERE s.user_id=$1 AND t.key=$2',
    [windowId, 'window-lock'])
  assert.equal(windowSend.status, 'expired')
  assert.equal(windowSend.last_error, 'window_closed')

  const dedupeEmail = `s4-dedupe-${stamp}@example.invalid`
  const dedupeId = (await enrollStudent(db, {email: dedupeEmail, name: 'שכפול', source: 'manual', courseIds: [course.id]})).studentId!
  const dedupeTemplate = await payload.create({collection: 'course-emails', overrideAccess: true, data: {
    course: course.id, key: 'dedupe-lock', title: 'Dedupe lock', trigger: 'enrollment', status: 'approved',
    subject: 'שכפול', body: 'גוף',
  }})
  const dedupeStart = Date.now()
  let dedupeClock = dedupeStart
  await db.query(
    `INSERT INTO email_sends (course_email_id, user_id, course_id, status, attempts, next_attempt_at, first_attempted_at,
       idempotency_key, dedupe_until, updated_at, created_at)
     VALUES ($1, $2, $3, 'failed', 1, $6, now(), $4, $5, now(), now())`,
    [dedupeTemplate.id, dedupeId, course.id, `dedupe-lock:${dedupeId}`, new Date(dedupeStart + 5 * 60_000).toISOString(),
      new Date(dedupeStart - 60_000).toISOString()])
  const dedupeProvider = fakeProvider()
  await workEmails(db, {...settings, allowlist: [dedupeEmail]}, dedupeProvider.provider,
    new Date(dedupeStart), () => new Date(dedupeClock), {
      afterClaim: async claim => {
        if (normalizeEmailAddress(claim.email) === dedupeEmail) dedupeClock = dedupeStart + 10 * 60_000
      },
    })
  assert.equal(dedupeProvider.sent.includes(`${dedupeEmail}:dedupe-lock`), false)
  const {rows: [dedupeSend]} = await db.query<{status: string; last_error: string | null; delivery_uncertain: boolean}>(
    'SELECT s.status, s.last_error, s.delivery_uncertain FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id WHERE s.user_id=$1 AND t.key=$2',
    [dedupeId, 'dedupe-lock'])
  assert.equal(dedupeSend.status, 'unknown')
  assert.equal(dedupeSend.last_error, 'resend_window_passed')
  assert.equal(dedupeSend.delivery_uncertain, true)

  // A max=1 pool must not deadlock: waiting/cap checks run on the checked-out connection.
  {
    const max1Course = await payload.create({collection: 'courses', data: {
      title: 'S4 max1 ' + stamp, format: 'video', state: 'draft', slug: 's4-max1-' + stamp,
    }})
    await payload.create({collection: 'lessons', data: {course: max1Course.id, title: 'S4 max1 lesson', position: 1, state: 'published',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: max1Course.id, data: {state: 'published'}})
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {
      course: max1Course.id, key: 'max1-lock', title: 'Max1 lock', trigger: 'enrollment', status: 'approved',
      subject: 'max1', body: 'גוף',
    }})
    const max1Email = `s4-max1-${stamp}@example.invalid`
    const max1Id = (await enrollStudent(db, {email: max1Email, name: 'Max1', source: 'manual', courseIds: [max1Course.id]})).studentId!
    const max1Pool = new pg.Pool({connectionString: process.env.DATABASE_URL, max: 1})
    const holder = await db.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(lockSuppressionAddressSql, [max1Email])
      const max1Provider = fakeProvider()
      const run = workEmails(max1Pool, {...settings, allowlist: [max1Email]}, max1Provider.provider,
        new Date(), () => new Date(), {lockWaitCapMs: 150})
      const outcome = await Promise.race([
        run.then(() => 'done' as const),
        new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), 4_000)),
      ])
      assert.equal(outcome, 'done', 'max=1 lock wait must not deadlock')
      assert.deepEqual(max1Provider.sent, [])
      const {rows: [send]} = await db.query<{status: string; last_error: string | null; attempts: number}>(
        `SELECT s.status, s.last_error, s.attempts FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id
         WHERE s.user_id=$1 AND t.key=$2`, [max1Id, 'max1-lock'])
      assert.equal(send.status, 'failed')
      assert.equal(send.last_error, 'address_lock_timeout')
      assert.equal(send.attempts, 0)
    } finally {
      await holder.query('ROLLBACK').catch(() => {})
      holder.release()
      await max1Pool.end()
    }

    const happyPool = new pg.Pool({connectionString: process.env.DATABASE_URL, max: 1})
    try {
      const happyEmail = `s4-max1-happy-${stamp}@example.invalid`
      await enrollStudent(db, {email: happyEmail, name: 'Max1Happy', source: 'manual', courseIds: [max1Course.id]})
      const happyProvider = fakeProvider()
      await workEmails(happyPool, {...settings, allowlist: [happyEmail]}, happyProvider.provider)
      assert.deepEqual(happyProvider.sent, [`${happyEmail}:max1-lock`])
    } finally {
      await happyPool.end()
    }
  }

  // Cap applies to every claim, including open-ended deadlines: release to retryable failed, no send.
  {
    const capCourse = await payload.create({collection: 'courses', data: {
      title: 'S4 cap ' + stamp, format: 'video', state: 'draft', slug: 's4-cap-' + stamp,
    }})
    await payload.create({collection: 'lessons', data: {course: capCourse.id, title: 'S4 cap lesson', position: 1, state: 'published',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: capCourse.id, data: {state: 'published'}})
    const capStart = Date.now()
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {
      course: capCourse.id, key: 'cap-open', title: 'Cap open', trigger: 'scheduled', status: 'approved',
      subject: 'cap', body: 'גוף', sendAt: new Date(capStart - 60_000).toISOString(),
      sendUntil: new Date(capStart + 60 * 60_000).toISOString(),
    }})
    const capEmail = `s4-cap-${stamp}@example.invalid`
    const capId = (await enrollStudent(db, {email: capEmail, name: 'Cap', source: 'manual', courseIds: [capCourse.id]})).studentId!
    const holder = await db.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(lockSuppressionAddressSql, [capEmail])
      const capProvider = fakeProvider()
      await workEmails(db, {...settings, allowlist: [capEmail]}, capProvider.provider,
        new Date(), () => new Date(), {lockWaitCapMs: 150})
      assert.deepEqual(capProvider.sent, [])
      const {rows: [send]} = await db.query<{status: string; last_error: string | null; attempts: number; next_attempt_at: Date}>(
        `SELECT s.status, s.last_error, s.attempts, s.next_attempt_at FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id
         WHERE s.user_id=$1 AND t.key=$2`, [capId, 'cap-open'])
      assert.equal(send.status, 'failed')
      assert.equal(send.last_error, 'address_lock_timeout')
      assert.equal(send.attempts, 0)
      assert.ok(send.next_attempt_at <= new Date(Date.now() + 5_000))
      await holder.query('ROLLBACK')
      // Released claim is retryable; a later run with no lock contention sends it.
      const retryProvider = fakeProvider()
      await workEmails(db, {...settings, allowlist: [capEmail]}, retryProvider.provider)
      assert.deepEqual(retryProvider.sent, [`${capEmail}:cap-open`])
    } finally {
      await holder.query('ROLLBACK').catch(() => {})
      holder.release()
    }
  }

  // If the delivery deadline passes while waiting, expire it - not a timeout release.
  {
    const expCourse = await payload.create({collection: 'courses', data: {
      title: 'S4 cap-exp ' + stamp, format: 'video', state: 'draft', slug: 's4-cap-exp-' + stamp,
    }})
    await payload.create({collection: 'lessons', data: {course: expCourse.id, title: 'S4 cap-exp lesson', position: 1, state: 'published',
      youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection: 'courses', id: expCourse.id, data: {state: 'published'}})
    const expStart = Date.now()
    let expClock = expStart
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {
      course: expCourse.id, key: 'cap-deadline', title: 'Cap deadline', trigger: 'scheduled', status: 'approved',
      subject: 'חלון-cap', body: 'גוף', sendAt: new Date(expStart - 3_600_000).toISOString(),
      sendUntil: new Date(expStart + 10 * 60_000).toISOString(),
    }})
    const expEmail = `s4-cap-exp-${stamp}@example.invalid`
    const expId = (await enrollStudent(db, {email: expEmail, name: 'CapExp', source: 'manual', courseIds: [expCourse.id]})).studentId!
    const holder = await db.connect()
    try {
      await holder.query('BEGIN')
      await holder.query(lockSuppressionAddressSql, [expEmail])
      const expProvider = fakeProvider()
      await workEmails(db, {...settings, allowlist: [expEmail]}, expProvider.provider,
        new Date(expStart), () => new Date(expClock), {
          lockWaitCapMs: 150,
          afterClaim: async claim => {
            if (normalizeEmailAddress(claim.email) === expEmail) expClock = expStart + 20 * 60_000
          },
        })
      assert.deepEqual(expProvider.sent, [])
      const {rows: [send]} = await db.query<{status: string; last_error: string | null}>(
        `SELECT s.status, s.last_error FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id
         WHERE s.user_id=$1 AND t.key=$2`, [expId, 'cap-deadline'])
      assert.equal(send.status, 'expired')
      assert.equal(send.last_error, 'window_closed')
    } finally {
      await holder.query('ROLLBACK').catch(() => {})
      holder.release()
    }
  }

  // Recovery can move a claimed row to 'unknown' while the worker waits for the address lock.
  // The worker must verify ownership after taking the lock and leave recovery's result alone.
  // A dedicated course keeps this from also claiming the earlier welcome/window templates.
  const stuckCourse = await payload.create({collection: 'courses', data: {
    title: 'S4 stuck ' + stamp, format: 'video', state: 'draft', slug: 's4-stuck-' + stamp,
  }})
  await payload.create({collection: 'lessons', data: {course: stuckCourse.id, title: 'S4 stuck lesson', position: 1, state: 'published',
    youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  await payload.update({collection: 'courses', id: stuckCourse.id, data: {state: 'published'}})
  await payload.create({collection: 'course-emails', overrideAccess: true, data: {
    course: stuckCourse.id, key: 'stuck-lock', title: 'Stuck lock', trigger: 'enrollment', status: 'approved',
    subject: 'תקוע', body: 'גוף',
  }})
  const stuckEmail = `s4-stuck-${stamp}@example.invalid`
  const stuckId = (await enrollStudent(db, {email: stuckEmail, name: 'תקוע', source: 'manual', courseIds: [stuckCourse.id]})).studentId!
  const stuckHolder = await db.connect()
  const releaseState: {promise: Promise<void> | null} = {promise: null}
  try {
    await stuckHolder.query('BEGIN')
    await stuckHolder.query(lockSuppressionAddressSql, [stuckEmail])
    const stuckStart = Date.now()
    const stuckClock = stuckStart
    const stuckProvider = fakeProvider()
    await workEmails(db, {...settings, allowlist: [stuckEmail]}, stuckProvider.provider,
      new Date(stuckStart), () => new Date(stuckClock), {
        afterClaim: async claim => {
          if (normalizeEmailAddress(claim.email) !== stuckEmail) return
          await db.query(`UPDATE email_sends SET updated_at=now() - interval '${stuckSendingMinutes + 1} minutes' WHERE id=$1`, [claim.id])
          await holdInterruptedSends(db)
          // Keep the lock held briefly after afterClaim returns so the worker really enters the
          // bounded lock wait, without an unbounded sleep in the test.
          releaseState.promise = (async () => {
            await new Promise<void>(resolve => setTimeout(resolve, 60))
            await stuckHolder.query('COMMIT')
          })()
        },
      })
    if (releaseState.promise) await releaseState.promise
    assert.deepEqual(stuckProvider.sent, [])
    const {rows: [stuckSend]} = await db.query<{status: string; last_error: string | null; delivery_uncertain: boolean}>(
      `SELECT s.status, s.last_error, s.delivery_uncertain FROM email_sends s
       JOIN course_emails t ON t.id=s.course_email_id WHERE s.user_id=$1 AND t.key=$2`, [stuckId, 'stuck-lock'])
    assert.equal(stuckSend.status, 'unknown')
    assert.equal(stuckSend.last_error, 'interrupted')
    assert.equal(stuckSend.delivery_uncertain, true)
  } finally {
    if (releaseState.promise) await releaseState.promise.catch(() => {})
    else await stuckHolder.query('ROLLBACK').catch(() => {})
    stuckHolder.release()
  }

  console.log('PASS email suppression: worker skips and resumes, marketing snapshot wins, CSV is No, complaint confirm and audit kept, post-claim suppression is skipped, collection 409 and lock wait, recovery after claim is not overwritten, deadlines rechecked after the lock, JS and SQL normalize agree.')
} finally {
  await payload.destroy()
}
