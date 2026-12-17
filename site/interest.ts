import type {Payload} from 'payload'
import {inTransaction} from '../database/transaction.ts'
import {countRecentInterestAttempts, isInterestRateLimited, lockInterestKeys, recordInterestAttempt} from '../landing/interest-rate.ts'
import type {InterestFields} from '../landing/interest-parse.ts'
import {courseOpeningRequest, courseOpeningSource, waterRequestLabel} from './water-request.ts'
import {validPagePath} from './validation.ts'

export async function submitSiteInterest(payload: Pick<Payload, 'find' | 'create' | 'db'>,
  input: InterestFields & {path: string; section: string; ip: string; request?: string}) {
  if (validPagePath(input.path) !== true) return 'invalid'
  const page = (await payload.find({collection: 'site-pages', overrideAccess: false, draft: false, depth: 0,
    limit: 1, where: {path: {equals: input.path}}})).docs[0]
  const section = page?.sections.find(s => s.id === input.section)
  const signup = section?.signup
  if (!signup?.enabled || !signup.consentLabel || !['space', 'water'].includes(signup.topic ?? '')) return 'invalid'
  const openingLabel = page && section ? waterRequestLabel(input.path, page.sections, section) : null
  const focusedRequest = Boolean(openingLabel && input.request === courseOpeningRequest)
  // Old requests keep their general-consent requirement. A focused request is
  // accepted only for its currently published, enabled water signup section.
  if ((input.request && !focusedRequest) || (!focusedRequest && !input.marketingOptIn)) return 'invalid'
  if (input.honeypot) return 'stored'
  const allowed = await inTransaction(payload.db.pool, async db => {
    await lockInterestKeys(db, input.ip, input.email)
    if (isInterestRateLimited(await countRecentInterestAttempts(db, input.ip, input.email))) return false
    await recordInterestAttempt(db, input.ip, input.email)
    return true
  })
  if (!allowed) return 'rate'
  // Reuse evidence storage and throttling. This path creates no user,
  // enrollment, email, queue job or integration event.
  await payload.create({collection: 'course-interest', overrideAccess: true, data: {
    name: input.name, email: input.email, phone: null, slug: `site-${signup.topic}`,
    marketingOptIn: input.marketingOptIn, marketingWording: signup.consentLabel,
    marketingWordingVersion: focusedRequest ? 'site-water-20261217' : 'site-20261215',
    // Existing source + slug explicitly record the course-opening request;
    // marketingOptIn independently records the OPTIONAL general consent.
    source: focusedRequest ? courseOpeningSource : 'site_updates',
  }})
  return 'stored'
}
