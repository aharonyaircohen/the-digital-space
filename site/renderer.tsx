import {manualDemoPhoto} from '../content/manual-system-media'
import {normalizePublicText} from './page-copy'
import {publicLinkProps} from './link-policy'
import {ArticleImage} from './article-image'
import './article-image.css'
/* eslint-disable @next/next/no-img-element */
import {Fragment, type CSSProperties} from 'react'
import type {SitePage, SiteMenu} from '../payload-types'
import {loadCatalogEntries, loadLatestArticles, loadSitePage} from './data'
import {homeArticleEntry} from './home-article-image'
import {CatalogAction} from './catalog-action'
import {ArticleTitle} from './article-title'
import {uniqueHomeImages} from './home-images'
import {HomeCanonicalSection, homeCompositionBand} from './home-canonical-sections'
import {canonicalHomeAnchors, courseOverviewPath, homeHeroForViewer} from './home'
import {systemsHeroAction} from './systems'
import {SiteMotion} from './motion'
import {notFound} from 'next/navigation'
import './site.css'
import {courseOpeningRequest, waterRequestLabel} from './water-request'

type Section = SitePage['sections'][number]
function Paragraphs({text}: {text?: string | null}) {
  return text?.split('\n').filter(Boolean).map((text, i) => <p key={i}>{text}</p>)
}
function Actions({section: s}: {section: Section}) {
  return <div className="site-actions">
    {s.primaryHref && s.primaryLabel && <a className="site-button" href={s.primaryHref} {...publicLinkProps(s.primaryHref)}>{s.primaryLabel}<span aria-hidden="true">↗</span></a>}
    {s.secondaryHref && s.secondaryLabel && <a className="site-button site-button-secondary" href={s.secondaryHref} {...publicLinkProps(s.secondaryHref)}>{s.secondaryLabel}<span aria-hidden="true">↙</span></a>}
  </div>
}
function Icon({kind}: {kind?: string | null}) {
  return <svg viewBox="0 0 48 48" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    {kind === 'water' ? <path d="M24 5C20 12 10 23 10 30a14 14 0 0 0 28 0C38 23 28 12 24 5Z M17 30c0 5 3 8 7 8" />
      : kind === 'system' ? <><circle cx="24" cy="24" r="17"/><ellipse cx="24" cy="24" rx="8" ry="17"/><path d="M7 24h34M11 14h26M11 34h26"/></>
      : kind === 'register' ? <><rect x="12" y="7" width="26" height="34" rx="4"/><path d="M18 16h14M18 23h10M18 31l4 4 9-10"/></>
      : kind === 'evenings' ? <><rect x="7" y="11" width="34" height="30" rx="4"/><path d="M7 21h34M16 6v10M32 6v10M16 28h3M24 28h3M32 28h2M16 34h3M24 34h3M32 34h2"/></>
      : kind === 'continue' ? <><path d="M40 24H8m12-12L8 24l12 12"/><circle cx="34" cy="24" r="8"/></>
      : <><path d="M6 17c10-15 17 15 27 0s15 0 9 2M6 30c10-15 17 15 27 0s15 0 9 2"/></>}
  </svg>
}
function SectionHeading({section: s, first = false}: {section: Section; first?: boolean}) {
  const Heading = first ? 'h1' : 'h2'
  return <div className="site-section-heading">
    {s.eyebrow && <p className="site-eyebrow">{s.eyebrow}</p>}
    <Heading>{s.title}</Heading><Paragraphs text={s.body}/>
  </div>
}
function Signup({section: s, path, notice, requestLabel}: {section: Section; path: string; notice?: 'sent' | 'error'; requestLabel?: string | null}) {
  const form = s.signup
  if (!form?.enabled || !form.nameLabel || !form.emailLabel || !form.consentLabel || !form.submitLabel) return null
  const id = s.id || s.anchor || 'form'
  return <div id={'updates-' + id} className="site-signup">
    {notice && <p className="site-form-notice" role="status">{notice === 'sent' ? form.successMessage : form.errorMessage}</p>}
    <form action="/site/updates" method="post">
      {requestLabel && <input type="hidden" name="request" value={courseOpeningRequest}/>}
      <input type="hidden" name="path" value={path}/><input type="hidden" name="section" value={s.id || ''}/>
      <div className="site-form-fields">
        <label htmlFor={id + '-name'}>{form.nameLabel}<input id={id + '-name'} name="name" autoComplete="name" required maxLength={120}/></label>
        <label htmlFor={id + '-email'}>{form.emailLabel}<input id={id + '-email'} name="email" type="email" dir="ltr" autoComplete="email" required maxLength={160}/></label>
      </div>
      <div className="site-honeypot" aria-hidden="true"><input tabIndex={-1} autoComplete="off" name="website" aria-label="website"/></div>
      <label className="site-consent"><input type="checkbox" name="marketing" required={!requestLabel}/>{form.consentLabel}</label>
      <button className="site-button" type="submit">{requestLabel || form.submitLabel}<span aria-hidden="true">↗</span></button>
    </form>
  </div>
}
export function SectionRenderer({section: s, path, notice, first = false, requestLabel, compact = false}: {section: Section; path: string; compact?: boolean; notice?: 'sent' | 'error'; first?: boolean; requestLabel?: string | null}) {
  if (s.type === 'hero') return <section id={s.anchor || undefined} className={'site-hero' + (compact ? ' home-hero' : '')} aria-labelledby={'title-' + s.id}>
    {s.image && <img className="site-hero-image" src={s.image} alt={s.imageAlt || ''} fetchPriority="high" width="1800" height="1100"/>}
    <div className="site-hero-shade"/><div className="site-hero-orbit" aria-hidden="true"/>
    <div className="site-wrap site-hero-copy">
      {s.eyebrow && <p className="site-eyebrow">{s.eyebrow}</p>}
      <h1 id={'title-' + s.id}>{s.title}</h1><Paragraphs text={s.body}/><Actions section={s}/>
      {s.note && <p className="site-hero-note">{s.note}</p>}
    </div>
    {s.imageCredit && <small className="site-image-credit">{s.imageCredit}</small>}
  </section>
  return <section id={s.anchor || undefined} className={'site-section site-' + s.type + (compact ? ' home-compact-articles' : '')} data-site-reveal>
    <div className="site-wrap">
      <SectionHeading section={requestLabel ? {...s, body: requestLabel} : s} first={first}/>
      {s.type === 'cards' && <div className="site-card-grid">{s.entries?.map((e, i) => <article className={'site-card' + (s.note === 'source:articles' ? ' site-article-card' : '')} data-domain={s.note !== 'source:articles' && ['breath', 'water', 'system'].includes(e.icon || '') ? e.icon : undefined} key={e.id || i}>
        {(e.image || compact && s.note === 'source:articles') && <div className="site-card-photo">{s.note === 'source:articles' ? <ArticleImage src={e.image || ''} alt={e.imageAlt || ''} variant="compact"/> : <img className={e.image === manualDemoPhoto.src ? 'site-card-photo-real' : undefined} src={e.image || undefined} alt={e.imageAlt || ''} loading="lazy" width={e.image === manualDemoPhoto.src ? manualDemoPhoto.width : 800} height={e.image === manualDemoPhoto.src ? manualDemoPhoto.height : 680}/>}{e.imageCredit && <small>{e.imageCredit}</small>}</div>}
        <div className="site-card-content">{s.note !== 'source:articles' && <div className="site-card-top"><Icon kind={e.icon}/><span aria-hidden="true">0{i + 1}</span></div>}
          <h3 className={s.note !== 'source:articles' && ['breath', 'water', 'system'].includes(e.icon || '') ? 'site-domain-pill' : undefined}><ArticleTitle title={e.title}/></h3><Paragraphs text={compact ? null : e.body}/>{e.href && <a href={e.href} {...publicLinkProps(e.href)} aria-label={s.note === 'source:articles' ? `לקריאה: ${e.title}` : undefined}>{s.note === 'source:articles' ? 'לקריאה' : e.linkLabel || e.title}<span aria-hidden="true">↗</span></a>}
        </div></article>)}</div>}
      {s.type === 'steps' && <ol className="site-step-grid">{s.entries?.map((e, i) => <li key={e.id || i}>
        <div className="site-step-number"><span aria-hidden="true">0{i + 1}</span><Icon kind={e.icon}/></div><h3><ArticleTitle title={e.title}/></h3><Paragraphs text={e.body}/>
      </li>)}</ol>}
      {s.type === 'stats' && <><div className="site-stat-grid">{s.entries?.map((e, i) => <article className="site-stat" key={e.id || i}>
        <h3>{e.title}</h3><div className="site-stat-values"><div><small>{s.primaryLabel}</small><span>{e.before}</span></div><span className="site-stat-arrow" aria-hidden="true">←</span><div><small>{s.secondaryLabel}</small><strong>{e.after}</strong></div></div>
        <div className="site-stat-track" aria-hidden="true"><span style={{'--value': `${Math.max(0, Math.min(10, e.after ?? 0)) * 10}%`} as CSSProperties}/><i style={{'--value': `${Math.max(0, Math.min(10, e.before ?? 0)) * 10}%`} as CSSProperties}/></div>
      </article>)}</div>{s.note && <p className="site-source-note">{s.note}</p>}</>}
      {s.type === 'faq' && <div className="site-faq-list">{s.entries?.map((e, i) => <details key={e.id || i}><summary>{e.title}<span aria-hidden="true">+</span></summary><div><Paragraphs text={e.body}/></div></details>)}</div>}
      {s.type === 'richText' && <>
        {s.imageAlt && <figure className="site-portrait">{s.image ? <img src={s.image} alt={s.imageAlt} width="500" height="600" loading="lazy"/> : <div className="site-portrait-art" aria-hidden="true"><div/><span/></div>}<figcaption>{s.imageAlt}</figcaption></figure>}
        {s.note && <p className="site-pullquote">{s.note}</p>}<Actions section={s}/>
      </>}
      {s.type === 'cta' && <Signup section={s} path={path} notice={notice} requestLabel={requestLabel}/>}
      {s.type !== 'richText' && s.type !== 'stats' && <Actions section={s}/>}
    </div>
  </section>
}
export function CatalogSection({section, entries, first, compact = false}: {section: Section; compact?: boolean; entries: Awaited<ReturnType<typeof loadCatalogEntries>>; first: boolean}) {
  const Heading = first ? 'h2' : 'h3'
  return <section id={section.anchor || undefined} className={'site-section site-catalog' + (compact ? ' home-compact-courses' : '')}>
    <div className="site-wrap">
      <SectionHeading section={section} first={first}/>
      <div className="site-catalog-grid">{entries.map(entry => <article className="site-card site-course-card" key={entry.href}>
        {entry.image && (!compact || !entry.imageCredit) && <div className="site-card-photo"><img src={entry.image} alt={entry.imageAlt || ''} width="1000" height="700" loading="lazy"/>{entry.imageCredit && <small>{entry.imageCredit}</small>}</div>}
        <div className="site-card-content">
          {(compact || !entry.image) && <div className="site-card-top"><Icon kind={entry.href.startsWith('/water') ? 'water' : 'breath'}/></div>}
          <div className="site-course-details"><span className={'site-course-status site-course-status-' + entry.status}>{normalizePublicText(entry).statusLabel}</span>{!compact && <span>{entry.formatLabel}</span>}</div>
          {compact ? <h3><a href={entry.href} {...publicLinkProps(entry.href)}>{entry.title}<svg className="home-course-arrow" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M6 18 18 6M6 6h12v12"/></svg></a></h3> : <Heading>{entry.title}</Heading>}
          {!compact && <Paragraphs text={entry.body}/>}
          {!compact && entry.linkLabel && <CatalogAction href={entry.href} label={entry.linkLabel} upcoming={entry.status === 'upcoming'}/>}
        </div>
      </article>)}</div>
      <Actions section={section}/>
    </div>
  </section>
}
export function ContentMenu({menu, footer = false}: {menu: SiteMenu | null; footer?: boolean}) {
  if (!menu) return null
  return <nav className={footer ? 'site-footer-links' : 'site-public-menu'} aria-label={menu.title}>
    {menu.links.map((link, i) => <a key={link.id || i} href={link.href} {...publicLinkProps(link.href)}>{link.label}</a>)}
  </nav>
}
export async function ContentPage({path, search = {}, signedIn = false}: {path: string; search?: {sent?: string; error?: string}; signedIn?: boolean}) {
  const page = await loadSitePage(path)
  if (!page) notFound()
  const home = path === '/' || path === '/home'
  const catalog = path === '/courses' || page.sections.some(s => s.type === 'cards' && s.note === 'source:courses') ? await loadCatalogEntries(home ? '/' : path) : []
  const articles = page.sections.some(s => s.type === 'cards' && s.note === 'source:articles') ? await loadLatestArticles() : []
  const uniqueImage = uniqueHomeImages()
  return <><div className={'site-content' + (home ? ' home-canonical-composition' : '')}>
    <main id="learner-main" tabIndex={-1}>
      {page.sections.map((source, i) => {
        const section = home ? homeHeroForViewer(uniqueImage(source), signedIn) : path === '/systems' ? systemsHeroAction(source) : source
        if (home && canonicalHomeAnchors.has(section.anchor || '')) return <HomeCanonicalSection key={section.id} section={section}/>
        if (home && (section.note === 'source:courses' && !catalog.length || section.note === 'source:articles' && !articles.length)) return null
        if (section.type === 'cards' && (path === '/courses' || section.note === 'source:courses')) {
          return <Fragment key={section.id || i}>{home ? homeCompositionBand(CatalogSection({section, entries: catalog.slice(0, 2).map(uniqueImage), first: i === 0, compact: true}), section.anchor) : <CatalogSection section={section} entries={normalizePublicText(catalog)} first={i === 0}/>}</Fragment>
        }
        const entries: Section['entries'] = section.type === 'cards' && section.note === 'source:articles'
          ? (home ? articles.slice(0, 3).map(article => homeArticleEntry(article)) : normalizePublicText(articles.map(article => homeArticleEntry(article, false))))
          : section.entries
        const props = {compact: home, section: {...section, entries: home && section.note !== 'source:articles' ? entries?.map(uniqueImage) : entries}, path, first: i === 0,
          requestLabel: waterRequestLabel(path, page.sections, section),
          notice: search.sent === section.id ? 'sent' as const : search.error === section.id ? 'error' as const : undefined}
        return <Fragment key={section.id || i}>{home ? homeCompositionBand(SectionRenderer(props), section.anchor) : <SectionRenderer {...props}/>}</Fragment>
      })}
    </main>
    <SiteMotion home={path === '/'}/>
  </div></>
}

// Render inside the journey's existing main; do not introduce a second shell.
export async function CourseOverview() {
  const page = await loadSitePage(courseOverviewPath)
  if (!page) return null
  return <div className="site-content course-overview">{page.sections.map((section, i) =>
    <SectionRenderer key={section.id || i} section={section} path="/courses/masa-banishima"/>
  )}</div>
}
