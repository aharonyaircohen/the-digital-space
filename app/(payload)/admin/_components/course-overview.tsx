'use client'

import {useAuth, useDocumentInfo} from '@payloadcms/ui'
import {useEffect, useState} from 'react'
import {
  consentListUrl, courseEmailSendListUrl, emailBuckets, emailSendListUrl, emptyCourse, enrollmentListUrl,
  paymentListUrl, signedInListUrl, surveyListUrl, unsubscribeListUrl,
  type CourseEmailTemplate, type CourseOverview, type CourseOverviewResult, type EmailBucket,
} from '../../../../admin/course-overview'

// Native fieldset min-content sizing otherwise expands the page around wide tables.
const fieldStyle = {marginBlock: '1rem', padding: '1rem', minInlineSize: 0, maxInlineSize: '100%', overflowX: 'auto'} as const
const tableStyle = {width: '100%', textAlign: 'start', borderSpacing: '0.75rem'} as const
const startStyle = {textAlign: 'start'} as const
const warningStyle = {marginBlockStart: '0.5rem', fontWeight: 'normal'} as const
const warningTextStyle = {margin: '0.25rem 0'} as const
const funnelLabels = [
  'Consents', 'Payments (Grow)', 'Payments (coupon)', 'Active enrollments',
  'Signed in or Google linked', 'Opening survey', 'Closing survey',
] as const
const bucketLabels: Record<EmailBucket, string> = {
  sent: 'Sent', pending: 'Pending', failed: 'Failed', dead: 'Permanently failed',
  unknown: 'Unknown', expired: 'Send window closed',
}

type FunnelItem = {label: string; href: string; value: number; percent?: number}

function funnelItems(course: CourseOverview): FunnelItem[] {
  const {funnel} = course
  const links = [
    consentListUrl(course.id), paymentListUrl(course.id, 'grow'), paymentListUrl(course.id, 'coupon'),
    enrollmentListUrl(course.id), signedInListUrl(course.id),
    surveyListUrl(course.id, 'before'), surveyListUrl(course.id, 'after'),
  ]
  const values = [
    funnel.consents, funnel.growPayments, funnel.couponPayments, funnel.activeEnrollments,
    funnel.signedIn, funnel.beforeCount, funnel.afterCount,
  ]
  return funnelLabels.map((label, index) => ({
    label, href: links[index], value: values[index],
    ...(index === 5 ? {percent: funnel.beforePercent} : index === 6 ? {percent: funnel.afterPercent} : {}),
  }))
}

function CountLink({href, value}: {href: string; value: number}) {
  return <a href={href}><bdi>{value}</bdi></a>
}

function TemplateRow({template}: {template: CourseEmailTemplate}) {
  return <tr>
    <th scope="row" style={startStyle}>
      <a href={'/admin/collections/course-emails/' + template.id}><bdi data-admin-content="authored">{template.title}</bdi></a>
      {template.missingRecordingLink && <div role="note" style={warningStyle}>
        <p style={warningTextStyle}><bdi>{template.key}</bdi>: This email is held because no recording lesson is linked.</p>
        <p style={warningTextStyle}>To release this email, publish the recording lesson in the same course and link it in the template requiresLesson field before the send window closes.</p>
      </div>}
    </th>
    {emailBuckets.map(bucket => <td key={bucket}>
      <CountLink href={emailSendListUrl(template.id, bucket)} value={template[bucket]} />
    </td>)}
  </tr>
}

/** Read-only, presentational: no Payload hooks, safe to render with zero data. */
export function CourseOverviewCard({course, error = false}: {course: CourseOverview; error?: boolean}) {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Native scroll containers need keyboard focus to reach offscreen columns.
  return <fieldset dir="ltr" style={fieldStyle} tabIndex={0}>
    <legend>Course overview</legend>
    {error && <p role="alert">Could not load the course overview. Try again.</p>}
    <table style={tableStyle}>
      <tbody>
        {funnelItems(course).map(item => <tr key={item.label}>
          <th scope="row" style={startStyle}>{item.label}</th>
          <td><CountLink href={item.href} value={item.value} />
            {item.percent !== undefined && <> (<bdi>{item.percent}%</bdi>)</>}</td>
        </tr>)}
      </tbody>
    </table>
    <h3>Email sending status</h3>
    <table style={tableStyle}>
      <thead><tr>
        <th scope="col" style={startStyle}>Email</th>
        {emailBuckets.map(bucket => <th key={bucket} scope="col" style={startStyle}>{bucketLabels[bucket]}</th>)}
      </tr></thead>
      <tbody>
        {course.templates.length === 0 && <tr><td colSpan={emailBuckets.length + 1}>No emails for this course.</td></tr>}
        {course.templates.map(template => <TemplateRow key={template.id} template={template} />)}
      </tbody>
    </table>
    <p>Course email unsubscribes: <CountLink href={unsubscribeListUrl(course.id)} value={course.funnel.unsubscribed} /></p>
  </fieldset>
}

