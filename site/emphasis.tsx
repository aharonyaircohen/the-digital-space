import {Fragment} from 'react'
import {parseEmphasis} from '../shared/emphasis.ts'

/** Safe React text rendering: emphasis becomes a span, never raw HTML. */
export function EmphasisText({text}: {text?: string | null}) {
  if (!text) return null
  return <>{parseEmphasis(text).map((segment, index) => segment.emphasis
    ? <span className="text-emphasis" key={index}>{segment.text}</span>
    : <Fragment key={index}>{segment.text}</Fragment>)}</>
}
