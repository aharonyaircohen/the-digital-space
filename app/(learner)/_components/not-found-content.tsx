import {publicLinkProps} from '../../../site/link-policy'
/* eslint-disable @next/next/no-img-element -- Small existing brand SVG at its intrinsic size. */
import Link from 'next/link'
import {primaryMenuLinks} from '../../../site/navigation'
import '../../../site/site.css'

export function NotFoundContent({title, subtitle, href, label, signedIn = false}: {
  title: string; subtitle: string; href: string; label: string; signedIn?: boolean
}) {
  return <div className="site-content site-not-found">
    <div className="site-not-found-art" aria-hidden="true"><span>404</span><img src="/courses/masa-banishima/mark.svg" alt="" width="64" height="64"/></div>
    <div className="site-not-found-copy">
      <h1>{title}</h1><p>{subtitle}</p>
      <div className="site-actions"><Link className="site-button" href={href} {...publicLinkProps(href)}>{label}<span aria-hidden="true">↗</span></Link>
        {signedIn && <Link className="site-button site-button-secondary" href="/learn">לקורסים שלי</Link>}
      </div>
      <nav className="site-not-found-links" aria-label="ניווט ראשי">{primaryMenuLinks.map(link => <Link key={link.href} href={link.href} {...publicLinkProps(link.href)}>{link.label}<span aria-hidden="true">↗</span></Link>)}</nav>
    </div>
  </div>
}
