import { renderCourse } from '../../learn/[courseId]/render'
import { courseSpaceMetadata } from '../../_components/course-space-metadata'

export async function generateMetadata({params, searchParams}: Parameters<typeof renderCourse>[0]) {
  return courseSpaceMetadata((await params).courseId, (await searchParams).lesson, true)
}

export default function Page(props: Parameters<typeof renderCourse>[0]) {
  return renderCourse(props, true)
}
