import {publicLinkProps} from './link-policy'
import {brandLinks} from './brand-links'
import './brand-footer.css'

export function BrandLinks() {
  return <nav className="brand-social" aria-label="יצירת קשר">
    {brandLinks.map(link => <a key={link.icon} href={link.href} {...publicLinkProps(link.href)} aria-label={link.label}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        {link.icon === 'instagram' ? <><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".8" fill="currentColor" stroke="none"/></>
          : link.icon === 'facebook' ? <path d="M14 21v-8h3l.5-4H14V7c0-1 .4-2 2-2h2V2.5L15 2c-3 0-5 2-5 5v2H7v4h3v8"/>
          : link.icon === 'email' ? <><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/></>
          : <><path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.2-4.7A8.5 8.5 0 1 1 20.5 11.5Z"/><path d="M8 7c-.8 2.5 2 6.5 5.5 8 .8.3 2-.3 2.5-1.5l-2.5-1-1 1c-1.5-.8-2.8-2.1-3.5-3.5l1-1L9 7Z"/></>}
      </svg>
    </a>)}
  </nav>
}
export function BrandFooter() {
  return <footer className="brand-footer"><BrandLinks/></footer>
}
