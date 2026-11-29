import type {PoolClient} from 'pg'
import {inTransaction, type Pool} from '../database/transaction.ts'
import {createEnrollStudent, StudentInputError} from '../students/enroll.ts'
import {studentRepository} from '../students/postgres.ts'
import {landingSlug, safetyWording, safetyWordingVersion, welcomePath} from './site.ts'
import {isValidCouponCode} from './coupon-code.ts'
import {COUPON_ERRORS} from './coupon-errors.ts'
import {clientIpFromHeaders, countRecentGuesses, isGuessLimited, recordCouponGuess} from './coupon-rate.ts'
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
}

function fail(code: keyof typeof COUPON_ERRORS): RedeemResult {
  return {ok: false, error: COUPON_ERRORS[code]}
}

function learnerName(fields: ConsentFields) {
  return `${fields.firstName} ${fields.lastName}`.trim().slice(0, 120)
}

async function insertConsent(db: PoolClient, fields: ConsentFields, courseId: number) {
  await db.query(
    `INSERT INTO course_consents
      (first_name, last_name, email, phone, course_id, slug, wording_version, wording)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [fields.firstName, fields.lastName, fields.email, fields.phone, courseId,
      landingSlug, safetyWordingVersion, safetyWording],
  )
}

export async function redeemFullDiscountCoupon(
  fields: ConsentFields & {scholarshipCode: string},
  headers: Headers,
  pool: Pool,
  now = () => new Date(),
): Promise<RedeemResult> {
  const code = fields.scholarshipCode
  if (!isValidCouponCode(code)) return fail('invalid')
  const ip = clientIpFromHeaders(headers)
  const at = now()

  try {
    return await inTransaction(pool, async db => {
      if (isGuessLimited(await countRecentGuesses(db, ip, fields.email, at))) {
        return fail('rate_limited')
      }

      const course = await db.query<{id: number}>(
        'SELECT id FROM courses WHERE slug=$1 LIMIT 1',
        [landingSlug],
      )
      const courseId = course.rows[0]?.id
      if (!courseId) return fail('unavailable')

      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`coupon-email:${courseId}:${fields.email}`])

      const found = await db.query<CouponRow>(
        `SELECT id, course_id, code, max_uses, uses, active, expires_at
         FROM coupons WHERE course_id=$1 AND code=$2 FOR UPDATE`,
        [courseId, code],
      )
      const coupon = found.rows[0]
      if (!coupon) {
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

      const prior = await db.query(
        'SELECT id FROM coupon_redemptions WHERE course_id=$1 AND email=$2 LIMIT 1',
        [courseId, fields.email],
      )
      if (prior.rows[0]) {
        return {ok: true as const, welcomeUrl: welcomePath, already: true}
      }

      const enrolled = await db.query(
        `SELECT e.user_id
         FROM enrollments e
         JOIN users u ON u.id = e.user_id
         WHERE e.course_id=$1 AND lower(btrim(u.email))=$2 AND e.revoked_at IS NULL
         LIMIT 1`,
        [courseId, fields.email],
      )
      if (enrolled.rows[0]) {
        return {ok: true as const, welcomeUrl: welcomePath, already: true}
      }

      if (coupon.uses >= coupon.max_uses) {
        await recordCouponGuess(db, ip, fields.email, at)
        return fail('exhausted')
      }

      const existing = await studentRepository(db, true).findByEmail(fields.email)
      if (existing && existing.role !== 'learner') return fail('denied')
      if (existing?.disabled) return fail('denied')

      let studentId: number
      let outcome: 'enrolled' | 'already_enrolled' = 'enrolled'
      try {
        const result = await createEnrollStudent(studentRepository(db, true))({
          email: fields.email,
          name: learnerName(fields),
          source: 'coupon',
          courseIds: [courseId],
          ...(fields.phone ? {phone: fields.phone} : {}),
        }, {coursesVerified: true})
        if (result.studentId == null) return fail('unavailable')
        studentId = result.studentId
        outcome = result.addedCourseIds.length ? 'enrolled' : 'already_enrolled'
      } catch (error) {
        if (error instanceof StudentInputError) return fail('denied')
        throw error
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
           $7, 'not_configured', $8)
         RETURNING id`,
        [
          transactionId,
          learnerName(fields),
          fields.email,
          fields.phone,
          courseId,
          studentId,
          outcome,
          at,
        ],
      )

      await db.query(
        `INSERT INTO coupon_redemptions (coupon_id, course_id, email, payment_id, user_id)
         VALUES ($1,$2,$3,$4,$5)`,
        [coupon.id, courseId, fields.email, payment.rows[0].id, studentId],
      )
      await insertConsent(db, fields, courseId)
      return {ok: true as const, welcomeUrl: welcomePath}
    })
  } catch (error) {
    const unique = typeof error === 'object' && error && 'code' in error && (error as {code?: string}).code === '23505'
    if (unique) return {ok: true, welcomeUrl: welcomePath, already: true}
    throw error
  }
}
