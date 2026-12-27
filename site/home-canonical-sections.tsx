import {cloneElement, type ReactElement} from 'react'
import type {SitePage} from '../payload-types'
import './home-canonical.css'

/** Noninteractive values, using only the sentences owned by the home projection. */
export function HomeCanonicalSection({section}: {section: SitePage['sections'][number]}) {
  const headingId = section.id + '-heading'
  return <section id={section.anchor || undefined} aria-labelledby={headingId}
    className="site-section home-canonical-section home-composition-base" data-site-reveal>
    <div className="site-wrap">
      <h2 id={headingId}>{section.title}</h2>
      <div className="home-canonical-sentences">{section.entries?.map(entry =>
        <div className="site-card home-canonical-sentence" key={entry.title}><p>{entry.title}</p></div>,
      )}</div>
    </div>
  </section>
}

/** Stable semantic bands, independent of omitted empty sections. */
export function homeCompositionBand(element: ReactElement<{className?: string}>, anchor?: string | null) {
  return cloneElement(element, {className: element.props.className + (anchor === 'latest-articles' ? ' home-composition-band' : ' home-composition-base')})
}
