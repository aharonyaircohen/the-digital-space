import {WaitlistError} from '../waitlist/policy.ts'
export function syncCourseId(value: unknown): number {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value) || Number(value)>2147483647) throw new WaitlistError(400,'invalid_course_id')
  return Number(value)
}
