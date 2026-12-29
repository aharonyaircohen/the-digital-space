import {publicLinkProps} from './link-policy'
import {useId, type ReactNode} from 'react'

export const courseDatePending = 'עדיין לא נקבע מועד'

export function CatalogAction({href, label, upcoming, showPendingDate = true}: {href: string; label: ReactNode; upcoming: boolean; showPendingDate?: boolean}) {
  const noteId = useId()
  const pending = upcoming && showPendingDate
  return <div className="site-course-action">
    <a className={'site-button' + (upcoming ? ' site-button-secondary' : '')} href={href} {...publicLinkProps(href)} aria-describedby={pending ? noteId : undefined}>
      {label}<span aria-hidden="true">↗</span>
    </a>
    {pending && <small id={noteId}>{courseDatePending}</small>}
  </div>
}
