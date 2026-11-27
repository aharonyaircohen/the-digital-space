import { renderCourse } from '../../learn/[courseId]/render'

export default function Page(props: Parameters<typeof renderCourse>[0]) {
  return renderCourse(props, true)
}
