// Copy approval preview for the course outbox. It prepares the exact HTML/text a real
// send would render, but it has no provider, no store and no write path: this module
// intentionally imports neither provider.ts nor the database. Sending flags are ignored.
// The central contentIsVisible predicate is pure (no DB client) and is allowed.
import {senderSettings} from './config.ts'
import {closingSurveyHeld} from './held.ts'
import {courseUrl} from './links.ts'
import {masaCourseSlug, masaCycle2Emails} from './masa-cycle2.ts'
import {fill, renderEmail, safeUrl, sampleVars} from './render.ts'
import {contentIsVisible, lessonContent, systemViewer} from '../content/visibility.ts'

type Environment = Record<string, string | undefined>

export type PreviewTemplate = {
  key: string
  title?: string | null
  trigger?: string | null
  sendAt?: string | Date | null
  sendUntil?: string | Date | null
  subject: string
  body: string
  ctaLabel?: string | null
  ctaUrl?: string | null
  status?: string | null
  requiresLesson?: number | null
  requiresLesson_id?: number | null
}

export type CourseEmailPreview = {
  key: string
  title: string
  trigger: 'enrollment' | 'scheduled'
  sendAt: string | null
  sendUntil: string | null
  origin: string
  subject: string
  from: {name: string; email: string}
  replyTo: string | null
  ctaUrl: string | null
  unsubscribeUrl: string
  html: string
  text: string
  delivery: 'ready' | 'held'
  heldReason: string | null
}

export type CourseEmailPreviewResult =
  | {status: 200; origin: string; courseId: number; courseTitle: string; source: 'cms' | 'seed';
      from: {name: string; email: string}; replyTo: string | null; warnings: string[]; previews: CourseEmailPreview[]}
  | {status: 400 | 404 | 503; message: string; previews: []}

type LessonInfo = {id: number; course: number; state: string | null; publishAt: string | null}

export type CourseEmailPreviewInput = {
  origin?: string | null
  courseId?: number | null
  courseTitle?: string | null
  courseSlug?: string | null
  // CMS rows read by the endpoint, drafts included. Empty/unset means use the seed module.
  templates?: readonly PreviewTemplate[] | null
  // Lessons for the course, loaded by the endpoint. Each lesson has id, course, state, publishAt.
  // Used by the preview gate to determine if day-N / requiresLesson emails are ready.
  lessons?: readonly LessonInfo[] | null
  // The owning course's closing-survey toggle. Missing/unknown fails closed: the
  // closing-survey preview is held, matching the worker.
  surveyClosingEnabled?: boolean | null
}

// An explicit origin lets staging render production links without writing to production.
// Only a bare HTTP(S) origin is accepted: no path, query, fragment or credentials.
export function previewOrigin(explicit: string | null | undefined, env: Environment): string | null {
  const raw = typeof explicit === 'string' ? explicit.trim() : ''
  const value = raw || env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL || ''
  if (!value.trim()) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return null
    return url.origin
  } catch {
    return null
  }
}

function dateString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(String(value))
  return Number.isFinite(date.getTime()) ? date.toISOString() : null
}

// Known masa keys keep their seed/send order; unknown CMS keys follow by send time and key.
const seedOrder = new Map(masaCycle2Emails.map((email, index) => [email.key, index]))
function bySendOrder(a: PreviewTemplate, b: PreviewTemplate) {
  const ai = seedOrder.get(a.key)
  const bi = seedOrder.get(b.key)
  if (ai !== undefined || bi !== undefined) {
    if (ai === undefined) return 1
    if (bi === undefined) return -1
    if (ai !== bi) return ai - bi
  }
  const aAt = dateString(a.sendAt)
  const bAt = dateString(b.sendAt)
  if (aAt !== bAt) {
    if (!aAt) return -1
    if (!bAt) return 1
    return aAt.localeCompare(bAt)
  }
  return String(a.key).localeCompare(String(b.key))
}

function failure(status: 400 | 404 | 503, message: string): CourseEmailPreviewResult {
  return {status, message, previews: []}
}

