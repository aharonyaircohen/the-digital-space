import {fullConsentWording} from './consent-label.ts'
import {readOffering, approvedPolicy, offeringOptions, type ConsentSnapshot} from '../offering/store.ts'
import {resolveCourseOffering, paymentScheduleClosed} from '../offering/domain.ts'
import {freshScreeningPass} from '../offering/screening.ts'
import type {PoolClient} from 'pg'
import {inTransaction, type Pool, type Connection} from '../database/transaction.ts'
import {createEnrollStudent, StudentInputError} from '../students/enroll.ts'
import {studentRepository} from '../students/postgres.ts'
import {landingSlug, safetyWording, safetyWordingVersion, welcomePath} from './site.ts'
import {marketingOptInVersion, marketingOptInWording} from './marketing-opt-in.ts'
import {isValidCouponCode} from './coupon-code.ts'
import {COUPON_ERRORS} from './coupon-errors.ts'
import {clientIpFromHeaders, countRecentGuesses, isGuessLimited, lockCouponGuessKeys, recordCouponGuess} from './coupon-rate.ts'
import type {ConsentFields} from './consent-parse.ts'

export type RedeemResult =
  | {ok: true; welcomeUrl: string; already?: boolean}
  | {ok: false; error: string}

type CouponRow = {
  id: number
  course_id: number
  code: string
  max_uses: number
  uses: number
  active: boolean
  expires_at: Date | null
  final_price_minor: number | null
  allowed_email: string | null
}

function fail(code: keyof typeof COUPON_ERRORS): RedeemResult {
  return {ok: false, error: COUPON_ERRORS[code]}
}

function learnerName(fields: ConsentFields) {
  return `${fields.firstName} ${fields.lastName}`.trim().slice(0, 120)
}

