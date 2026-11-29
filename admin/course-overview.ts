import type {Pool} from 'pg'

export type EmailBucket = 'sent' | 'pending' | 'failed' | 'dead' | 'unknown' | 'expired'
export type EmailCounts = Record<EmailBucket, number>

export type CourseFunnel = {
  consents: number
  growPayments: number
  couponPayments: number
  activeEnrollments: number
  signedIn: number
  beforeCount: number
  beforePercent: number
  afterCount: number
  afterPercent: number
  unsubscribed: number
}

export type CourseEmailTemplate = EmailCounts & {id: number; key: string; title: string}

export type CourseOverview = {id: number; title: string; funnel: CourseFunnel; templates: CourseEmailTemplate[]}
export type CourseOverviewResult = {courses: CourseOverview[]; elapsedMs: number}

export const emailBuckets: EmailBucket[] = ['sent', 'pending', 'failed', 'dead', 'unknown', 'expired']

/** Payload stores an in-flight send as `sending`; the overview calls it `pending`. */
export function statusValue(bucket: EmailBucket): string {
  return bucket === 'pending' ? 'sending' : bucket
}

export function percent(count: number, total: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(total) || count <= 0 || total <= 0) return 0
  return Math.min(100, Math.round((count * 100) / total))
}

export function emptyCourse(id: number, title = ''): CourseOverview {
  return {id, title, funnel: {
    consents: 0, growPayments: 0, couponPayments: 0, activeEnrollments: 0, signedIn: 0,
    beforeCount: 0, beforePercent: 0, afterCount: 0, afterPercent: 0, unsubscribed: 0,
  }, templates: []}
}

const listUrl = (collection: string, filters: Record<string, string>) =>
  '/admin/collections/' + collection + '?' + new URLSearchParams(filters).toString()

export const consentListUrl = (courseId: number) => listUrl('course-consents', {
  'where[course][equals]': String(courseId),
})

export const paymentListUrl = (courseId: number, provider: 'grow' | 'coupon') => listUrl('payments', {
  'where[course][equals]': String(courseId),
  'where[provider][equals]': provider,
  'where[paidAt][exists]': 'true',
  'where[refundedAt][exists]': 'false',
})

export const enrollmentListUrl = (courseId: number) => listUrl('enrollments', {
  'where[course][equals]': String(courseId),
  'where[revokedAt][exists]': 'false',
})

// The signed-in count is a subset of active enrollments; Payload cannot express the
// cross-table OR in a list URL, so the link opens that active population.
export const signedInListUrl = enrollmentListUrl

export const surveyListUrl = (courseId: number, stage: 'before' | 'after') => listUrl('survey-responses', {
  'where[course][equals]': String(courseId),
  'where[stage][equals]': stage,
})

export const emailSendListUrl = (templateId: number, bucket: EmailBucket) => listUrl('email-sends', {
  'where[courseEmail][equals]': String(templateId),
  'where[status][equals]': statusValue(bucket),
})

export const courseEmailSendListUrl = (courseId: number, bucket: EmailBucket) => listUrl('email-sends', {
  'where[course][equals]': String(courseId),
  'where[status][equals]': statusValue(bucket),
})

export const unsubscribeListUrl = (courseId: number) => listUrl('enrollments', {
  'where[course][equals]': String(courseId),
  'where[emailsUnsubscribedAt][exists]': 'true',
})

