import {publicLinkProps} from './link-policy'
import {Fragment} from 'react'
import {systemComponentSources} from '../content/system-component-sources'
import {componentIcon} from './system-component-icons'
import {inlineParts, systemViewModel, type ManualBlock, type SystemComponent} from '../content/manual-system'
import {PageHeading} from '../app/(learner)/_components/portal-frame'
import {ComponentChecklist, ComponentMedia} from './system-detail-controls'
import {demoVideoId, manualDemoPhoto} from '../content/manual-system-media'

export function SystemInline({text}: {text: string}) {
  return inlineParts(text).map((part, i) => part.href
    ? <a key={i} href={part.href} {...publicLinkProps(part.href)}>{part.text}</a>
    : <Fragment key={i}>{part.text.split(/(ORP)/g).map((text, k) => text === 'ORP'
      ? <bdi key={k} dir="ltr">ORP</bdi>
      : <Fragment key={k}>{text.split(/([A-Za-z0-9][A-Za-z0-9 .:()×-]*(?:[A-Za-z0-9)]))/g).map((span, j) =>
        /^[A-Za-z0-9]/.test(span) ? <bdi key={j} dir="ltr">{span}</bdi> : span)}</Fragment>)}</Fragment>)
}

function GenericBlocks({blocks, title}: {blocks: ManualBlock[]; title: string}) {
  const titleIndex = blocks.findIndex(block => block.kind === 'title')
  return <div className="system-generic">
    {titleIndex < 0 && <PageHeading title={title} />}
    {blocks.map((block, i) => {
      if (block.kind === 'title' && i === titleIndex) {
        return <PageHeading key={i} title={block.items[0]} />
      }
      if (block.kind === 'heading' || block.kind === 'title') return <h2 key={i}><SystemInline text={block.items[0]} /></h2>
      if (block.kind === 'paragraph') return <p key={i}><SystemInline text={block.items[0]} /></p>
      const List = block.kind === 'ordered' ? 'ol' : 'ul'
      return <List key={i}>{block.items.map((text, j) => <li key={j}><SystemInline text={text} /></li>)}</List>
    })}
  </div>
}

