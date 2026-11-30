'use client'

import { createRoot, type Root } from 'react-dom/client'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'
import { MobileLearnerNav } from '../app/(learner)/_components/mobile-learner-nav'
import { learnerMobileNavTriggerId } from '../app/(learner)/_components/learner-nav-identity'

export { learnerMobileNavTriggerId }

const user = { name: 'מילגה לדוגמה', email: 'learner@example.com' }
const courses = [
  { id: 5, title: 'קורס ראשון לדוגמה' },
  { id: 12, title: 'קורס שני לדוגמה' },
]

function Fixture({ courseCount }: { courseCount: number }) {
  const navCourses = courseCount === courses.length
    ? courses
    : Array.from({ length: courseCount }, (_, index) => ({ id: 100 + index, title: `קורס לדוגמה ${index + 1}` }))
  return <LearnerTheme>
    <MobileLearnerNav sampleAvailable user={user} courses={navCourses} />
  </LearnerTheme>
}

let root: Root | null = null

export function mount(container: HTMLElement, courseCount = courses.length) {
  root = createRoot(container)
  root.render(<Fixture courseCount={courseCount} />)
}

export function unmount() {
  root?.unmount()
  root = null
}