async function insertConsent(db: PoolClient, fields: ConsentFields, courseId: number, screeningId?: number, snapshot?: ConsentSnapshot, slug = landingSlug) {
  if (screeningId === undefined) {
    await db.query(
      `INSERT INTO course_consents
        (first_name, last_name, email, phone, course_id, slug, wording_version, wording,
         marketing_opt_in, marketing_wording_version, marketing_wording)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [fields.firstName, fields.lastName, fields.email, fields.phone, courseId,
        slug, snapshot?.wordingVersion ?? safetyWordingVersion, snapshot ? fullConsentWording(snapshot) : safetyWording,
        fields.marketingOptIn, snapshot?.marketingWordingVersion ?? marketingOptInVersion, snapshot?.marketingWording ?? marketingOptInWording],
    )
    return
  }
  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, phone, course_id, slug, wording_version, wording,
       marketing_opt_in, marketing_wording_version, marketing_wording, screening_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [fields.firstName, fields.lastName, fields.email, fields.phone, courseId,
      slug, snapshot?.wordingVersion ?? safetyWordingVersion, snapshot ? fullConsentWording(snapshot) : safetyWording,
      fields.marketingOptIn, snapshot?.marketingWordingVersion ?? marketingOptInVersion, snapshot?.marketingWording ?? marketingOptInWording, screeningId],
  )
}

export async function redeemFullDiscountCoupon(
  fields: ConsentFields & {scholarshipCode: string},
  headers: Headers,
  pool: Pool,
  now = () => new Date(),
  screeningId?: number,
  offeringInput?: {slug:string; revision:string; screeningPass?:string;connection?:Connection;conversion?:{checkoutId:string;learnerId:number;offeringId:number}},
): Promise<RedeemResult> {
  const code = fields.scholarshipCode
  if (!isValidCouponCode(code)) return fail('invalid')
  const ip = clientIpFromHeaders(headers)

  try {
    const work=async (db:Connection):Promise<RedeemResult> => {
      await lockCouponGuessKeys(db, ip, fields.email)
      const at = now()
      if (isGuessLimited(await countRecentGuesses(db, ip, fields.email, at))) {
        return fail('rate_limited')
      }

      const course = await db.query<{id: number}>(
        'SELECT id FROM courses WHERE slug=$1 AND archived_at IS NULL AND registration_paused = false LIMIT 1 FOR SHARE',
        [offeringInput?.slug ?? landingSlug],
      )
      const courseId = course.rows[0]?.id
      if (!courseId) return fail('unavailable')

      let snapshot: ConsentSnapshot | undefined
      if (offeringInput) {
        const fresh = await readOffering(db, offeringInput.slug, true)
        if (!fresh || paymentScheduleClosed(fresh) || (fresh.conversion ? !offeringInput.conversion : resolveCourseOffering(fresh, at, offeringOptions()).state !== 'open') || fresh.landing.consentRevision !== offeringInput.revision) return fail('unavailable')
        const policy = await approvedPolicy(db, offeringInput.revision, 'consent')
        if (!policy || ['wording','wordingVersion','marketingWording','marketingWordingVersion'].some(k=>typeof policy[k]!=='string'||!policy[k])) return fail('unavailable')
        snapshot = policy as ConsentSnapshot
        if (fresh.landing.screeningPolicy) {
          if (!await approvedPolicy(db,fresh.landing.screeningPolicy,'screening')) return fail('unavailable')
          const pass = await freshScreeningPass(db,offeringInput.screeningPass,offeringInput.slug,courseId,fresh.landing.screeningPolicy,process.env.PAYLOAD_SECRET||'')
          if (!pass) return fail('unavailable')
          screeningId = pass
        }
      } else {
        // Legacy endpoint cannot bypass a reconciled offering's policies.
        const fresh = await readOffering(db, landingSlug, true)
        if(fresh && paymentScheduleClosed(fresh))return fail('unavailable')
        if(fresh?.conversion)return fail('unavailable')
        if (fresh?.commerce?.reconciled) return fail('unavailable')
      }
      const targetWelcome = offeringInput ? `/courses/${encodeURIComponent(offeringInput.slug)}/welcome` : welcomePath
      // Coupon redemption stores evidence only; it never promotes the account flag.
      let consentWritten = false
      const writeConsent = async () => {
        if (consentWritten) return
        await insertConsent(db, fields, courseId, screeningId, snapshot, offeringInput?.slug)
        consentWritten = true
      }

      const found = await db.query<CouponRow>(
        `SELECT id, course_id, code, max_uses, uses, active, expires_at, final_price_minor, allowed_email
         FROM coupons WHERE course_id=$1 AND code=$2 FOR UPDATE`,
        [courseId, code],
      )
      const coupon = found.rows[0]
      if (!coupon || coupon.final_price_minor!=null || coupon.allowed_email && coupon.allowed_email.trim().toLowerCase()!==fields.email.trim().toLowerCase()) {
        await recordCouponGuess(db, ip, fields.email, at)
        return fail('invalid')
      }
      if (!coupon.active) {
        await recordCouponGuess(db, ip, fields.email, at)
        return fail('inactive')
      }
      if (coupon.expires_at && coupon.expires_at.getTime() <= at.getTime()) {
        await recordCouponGuess(db, ip, fields.email, at)
        return fail('expired')
      }

      const repository = studentRepository(db, true)
      const existing = await repository.findByEmail(fields.email)
      if (existing && (existing.role !== 'learner' || existing.disabled)) {
        await recordCouponGuess(db, ip, fields.email, at)
        return fail('denied')
      }

      const prior = await db.query(
        'SELECT id FROM coupon_redemptions WHERE course_id=$1 AND email=$2 LIMIT 1',
        [courseId, fields.email],
      )
      if (prior.rows[0]) {
        await writeConsent()
        return {ok: true as const, welcomeUrl: targetWelcome, already: true}
      }

      if (existing && (await repository.enrollmentIds(existing.id)).includes(courseId)) {
        await writeConsent()
        return {ok: true as const, welcomeUrl: targetWelcome, already: true}
      }

      if (coupon.uses >= coupon.max_uses) {
        await recordCouponGuess(db, ip, fields.email, at)
        return fail('exhausted')
      }

      const result = await createEnrollStudent(repository)({
        email: fields.email,
        name: learnerName(fields),
        source: 'coupon',
        courseIds: [courseId],
        ...(fields.phone ? {phone: fields.phone} : {}),
      }, {coursesVerified: true})
      if (result.studentId == null) throw new Error('Missing coupon student ID')
      if (!result.addedCourseIds.length) {
        await writeConsent()
        return {ok: true as const, welcomeUrl: targetWelcome, already: true}
      }

      const incremented = await db.query<CouponRow>(
        `UPDATE coupons SET uses = uses + 1, updated_at=now()
         WHERE id=$1 AND uses < max_uses
         RETURNING id, course_id, code, max_uses, uses, active, expires_at`,
        [coupon.id],
      )
      if (!incremented.rows[0]) {
        throw new Error('coupon uses changed under lock')
      }

      const transactionId = `coupon:${courseId}:${fields.email}`
      const payment = await db.query<{id: number}>(
        `INSERT INTO payments(
           provider, inbox_id, transaction_id, asmachta, status_text, sum,
           payer_name, payer_email, payer_phone, login_email, course_id, user_id,
           outcome, approve_status, paid_at)
         VALUES (
           'coupon', NULL, $1, 'קופון', 'coupon', 0,
           $2, $3, $4, $3, $5, $6,
           'enrolled', 'not_configured', $7)
         RETURNING id`,
        [
          transactionId,
          learnerName(fields),
          fields.email,
          fields.phone,
          courseId,
          result.studentId,
          at,
        ],
      )

      await db.query(
        `INSERT INTO coupon_redemptions (coupon_id, course_id, email, payment_id, user_id)
         VALUES ($1,$2,$3,$4,$5)`,
        [coupon.id, courseId, fields.email, payment.rows[0].id, result.studentId],
      )
      await writeConsent()
      if(offeringInput?.conversion){
       const c=offeringInput.conversion
       if(result.studentId!==c.learnerId)throw Error('Conversion identity mismatch')
       await db.query("UPDATE payments SET conversion_checkout_id=$2,verification_version='intent-v1' WHERE id=$1",[payment.rows[0].id,c.checkoutId])
       const {rows:[enrollment]}=await db.query('UPDATE enrollments SET conversion_offering_id=$3,conversion_checkout_id=$4 WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL RETURNING id',[c.learnerId,courseId,c.offeringId,c.checkoutId])
       const {settleCheckout}=await import('../conversion/checkout.ts')
       await settleCheckout(db,c.checkoutId,{paymentId:payment.rows[0].id,enrollmentId:enrollment.id,providerReference:'coupon:'+coupon.id+':'+payment.rows[0].id},undefined,process.env.MASA_JOURNEY_ENABLED==='true'&&offeringInput.slug==='masa-banishima')
      }
      return {ok: true as const, welcomeUrl: targetWelcome}
    }
    return offeringInput?.connection?await work(offeringInput.connection):await inTransaction(pool,work)
  } catch (error) {
    if (error instanceof StudentInputError) return fail('denied')
    throw error
  }
}
