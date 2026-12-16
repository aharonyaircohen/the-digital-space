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
  'הסכמות', 'תשלומים (Grow)', 'תשלומים (קופון)', 'הרשמות פעילות',
  'התחברו או קישור ל-Google', 'סקר פתיחה', 'סקר סיום',
] as const
const bucketLabels: Record<EmailBucket, string> = {
  sent: 'נשלח', pending: 'ממתין', failed: 'נכשל', dead: 'נכשל סופית',
  unknown: 'לא ידוע', expired: 'חלון נסגר',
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
      <a href={'/admin/collections/course-emails/' + template.id}>{template.title}</a>
      {template.missingRecordingLink && <div role="note" style={warningStyle}>
        <p style={warningTextStyle}><bdi>{template.key}</bdi>: מייל זה מוחזק כי לא מקושר אליו שיעור הקלטה.</p>
        <p style={warningTextStyle}>לשחרור המייל: יש לפרסם את שיעור ההקלטה באותו קורס ולקשר אותו בשדה requiresLesson בתבנית המייל, לפני סגירת חלון השליחה.</p>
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
  return <fieldset dir="rtl" style={fieldStyle} tabIndex={0}>
    <legend>סקירת הקורס</legend>
    {error && <p role="alert">לא ניתן לטעון את סקירת הקורס כרגע.</p>}
    <table style={tableStyle}>
      <tbody>
        {funnelItems(course).map(item => <tr key={item.label}>
          <th scope="row" style={startStyle}>{item.label}</th>
          <td><CountLink href={item.href} value={item.value} />
            {item.percent !== undefined && <> (<bdi>{item.percent}%</bdi>)</>}</td>
        </tr>)}
      </tbody>
    </table>
    <h3>מצב שליחת מיילים</h3>
    <table style={tableStyle}>
      <thead><tr>
        <th scope="col" style={startStyle}>מייל</th>
        {emailBuckets.map(bucket => <th key={bucket} scope="col" style={startStyle}>{bucketLabels[bucket]}</th>)}
      </tr></thead>
      <tbody>
        {course.templates.length === 0 && <tr><td colSpan={emailBuckets.length + 1}>אין מיילים לקורס.</td></tr>}
        {course.templates.map(template => <TemplateRow key={template.id} template={template} />)}
      </tbody>
    </table>
    <p>הוסרו מדיוור הקורס: <CountLink href={unsubscribeListUrl(course.id)} value={course.funnel.unsubscribed} /></p>
  </fieldset>
}

/** Compact dashboard list, also presentational and hook-free. */
export function CompactCourseOverviewList({courses, error = false}: {courses: CourseOverview[]; error?: boolean}) {
  // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Native scroll containers need keyboard focus to reach offscreen columns.
  return <fieldset dir="rtl" style={fieldStyle} tabIndex={0} data-course-overview="compact">
    <legend>סקירת הקורסים</legend>
    {error && <p role="alert">לא ניתן לטעון את סקירת הקורסים כרגע.</p>}
    {courses.length === 0 && !error && <p>אין קורסים להצגה.</p>}
    {courses.length > 0 && <table style={tableStyle}>
      <thead><tr>
        {['קורס', ...funnelLabels, 'נשלח', 'הוסרו מדיוור הקורס']
          .map(label => <th key={label} scope="col" style={startStyle}>{label}</th>)}
      </tr></thead>
      <tbody>{courses.map(course => <tr key={course.id}>
        <th scope="row" style={startStyle}><a href={'/admin/collections/courses/' + course.id}>{course.title}</a></th>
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
  if (loading && !error) return <fieldset dir="rtl" style={fieldStyle} aria-busy="true"><legend>סקירת הקורס</legend><p role="status">טוענים את סקירת הקורס…</p></fieldset>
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
  if (loading && !error) return <fieldset dir="rtl" style={fieldStyle} aria-busy="true"><legend>סקירת הקורסים</legend><p role="status">טוענים את סקירת הקורסים…</p></fieldset>
  return <CompactCourseOverviewList courses={courses} error={error} />
}
