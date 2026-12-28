import {chronicDehydrationEntry} from '../courses/chronic-dehydration-policy.ts'

export const googleRegistrationPath = '/courses/masa-banishima/consent'

/** Canonical relative consent paths only: no URL syntax, encoding or extra segments. */
export function isCourseRegistrationPath(input: unknown): boolean {
  return typeof input === 'string' && !/[\r\n]/.test(input)
    && /^\/courses\/[a-z0-9]+(?:-[a-z0-9]+)*\/consent$/.test(input)
}

export function learnerReturn(input: unknown) {
  if (typeof input !== 'string' || /[\r\n]/.test(input)) return '/learn'
  if (/^\/surveys\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(input)) return input
  if (input === chronicDehydrationEntry || isCourseRegistrationPath(input)) return input
  const match = /^\/learn(?:\/([1-9]\d{0,9})(?:\/([1-9]\d{0,9})|\/survey(\?preview=(?:before|after))?)?)?$/.exec(input)
  return match && Number(match[1] ?? 0) <= 2147483647 && Number(match[2] ?? 0) <= 2147483647 ? input : '/learn'
}
