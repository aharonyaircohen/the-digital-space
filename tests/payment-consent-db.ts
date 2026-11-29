import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {buildPayersCsv} from '../landing/export'
import {CONSENT_GRACE_MS, CONSENT_MISSING, CONSENT_UNEVALUATED, CONSENT_YES, consentLabelsForPayments} from '../landing/payment-consent'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)
const paidAt = new Date('2026-11-29T18:00:00.000Z')

async function course(title: string) {
  return payload.create({collection: 'courses', data: {title, format: 'video', state: 'draft'}})
}

async function insertConsent(courseId: number, email: string, createdAt: Date, wordingVersion = 'v1') {
  await db.query(
    `INSERT INTO course_consents (first_name, last_name, email, course_id, slug, wording_version, wording, created_at, updated_at)
     VALUES ('סינתטי', 'בדיקה', $1, $2, 'r1-consent-proof', $3, 'synthetic wording', $4, $4)`,
    [email, courseId, wordingVersion, createdAt],
  )
}

async function insertPayment(fields: {
  provider?: string
  transactionId: string
  courseId: number | null
  loginEmail: string | null
  payerEmail: string | null
  paidAt: Date | null
  outcome?: string
}) {
  const {rows: [row]} = await db.query<{id: number}>(
    `INSERT INTO payments (
       provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id,
       outcome, approve_status, paid_at)
     VALUES ($1, $2, 'r1-proof', 'לומד סינתטי', $3, $4, $5, $6, 'not_configured', $7)
     RETURNING id`,
    [
      fields.provider ?? 'grow',
      fields.transactionId,
      fields.payerEmail,
      fields.loginEmail,
      fields.courseId,
      fields.outcome ?? 'enrolled',
      fields.paidAt,
    ],
  )
  return row.id
}

