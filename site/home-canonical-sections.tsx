import {cloneElement, type ReactElement} from 'react'
import type {SitePage} from '../payload-types'
import './home-canonical.css'

/** Presentation only: all editorial data belongs to the immutable home projection. */
export function HomeCanonicalSection({section}: {section: SitePage['sections'][number]}) {
  const closing = section.anchor === 'space-play'
  const headingId = section.id + '-heading'
  return <section id={section.anchor || undefined} aria-labelledby={headingId}
    className={'site-section home-canonical-section' + (closing ? ' home-canonical-closing' : '')} data-site-reveal>
    <div className="site-wrap">
      <div className="home-canonical-reading">
        <h2 id={headingId}>{section.title}</h2>
        <p className="home-canonical-prose">{section.body}</p>
        {closing ? <>
          <div className="home-canonical-emphasis"><p className="site-pullquote">{section.note}</p></div>
          {section.entries?.map(entry => <div className="home-canonical-finish" key={entry.title}>
            <h3>{entry.title}</h3><p>{entry.body}</p>
          </div>)}
        </> : <div className="home-canonical-sentences">{section.entries?.map(entry =>
          <div className="site-card home-canonical-sentence" key={entry.title}><p>{entry.title}</p></div>,
        )}</div>}
      </div>
    </div>
  </section>
}

/** Preserve the original section band when synthetic editorial sections are interleaved. */
export function homeCompositionBand(element: ReactElement<{className?: string}>, position: number) {
  return cloneElement(element, {className: element.props.className + (position % 2 ? ' home-composition-band' : ' home-composition-base')})
}
