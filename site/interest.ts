import type {Payload} from 'payload'
import {inTransaction} from '../database/transaction.ts'
import {countRecentInterestAttempts, isInterestRateLimited, lockInterestKeys, recordInterestAttempt} from '../landing/interest-rate.ts'
import type {InterestFields} from '../landing/interest-parse.ts'
import {validPagePath} from './validation.ts'

export async function submitSiteInterest(payload: Pick<Payload, 'find' | 'create' | 'db'>,
  input: InterestFields & {path: string; section: string; ip: string}) {
  if (validPagePath(input.path) !== true || !input.marketingOptIn) return 'invalid'
  const page = (await payload.find({collection: 'site-pages', overrideAccess: false, draft: false, depth: 0,
    limit: 1, where: {path: {equals: input.path}}})).docs[0]
  const signup = page?.sections.find(s => s.id === input.section)?.signup
  if (!signup?.enabled || !signup.consentLabel || !['space', 'water'].includes(signup.topic ?? '')) return 'invalid'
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
    marketingOptIn: true, marketingWording: signup.consentLabel, marketingWordingVersion: 'site-20261215', source: 'site_updates',
  }})
  return 'stored'
}
