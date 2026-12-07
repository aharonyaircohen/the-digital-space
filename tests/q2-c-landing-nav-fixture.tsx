'use client'

// Q2-C fixture: renders the REAL LandingNav (only the surrounding theme provider
// is synthetic) so focus transitions exercise the production component.
import { createRoot, type Root } from 'react-dom/client'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'
import { LandingNav } from '../app/(landing)/courses/masa-banishima/_components/LandingNav'

let root: Root | null = null

export function mount(container: HTMLElement) {
  root = createRoot(container)
  root.render(<LearnerTheme><LandingNav /></LearnerTheme>)
}

export function unmount() {
  root?.unmount()
  root = null
}