export function prepareCourseEmailPreviews(input: CourseEmailPreviewInput = {},
  env: Environment = process.env): CourseEmailPreviewResult {
  const origin = previewOrigin(input.origin, env)
  if (!origin) return failure(503, 'כתובת הפורטל חסרה או אינה תקינה.')
  const courseId = input.courseId
  if (typeof courseId !== 'number' || !Number.isSafeInteger(courseId) || courseId < 1) {
    return failure(400, 'מזהה הקורס אינו תקין.')
  }
  const courseTitle = input.courseTitle?.trim()
    || (input.courseSlug === masaCourseSlug ? 'מסע בנשימה' : '')
  if (!courseTitle) return failure(400, 'שם הקורס חסר.')

  const cms = Array.isArray(input.templates) ? input.templates : []
  const source = cms.length ? 'cms' : 'seed'
  const entries = cms.length ? [...cms].sort(bySendOrder) : masaCycle2Emails
  const sender = senderSettings(env)
  const vars = {
    ...sampleVars(courseTitle),
    courseUrl: courseUrl(origin, courseId),
    // Bare, unsigned route: a preview must never be able to unsubscribe a real learner
    // and must work without EMAIL_LINK_SECRET.
    unsubscribeUrl: new URL('/emails/unsubscribe', origin).href,
  }
  const from = {name: sender.from.name, email: sender.from.email}
  // Build a lookup map: keyed by lesson_id -> {course, state, publishAt}
  // For requiresLesson-identified emails, we check if the linked lesson is released
  // and belongs to the same course.
  const lessonMap = new Map<number, {course: number; state: string | null; publishAt: string | null}>()
  if (input.lessons) {
    for (const l of input.lessons) {
      const courseId = l.course && typeof l.course === 'object' ? (l.course as {id: number}).id : (l.course ?? 0)
      lessonMap.set(l.id, {course: courseId, state: l.state, publishAt: l.publishAt})
    }
  }
  const previews: CourseEmailPreview[] = entries.map(entry => {
    const ctaUrl = entry.ctaUrl?.trim() ? safeUrl(fill(entry.ctaUrl.trim(), vars)) : null
    const rendered = renderEmail({
      subject: entry.subject, body: entry.body, ctaLabel: entry.ctaLabel, ctaUrl: entry.ctaUrl,
    }, vars)
    // Determine delivery status using the gate rules.
    // A template needs a released same-course recording when its key matches
    // /^day-[1-9]\d*$/ OR requiresLesson is set.
    // If requiresLesson is set: only that lesson, and only if it belongs to the same course
    // and is visible/released (central contentIsVisible). Draft or future publish_at does not count.
    // If the key is day-N and requiresLesson is unset: HOLD.
    // Welcome, reminder, opening-survey stay ungated unless requiresLesson is set.
    // closing-survey is also held while the course's closing survey toggle is off.
    const isDaily = /^day-[1-9]\d*$/.test(String(entry.key))
    const hasRequiresLesson = entry.requiresLesson != null
    let delivery: 'ready' | 'held'
    let heldReason: string | null

    if (closingSurveyHeld(entry, input.surveyClosingEnabled)) {
      // Same hold as the worker: never lead a learner to a closed survey.
      delivery = 'held'
      heldReason = 'שאלון הסיום אינו פעיל; המייל מוחזק עד להפעלתו.'
    } else if (isDaily || hasRequiresLesson) {
      // Find the linked lesson
      const linkedLessonId = hasRequiresLesson ? entry.requiresLesson! : null
      let lessonInfo: {course: number; state: string | null; publishAt: string | null} | undefined
      if (linkedLessonId !== null) {
        lessonInfo = lessonMap.get(linkedLessonId)
      }
      if (lessonInfo !== undefined && lessonInfo.course === courseId && contentIsVisible(lessonContent, { state: lessonInfo.state, publishAt: lessonInfo.publishAt }, new Date(), systemViewer)) {
        delivery = 'ready'
        heldReason = null
      } else {
        delivery = 'held'
        if (isDaily && !hasRequiresLesson) {
          heldReason = 'recording not published yet'
        } else if (hasRequiresLesson) {
          // Check why it's held: lesson missing, draft, or future publish_at
          if (lessonInfo === undefined) {
            heldReason = 'linked lesson not found'
          } else if (lessonInfo.course !== courseId) {
            heldReason = 'lesson does not belong to this course'
          } else if (lessonInfo.state !== 'published') {
            // Exact diagnosis exception: state-only reason reported AFTER the canonical visibility
            // decision above returned false; not a second release/published logic path.
            heldReason = 'lesson is not published'
          } else {
            heldReason = 'lesson not yet released (future publish date)'
          }
        } else {
          heldReason = 'recording not published yet'
        }
      }
    } else {
      // welcome / reminder without requiresLesson: ready
      delivery = 'ready'
      heldReason = null
    }
    return {
      key: String(entry.key),
      title: String(entry.title ?? entry.key),
      trigger: entry.trigger === 'enrollment' ? 'enrollment' : 'scheduled',
      sendAt: dateString(entry.sendAt),
      sendUntil: dateString(entry.sendUntil),
      origin,
      subject: rendered.subject,
      from,
      replyTo: sender.replyTo,
      ctaUrl,
      unsubscribeUrl: vars.unsubscribeUrl,
      html: rendered.html,
      text: rendered.text,
      delivery,
      heldReason,
    }
  })
  return {status: 200, origin, courseId, courseTitle, source, from,
    replyTo: sender.replyTo, warnings: sender.warnings, previews}
}
