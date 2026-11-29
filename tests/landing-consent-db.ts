import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {recordConsentAndPaymentUrl} from '../landing/consent'
import {marketingOptInVersion, marketingOptInWording} from '../landing/marketing-opt-in'
import {redeemFullDiscountCoupon} from '../landing/redeem'
import {intakeGrow} from '../grow/intake'
import {growHash, newGrowToken} from '../grow/token'
import {enrollStudent} from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
const stamp = Date.now().toString(36)

async function consentRow(email: string) {
  const {rows: [row]} = await db.query<{
    marketing_opt_in: boolean
    marketing_wording_version: string
    marketing_wording: string
  }>(
    'SELECT marketing_opt_in, marketing_wording_version, marketing_wording FROM course_consents WHERE email=$1 ORDER BY id DESC LIMIT 1',
    [email],
  )
  return row
}

async function userConsent(email: string) {
  const {rows: [row]} = await db.query<{marketing_consent: boolean; marketing_consent_at: Date | null}>(
    'SELECT marketing_consent, marketing_consent_at FROM users WHERE lower(email)=$1',
    [email],
  )
  return row
}

try {
  const course = await payload.create({
    collection: 'courses',
    data: {title: 'D2 consent ' + stamp, format: 'video', state: 'draft', slug: 'masa-banishima', growPageUrl: 'https://example.invalid/pay-d2', growExpectedSum: 5},
  })
  const fields = {
    firstName: 'דנה',
    lastName: 'בדיקה',
    phone: null as string | null,
    scholarshipCode: null as string | null,
  }

  const keptTrue = `d2-kept-true-${stamp}@example.invalid`
  const stayedFalse = `d2-stayed-false-${stamp}@example.invalid`
  const tickedNew = `d2-ticked-${stamp}@example.invalid`
  const untickedNew = `d2-unticked-${stamp}@example.invalid`
  await enrollStudent(db, {email: keptTrue, name: 'קיים מאושר', marketingConsent: true, source: 'manual', courseIds: []})
  await enrollStudent(db, {email: stayedFalse, name: 'קיים לא מאושר', marketingConsent: false, source: 'manual', courseIds: []})

  const untreated = await recordConsentAndPaymentUrl({...fields, email: stayedFalse, marketingOptIn: false})
  assert.equal(untreated.ok, true)
  const stayed = await consentRow(stayedFalse)
  assert.equal(stayed.marketing_opt_in, false)
  assert.equal(stayed.marketing_wording_version, marketingOptInVersion)
  assert.equal(stayed.marketing_wording, marketingOptInWording)
  const stayedUser = await userConsent(stayedFalse)
  assert.equal(stayedUser.marketing_consent, false)
  assert.equal(stayedUser.marketing_consent_at, null)

  const kept = await recordConsentAndPaymentUrl({...fields, email: keptTrue, marketingOptIn: false})
  assert.equal(kept.ok, true)
  const keptUser = await userConsent(keptTrue)
  assert.equal(keptUser.marketing_consent, true)
  assert.ok(keptUser.marketing_consent_at)

  const ticked = await recordConsentAndPaymentUrl({...fields, email: tickedNew, marketingOptIn: true})
  assert.equal(ticked.ok, true)
  const tickedConsent = await consentRow(tickedNew)
  assert.equal(tickedConsent.marketing_opt_in, true)
  assert.equal(tickedConsent.marketing_wording_version, 'v1')
  assert.equal(tickedConsent.marketing_wording, marketingOptInWording)
  assert.equal(await userConsent(tickedNew), undefined)

  await enrollStudent(db, {email: tickedNew, name: 'לומד חדש', source: 'manual', courseIds: []})
  const afterCreate = await userConsent(tickedNew)
  assert.equal(afterCreate.marketing_consent, false)
  const tickedAgain = await recordConsentAndPaymentUrl({...fields, email: tickedNew, marketingOptIn: true})
  assert.equal(tickedAgain.ok, true)
  const tickedUser = await userConsent(tickedNew)
  assert.equal(tickedUser.marketing_consent, true)
  assert.ok(tickedUser.marketing_consent_at)

  const defaultRow = await recordConsentAndPaymentUrl({...fields, email: untickedNew, marketingOptIn: false})
  assert.equal(defaultRow.ok, true)
  assert.equal((await consentRow(untickedNew)).marketing_opt_in, false)

  const couponCourse = course.id
  await db.query(
    `INSERT INTO coupons (code, course_id, max_uses, uses, active) VALUES ('D2FULL', $1, 5, 0, true)`,
    [couponCourse],
  )
  const couponOff = `d2-coupon-off-${stamp}@example.invalid`
  const couponOn = `d2-coupon-on-${stamp}@example.invalid`
  await enrollStudent(db, {email: couponOff, name: 'קופון שמור', marketingConsent: true, source: 'manual', courseIds: []})
  const offRedeem = await redeemFullDiscountCoupon(
    {...fields, email: couponOff, scholarshipCode: 'D2FULL', marketingOptIn: false, phone: null},
    new Headers(),
    db,
  )
  assert.equal(offRedeem.ok, true)
  assert.equal((await consentRow(couponOff)).marketing_opt_in, false)
  assert.equal((await userConsent(couponOff)).marketing_consent, true)

  const onRedeem = await redeemFullDiscountCoupon(
    {...fields, email: couponOn, scholarshipCode: 'D2FULL', marketingOptIn: true, phone: null},
    new Headers(),
    db,
  )
  assert.equal(onRedeem.ok, true)
  assert.equal((await consentRow(couponOn)).marketing_opt_in, true)
  assert.equal((await userConsent(couponOn)).marketing_consent, true)
  assert.ok((await userConsent(couponOn)).marketing_consent_at)

  process.env.GROW_ENABLED = 'true'
  process.env.GROW_PAGE_CODE = 'synthetic-page'
  process.env.GROW_USER_ID = 'synthetic-user'
  const token = newGrowToken()
  await db.query('UPDATE courses SET grow_webhook_token_hash=$2, grow_expected_sum=5 WHERE id=$1', [course.id, growHash(token)])
  const growOn = `d2-grow-on-${stamp}@example.invalid`
  const growOff = `d2-grow-off-${stamp}@example.invalid`
  await recordConsentAndPaymentUrl({...fields, email: growOn, marketingOptIn: true})
  const notify = (id: string, email: string) => Buffer.from(JSON.stringify({data:{
    transactionId: id, transactionToken: 'fixture-token', asmachta: 'd2-ref', sum: '5.00', statusCode: '2',
    payerEmail: email, payerPhone: '050-0000000', fullName: 'לומד לדוגמה', paymentsNum: '1', allPaymentsNum: '1',
  }}))
  assert.equal(await intakeGrow(db, token, notify('d2-grow-on', growOn), 'application/json'), 'processed')
  assert.equal((await userConsent(growOn)).marketing_consent, true)
  assert.ok((await userConsent(growOn)).marketing_consent_at)
  assert.equal(await intakeGrow(db, token, notify('d2-grow-off', growOff), 'application/json'), 'processed')
  assert.equal((await userConsent(growOff)).marketing_consent, false)
  assert.equal((await userConsent(growOff)).marketing_consent_at, null)

  console.log('PASS marketing opt-in stored on consents, user field ticks only when checked.')
} finally {
  await payload.destroy()
}
