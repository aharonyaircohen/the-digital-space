import {growMakeFeatureEnabled} from '../../../../../../offering/grow-make-config'
import {POST as genericConsentPost} from '../../../[slug]/consent/submit/route'
import {legacyOffering} from '../../../../../../landing/lifecycle'
import {legacyCheckoutIsActive} from '../../../../../../landing/lifecycle'
import {getPayload} from 'payload'
import config from '@payload-config'
import {parseConsentForm, recordConsentAndPaymentUrl} from '../../../../../../landing/consent'
import {COUPON_ERRORS} from '../../../../../../landing/coupon-errors'
import {redeemFullDiscountCoupon} from '../../../../../../landing/redeem'
import {consentPath, isRegistrationOpen} from '../../../../../../landing/site'
import {isScreeningEnabled, screeningPath} from '../../../../../../landing/screening-config'

function back(error: string) {
  const url = new URL(consentPath, 'http://local.invalid')
  url.searchParams.set('error', error)
  return new Response(null, {status: 303, headers: {Location: url.pathname + url.search, 'Cache-Control': 'no-store'}})
}

function screeningRedirect() {
  return new Response(null, {status: 303, headers: {Location: screeningPath, 'Cache-Control': 'no-store'}})
}

export const maxDuration = 60
export async function POST(request: Request) {
  if(growMakeFeatureEnabled()||await legacyOffering())return genericConsentPost(request,{params:Promise.resolve({slug:'masa-banishima'})})
  // Close the gate before reading the body, touching the database, redeeming a
  // scholarship/coupon or recording consent and a Grow payment URL.
  if (!isRegistrationOpen() || !await legacyCheckoutIsActive()) {
    return new Response(null, {status: 303, headers: {Location: consentPath, 'Cache-Control': 'no-store'}})
  }

  // When screening is on, a current signed pass for a stored passed row is
  // required before the body is read or any payment/consent work starts.
  let screeningRecordId: number | undefined
  if (isScreeningEnabled()) {
    const {verifyScreeningAccess} = await import('../../../../../../landing/screening-access')
    const access = await verifyScreeningAccess(request)
    if (!access) return screeningRedirect()
    screeningRecordId = access.recordId
  }

  const data = await request.formData()
  const parsed = parseConsentForm(data)
  if (!parsed.ok) return back(parsed.error)
  const scholarshipCode = parsed.value.scholarshipCode
  if (scholarshipCode) {
    try {
      const payload = await getPayload({config})
      const result = screeningRecordId === undefined
        ? await redeemFullDiscountCoupon(
          {...parsed.value, scholarshipCode},
          request.headers,
          payload.db.pool,
        )
        : await redeemFullDiscountCoupon(
          {...parsed.value, scholarshipCode},
          request.headers,
          payload.db.pool,
          undefined,
          screeningRecordId,
        )
      if (!result.ok) return back(result.error)
      return new Response(null, {status: 303, headers: {Location: result.welcomeUrl, 'Cache-Control': 'no-store'}})
    } catch {
      return back(COUPON_ERRORS.unavailable)
    }
  }
  const result = screeningRecordId === undefined
    ? await recordConsentAndPaymentUrl(parsed.value)
    : await recordConsentAndPaymentUrl(parsed.value, screeningRecordId)
  if (!result.ok) return back(result.error)
  return new Response(null, {status: 303, headers: {Location: result.payUrl, 'Cache-Control': 'no-store'}})
}
