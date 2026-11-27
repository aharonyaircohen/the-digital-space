import type { Metadata } from 'next'
import { orderedLessons, readLearnerIdentity, visibleEnrolledCourse } from './learner-data'
import { learnerRecordId } from './learner-record-id'
import { youtubeVideoId } from '../../../collections/youtube-url'

const robots = {index:false, follow:false}
const generic: Metadata = {
  title:{absolute:'המרחב הדיגיטלי'},
  // Do not inherit public indexing or a course description.
  description:null,
  robots,
}

export async function courseSpaceMetadata(rawCourse: string, rawLesson?: unknown, videoQuery = false): Promise<Metadata> {
  const courseId = learnerRecordId(rawCourse)
  const lessonId = typeof rawLesson === 'string' ? learnerRecordId(rawLesson) : null
  if (courseId === null || (rawLesson !== undefined && lessonId === null)) return generic

  const {payload,user,overrideAccess} = await readLearnerIdentity()
  if (!user || user.role !== 'learner') return generic
  const session = {payload,user,overrideAccess}
  const course = await visibleEnrolledCourse(session, courseId)
  if (!course) return generic

  if (lessonId === null) return { ...generic, title:{absolute:course.title} }
  if (videoQuery && course.format !== 'video') return generic
  const lesson = (await orderedLessons(session,courseId)).find(item => item.id === lessonId)
  if (!lesson || (course.format === 'video' && !youtubeVideoId(lesson.youtubeUrl))) return generic
  return { ...generic, title:{absolute:`${lesson.title} | ${course.title}`} }
}
