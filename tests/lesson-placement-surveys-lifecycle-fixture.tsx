import {createRoot} from 'react-dom/client'
import {LessonPlacementSurveys} from '../app/(learner)/_components/lesson-placement-surveys'

type Props = {course: number; lesson: number}
let root: ReturnType<typeof createRoot> | null = null

export function mount(node: Element, props: Props) {
  root = createRoot(node)
  root.render(<LessonPlacementSurveys {...props} />)
}

// Rendering the same component in the same root preserves its client state.
export function update(props: Props) {
  if (!root) throw new Error('not mounted')
  root.render(<LessonPlacementSurveys {...props} />)
}

export function unmount() {
  root?.unmount()
  root = null
}
