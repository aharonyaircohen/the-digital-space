import {WaitlistError, reportingPolicy} from '../waitlist/policy.ts'
export const hour = 60 * 60 * 1000
export const priorityDuration = 48 * hour
export const manualAcknowledgment = 'Public registration remains manual. I will trigger Open public registration when ready after the priority window ends.'
export const fail = (code = 'unavailable', status = 409): never => {throw new WaitlistError(status, code)}
export type Registration = {id:number;course_id:number;cohort_id:number|null;state:string;revision:number;opening_revision:number;priority:boolean;starts_at:string|Date|null;expires_at:string|Date|null;capacity:number|null;delivery_type:string}
export function enabled(env = process.env) {return env.WAITLIST_CONVERSION_ENABLED === 'true'}
export function requireFeature() {if (!enabled()) fail('conversion_disabled',503)}
export function priorityActive(o: Registration, now: Date) {
  return o.state === 'priority_open' && o.starts_at !== null && o.expires_at !== null && +now >= +new Date(o.starts_at) && +now < +new Date(o.expires_at)
}
export function batchTiming(kind:string, o:Registration, now:Date) {
  if (!priorityActive(o,now)) return false
  const remaining = +new Date(o.expires_at!) - +now
  return kind === 'opening' ? remaining <= priorityDuration : kind === 'reminder' && remaining >= 6*hour && remaining <= 18*hour
}
export function assertUnlimited(o:Pick<Registration,'capacity'>) {if (o.capacity !== null) fail('capped_rollout_requires_phase_2')}
export function transportEnabled(env=process.env) {
  return enabled(env) && env.WAITLIST_CONVERSION_TRANSPORT_ENABLED==='true' && env.EMAIL_SENDING_ENABLED==='true' && env.BREVO_SYNC_ENABLED==='false'
}
export function eligibleStatus(status:string) {return status==='waiting'||status==='notified'}
export function allowedWording(version:string,env=process.env) {
  return (env.WAITLIST_CONVERSION_CONSENT_VERSIONS||'').split(',').filter(Boolean).includes(version)
}
export function emailEligible(email:string|null,entryId:number,phone:string|null,env=process.env) {
  const p=reportingPolicy(env)
  return !!email && !p.emails.includes(email) && !p.ids.includes(entryId) && !(phone && p.phones.includes(phone))
}
