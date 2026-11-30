import type { CSSProperties } from 'react'

export type RouteFadePhase = 'start' | 'end'

/**
 * Inline styles for a route-change fade under /learn. The first paint (no previous
 * pathname), same-pathname renders, motion preferences and exits stay untouched.
 */
export function routeFadeStyle(
  pathname: string,
  previousPathname: string | null,
  reducedMotion: boolean,
  phase: RouteFadePhase = 'end',
): CSSProperties | undefined {
  if (previousPathname === null || previousPathname === pathname || reducedMotion) return undefined
  if (!pathname.startsWith('/learn')) return undefined
  return phase === 'start'
    ? { opacity: 0, transition: 'none' }
    : { opacity: 1, transition: 'opacity var(--t-fast) var(--ease)' }
}