/** Compact dashboard list, also presentational and hook-free. */
export function CompactCourseOverviewList({courses, error = false}: {courses: CourseOverview[]; error?: boolean}) {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Native scroll containers need keyboard focus to reach offscreen columns.
  return <fieldset dir="ltr" style={fieldStyle} tabIndex={0} data-course-overview="compact">
    <legend>Courses overview</legend>
    {error && <p role="alert">Could not load the courses overview. Try again.</p>}
    {courses.length === 0 && !error && <p>No courses to display.</p>}
    {courses.length > 0 && <table style={tableStyle}>
      <thead><tr>
        {['Course', ...funnelLabels, 'Sent', 'Course email unsubscribes']
          .map(label => <th key={label} scope="col" style={startStyle}>{label}</th>)}
      </tr></thead>
      <tbody>{courses.map(course => <tr key={course.id}>
        <th scope="row" style={startStyle}><a href={'/admin/collections/courses/' + course.id}><bdi data-admin-content="authored">{course.title}</bdi></a></th>
        {funnelItems(course).map(item => <td key={item.label}><CountLink href={item.href} value={item.value} />
          {item.percent !== undefined && <> (<bdi>{item.percent}%</bdi>)</>}</td>)}
        <td><CountLink href={courseEmailSendListUrl(course.id, 'sent')}
          value={course.sentTotal} /></td>
        <td><CountLink href={unsubscribeListUrl(course.id)} value={course.funnel.unsubscribed} /></td>
      </tr>)}</tbody>
    </table>}
  </fieldset>
}

export function CourseOverviewField() {
  const {user} = useAuth()
  const {id} = useDocumentInfo()
  const active = user?.role === 'admin' && !user.disabled && Boolean(id)
  const [courses, setCourses] = useState<CourseOverview[]>([])
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const query = id ? new URLSearchParams({course: String(id)}).toString() : ''
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    fetch('/admin/api/course-overview?' + query, {cache: 'no-store', signal: controller.signal})
      .then(response => {
        if (!response.ok) throw new Error('Unable to load course overview')
        return response.json()
      })
      .then((result: CourseOverviewResult) => { setCourses(result.courses); setError(false) })
      .catch(() => { if (!controller.signal.aborted) { setCourses([]); setError(true) } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [active, query])
  if (!active) return null
  if (loading && !error) return <fieldset dir="ltr" style={fieldStyle} aria-busy="true"><legend>Course overview</legend><p role="status">Loading course overview…</p></fieldset>
  return <CourseOverviewCard course={courses[0] ?? emptyCourse(Number(id))} error={error} />
}

export function DashboardCourseOverview() {
  const {user} = useAuth()
  const active = user?.role === 'admin' && !user.disabled
  const [courses, setCourses] = useState<CourseOverview[]>([])
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    fetch('/admin/api/course-overview', {cache: 'no-store', signal: controller.signal})
      .then(response => {
        if (!response.ok) throw new Error('Unable to load course overview')
        return response.json()
      })
      .then((result: CourseOverviewResult) => { setCourses(result.courses); setError(false) })
      .catch(() => { if (!controller.signal.aborted) { setCourses([]); setError(true) } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [active])
  if (!active) return null
  if (loading && !error) return <fieldset dir="ltr" style={fieldStyle} aria-busy="true"><legend>Courses overview</legend><p role="status">Loading courses overview…</p></fieldset>
  return <CompactCourseOverviewList courses={courses} error={error} />
}
