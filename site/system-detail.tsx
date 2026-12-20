import {Fragment} from 'react'
import {componentIcon} from './system-component-icons'
import {inlineParts, systemViewModel, type ManualBlock, type SystemComponent} from '../content/manual-system'
import {PageHeading} from '../app/(learner)/_components/portal-frame'
import {ComponentChecklist, ComponentMedia} from './system-detail-controls'

export function SystemInline({text}: {text: string}) {
  return inlineParts(text).map((part, i) => part.href
    ? <a key={i} href={part.href}>{part.text}</a>
    : <Fragment key={i}>{part.text.split(/([A-Za-z0-9][A-Za-z0-9 .:()×-]*(?:[A-Za-z0-9)]))/g).map((span, j) =>
      /^[A-Za-z0-9]/.test(span) ? <bdi key={j} dir="ltr">{span}</bdi> : span)}</Fragment>)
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

export function SystemDetail({article, slug, title, images = {}, checklist = true}: {
  article: string; slug: string; title: string; images?: Record<string, string>; checklist?: boolean
}) {
  const model = systemViewModel(article)
  if (model.kind === 'generic') return <article className="system-detail"><GenericBlocks blocks={model.blocks} title={title} /></article>
  const isDemo = slug === 'manual-ro-vortex'
  return <article className="system-detail" data-system-slug={slug}>
    <div className="system-hero">
      <div className="system-badges">
      {model.title.startsWith('מערכת ידנית:') && <span className="system-type">מערכת ידנית</span>}
      {isDemo && <span className="system-type" data-demo-disclaimer>מערכת הדגמה</span>}
      </div>
      <PageHeading title={model.title} />
      <p className="system-intro"><SystemInline text={model.intro} /></p>
      {isDemo && <DemoDisclaimer />}
    </div>
    <dl className="system-summary" data-derived-summary>
      <div><dt>{model.componentsHeading}</dt><dd>{model.components.length}</dd></div>
      <div><dt>{model.assemblyHeading}</dt><dd>{model.steps.length}</dd></div>
      <div><dt>{model.prerequisite.heading.split(': ')[0]}</dt><dd>{model.prerequisite.heading.split(': ').slice(1).join(': ')}</dd></div>
    </dl>
    <section className="system-prerequisite" data-source-section>
      <h2>{model.prerequisite.heading}</h2>
      <ul>{model.prerequisite.items.map((text, i) => <li key={i}><SystemInline text={text} /></li>)}</ul>
    </section>
    <section className="system-components" data-source-section>
      <h2>{model.componentsHeading}</h2>
      <ol className="system-grid">{model.components.map((component, i) =>
        <ComponentCard key={component.id + i} component={component} index={i} image={images[component.id]}
          storageKey={`site:system-check:v1:${encodeURIComponent(slug)}:${model.revision}:${i}:${component.id}`} checklist={checklist} />)}
      </ol>
    </section>
    <section className="system-assembly" data-source-section>
      <h2>{model.assemblyHeading}</h2>
      <ol className="system-steps">{model.steps.map((text, i) => <li key={i}>
        <span className="system-step-number" aria-hidden="true">{i + 1}</span>
        <p><SystemInline text={text} /></p>
      </li>)}</ol>
    </section>
    <aside className="system-note" data-source-section>
      <span className="system-info" aria-hidden="true">ⓘ</span>
      <div><strong>{model.note.heading}</strong><p><SystemInline text={model.note.text} /></p>{isDemo && <DemoDisclaimer />}</div>
    </aside>
  </article>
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
    <h3><a id={headingId} href={component.href}>{component.name}</a>{punctuation}</h3>
    {description && <p className="system-description"><SystemInline text={description} /></p>}
    {component.specs.length > 0 && <div className="system-specs">{component.specs.map((span, i) =>
      <p key={i}><SystemInline text={span} /></p>)}</div>}
  </li>
}
