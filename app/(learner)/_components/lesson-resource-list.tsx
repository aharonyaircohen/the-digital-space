import {publicLinkProps} from '../../../site/link-policy'
import {resolveLessonLink, resourceTitle} from './lesson-link-policy'
import type {LessonResource} from './lesson-resources'

/** A single native anchor per resource preserves Enter and modified-click behavior. */
export function LessonResourceList({resources}: {resources: LessonResource[]}) {
  // Synthetic converter nodes share the CMS node namespace: validate again at
  // the anchor boundary rather than trusting a serialized resource descriptor.
  const safeResources = Array.isArray(resources) ? resources.flatMap(resource => {
    const destination = resolveLessonLink(resource?.href)
    return destination?.external && typeof resource?.title === 'string'
      ? [{...destination, title: resourceTitle(resource.title, destination)}] : []
  }) : []
  if (!safeResources.length) return null
  return <ul data-lesson-resources>{safeResources.map((resource, index) => <li key={`${resource.href}-${index}`}>
    <a href={resource.href} {...publicLinkProps(resource.href)}>
      <span data-resource-copy><span data-resource-title>{resource.title}</span><bdi dir="ltr" data-resource-domain>{resource.hostname}</bdi></span>
      <svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M7 17 17 7M7 7h10v10" /></svg>
    </a>
  </li>)}</ul>
}
