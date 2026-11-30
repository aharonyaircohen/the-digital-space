'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { routeFadeStyle } from './route-fade-style'

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useLayoutEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    // One-time sync with the OS setting, then subscribe to changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReduced(query.matches)
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return reduced
}

/** Short opacity fade after client-side navigation; never on first paint or for reduced motion. */
export function RouteFade({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const reducedMotion = usePrefersReducedMotion()
  const previous = useRef<string | null>(null)
  const [style, setStyle] = useState<CSSProperties | undefined>(undefined)

  useLayoutEffect(() => {
    const previousPathname = previous.current
    previous.current = pathname
    const start = routeFadeStyle(pathname, previousPathname, reducedMotion, 'start')
    if (!start) {
      setStyle(undefined)
      return
    }
    setStyle(start)
    const frame = requestAnimationFrame(() => {
      setStyle(routeFadeStyle(pathname, previousPathname, reducedMotion, 'end'))
    })
    return () => cancelAnimationFrame(frame)
  }, [pathname, reducedMotion])

  return <div style={style}>{children}</div>
}
