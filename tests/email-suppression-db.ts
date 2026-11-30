import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import type { EmailConfig } from '../emails/config'
import { logProvider, type EmailProvider, type SendResult } from '../emails/provider'
import {
  addSuppression, clearSuppression, countActiveSuppressions, findActiveSuppression,
} from '../emails/suppression'
import { normalizeEmailAddress } from '../emails/normalize-address'
import { workEmails } from '../emails/worker'
import { buildPayersCsv } from '../landing/export'
import { latestMarketingOptInByEmail, marketingOptInVersion, marketingOptInWording } from '../landing/marketing-opt-in'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const settings: EmailConfig = {
  enabled: true, provider: 'brevo', allowlist: null,
  serverURL: 'https://test.example.invalid', linkSecret: 'synthetic-email-link-secret-0123456789',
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
  assert.match(csv, new RegExp(`${tickEmail.replace('.', '\\.')}".*,"לא"`))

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
  for (const sample of [
    '  User@Example.INVALID  ',
    '\tUser@Example.INVALID\n',
    '\u00A0User@Example.INVALID\u00A0',
    'User@Example.INVALID',
  ]) {
    const {rows: [row]} = await db.query<{v: string | null}>('SELECT normalize_email_address($1) AS v', [sample])
    assert.equal(row.v, normalizeEmailAddress(sample))
    assert.equal(row.v, expectedNormalized)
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

  console.log('PASS email suppression: worker skips and resumes, marketing snapshot wins, CSV is לא, complaint confirm and audit kept, post-claim suppression is skipped, JS and SQL normalize agree.')
} finally {
  await payload.destroy()
}
