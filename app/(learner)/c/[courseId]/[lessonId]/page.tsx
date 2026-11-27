import { renderLesson } from '../../../learn/[courseId]/[lessonId]/render'
import { courseSpaceMetadata } from '../../../_components/course-space-metadata'

export async function generateMetadata({params}: Parameters<typeof renderLesson>[0]) {
  const ids = await params
  return courseSpaceMetadata(ids.courseId, ids.lessonId)
}

export default function Page(props: Parameters<typeof renderLesson>[0]) {
  return renderLesson(props, true)
}
