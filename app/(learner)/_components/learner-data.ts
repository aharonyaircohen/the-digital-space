import config from '@payload-config'
import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'
import { Forbidden, getPayload } from 'payload'
import { learnerRecordId } from './learner-record-id'

export async function learnerSession(requested = '/learn') {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await headers() })
  if (!user) redirect(requested === '/learn' ? '/login' : '/login?next=' + encodeURIComponent(requested))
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
    if (error instanceof Forbidden) return []
    throw error
  }
}

export const loadLearnerNav = cache(async () => {
  const { payload, user, overrideAccess } = await learnerSession()
  const courses = await visibleDocs(() => payload.find({
    collection: 'courses', user, overrideAccess, depth: 0, pagination: false,
    select: { title: true }, sort: 'title',
  }))
  return {
    user: { name: user.name ?? null, email: user.email },
    courses: courses.map(course => ({ id: course.id, title: course.title })),
  }
})

type LearnerSession = Awaited<ReturnType<typeof learnerSession>>

export async function orderedLessons(session: LearnerSession, courseId: number) {
  const { payload, user, overrideAccess } = session
  const lessons = await visibleDocs(() => payload.find({
    collection: 'lessons', user, overrideAccess, depth: 0,
    pagination: false, select: { title: true, position: true, youtubeUrl: true }, where: { course: { equals: courseId } },
  }))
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
