import {legacyOfferingFixture} from './legacy-offering-fixture.ts'
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import {recordConsentAndPaymentUrl} from '../landing/consent'
import {buildPayersCsv} from '../landing/export'
import {latestMarketingOptInByEmail, marketingOptInVersion, marketingOptInWording} from '../landing/marketing-opt-in'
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
    email: string
  }>(
    `SELECT marketing_opt_in, marketing_wording_version, marketing_wording, email
     FROM course_consents WHERE lower(btrim(email))=lower(btrim($1::text))
     ORDER BY id DESC LIMIT 1`,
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

async function insertOptInConsent(courseId: number, email: string) {
  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, course_id, slug, wording_version, wording,
       marketing_opt_in, marketing_wording_version, marketing_wording)
     VALUES ('דנה', 'בדיקה', $1, $2, 'masa-banishima', 'v1', 'synthetic wording', true, $3, $4)`,
    [email, courseId, marketingOptInVersion, marketingOptInWording],
  )
}

async function insertPaid(fields: {
  transactionId: string
  courseId: number
  loginEmail: string
  payerEmail: string
  asmachta: string
}) {
  await db.query(
    `INSERT INTO payments (
       provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id,
       outcome, approve_status, paid_at)
     VALUES ('grow', $1, $2, 'לומד סינתטי', $3, $4, $5, 'enrolled', 'not_configured', now())`,
    [fields.transactionId, fields.asmachta, fields.payerEmail, fields.loginEmail, fields.courseId],
  )
}

try {
  const course = await legacyOfferingFixture({title:'D2 consent '+stamp,slug:'masa-banishima',announcedDates:{startsAt:'2027-01-01T18:00:00Z',endsAt:'2027-01-07T20:00:00Z'},growPageUrl:'https://example.invalid/pay-d2',growExpectedSum:5,growPageId:'fixture-page'})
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
  const someoneElse = `d2-someone-${stamp}@example.invalid`
  await enrollStudent(db, {email: keptTrue, name: 'קיים מאושר', marketingConsent: true, source: 'manual', courseIds: []})
  await enrollStudent(db, {email: stayedFalse, name: 'קיים לא מאושר', marketingConsent: false, source: 'manual', courseIds: []})
  await enrollStudent(db, {email: someoneElse, name: 'חשבון של מישהו אחר', marketingConsent: false, source: 'manual', courseIds: []})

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
  assert.equal(tickedUser.marketing_consent, false)
  assert.equal(tickedUser.marketing_consent_at, null)

  const onBehalf = await recordConsentAndPaymentUrl({...fields, email: someoneElse, marketingOptIn: true})
  assert.equal(onBehalf.ok, true)
  assert.equal((await consentRow(someoneElse)).marketing_opt_in, true)
  const someoneUser = await userConsent(someoneElse)
  assert.equal(someoneUser.marketing_consent, false)
  assert.equal(someoneUser.marketing_consent_at, null)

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
  const couponAlready = `d2-coupon-already-${stamp}@example.invalid`
  const couponInvalid = `d2-coupon-invalid-${stamp}@example.invalid`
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
  const couponOnUser = await userConsent(couponOn)
  assert.equal(couponOnUser.marketing_consent, false)
  assert.equal(couponOnUser.marketing_consent_at, null)

  await enrollStudent(db, {
    email: couponAlready,
    name: 'כבר רשום לקופון',
    marketingConsent: false,
    source: 'manual',
    courseIds: [couponCourse],
  })
  const alreadyRedeem = await redeemFullDiscountCoupon(
    {...fields, email: couponAlready, scholarshipCode: 'D2FULL', marketingOptIn: true, phone: null},
    new Headers(),
    db,
  )
  assert.equal(alreadyRedeem.ok, true)
  if (alreadyRedeem.ok) assert.equal(alreadyRedeem.already, true)
  assert.equal((await consentRow(couponAlready)).marketing_opt_in, true)
  const alreadyUser = await userConsent(couponAlready)
  assert.equal(alreadyUser.marketing_consent, false)
  assert.equal(alreadyUser.marketing_consent_at, null)

  const invalidRedeem = await redeemFullDiscountCoupon(
    {...fields, email: couponInvalid, scholarshipCode: 'NOT-A-CODE', marketingOptIn: true, phone: null},
    new Headers(),
    db,
  )
  assert.equal(invalidRedeem.ok, false)
  assert.equal(await consentRow(couponInvalid), undefined)
  assert.equal(await userConsent(couponInvalid), undefined)

  process.env.GROW_ENABLED = 'true'
  process.env.GROW_PAGE_CODE = 'synthetic-page'
  process.env.GROW_USER_ID = 'synthetic-user'
  const token = newGrowToken()
  await db.query('UPDATE courses SET grow_webhook_token_hash=$2, grow_expected_sum=5 WHERE id=$1', [course.id, growHash(token)])
  const growOn = `d2-grow-on-${stamp}@example.invalid`
  const growOff = `d2-grow-off-${stamp}@example.invalid`
  const growPayer = `d2-grow-payer-${stamp}@example.invalid`
  const growLearner = `d2-grow-learner-${stamp}@example.invalid`
  const growSame = `d2-grow-same-${stamp}@example.invalid`
  const notify = (id: string, payerEmail: string, loginEmail?: string) => Buffer.from(JSON.stringify({data:{
    paymentLinkProcessId:'fixture-page', transactionId: id, transactionToken: 'fixture-token', asmachta: 'd2-ref', sum: '5.00', statusCode: '2',
    payerEmail, payerPhone: '050-0000000', fullName: 'לומד לדוגמה', paymentsNum: '1', allPaymentsNum: '1',
    ...(loginEmail ? {dynamicFields: [{label: 'כתובת Gmail לכניסה', value: loginEmail}]} : {}),
  }}))
  await recordConsentAndPaymentUrl({...fields, email: growOn, marketingOptIn: true})
  assert.equal(await intakeGrow(db, token, notify('d2-grow-on-' + stamp, growOn), 'application/json'), 'processed')
  const growOnUser = await userConsent(growOn)
  assert.equal(growOnUser.marketing_consent, false)
  assert.equal(growOnUser.marketing_consent_at, null)

  assert.equal(await intakeGrow(db, token, notify('d2-grow-off-' + stamp, growOff), 'application/json'), 'processed')
  const growOffUser = await userConsent(growOff)
  assert.equal(growOffUser.marketing_consent, false)
  assert.equal(growOffUser.marketing_consent_at, null)

  await recordConsentAndPaymentUrl({...fields, email: growPayer, marketingOptIn: true})
  assert.equal(await intakeGrow(db, token, notify('d2-grow-split-' + stamp, growPayer, growLearner), 'application/json'), 'processed')
  const splitLearner = await userConsent(growLearner)
  assert.equal(splitLearner.marketing_consent, false)
  assert.equal(splitLearner.marketing_consent_at, null)
  assert.equal(await userConsent(growPayer), undefined)

  const mixedConsentEmail = `  D2-Grow-Same-${stamp}@Example.INVALID  `
  await insertOptInConsent(course.id, mixedConsentEmail)
  assert.equal(await intakeGrow(db, token, notify('d2-grow-case-' + stamp, growSame.toUpperCase()), 'application/json'), 'processed')
  const sameUser = await userConsent(growSame)
  assert.equal(sameUser.marketing_consent, false)
  assert.equal(sameUser.marketing_consent_at, null)

  const csvLogin = `d2-csv-login-${stamp}@example.invalid`
  const csvPayer = `d2-csv-payer-${stamp}@example.invalid`
  const csvLoginStored = `  D2-Csv-Login-${stamp}@Example.INVALID  `
  const csvOtherLogin = `d2-csv-other-${stamp}@example.invalid`
  const csvPayerOnly = `d2-csv-payonly-${stamp}@example.invalid`
  const csvNone = `d2-csv-none-${stamp}@example.invalid`
  await insertOptInConsent(course.id, csvLoginStored)
  await insertOptInConsent(course.id, csvPayer)
  await insertOptInConsent(course.id, csvPayerOnly)
  await insertPaid({
    transactionId: `d2-csv-both-${stamp}`,
    courseId: course.id,
    loginEmail: csvLogin,
    payerEmail: csvPayer,
    asmachta: `d2-csv-both-${stamp}`,
  })
  await insertPaid({
    transactionId: `d2-csv-payer-${stamp}`,
    courseId: course.id,
    loginEmail: csvOtherLogin,
    payerEmail: csvPayerOnly,
    asmachta: `d2-csv-payer-${stamp}`,
  })
  await insertPaid({
    transactionId: `d2-csv-none-${stamp}`,
    courseId: course.id,
    loginEmail: csvNone,
    payerEmail: csvNone,
    asmachta: `d2-csv-none-${stamp}`,
  })
  const csv = await buildPayersCsv(db)
  assert.match(csv, /"Marketing consent"/)
  assert.match(csv, new RegExp(`d2-csv-both-${stamp}.*"Yes, ${csvLoginStored.trim().replaceAll('.', '\\.')}"`))
  assert.doesNotMatch(csv, new RegExp(`d2-csv-both-${stamp}.*Yes, ${csvPayer.replaceAll('.', '\\.')}`))
  assert.match(csv, new RegExp(`d2-csv-payer-${stamp}.*"Yes, ${csvPayerOnly.replaceAll('.', '\\.')}"`))
  assert.match(csv, new RegExp(`d2-csv-none-${stamp}","Missing","No"`))
  const positiveStatus = await latestMarketingOptInByEmail(db, [csvLogin, csvPayer, csvPayerOnly, csvNone])
  assert.equal(positiveStatus.get(csvLogin)?.optedIn, true)
  assert.equal(positiveStatus.get(csvPayer)?.optedIn, true)
  assert.equal(positiveStatus.get(csvPayerOnly)?.optedIn, true)
  assert.equal(positiveStatus.has(csvNone), false)

  // A later unticked/opt-out consent cancels an older ticked one.
  const optOutEmail = `d2-opt-out-${stamp}@example.invalid`
  await insertOptInConsent(course.id, optOutEmail)
  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, course_id, slug, wording_version, wording,
       marketing_opt_in, marketing_wording_version, marketing_wording)
     VALUES ('דנה', 'בדיקה', $1, $2, 'masa-banishima', 'v1', 'synthetic wording', false, $3, $4)`,
    [optOutEmail, course.id, marketingOptInVersion, marketingOptInWording],
  )
  await insertPaid({
    transactionId: `d2-csv-optout-${stamp}`,
    courseId: course.id,
    loginEmail: optOutEmail,
    payerEmail: optOutEmail,
    asmachta: `d2-csv-optout-${stamp}`,
  })
  const csvOptOut = await buildPayersCsv(db)
  // Marketing is the last column; do not confuse it with the safety consent cell that also starts with Yes.
  assert.match(csvOptOut, new RegExp(`d2-csv-optout-${stamp}","Yes, [^"]+","No"\\r?\\n`))
  const optOutStatus = await latestMarketingOptInByEmail(db, [`  ${optOutEmail.toUpperCase()}  `])
  assert.equal(optOutStatus.get(optOutEmail)?.optedIn, false)

  // Unsubscribe wins over a ticked consent, including when the payer is ticked.
  const unsubEmail = `d2-unsub-${stamp}@example.invalid`
  const unsubPayer = `d2-unsub-payer-${stamp}@example.invalid`
  await insertOptInConsent(course.id, unsubEmail)
  await insertOptInConsent(course.id, unsubPayer)
  const unsubUser = await enrollStudent(db, {email: unsubEmail, name: 'הוסר מדיוור', source: 'manual', courseIds: [course.id]})
  assert.ok(unsubUser.studentId)
  await db.query('UPDATE enrollments SET emails_unsubscribed_at=now(), updated_at=now() WHERE user_id=$1 AND course_id=$2', [unsubUser.studentId, course.id])
  await insertPaid({
    transactionId: `d2-csv-unsub-${stamp}`,
    courseId: course.id,
    loginEmail: unsubEmail,
    payerEmail: unsubPayer,
    asmachta: `d2-csv-unsub-${stamp}`,
  })
  const csvUnsub = await buildPayersCsv(db)
  assert.match(csvUnsub, new RegExp(`d2-csv-unsub-${stamp}","Yes, [^"]+","No"\\r?\\n`))
  const unsubStatus = await latestMarketingOptInByEmail(db, [unsubEmail, unsubPayer])
  assert.equal(unsubStatus.get(unsubEmail)?.optedIn, false)
  assert.equal(unsubStatus.get(unsubPayer)?.optedIn, true)

  // A tick written after the unsubscribe still cannot revive the email.
  const unsubThenTick = `d2-unsub-then-tick-${stamp}@example.invalid`
  const unsubThenTickUser = await enrollStudent(db, {email: unsubThenTick, name: 'הוסר ואז סומן', source: 'manual', courseIds: [course.id]})
  assert.ok(unsubThenTickUser.studentId)
  await db.query(
    `UPDATE enrollments SET emails_unsubscribed_at=now() - interval '1 day', updated_at=now()
     WHERE user_id=$1 AND course_id=$2`,
    [unsubThenTickUser.studentId, course.id],
  )
  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, course_id, slug, wording_version, wording,
       marketing_opt_in, marketing_wording_version, marketing_wording, created_at)
     VALUES ('דנה', 'בדיקה', $1, $2, 'masa-banishima', 'v1', 'synthetic wording', true, $3, $4, now())`,
    [unsubThenTick, course.id, marketingOptInVersion, marketingOptInWording],
  )
  await insertPaid({
    transactionId: `d2-csv-unsub-then-tick-${stamp}`,
    courseId: course.id,
    loginEmail: unsubThenTick,
    payerEmail: unsubThenTick,
    asmachta: `d2-csv-unsub-then-tick-${stamp}`,
  })
  const csvUnsubThenTick = await buildPayersCsv(db)
  assert.match(csvUnsubThenTick, new RegExp(`d2-csv-unsub-then-tick-${stamp}","Yes, [^"]+","No"\\r?\\n`))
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
  const unsubThenTickStatus = await latestMarketingOptInByEmail(countingDb, [`  ${unsubThenTick.toUpperCase()}  `])
  assert.equal(statusQueries, 1)
  assert.deepEqual(unsubThenTickStatus.get(unsubThenTick), {email: unsubThenTick, optedIn: false})

  // An unsubscribed email with no consent row still has a "לא" entry.
  const unsubOnly = `d2-unsub-only-${stamp}@example.invalid`
  const unsubOnlyUser = await enrollStudent(db, {email: unsubOnly, name: 'הוסר בלי הסכמה', source: 'manual', courseIds: [course.id]})
  assert.ok(unsubOnlyUser.studentId)
  await db.query('UPDATE enrollments SET emails_unsubscribed_at=now(), updated_at=now() WHERE user_id=$1 AND course_id=$2', [unsubOnlyUser.studentId, course.id])
  const unsubOnlyStatus = await latestMarketingOptInByEmail(db, [unsubOnly])
  assert.deepEqual(unsubOnlyStatus.get(unsubOnly), {email: unsubOnly, optedIn: false})

  // Test user exclusion from payers CSV
  const testUser = await enrollStudent(db, {email: `test-user-${stamp}@example.invalid`, name: 'לומד בדיקה', source: 'manual', courseIds: [course.id], marketingConsent: false})
  assert.ok(testUser.studentId)
  await db.query('UPDATE users SET test_user=true WHERE id=$1', [testUser.studentId])

  // (a) ID-only: user_id = test user, login_email and payer_email are unrelated synthetic emails
  await db.query(
    `INSERT INTO payments (provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id, user_id, outcome, approve_status, paid_at)
     VALUES ('grow', $1, $2, 'לומד סינתטי', $3, $4, $5, $6, 'enrolled', 'not_configured', now())`,
    [`d2-test-user-idonly-${stamp}`, `d2-test-user-idonly-${stamp}`, `unrelated-payer-${stamp}@example.invalid`, `unrelated-login-${stamp}@example.invalid`, course.id, testUser.studentId],
  )

  // (b) Email normalization: user_id NULL, login_email = test user's email in MIXED CASE with surrounding whitespace
  const mixedCaseTestEmail = `  Test-User-${stamp}@Example.INVALID  `
  await db.query(
    `INSERT INTO payments (provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id, user_id, outcome, approve_status, paid_at)
     VALUES ('grow', $1, $2, 'לומד סינתטי', $3, $4, $5, NULL, 'enrolled', 'not_configured', now())`,
    [`d2-test-user-norm-${stamp}`, `d2-test-user-norm-${stamp}`, `payer-norm-${stamp}@example.invalid`, mixedCaseTestEmail, course.id],
  )

  // (c) Retained: real payment with login_email NULL and a real non-test user
  const retainedLoginless = await enrollStudent(db, {email: `retained-null-login-user-${stamp}@example.invalid`, name: 'לומד אמיתי', source: 'manual', courseIds: []})
  assert.ok(retainedLoginless.studentId)
  await db.query(
    `INSERT INTO payments (provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id, user_id, outcome, approve_status, paid_at)
     VALUES ('grow', $1, $2, 'לומד סינתטי', $3, NULL, $4, $5, 'enrolled', 'not_configured', now())`,
    [`d2-retained-null-login-${stamp}`, `d2-retained-null-login-${stamp}`, `retained-null-login-${stamp}@example.invalid`, course.id, retainedLoginless.studentId],
  )

  // (c) Retained: real payment with both user_id and login_email NULL
  await db.query(
    `INSERT INTO payments (provider, transaction_id, asmachta, payer_name, payer_email, login_email, course_id, user_id, outcome, approve_status, paid_at)
     VALUES ('grow', $1, $2, 'לומד סינתטי', $3, NULL, $4, NULL, 'enrolled', 'not_configured', now())`,
    [`d2-retained-null-both-${stamp}`, `d2-retained-null-both-${stamp}`, `retained-null-both-${stamp}@example.invalid`, course.id],
  )

  // Normal payment (should appear)
  await insertPaid({
    transactionId: `d2-normal-payer-${stamp}`,
    courseId: course.id,
    loginEmail: `normal-${stamp}@example.invalid`,
    payerEmail: `normal-${stamp}@example.invalid`,
    asmachta: `d2-normal-payer-${stamp}`,
  })

  const csvTestUser = await buildPayersCsv(db)
  // Normal payer should appear
  assert.ok(csvTestUser.includes(`normal-${stamp}@example.invalid`), 'Normal payer should appear in CSV')
  // (a) ID-only excluded: assert by unique asmachta
  assert.ok(!csvTestUser.includes(`d2-test-user-idonly-${stamp}`), 'Test user (via user_id) should NOT appear in CSV')
  // (b) Email normalization excluded: assert by unique payer email
  assert.ok(!csvTestUser.includes(`payer-norm-${stamp}@example.invalid`), 'Test user (via normalized login_email) should NOT appear in CSV')
  // (c) Retained with login_email NULL: should be present, assert by unique payer email
  assert.ok(csvTestUser.includes(`retained-null-login-${stamp}@example.invalid`), 'Payment with login_email NULL should appear in CSV')
  // (c) Retained with both user_id and login_email NULL: should be present, assert by unique payer email
  assert.ok(csvTestUser.includes(`retained-null-both-${stamp}@example.invalid`), 'Payment with both user_id and login_email NULL should appear in CSV')

  console.log('PASS public marketing evidence never promotes account flag; latest-record + unsubscribe win.')
  console.log('PASS Test users excluded from payers CSV (by user_id and login_email).')
} finally {
  await payload.destroy()
}
