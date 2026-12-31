import {isPayloadForbidden} from '../../../auth/payload-forbidden'
import {chronicDehydrationOpenEnabled} from '../../../courses/chronic-dehydration-policy'
import {chronicLessonTitle} from '../../../courses/chronic-dehydration-presentation'
import {contentIsVisible, courseContent, type Viewer} from '../../../content/visibility'
import config from '@payload-config'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { Forbidden, getPayload } from 'payload'
import { learnerRecordId } from './learner-record-id'
import { learnerReturn } from '../../../auth/google-config'

// One auth read per request; the requested path only affects the redirect below.
// Optional auth read: callers that only need to know who is signed in can use this
// without learnerSession()'s redirects.
export const readLearnerAuth = cache(async () => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  return { payload, user }
})

export async function learnerSession(requested = '/learn') {
  const { payload, user } = await readLearnerAuth()
  const validated = learnerReturn(requested)
  if (!user) redirect(validated === '/learn' ? '/login' : '/login?next=' + encodeURIComponent(validated))
  // The UI is the learner entry point, not an alternate admin panel.
  if (user.role !== 'learner') redirect('/admin')
  return { payload, user, overrideAccess: false as const }
}

export function parseId(text: string) {
  const id = learnerRecordId(text)
  if (id === null) notFound()
  return id
}

// Payload returns Forbidden for a collection whose access rule has no matching grants.
// Treat that rule outcome as an empty collection, without masking infrastructure errors.
export async function visibleDocs<T>(query: () => Promise<{ docs: T[] }>): Promise<T[]> {
  try {
    return (await query()).docs
  } catch (error) {
    if (error instanceof Forbidden || isPayloadForbidden(error)) return []
    throw error
  }
}

// Full course documents are shared by the /learn page and the nav loader.
export const loadEnrolledCourses = cache(async () => {
  const session = await learnerSession()
  const docs = await visibleDocs(() => session.payload.find({
    collection: 'courses', user: session.user, overrideAccess: session.overrideAccess,
    depth: 0, sort: 'title', pagination: false,
  }))
  return { session, docs }
})

export const loadLearnerNav = cache(async (viewer?: Viewer) => {
  const { session, docs } = await loadEnrolledCourses()
  return {
    user: { name: session.user.name ?? null, email: session.user.email },
    // Public shells may authenticate the user for navigation, but must explicitly
    // retain baseline publication visibility instead of inheriting draft preview.
    courses: docs.filter(course => !viewer || contentIsVisible(courseContent, {...course}, new Date(), viewer))
      .map(course => ({ id: course.id, title: course.title })),
  }
})

type LearnerSession = Awaited<ReturnType<typeof learnerSession>>

export async function orderedLessons(session: LearnerSession, courseId: number) {
  const { payload, user, overrideAccess } = session
  const lessons = await visibleDocs(() => payload.find({
    collection: 'lessons', user, overrideAccess, depth: 0,
    pagination: false,
    select: { title: true, position: true, youtubeUrl: true, body: true, publishAt: true, createdAt: true, durationSeconds: true },
    where: { course: { equals: courseId } },
  }))
  if (chronicDehydrationOpenEnabled()) {
    const course = await enrolledCourse(session, courseId)
    for (const lesson of lessons) lesson.title = chronicLessonTitle(lesson.title, course.slug || '')
  }
  // Earlier test documents may not have a stored value yet.
  return lessons.sort((a, b) => (a.position ?? 100) - (b.position ?? 100) || a.id - b.id)
}

export async function enrolledCourse(session: LearnerSession, id: number) {
  const { payload, user, overrideAccess } = session
  const docs = await visibleDocs(() => payload.find({
    collection: 'courses', user, overrideAccess, depth: 0, limit: 1,
    where: { id: { equals: id } },
  }))
  if (!docs[0]) notFound()
  return docs[0]
}
