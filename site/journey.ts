import {normalizePublicString} from './public-text.ts'
import type {Payload} from 'payload'
import approvedCopy from '../content/journey-copy.json' with {type: 'json'}
import {landingPriceLabel} from '../landing/site.ts'
import {hasForbiddenCopy} from './validation.ts'

export const journeySeedCopy = {...approvedCopy, priceLabel: landingPriceLabel}
export type JourneyCopy = Record<keyof typeof journeySeedCopy, string>

// The Chief's 15 December exception is field-specific and verbatim only.
// A changed field must pass the normal copy policy; copying restricted legacy
// wording into another field does not inherit the exception.
// Native Payload forms submit JSON fields as serialized JSON, while Local API
// and DB reads use objects. Normalize both paths before validating or storing.
export function decodeJourneyCopy(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return value }
}

export function validJourneyCopy(value: unknown): true | string {
  value = decodeJourneyCopy(value)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Journey copy must be an object.'
  const copy = value as Record<string, unknown>
  const keys = Object.keys(journeySeedCopy)
  if (Object.keys(copy).length !== keys.length || keys.some(key => typeof copy[key] !== 'string' || !(copy[key] as string).length)) return 'Journey copy must contain every fixed text key.'
  for (const key of keys) {
    if (copy[key] !== journeySeedCopy[key as keyof JourneyCopy] && hasForbiddenCopy(copy[key])) return 'Content contains a restricted expression.'
  }
  return true
}

export function journeyCopy(value: unknown): JourneyCopy {
  const valid = validJourneyCopy(value)
  if (valid !== true) throw new Error(valid)
  const copy = Object.fromEntries(Object.entries(decodeJourneyCopy(value) as JourneyCopy)
    .map(([key, text]) => [key, normalizePublicString(text)])) as JourneyCopy
  // tasks150: faqLiveAnswer has an explicitly approved recording decision; bind live copy without writing CMS.
  return { ...copy, faqLiveAnswer: approvedCopy.faqLiveAnswer }
}

// Called only by the staging/owned-loopback guarded single site seed.
export async function seedJourney(payload: Payload) {
  const journey = await payload.find({collection: 'site-journeys', overrideAccess: true, limit: 1,
    where: {slug: {equals: 'masa-banishima'}}})
  if (!journey.totalDocs) await payload.create({collection: 'site-journeys', overrideAccess: true,
    data: {slug: 'masa-banishima', copy: journeySeedCopy, _status: 'published'}})
}