// One query for the whole funnel, one for all email templates. `$1` is null for every
// course and an integer course id on an edit page. Only aggregate counts leave the DB.
export const funnelQuery = `
WITH active AS (
  SELECT e.course_id, e.user_id, e.emails_unsubscribed_at IS NOT NULL AS unsubscribed,
    (u.google_subject IS NOT NULL OR u.google_bound_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM google_learner_sessions gls WHERE gls.user_id = e.user_id)
      OR EXISTS (SELECT 1 FROM users_sessions us WHERE us._parent_id = e.user_id)) AS signed_in
  FROM enrollments e
  JOIN users u ON u.id = e.user_id AND u.role = 'learner'
  WHERE e.revoked_at IS NULL AND ($1::integer IS NULL OR e.course_id = $1)
), totals AS (
  SELECT course_id, count(*)::integer AS active_enrollments,
    count(*) FILTER (WHERE signed_in)::integer AS signed_in,
    count(*) FILTER (WHERE unsubscribed)::integer AS unsubscribed
  FROM active GROUP BY course_id
), consents AS (
  SELECT course_id, count(*)::integer AS n FROM course_consents
  WHERE ($1::integer IS NULL OR course_id = $1) GROUP BY course_id
), payments AS (
  SELECT course_id,
    count(*) FILTER (WHERE provider = 'grow')::integer AS grow,
    count(*) FILTER (WHERE provider = 'coupon')::integer AS coupon
  FROM payments
  WHERE provider IN ('grow', 'coupon') AND paid_at IS NOT NULL AND refunded_at IS NULL
    AND ($1::integer IS NULL OR course_id = $1)
  GROUP BY course_id
), surveys AS (
  SELECT a.course_id, sr.stage, count(DISTINCT a.user_id)::integer AS n
  FROM active a
  JOIN survey_responses sr ON sr.course_id = a.course_id AND sr.user_id = a.user_id
  WHERE sr.stage IN ('before', 'after')
  GROUP BY a.course_id, sr.stage
)
SELECT c.id AS course_id, c.title,
  coalesce(co.n, 0) AS consents, coalesce(p.grow, 0) AS grow_payments, coalesce(p.coupon, 0) AS coupon_payments,
  coalesce(t.active_enrollments, 0) AS active_enrollments, coalesce(t.signed_in, 0) AS signed_in,
  coalesce(sb.n, 0) AS before_count, coalesce(sa.n, 0) AS after_count,
  coalesce(t.unsubscribed, 0) AS unsubscribed
FROM courses c
LEFT JOIN totals t ON t.course_id = c.id
LEFT JOIN consents co ON co.course_id = c.id
LEFT JOIN payments p ON p.course_id = c.id
LEFT JOIN surveys sb ON sb.course_id = c.id AND sb.stage = 'before'
LEFT JOIN surveys sa ON sa.course_id = c.id AND sa.stage = 'after'
WHERE ($1::integer IS NULL OR c.id = $1)
ORDER BY c.id`

export const emailTemplatesQuery = `
SELECT t.course_id, t.id AS template_id, t.key, t.title,
  coalesce(s.sent, 0) AS sent, coalesce(s.pending, 0) AS pending,
  coalesce(s.failed, 0) AS failed, coalesce(s.dead, 0) AS dead,
  coalesce(s.unknown, 0) AS unknown, coalesce(s.expired, 0) AS expired
FROM course_emails t
LEFT JOIN (
  SELECT course_email_id,
    count(*) FILTER (WHERE status = 'sent')::integer AS sent,
    count(*) FILTER (WHERE status = 'sending')::integer AS pending,
    count(*) FILTER (WHERE status = 'failed')::integer AS failed,
    count(*) FILTER (WHERE status = 'dead')::integer AS dead,
    count(*) FILTER (WHERE status = 'unknown')::integer AS unknown,
    count(*) FILTER (WHERE status = 'expired')::integer AS expired
  FROM email_sends
  WHERE ($1::integer IS NULL OR course_id = $1)
  GROUP BY course_email_id
) s ON s.course_email_id = t.id
WHERE ($1::integer IS NULL OR t.course_id = $1)
ORDER BY t.course_id, t.id`

type FunnelRow = {
  course_id: number; title: string; consents: number; grow_payments: number; coupon_payments: number
  active_enrollments: number; signed_in: number; before_count: number; after_count: number; unsubscribed: number
}
type TemplateRow = {
  course_id: number; template_id: number; key: string; title: string
  sent: number; pending: number; failed: number; dead: number; unknown: number; expired: number
}

export async function loadCourseOverview(pool: Pool, courseId?: number): Promise<CourseOverviewResult> {
  const started = performance.now()
  const filter = courseId ?? null
  const [funnel, templates] = await Promise.all([
    pool.query<FunnelRow>(funnelQuery, [filter]),
    pool.query<TemplateRow>(emailTemplatesQuery, [filter]),
  ])
  const courses = new Map<number, CourseOverview>()
  for (const row of funnel.rows) {
    const active = row.active_enrollments
    courses.set(row.course_id, {
      id: row.course_id,
      title: row.title,
      funnel: {
        consents: row.consents,
        growPayments: row.grow_payments,
        couponPayments: row.coupon_payments,
        activeEnrollments: active,
        signedIn: row.signed_in,
        beforeCount: row.before_count,
        beforePercent: percent(row.before_count, active),
        afterCount: row.after_count,
        afterPercent: percent(row.after_count, active),
        unsubscribed: row.unsubscribed,
      },
      templates: [],
    })
  }
  for (const row of templates.rows) {
    const course = courses.get(row.course_id)
    if (!course) continue
    course.templates.push({
      id: row.template_id, key: row.key, title: row.title,
      sent: row.sent, pending: row.pending, failed: row.failed,
      dead: row.dead, unknown: row.unknown, expired: row.expired,
    })
  }
  return {courses: [...courses.values()], elapsedMs: Math.round((performance.now() - started) * 100) / 100}
}
