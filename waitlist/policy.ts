import {readEmailPolicy} from '../emails/policy.ts'
import type {Where} from 'payload'
import {normalizeEmail} from './normalize.ts'
export type Env = Readonly<Record<string,string | undefined>>
export const PRODUCTION_ORIGIN = 'https://gameofcreation.tech'
export const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
export class WaitlistError extends Error {
  status: number
  code: string
  constructor(status: number, code: string) {super(code); this.status = status; this.code = code}
}
export function reportingPolicy(env: Env = process.env) {
  try {
    const raw = env.WAITLIST_EXCLUDED_EMAILS?.split(',') ?? []
    if (!raw.length || raw.some(v => !v.trim() || v.includes('*'))) throw new Error()
    const emails = raw.map(v => normalizeEmail(v)!).filter(Boolean)
    if (emails.length !== raw.length) throw new Error()
    const ids = (env.WAITLIST_EXCLUDED_ENTRY_IDS || '').split(',').filter(Boolean).map(Number)
    if (ids.some(v => !Number.isSafeInteger(v) || v < 1)) throw new Error()
    // Phone exclusions are explicit verified links configured by an Admin, never inferred.
    const phones = (env.WAITLIST_EXCLUDED_PHONES || '').split(',').filter(Boolean)
    if (phones.some(v => !/^\+[1-9]\d{1,14}$/.test(v))) throw new Error()
    return {emails, ids, phones}
  } catch {throw new WaitlistError(503,'reporting_configuration_required')}
}
export function reportingWhere(env: Env = process.env): Where {
  const p = reportingPolicy(env)
  return {and:[{or:[{emailNormalized:{exists:false}},{emailNormalized:{not_in:p.emails}}]}, {id:{not_in:p.ids.length?p.ids:[0]}},
    {or:[{phoneNormalized:{exists:false}},{phoneNormalized:{not_in:p.phones.length?p.phones:['!']}}]}]}
}
export function reportingSQL(alias = 'e', offset = 0, env: Env = process.env) {
  const p = reportingPolicy(env)
  return {text:`(${alias}.email_normalized IS NULL OR NOT (${alias}.email_normalized=ANY($${offset+1}::text[]))) AND NOT (${alias}.id=ANY($${offset+2}::int[])) AND (${alias}.phone_normalized IS NULL OR NOT (${alias}.phone_normalized=ANY($${offset+3}::text[])))`, values:[p.emails,p.ids,p.phones]}
}
export function productionConfigured(env: Env = process.env) {
  return env.APP_ENV === 'production'
    && env.WAITLIST_ORIGIN === PRODUCTION_ORIGIN
    && env.SERVER_URL === PRODUCTION_ORIGIN
    && (env.NEXT_PUBLIC_SERVER_URL === undefined || env.NEXT_PUBLIC_SERVER_URL === PRODUCTION_ORIGIN)
}
/** Production is supported only behind Render's operator-verified append-only proxy. */
export function productionProxyReady(env: Env = process.env) {
  return productionConfigured(env) && env.RENDER === 'true' && env.WAITLIST_TRUST_RENDER_PROXY === 'true'
}
export function activationReady(env: Env = process.env) {
  if (env.WAITLIST_ENABLED !== 'true') return false
  if (env.EMAIL_SENDING_ENABLED !== 'false' && env.EMAIL_SENDING_ENABLED !== 'true') return false
  if (env.EMAIL_TEST_SEND_ENABLED !== undefined && !['false', 'true'].includes(env.EMAIL_TEST_SEND_ENABLED)) return false
  // Email activation is safe only under the narrow default-deny delivery policy.
  if (env.EMAIL_SENDING_ENABLED === 'true' || env.EMAIL_TEST_SEND_ENABLED === 'true') {
    try {
      const policy = readEmailPolicy(env)
      if (policy.allowedTypes.length !== 1 || !policy.enrollmentCutoff) return false
    } catch {return false}
  }
  if ((env.WAITLIST_RATE_SECRET?.length ?? 0) < 32) return false
  if (env.WAITLIST_CONVERSION_ENABLED !== undefined && env.WAITLIST_CONVERSION_ENABLED !== 'false') return false
  const origin = env.WAITLIST_ORIGIN
  if (!origin || (origin === PRODUCTION_ORIGIN && env.APP_ENV !== 'production')) return false
  const ok = env.APP_ENV === 'local' ? /^http:\/\/127\.0\.0\.1:\d+$/.test(origin)
    : env.APP_ENV === 'staging' ? origin === STAGING_ORIGIN
    : env.APP_ENV === 'production' ? productionProxyReady(env)
    : false
  if (!ok) return false
  try {reportingPolicy(env);return true} catch {return false}
}
export function requireActivation() {if (!activationReady()) throw new WaitlistError(503,'waitlist_unavailable')}
