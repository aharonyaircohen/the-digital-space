import { renderCourse } from './render'

export default function Page(props: Parameters<typeof renderCourse>[0]) {
  return renderCourse(props)
}
