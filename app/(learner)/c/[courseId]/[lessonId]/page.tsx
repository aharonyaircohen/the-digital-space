import { renderLesson } from '../../../learn/[courseId]/[lessonId]/render'

export default function Page(props: Parameters<typeof renderLesson>[0]) {
  return renderLesson(props, true)
}