export function SystemDetail({article, slug, title, images = {}, checklist = true, hero}: {
  article: string; slug: string; title: string; hero?: typeof manualDemoPhoto; images?: Record<string, string>; checklist?: boolean
}) {
  const model = systemViewModel(article, systemComponentSources(slug))
  if (model.kind === 'generic') return <article className="system-detail"><GenericBlocks blocks={model.blocks} title={title} /></article>
  const isDemo = slug === 'manual-ro-vortex'
  const photo = hero ?? manualDemoPhoto
  return <article className="system-detail" data-system-slug={slug}>
    <div className={isDemo ? 'system-hero-layout' : undefined}>
    <div className="system-hero">
      <div className="system-badges">
      {model.title.startsWith('מערכת ידנית:') && <span className="system-type">מערכת ידנית</span>}
      {isDemo && <span className="system-type" data-demo-disclaimer>מערכת הדגמה</span>}
      </div>
      <PageHeading title={model.title} />
      <p className="system-intro"><SystemInline text={model.intro} /></p>
      {isDemo && <DemoDisclaimer />}
    </div>
    {isDemo && <figure className="system-showcase" data-derived-media>
      <div className="system-showcase-frame">
        {/* The verified full-system photo stays uncropped at every viewport. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.src} width={photo.width} height={photo.height}
          alt={photo.alt} fetchPriority="high" />
      </div>
      <figcaption>{photo.caption}</figcaption>
    </figure>}
    </div>
    <dl className="system-summary" data-derived-summary>
      <div><dt>{model.componentsHeading}</dt><dd>{model.components.length}</dd></div>
      <div><dt>{model.assemblyHeading}</dt><dd>{model.steps.length}</dd></div>
      <div><dt>{model.prerequisite.heading.split(': ')[0]}</dt><dd>{model.prerequisite.heading.split(': ').slice(1).join(': ')}</dd></div>
    </dl>
    {model.sections.map(section => {
      if (section.heading === model.prerequisite.heading) return <section key={section.heading} className="system-prerequisite" data-source-section>
        <h2>{section.heading}</h2><ManualBlocks blocks={section.blocks} />
      </section>
      if (section.heading === model.componentsHeading) return <section key={section.heading} className="system-components" data-source-section>
        {isDemo && <aside className="system-prerequisite system-component-callout" aria-labelledby="component-callout-heading" data-component-callout>
          <h2 id="component-callout-heading">חשוב לפני שמשנים רכיבים</h2>
          <p>הרכיבים במערכת ההדגמה הזו לא נבחרו במקרה - הם נמדדו והותאמו לעבוד יחד כמכלול מאוזן, מתוך מאמץ לבחור בכל פרמטר את הרכיב האיכותי והמתאים ביותר. החלפה של רכיב בודד (כמו משאבה, ממברנה, וסת או מחבר) עלולה להפר את האיזון הזה ולפגוע בזרימה, בלחץ, בנוחות בעבודה או בתוצאה הסופית.</p>
        </aside>}
        <h2>{section.heading}</h2>
        <ol className="system-grid">{model.components.map((component, i) =>
          <ComponentCard key={component.id + i} component={component} index={i} image={images[component.id]}
            storageKey={`site:system-check:v1:${encodeURIComponent(slug)}:${model.revision}:${i}:${component.id}`} checklist={checklist} />)}
        </ol>
      </section>
      if (section.heading === model.assemblyHeading) return <section key={section.heading} className="system-assembly" data-source-section>
        <h2>{section.heading}</h2>
        <ol className="system-steps">{model.steps.map((text, i) => <li key={i}>
          <span className="system-step-number" aria-hidden="true">{i + 1}</span><p><SystemInline text={text} /></p>
        </li>)}</ol>
      </section>
      if (section.heading === model.note.heading) return <aside key={section.heading} className="system-note" data-source-section>
        <span className="system-info" aria-hidden="true">ⓘ</span>
        <div><strong>{model.note.heading}</strong><p><SystemInline text={model.note.text} /></p>{isDemo && <DemoDisclaimer />}</div>
      </aside>
      return <section key={section.heading} className="system-source-section" data-source-section>
        <h2>{isDemo && section.heading === 'סרטונים' ? 'סרטוני הדגמה' : section.heading}</h2>
        <ManualBlocks blocks={section.blocks} demoVideos={isDemo && section.heading === 'סרטונים'} />
      </section>
    })}
  </article>
}

function ManualBlocks({blocks, demoVideos = false}: {blocks: ManualBlock[]; demoVideos?: boolean}) {
  return blocks.map((block, i) => {
    if (block.kind === 'paragraph') return <p key={i}><SystemInline text={block.items[0]} /></p>
    const List = block.kind === 'ordered' ? 'ol' : 'ul'
    const videos = demoVideos && block.kind === 'ordered' && block.items.every(text => demoVideoId(text))
    return <List key={i} className={videos ? 'system-videos' : undefined}>{block.items.map((text, j) =>
      <li key={j}>
        {videos && <div className="system-video-frame" data-derived-media>
          <iframe src={`https://www.youtube-nocookie.com/embed/${demoVideoId(text)}`}
            title={inlineParts(text).map(part => part.text).join('')} loading="lazy" width="315" height="560"
            referrerPolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
        </div>}
        <SystemInline text={text} />
      </li>)}</List>
  })
}

function DemoDisclaimer() {
  return <p className="system-demo-disclaimer" data-demo-disclaimer>כהדגמה של רעיון ולא כמוצר מאושר</p>
}

function ComponentCard({component, index, image, storageKey, checklist}: {
  component: SystemComponent; index: number; image?: string; storageKey: string; checklist: boolean
}) {
  const headingId = `component-${index}-${component.id}`
  const punctuation = /^(?:: |\. )/.exec(component.description)?.[0] ?? ''
  const description = component.description.slice(punctuation.length)
  return <li className="system-component">
    <div className="system-component-top"><span className="system-component-number" aria-hidden="true">{index + 1}</span>
      <ComponentMedia image={image ?? component.image} icon={componentIcon(component.name)} />
      {checklist && <ComponentChecklist storageKey={storageKey} labelledBy={headingId} />}
    </div>
    <h3><a id={headingId} href={component.href} {...publicLinkProps(component.href)}>{component.name}</a>{punctuation}</h3>
    {description && <p className="system-description"><SystemInline text={description} /></p>}
    {component.specs.length > 0 && <div className="system-specs">{component.specs.map((span, i) =>
      <p key={i}><SystemInline text={span} /></p>)}</div>}
    {(component.backup || component.isUnique) && <div className="system-component-sources" data-component-sources>
      {component.backup ? <>
        <a href={component.backup.url} {...publicLinkProps(component.backup.url)}>
          {component.backup.label ?? 'גיבוי (חנות אחרת)'}<span aria-hidden="true"> ↗</span>
        </a>
        {component.backup.note && <p><SystemInline text={component.backup.note} /></p>}
      </> : <p>גיבוי: <span className="system-unique">ייחודי</span>{component.uniqueNote && <> (<SystemInline text={component.uniqueNote} />)</>}</p>}
    </div>}
  </li>
}