try {
  const primary = await course('R1 consent ' + stamp)
  const other = await course('R1 other ' + stamp)
  const matched = `r1-matched-${stamp}@example.invalid`
  const payerOnly = `r1-payer-${stamp}@example.invalid`
  const loginOnly = `r1-login-${stamp}@example.invalid`
  const late = `r1-late-${stamp}@example.invalid`
  const missing = `r1-missing-${stamp}@example.invalid`
  const couponEmail = `r1-coupon-${stamp}@example.invalid`
  const couponBare = `r1-coupon-bare-${stamp}@example.invalid`
  const noEmailKey = `r1-no-email-${stamp}`
  const multi = `r1-multi-${stamp}@example.invalid`

  await insertConsent(primary.id, '  ' + matched.toUpperCase() + '  ', new Date('2026-11-29T17:00:00.000Z'), 'v1')
  await insertConsent(primary.id, payerOnly, new Date('2026-11-29T16:30:00.000Z'), 'v-payer')
  await insertConsent(primary.id, loginOnly, new Date('2026-11-29T16:45:00.000Z'), 'v-login')
  await insertConsent(primary.id, late, new Date(paidAt.getTime() + CONSENT_GRACE_MS + 1000), 'v-late')
  await insertConsent(other.id, missing, new Date('2026-11-29T17:00:00.000Z'), 'v-other')
  await insertConsent(primary.id, couponEmail, new Date('2026-11-29T17:10:00.000Z'), 'v-coupon')
  await insertConsent(primary.id, multi, new Date('2026-11-20T10:00:00.000Z'), 'v0')
  await insertConsent(primary.id, multi, new Date('2026-11-29T17:40:00.000Z'), 'v2')
  await insertConsent(primary.id, multi, new Date(paidAt.getTime() + CONSENT_GRACE_MS + 60_000), 'v3')

  const ids = {
    matched: await insertPayment({transactionId: `r1-matched-${stamp}`, courseId: primary.id, loginEmail: matched, payerEmail: 'other-' + matched, paidAt}),
    payer: await insertPayment({transactionId: `r1-payer-${stamp}`, courseId: primary.id, loginEmail: 'unrelated-' + stamp + '@example.invalid', payerEmail: payerOnly.toUpperCase(), paidAt}),
    login: await insertPayment({transactionId: `r1-login-${stamp}`, courseId: primary.id, loginEmail: loginOnly, payerEmail: 'buyer-' + stamp + '@example.invalid', paidAt}),
    late: await insertPayment({transactionId: `r1-late-${stamp}`, courseId: primary.id, loginEmail: late, payerEmail: late, paidAt}),
    missing: await insertPayment({transactionId: `r1-missing-${stamp}`, courseId: primary.id, loginEmail: missing, payerEmail: missing, paidAt}),
    noEmail: await insertPayment({transactionId: noEmailKey, courseId: primary.id, loginEmail: null, payerEmail: null, paidAt}),
    coupon: await insertPayment({provider: 'coupon', transactionId: `coupon:${primary.id}:${couponEmail}`, courseId: primary.id, loginEmail: couponEmail, payerEmail: couponEmail, paidAt}),
    couponBare: await insertPayment({provider: 'coupon', transactionId: `coupon:${primary.id}:${couponBare}`, courseId: primary.id, loginEmail: couponBare, payerEmail: couponBare, paidAt}),
    multi: await insertPayment({transactionId: `r1-multi-${stamp}`, courseId: primary.id, loginEmail: multi, payerEmail: multi, paidAt}),
    unpaid: await insertPayment({transactionId: `r1-unpaid-${stamp}`, courseId: primary.id, loginEmail: matched, payerEmail: matched, paidAt: null}),
  }

  const {rows: payments} = await db.query<{
    id: number
    provider: string
    course_id: number | null
    login_email: string | null
    payer_email: string | null
    paid_at: Date | string | null
  }>('SELECT id, provider, course_id, login_email, payer_email, paid_at FROM payments WHERE id = ANY($1::int[])', [Object.values(ids)])
  const byId = new Map(payments.map(row => [row.id, row]))
  const order = [ids.matched, ids.payer, ids.login, ids.late, ids.missing, ids.noEmail, ids.coupon, ids.couponBare, ids.multi]
  const labels = await consentLabelsForPayments(db, order.map(id => {
    const row = byId.get(id)!
    return {
      provider: row.provider,
      courseId: row.course_id,
      loginEmail: row.login_email,
      payerEmail: row.payer_email,
      paidAt: row.paid_at,
    }
  }))

  assert.equal(labels[0], 'כן, 2026-11-29T17:00:00.000Z, v1')
  assert.equal(labels[1], 'כן, 2026-11-29T16:30:00.000Z, v-payer')
  assert.equal(labels[2], 'כן, 2026-11-29T16:45:00.000Z, v-login')
  assert.equal(labels[3], CONSENT_MISSING)
  assert.equal(labels[4], CONSENT_MISSING)
  assert.equal(labels[5], CONSENT_MISSING)
  assert.equal(labels[6], 'כן, 2026-11-29T17:10:00.000Z, v-coupon')
  assert.equal(labels[7], CONSENT_YES)
  assert.equal(labels[8], 'כן, 2026-11-29T17:40:00.000Z, v2')

  const csv = await buildPayersCsv(db)
  assert.match(csv, /הסכמה/)
  assert.match(csv, new RegExp(matched.replaceAll('.', '\\.') + '.*כן, 2026-11-29T17:00:00.000Z, v1'))
  assert.match(csv, new RegExp(missing.replaceAll('.', '\\.') + '.*' + CONSENT_MISSING))
  assert.match(csv, new RegExp(couponBare.replaceAll('.', '\\.') + '.*' + CONSENT_YES))
  assert.doesNotMatch(csv, /synthetic wording/)

  const found = await payload.find({
    collection: 'payments',
    overrideAccess: true,
    depth: 0,
    where: {id: {equals: ids.late}},
  })
  assert.equal(found.docs[0]?.consentStatus, CONSENT_MISSING)
  const couponDoc = await payload.find({
    collection: 'payments',
    overrideAccess: true,
    depth: 0,
    where: {id: {equals: ids.couponBare}},
  })
  assert.equal(couponDoc.docs[0]?.consentStatus, CONSENT_YES)

  const unpaidDoc = await payload.find({
    collection: 'payments',
    overrideAccess: true,
    depth: 0,
    where: {id: {equals: ids.unpaid}},
  })
  assert.equal(unpaidDoc.docs[0]?.consentStatus, CONSENT_UNEVALUATED)

  const selected = await payload.find({
    collection: 'payments',
    overrideAccess: true,
    depth: 0,
    select: {consentStatus: true},
    where: {id: {equals: ids.matched}},
  })
  const selectedDoc = selected.docs[0] as Record<string, unknown> | undefined
  assert.equal(selectedDoc?.consentStatus, 'כן, 2026-11-29T17:00:00.000Z, v1')
  assert.equal(selectedDoc?.loginEmail, undefined)
  assert.equal(selectedDoc?.paidAt, undefined)

  const listed = await payload.find({
    collection: 'payments',
    overrideAccess: true,
    depth: 0,
    where: {id: {in: [ids.matched, ids.late, ids.unpaid]}},
    sort: 'id',
    limit: 10,
  })
  const listedById = new Map(listed.docs.map(doc => [doc.id, doc.consentStatus]))
  assert.equal(listedById.get(ids.matched), 'כן, 2026-11-29T17:00:00.000Z, v1')
  assert.equal(listedById.get(ids.late), CONSENT_MISSING)
  assert.equal(listedById.get(ids.unpaid), CONSENT_UNEVALUATED)

  console.log('PASS payment consent warning labels, CSV column, and virtual admin field.')
} finally {
  await payload.destroy()
}
