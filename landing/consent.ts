import {paymentSimulationEnabled} from '../simulation/config'
import config from '@payload-config'
import {getPayload} from 'payload'
import {parseConsentForm, type ConsentFields} from './consent-parse'
import {marketingOptInVersion, marketingOptInWording} from './marketing-opt-in'
import {consentSubmitPath, landingSlug, safetyWording, safetyWordingVersion} from './site'

export {parseConsentForm, type ConsentFields}
export const consentFormAction = consentSubmitPath

export async function recordConsentAndPaymentUrl(fields: ConsentFields, screeningId?: number) {
  if (paymentSimulationEnabled()) return {ok:false as const,error:'unavailable'}
  const payload = await getPayload({config})
  const courses = await payload.find({
    collection: 'courses',
    overrideAccess: true,
    depth: 0,
    limit: 1,
    where: {and: [{slug: {equals: landingSlug}}, {archivedAt: {exists: false}}, {registrationPaused: {not_equals: true}} ]},
    select: {growPageUrl: true},
  })
  const course = courses.docs[0]
  if(course && (await payload.db.pool.query('SELECT id FROM registration_offerings WHERE course_id=$1',[course.id])).rows.length)return {ok:false as const,error:'unavailable'}
  const payUrl = course?.growPageUrl
  if (!course || !payUrl) {
    return {ok: false as const, error: 'ההרשמה לתשלום אינה זמינה כרגע. אפשר לנסות שוב מאוחר יותר.'}
  }
  await payload.create({
    collection: 'course-consents',
    overrideAccess: true,
    data: {
      firstName: fields.firstName,
      lastName: fields.lastName,
      email: fields.email,
      phone: fields.phone,
      course: course.id,
      slug: landingSlug,
      wordingVersion: safetyWordingVersion,
      wording: safetyWording,
      marketingOptIn: fields.marketingOptIn,
      marketingWordingVersion: marketingOptInVersion,
      marketingWording: marketingOptInWording,
      ...(screeningId === undefined ? {} : {screening: screeningId}),
    },
  })
  // Evidence only: the public form never writes users.marketingConsent.
  return {ok: true as const, payUrl}
}
