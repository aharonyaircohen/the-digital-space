import { renderLesson } from './render'

export default function Page(props: Parameters<typeof renderLesson>[0]) {
  return renderLesson(props)
}
