'use client'
import {useEffect} from 'react'
import {legacyJourneyDestination} from './legacy'
export function SiteMotion({home = false}: {home?: boolean}) {
  useEffect(() => {
    const legacy = () => {
      const destination = home && legacyJourneyDestination(location.hash, location.search)
      if (destination) location.replace(destination)
    }
    legacy()
    window.addEventListener('hashchange', legacy)
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
    const nodes = [...document.querySelectorAll<HTMLElement>('[data-site-reveal]')]
    let observer: IntersectionObserver | undefined
    if (!reduce.matches && 'IntersectionObserver' in window) {
      // Content stays visible without JS. Animate only once it intersects.
      observer = new IntersectionObserver(entries => entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('site-enter')
          observer?.unobserve(entry.target)
        }
      }), {threshold: 0.08})
      nodes.forEach(node => observer?.observe(node))
    }
    return () => { observer?.disconnect(); window.removeEventListener('hashchange', legacy) }
  }, [home])
  return null
}
