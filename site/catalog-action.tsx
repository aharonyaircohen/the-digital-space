import {publicLinkProps} from './link-policy'
import {useId, type ReactNode} from 'react'

export const courseDatePending = 'עדיין לא נקבע מועד'

export function CatalogAction({href, label, upcoming}: {href: string; label: ReactNode; upcoming: boolean}) {
  const noteId = useId()
  return <div className="site-course-action">
    <a className={'site-button' + (upcoming ? ' site-button-secondary' : '')} href={href} {...publicLinkProps(href)} aria-describedby={upcoming ? noteId : undefined}>
      {label}<span aria-hidden="true">↗</span>
    </a>
    {upcoming && <small id={noteId}>{courseDatePending}</small>}
  </div>
}
