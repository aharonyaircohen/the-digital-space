import {resolveCourseOffering, type OfferingCourse} from '../offering/domain.ts'
import {offeringFromRow} from '../offering/store.ts'
import type {Payload} from 'payload'
import {inTransaction, type Pool} from '../database/transaction.ts'
import type {InterestFields} from './interest-parse.ts'
import {marketingOptInVersionS8, marketingOptInWordingS8} from './marketing-opt-in.ts'
import {
  countRecentInterestAttempts,
  isInterestRateLimited,
  lockInterestKeys,
  recordInterestAttempt,
} from './interest-rate.ts'

export const INTEREST_SOURCE = 'interest_form'
export const interestFooterSafety = 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.'

// Marketing consent wording is the approved S8 text from landing/marketing-opt-in.ts
// (PR #103) plus issue #135's rule: the D2 sentence "על קורסים" becomes
// "על הקורס הזה ועל קורסים נוספים". docs/decisions.md §28 covers evidence-only
// storage, not the exact Hebrew sentence.

export type InterestCourse = {
  id: number | string
  title?: string | null
  slug: string
}

export function isInterestFormOpen(course: {interestFormOpen?: boolean | null} | null | undefined): boolean {
  return course?.interestFormOpen === true
}

export function interestPagePath(slug: string) {
  return `/courses/${encodeURIComponent(slug)}/interest`
}

export function interestSubmitPath(slug: string) {
  return `${interestPagePath(slug)}/submit`
}

export async function findInterestCourse(
  payload: Pick<Payload, 'find'>,
  slug: string,
): Promise<InterestCourse | null> {
  const normalized = slug.trim()
  if (!normalized) return null
  const result = await payload.find({
    collection: 'courses',
    overrideAccess: true,
    depth: 0,
    limit: 1,
    where: {and: [{slug: {equals: normalized}}, {archivedAt: {exists: false}}, {registrationPaused: {not_equals: true}} ]},
    select: {interestFormOpen: true, title: true, slug: true, commerce:true, landing:true, schedule:true, archivedAt:true, registrationPaused:true},
  })
  const course = result.docs[0] as {
    id: number | string
    interestFormOpen?: boolean | null
    title?: string | null
    slug?: string | null
  } & OfferingCourse | undefined
  if (!course || !isInterestFormOpen(course)) return null
  if (course.commerce?.reconciled && resolveCourseOffering(course,new Date(),{forceClosed:process.env.OFFERING_CHECKOUT_CLOSED==='true'}).state!=='interest') return null
  return {id: course.id, title: course.title ?? null, slug: course.slug ?? normalized}
}

export type InterestSubmitInput = InterestFields & {
  slug: string
  ip: string
}

export type InterestCreateArgs = {
  collection: 'course-interest'
  overrideAccess: true
  data: {
    name: string
    email: string
    phone: string | null
    course: number
    slug: string
    marketingOptIn: boolean
    marketingWordingVersion: string
    marketingWording: string
    source: string
  }
}

export type InterestSubmitDeps = {
  pool: Pool
  create: (args: InterestCreateArgs) => Promise<unknown>
  now?: () => Date
}

export type InterestSubmitResult =
  | {status: 'stored'}
  | {status: 'honeypot'}
  | {status: 'rate_limited'}
  | {status: 'not_found'}

type CourseGateRow = {id: number; commerce_reconciled?:boolean} & Record<string,unknown>

export async function submitInterest(
  input: InterestSubmitInput,
  deps: InterestSubmitDeps,
): Promise<InterestSubmitResult> {
  if (input.honeypot.trim()) return {status: 'honeypot'}
  const at = (deps.now ?? (() => new Date()))()
  const gate = await inTransaction(deps.pool, async db => {
    await lockInterestKeys(db, input.ip, input.email)
    const course = await db.query<CourseGateRow>(
      'SELECT * FROM courses WHERE slug = $1 AND archived_at IS NULL AND registration_paused = false AND interest_form_open = true AND NOT EXISTS (SELECT 1 FROM course_registration_policies p WHERE p.course_id=courses.id) LIMIT 1 FOR SHARE',
      [input.slug],
    )
    const courseId = course.rows[0]?.id
    if (!courseId) return {status: 'not_found' as const}
    if (course.rows[0].commerce_reconciled && resolveCourseOffering(offeringFromRow(course.rows[0]),at,{forceClosed:process.env.OFFERING_CHECKOUT_CLOSED==='true'}).state!=='interest') return {status:'not_found' as const}
    if (isInterestRateLimited(await countRecentInterestAttempts(db, input.ip, input.email, at))) {
      return {status: 'rate_limited' as const}
    }
    await recordInterestAttempt(db, input.ip, input.email, at)
    return {status: 'open' as const, courseId}
  })
  if (gate.status !== 'open') return gate

  // Evidence only: append an interest row, never a user, enrollment, email or event.
  // A repeat submit for the same email/course appends another evidence row by design.
  await deps.create({
    collection: 'course-interest',
    overrideAccess: true,
    data: {
      name: input.name,
      email: input.email,
      phone: input.phone,
      course: gate.courseId,
      slug: input.slug,
      marketingOptIn: input.marketingOptIn,
      marketingWordingVersion: marketingOptInVersionS8,
      marketingWording: marketingOptInWordingS8,
      source: INTEREST_SOURCE,
    },
  })
  return {status: 'stored'}
}
