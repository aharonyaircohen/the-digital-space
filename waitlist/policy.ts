import type {Where} from 'payload'
import {normalizeEmail} from './normalize.ts'
type Env = Readonly<Record<string,string | undefined>>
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
export function activationReady(env: Env = process.env) {
  const origin = env.WAITLIST_ORIGIN
  const local = env.APP_ENV === 'local' && origin && /^http:\/\/127\.0\.0\.1:\d+$/.test(origin)
  const staging = env.APP_ENV === 'staging' && origin === 'https://course-hub-private-preview.onrender.com'
  if (env.WAITLIST_ENABLED !== 'true' || env.EMAIL_SENDING_ENABLED !== 'false' || !(local || staging) || (env.WAITLIST_RATE_SECRET?.length ?? 0)<32) return false
  try {reportingPolicy(env);return true} catch {return false}
}
export function requireActivation() {if (!activationReady()) throw new WaitlistError(503,'waitlist_unavailable')}
