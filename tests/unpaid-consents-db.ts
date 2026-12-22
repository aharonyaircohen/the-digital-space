import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {buildUnpaidConsentsCsv, listUnpaidConsents} from '../landing/unpaid-consents'
import {enrollStudent} from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const email = (label: string) => `s3-${label}-${stamp}@example.invalid`

async function course(title: string) {
  return payload.create({collection: 'courses', data: {title, format: 'video', state: 'draft'}})
}

async function insertConsent(fields: {
  courseId: number
  email: string
  age: string
  firstName?: string
  lastName?: string
  phone?: string
  marketingOptIn?: boolean
}) {
  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, phone, course_id, slug, wording_version, wording,
       marketing_opt_in, marketing_wording_version, marketing_wording, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 's3-unpaid', 'v1', 'synthetic wording', $6, 'v1', 'synthetic marketing wording',
             now() - $7::interval, now() - $7::interval)`,
    [
      fields.firstName ?? 'סינתטי',
      fields.lastName ?? 'בדיקה',
      fields.email,
      fields.phone ?? '0500000000',
      fields.courseId,
      fields.marketingOptIn === true,
      fields.age,
    ],
  )
}

async function insertPayment(fields: {
  provider?: string
  transactionId: string
  courseId: number
  loginEmail: string | null
  payerEmail: string | null
}) {
  await db.query(
    `INSERT INTO payments (
       provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id,
       outcome, approve_status, paid_at)
     VALUES ($1, $2, 's3-proof', 'לומד סינתטי', $3, $4, $5, 'enrolled', 'not_configured', now())`,
    [
      fields.provider ?? 'grow',
      fields.transactionId,
      fields.payerEmail,
      fields.loginEmail,
      fields.courseId,
    ],
  )
}

function listedEmails(rows: Awaited<ReturnType<typeof listUnpaidConsents>>, courseTitle: string) {
  return new Set(rows.filter(row => row.course === courseTitle).map(row => row.email.toLowerCase()))
}

try {
  const primary = await course('S3 unpaid ' + stamp)
  const other = await course('S3 other ' + stamp)
  const only = email('only')
  const growPaid = email('grow')
  const couponPaid = email('coupon')
  const cased = email('cased')
  const fresh = email('fresh')
  const enrolled = email('enrolled')
  const revoked = email('revoked')
  const otherCourse = email('other-course')
  const marketingYes = email('mkt-yes')
  const marketingUnsub = email('mkt-unsub')
  const newestName = email('newest')

  await insertConsent({courseId: primary.id, email: only, age: '3 hours', firstName: 'נועה', lastName: 'רק-הסכמה', phone: '0501111111'})
  await insertConsent({courseId: primary.id, email: growPaid, age: '3 hours'})
  await insertConsent({courseId: primary.id, email: couponPaid, age: '3 hours'})
  await insertConsent({courseId: primary.id, email: '  ' + cased.toUpperCase() + '  ', age: '3 hours'})
  await insertConsent({courseId: primary.id, email: fresh, age: '30 minutes'})
  await insertConsent({courseId: primary.id, email: enrolled, age: '3 hours'})
  await insertConsent({courseId: primary.id, email: revoked, age: '3 hours', firstName: 'בוטלה', lastName: 'הרשמה'})
  await insertConsent({courseId: primary.id, email: otherCourse, age: '3 hours'})
  await insertConsent({courseId: primary.id, email: marketingYes, age: '3 hours', marketingOptIn: true, firstName: 'מאושר', lastName: 'לדיוור'})
  await insertConsent({courseId: primary.id, email: marketingUnsub, age: '3 hours', marketingOptIn: true})
  await insertConsent({courseId: primary.id, email: newestName, age: '5 hours', firstName: 'שם', lastName: 'ישן'})
  await insertConsent({courseId: primary.id, email: newestName, age: '3 hours', firstName: 'שם', lastName: 'עדכני'})

  await insertPayment({transactionId: `s3-grow-${stamp}`, courseId: primary.id, loginEmail: growPaid, payerEmail: 'payer-' + growPaid})
  await insertPayment({
    provider: 'coupon',
    transactionId: `s3-coupon-${stamp}`,
    courseId: primary.id,
    loginEmail: couponPaid,
    payerEmail: couponPaid,
  })
  await insertPayment({
    transactionId: `s3-case-${stamp}`,
    courseId: primary.id,
    loginEmail: 'unrelated-' + stamp + '@example.invalid',
    payerEmail: cased.toUpperCase(),
  })
  await insertPayment({
    transactionId: `s3-other-${stamp}`,
    courseId: other.id,
    loginEmail: otherCourse,
    payerEmail: otherCourse,
  })

  await enrollStudent(db, {email: enrolled, name: 'רשום בלי תשלום', source: 'manual', courseIds: [primary.id]})
  const revokedUser = await enrollStudent(db, {email: revoked, name: 'הרשמה שבוטלה', source: 'manual', courseIds: [primary.id]})
  await db.query(
    'UPDATE enrollments SET revoked_at=now(), revoked_reason=$3, updated_at=now() WHERE user_id=$1 AND course_id=$2',
    [revokedUser.studentId, primary.id, 's3-revoke'],
  )
  const unsubUser = await enrollStudent(db, {email: marketingUnsub, name: 'הוסר בקורס אחר', source: 'manual', courseIds: [other.id]})
  await db.query(
    'UPDATE enrollments SET emails_unsubscribed_at=now(), updated_at=now() WHERE user_id=$1 AND course_id=$2',
    [unsubUser.studentId, other.id],
  )

  const rows = await listUnpaidConsents(db)
  const listed = listedEmails(rows, primary.title)
  const byEmail = new Map(rows.filter(row => row.course === primary.title).map(row => [row.email.trim().toLowerCase(), row]))

  assert.equal(listed.has(only), true, 'consent only should be listed')
  assert.equal(listed.has(growPaid), false, 'grow payment should exclude')
  assert.equal(listed.has(couponPaid), false, 'coupon payment should exclude')
  assert.equal(listed.has(cased), false, 'same email with different case should exclude')
  assert.equal(listed.has(fresh), false, 'consent younger than 2 hours should be excluded')
  assert.equal(listed.has(enrolled), false, 'active enrollment should exclude')
  assert.equal(listed.has(revoked), true, 'revoked enrollment without payment should still be listed')
  assert.equal(listed.has(otherCourse), true, 'payment on another course should not exclude')
  assert.equal(listed.has(marketingYes), true)
  assert.equal(listed.has(marketingUnsub), true)
  assert.equal(listed.has(newestName), true)

  const onlyRow = byEmail.get(only)
  assert.equal(onlyRow?.name, 'נועה רק-הסכמה')
  assert.equal(onlyRow?.phone, '0501111111')
  assert.equal(onlyRow?.marketingOptIn, 'No')

  const yesRow = byEmail.get(marketingYes)
  assert.ok(yesRow?.marketingOptIn.startsWith('Yes, '))
  assert.equal(yesRow?.marketingOptIn.includes(marketingYes), true)

  const unsubRow = byEmail.get(marketingUnsub)
  assert.equal(unsubRow?.marketingOptIn, 'No', 'unsubscribe wins even after a ticked consent')

  const newest = byEmail.get(newestName)
  assert.equal(newest?.name, 'שם עדכני')
  assert.equal(rows.filter(row => row.course === primary.title && row.email.trim().toLowerCase() === newestName).length, 1)

  const csv = await buildUnpaidConsentsCsv(db)
  assert.match(csv, /"Name","Email","Phone","Consent date","Course","Marketing consent"/)
  assert.equal(csv.includes('נועה רק-הסכמה'), true)
  assert.equal(csv.includes(only), true)
  assert.equal(csv.includes(growPaid), false)
  assert.equal(csv.includes(couponPaid), false)
  assert.equal(csv.includes(fresh), false)
  assert.equal(csv.includes(enrolled), false)
  const csvListed = await listUnpaidConsents(db)
  for (const row of csvListed) {
    if (row.course !== primary.title) continue
    assert.equal(csv.includes(row.email), true)
    assert.equal(csv.includes(row.marketingOptIn), true)
  }
} finally {
  await payload.destroy()
}
