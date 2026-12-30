import {registrationOverride} from '../waitlist/resolver.ts'
/** Commercial decisions are independent of learner publication and lesson access. */
export type Commerce = {
  priceMinor?: number | null; currency?: string | null; growPageUrl?: string | null; growPageId?: string | null
  revision?: number | null; registrationMode?: string | null; opensAt?: string | null; closesAt?: string | null
  verificationPolicy?: string | null; intentRequiredAt?: string | null; reconciled?: boolean | null
}
export type OfferingCourse = {
  conversion?: {state:string;startsAt:string|null;expiresAt:string|null;capacity:number|null} | null
  waitlistPolicy?: {mode:'waitlist'|'open'|'closed'} | null
  id: number; slug?: string | null; archivedAt?: string | null; registrationPaused?: boolean | null
  interestFormOpen?: boolean | null; commerce?: Commerce | null
  landing?: {enabled?: boolean | null; published?: boolean | null; consentRevision?: string | null; screeningPolicy?: string | null} | null
  schedule?: {paymentRequiresDates?: boolean | null; datesAnnounced?: boolean | null; startsAt?: string | null; endsAt?: string | null;
    introEveningAt?: string | null; introEveningCutoff?: string | null; timeZone?: string | null} | null
}
export const growHosts = new Set(['pay.grow.link', 'secure.meshulam.co.il', 'meshulam.co.il'])
export function validGrowUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port && growHosts.has(u.hostname)} catch {return false}
}
export function decimalToMinor(value: unknown): number | null {
  const s = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(s)) return null
  const [whole, fraction = ''] = s.split('.')
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(n) && n <= 9999999999 ? n : null
}
const instant = (s?: string | null) => typeof s === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(s) && Number.isFinite(Date.parse(s)) ? Date.parse(s) : NaN
export function paymentScheduleClosed(course: OfferingCourse) {
  return course.schedule?.paymentRequiresDates === true && (!course.schedule?.datesAnnounced || !Number.isFinite(instant(course.schedule.startsAt)))
}
export function scheduleErrors(s: OfferingCourse['schedule']) {
  if (!s) return []
  const errors: string[] = []
  try {new Intl.DateTimeFormat('he-IL', {timeZone: s.timeZone || 'Asia/Jerusalem'})} catch {errors.push('invalid_time_zone')}
  for (const key of ['startsAt', 'endsAt', 'introEveningAt', 'introEveningCutoff'] as const) if (s[key] && !Number.isFinite(instant(s[key]))) errors.push('invalid_' + key)
  if (s.datesAnnounced && (!s.startsAt || !s.endsAt)) errors.push('missing_dates')
  if (s.startsAt && s.endsAt && !(instant(s.startsAt) < instant(s.endsAt))) errors.push('invalid_schedule_order')
  if (s.introEveningAt && s.introEveningCutoff && instant(s.introEveningCutoff) > instant(s.introEveningAt)) errors.push('invalid_intro_cutoff')
  return errors
}
export function resolveCourseOffering(course: OfferingCourse, now = new Date(), options: {forceClosed?: boolean; correlationReady?: boolean;personalLinks?:boolean} = {}) {
  const c = course.commerce ?? {}, l = course.landing ?? {}
  const errors = scheduleErrors(course.schedule)
  // Opt-in scheduled offerings cannot sell through stale open/conversion settings.
  if (paymentScheduleClosed(course)) errors.push('payment_date_required')
  if (!Number.isSafeInteger(c.priceMinor) || c.priceMinor! < 1 || c.priceMinor! > 9999999999) errors.push('invalid_price')
  if (c.currency !== 'ILS') errors.push('invalid_currency')
  if (!options.personalLinks && (!validGrowUrl(c.growPageUrl) || !c.growPageId?.trim())) errors.push('invalid_grow_connection')
  if (!l.enabled || !l.published || !l.consentRevision) errors.push('landing_not_ready')
  if (!c.reconciled) errors.push('unreconciled')
  if (!course.slug || course.archivedAt || course.registrationPaused) errors.push('course_unavailable')
  if (c.registrationMode === 'scheduled' && !(instant(c.opensAt) < instant(c.closesAt))) errors.push('invalid_registration_interval')
  const permitted = c.registrationMode === 'open' || (c.registrationMode === 'scheduled' && +now >= instant(c.opensAt) && +now < instant(c.closesAt))
  const open = !options.forceClosed && permitted && !errors.length
  const override = registrationOverride(course)
  const conversion=course.conversion
  const conversionPublic=conversion?.state==='public_open' && conversion.capacity===null && process.env.WAITLIST_CONVERSION_ENABLED==='true'
  const conversionPriority=conversion?.state==='priority_open' && conversion.capacity===null && process.env.WAITLIST_CONVERSION_ENABLED==='true' && !!conversion.startsAt && !!conversion.expiresAt && +now>=instant(conversion.startsAt) && +now<instant(conversion.expiresAt)
  const state = conversion ? (!options.forceClosed && !errors.length && (conversionPublic||conversionPriority)?'open':'closed') : override === 'closed' ? 'closed' : override === 'waitlist' ? 'interest' : open ? 'open' : !options.forceClosed && !course.archivedAt && course.interestFormOpen && l.enabled && l.published && c.registrationMode === 'interest' ? 'interest' : 'closed'
  const path = '/courses/' + encodeURIComponent(course.slug ?? '')
  return {state, datesAnnounced:course.schedule?.datesAnnounced===true, introEveningVisible:course.schedule?.datesAnnounced===true && !!course.schedule.introEveningAt && +now<instant(course.schedule.introEveningCutoff||course.schedule.introEveningAt), priceMinor: c.priceMinor ?? null, priceLabel: Number.isSafeInteger(c.priceMinor) ? new Intl.NumberFormat('he-IL', {style:'currency', currency:'ILS'}).format(c.priceMinor! / 100) : null,
    cta: state === 'open' ? path + '/consent' : state === 'interest' ? path + (override === 'waitlist' ? '/waitlist' : '/interest') : null,
    readinessErrors: errors, checkoutReady: state === 'open' && options.correlationReady === true && c.verificationPolicy === 'intentRequired',
    screeningRequired: !!l.screeningPolicy, revision: c.revision ?? 0}
}
export function formatOfferingDate(value: string, timeZone = 'Asia/Jerusalem') {
  return new Intl.DateTimeFormat('he-IL', {timeZone, dateStyle:'long', timeStyle:'short'}).format(new Date(value))
}
