'use client'

// Shared header fixture exercises the production theme popover.
import { createRoot, type Root } from 'react-dom/client'
import { LearnerTheme } from '../app/(learner)/_components/learner-theme'
import { SiteHeader } from '../app/(learner)/_components/site-header'

let root: Root | null = null

export function mount(container: HTMLElement) {
  root = createRoot(container)
  root.render(<LearnerTheme><SiteHeader links={[{href: "/courses", label: "קורסים"}]} /></LearnerTheme>)
}

export function unmount() {
  root?.unmount()
  root = null
}
