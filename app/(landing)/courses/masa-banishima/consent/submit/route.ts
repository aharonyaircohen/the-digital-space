import {getPayload} from 'payload'
import config from '@payload-config'
import {parseConsentForm, recordConsentAndPaymentUrl} from '../../../../../../landing/consent'
import {COUPON_ERRORS} from '../../../../../../landing/coupon-errors'
import {redeemFullDiscountCoupon} from '../../../../../../landing/redeem'
import {consentPath, isRegistrationOpen} from '../../../../../../landing/site'

function back(error: string) {
  const url = new URL(consentPath, 'http://local.invalid')
  url.searchParams.set('error', error)
  return new Response(null, {status: 303, headers: {Location: url.pathname + url.search, 'Cache-Control': 'no-store'}})
}

export async function POST(request: Request) {
  // Close the gate before reading the body, touching the database, redeeming a
  // scholarship/coupon or recording consent and a Grow payment URL.
  if (!isRegistrationOpen()) {
    return new Response(null, {status: 303, headers: {Location: consentPath, 'Cache-Control': 'no-store'}})
  }
  const data = await request.formData()
  const parsed = parseConsentForm(data)
  if (!parsed.ok) return back(parsed.error)
  const scholarshipCode = parsed.value.scholarshipCode
  if (scholarshipCode) {
    try {
      const payload = await getPayload({config})
      const result = await redeemFullDiscountCoupon(
        {...parsed.value, scholarshipCode},
        request.headers,
        payload.db.pool,
      )
      if (!result.ok) return back(result.error)
      return new Response(null, {status: 303, headers: {Location: result.welcomeUrl, 'Cache-Control': 'no-store'}})
    } catch {
      return back(COUPON_ERRORS.unavailable)
    }
  }
  const result = await recordConsentAndPaymentUrl(parsed.value)
  if (!result.ok) return back(result.error)
  return new Response(null, {status: 303, headers: {Location: result.payUrl, 'Cache-Control': 'no-store'}})
}
